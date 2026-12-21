"""Webhook alerting for anomaly detection results."""
import asyncio
import hashlib
import ipaddress
import json
import os
import random
import re
import socket
import time
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlsplit, urlunsplit

import httpx
import structlog

logger = structlog.get_logger(service="alerting")

ALERT_WEBHOOK_URL = os.getenv("ALERT_WEBHOOK_URL", "")
ALERT_WEBHOOK_TYPE = os.getenv("ALERT_WEBHOOK_TYPE", "slack").lower()  # slack | pagerduty | email

# --- Hardening configuration (#195) ---
DEFAULT_ALLOWED_HOSTS = ("hooks.slack.com", "events.pagerduty.com")
RETRYABLE_STATUS_CODES = frozenset({408, 425, 429, 500, 502, 503, 504})
REDACTED = "[REDACTED]"
_SECRET_KEY_PATTERN = re.compile(
    r"(routing[_-]?key|token|secret|password|passwd|api[_-]?key|authorization|bearer|credential)",
    re.IGNORECASE,
)
_BEARER_PATTERN = re.compile(r"(?i)\bbearer\s+[A-Za-z0-9._~+/=-]+")
_LONG_SECRET_PATTERN = re.compile(r"\b[A-Za-z0-9_\-]{32,}\b")
_URL_CREDENTIALS_PATTERN = re.compile(r"(?i)([a-z][a-z0-9+.-]*://)[^/@\s]+@")

# Dedup state: signature -> last sent monotonic timestamp
_dedup_cache: dict[str, float] = {}


def _env_float(name: str, default: float) -> float:
    try:
        value = float(os.getenv(name, "") or default)
    except (TypeError, ValueError):
        return default
    return value if value > 0 else default


def _env_int(name: str, default: int) -> int:
    try:
        value = int(os.getenv(name, "") or default)
    except (TypeError, ValueError):
        return default
    return value if value >= 0 else default


def _allowed_hosts() -> set[str]:
    configured = os.getenv("ALERT_WEBHOOK_ALLOWED_HOSTS", "")
    hosts = {h.strip().lower() for h in configured.split(",") if h.strip()}
    if not hosts:
        hosts = set(DEFAULT_ALLOWED_HOSTS)
        email_host = os.getenv("ALERT_EMAIL_ENDPOINT_HOST", "").strip().lower()
        if email_host:
            hosts.add(email_host)
    return hosts


def _redact_value(value: Any) -> Any:
    """Recursively redact secret-like values from payloads and log fields."""
    if isinstance(value, dict):
        redacted: dict[str, Any] = {}
        for key, item in value.items():
            if _SECRET_KEY_PATTERN.search(str(key)):
                redacted[key] = REDACTED if item else ""
            else:
                redacted[key] = _redact_value(item)
        return redacted
    if isinstance(value, (list, tuple)):
        return [_redact_value(item) for item in value]
    if isinstance(value, str):
        cleaned = _BEARER_PATTERN.sub(f"Bearer {REDACTED}", value)
        cleaned = _LONG_SECRET_PATTERN.sub(REDACTED, cleaned)
        return cleaned
    return value


def _redact_url(url: str) -> str:
    """Return a log-safe URL: no credentials, no query string, no fragment."""
    try:
        parts = urlsplit(url)
        netloc = parts.hostname or ""
        if parts.port:
            netloc = f"{netloc}:{parts.port}"
        return urlunsplit((parts.scheme, netloc, parts.path, "", ""))
    except Exception:
        return REDACTED


def _validate_destination(url: str) -> tuple[bool, str]:
    """Validate webhook destination: https only, no credentials, allowlisted host, public IP."""
    if not url:
        return False, "empty_url"
    try:
        parts = urlsplit(url)
    except Exception:
        return False, "invalid_url"
    if parts.scheme.lower() != "https":
        return False, "insecure_scheme"
    if parts.username or parts.password:
        return False, "url_credentials"
    host = (parts.hostname or "").lower()
    if not host:
        return False, "missing_host"
    allowed = _allowed_hosts()
    if host not in allowed:
        return False, "host_not_allowlisted"
    # Block literal private/loopback/link-local IPs and resolve hostnames to check too.
    try:
        infos = socket.getaddrinfo(host, parts.port or 443, proto=socket.IPPROTO_TCP)
    except OSError:
        return False, "dns_resolution_failed"
    for info in infos:
        try:
            ip = ipaddress.ip_address(info[4][0])
        except ValueError:
            return False, "invalid_ip"
        if (
            ip.is_private
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_multicast
            or ip.is_reserved
            or ip.is_unspecified
        ):
            return False, "blocked_ip"
    return True, "ok"


def _max_payload_bytes() -> int:
    return _env_int("ALERT_MAX_PAYLOAD_BYTES", 16384)


def _serialize_payload(payload: dict[str, Any]) -> bytes:
    """Serialize payload, truncating oversized text fields to stay within the byte limit."""
    limit = _max_payload_bytes()
    raw = json.dumps(payload, separators=(",", ":"), default=str).encode("utf-8")
    if len(raw) <= limit:
        return raw
    # Truncate the largest string field(s) until within budget.
    trimmed = json.loads(json.dumps(payload, default=str))
    for _ in range(8):
        if len(raw) <= limit:
            break
        largest_key = None
        largest_len = 0
        for key, value in trimmed.items():
            if isinstance(value, str) and len(value) > largest_len:
                largest_key, largest_len = key, len(value)
        if largest_key is None:
            break
        overflow = len(raw) - limit
        keep = max(0, largest_len - overflow - 32)
        trimmed[largest_key] = trimmed[largest_key][:keep] + "…[truncated]"
        raw = json.dumps(trimmed, separators=(",", ":"), default=str).encode("utf-8")
    if len(raw) > limit:
        raise ValueError("payload_too_large")
    return raw


def _anomaly_signature(anomaly: dict) -> str:
    parts = [
        str(anomaly.get("issuer", "")),
        str(anomaly.get("total_issued", "")),
        str(anomaly.get("type", "high_mint_volume")),
    ]
    return hashlib.sha256("|".join(parts).encode("utf-8")).hexdigest()[:32]


def _dedup_key(webhook_type: str, anomaly: dict) -> str:
    return f"{webhook_type}:{_anomaly_signature(anomaly)}"


def _is_duplicate(key: str) -> bool:
    window = _env_float("ALERT_DEDUP_WINDOW_SECONDS", 900.0)
    now = time.monotonic()
    # Prune expired entries to keep the cache bounded.
    for stale in [k for k, ts in _dedup_cache.items() if now - ts > window]:
        _dedup_cache.pop(stale, None)
    last = _dedup_cache.get(key)
    if last is not None and now - last < window:
        return True
    _dedup_cache[key] = now
    return False


def _build_payload(anomaly: dict, webhook_type: str) -> dict[str, Any]:
    issuer = anomaly["issuer"]
    count = anomaly["total_issued"]
    ts = datetime.now(timezone.utc).isoformat()
    text = (
        f"[VacciChain] Anomaly detected — issuer: {issuer}, "
        f"type: high_mint_volume, record_count: {count}, timestamp: {ts}"
    )
    if webhook_type == "pagerduty":
        return {
            "routing_key": os.getenv("PAGERDUTY_ROUTING_KEY", ""),
            "event_action": "trigger",
            "payload": {
                "summary": text,
                "severity": "warning",
                "source": "vaccichain-analytics",
                "custom_details": {"issuer": issuer, "record_count": count, "timestamp": ts},
            },
        }
    if webhook_type == "email":
        return {"to": os.getenv("ALERT_EMAIL_TO", ""), "subject": "VacciChain Anomaly Alert", "body": text}
    # default: Slack
    return {"text": text}


def _is_retryable_status(status_code: int) -> bool:
    return status_code in RETRYABLE_STATUS_CODES


async def _post_with_retries(
    client: httpx.AsyncClient,
    url: str,
    body: bytes,
    issuer: str,
    webhook_type: str,
) -> bool:
    max_retries = _env_int("ALERT_MAX_RETRIES", 2)
    base_delay = _env_float("ALERT_RETRY_BASE_DELAY_SECONDS", 0.5)
    max_delay = _env_float("ALERT_RETRY_MAX_DELAY_SECONDS", 8.0)
    safe_url = _redact_url(url)

    for attempt in range(max_retries + 1):
        try:
            res = await client.post(
                url,
                content=body,
                headers={"Content-Type": "application/json"},
            )
            if res.status_code < 400:
                logger.info(
                    "alert_sent",
                    issuer=issuer,
                    webhook_type=webhook_type,
                    destination=safe_url,
                    attempt=attempt + 1,
                    metric="alert_sent_total",
                )
                return True
            if not _is_retryable_status(res.status_code) or attempt >= max_retries:
                logger.error(
                    "alert_failed",
                    issuer=issuer,
                    webhook_type=webhook_type,
                    destination=safe_url,
                    status_code=res.status_code,
                    attempt=attempt + 1,
                    metric="alert_failed_total",
                )
                return False
            logger.warning(
                "alert_retry",
                issuer=issuer,
                webhook_type=webhook_type,
                destination=safe_url,
                status_code=res.status_code,
                attempt=attempt + 1,
                metric="alert_retried_total",
            )
        except (httpx.TimeoutException, httpx.TransportError) as exc:
            if attempt >= max_retries:
                logger.error(
                    "alert_failed",
                    issuer=issuer,
                    webhook_type=webhook_type,
                    destination=safe_url,
                    error=_redact_value(str(exc)),
                    attempt=attempt + 1,
                    metric="alert_failed_total",
                )
                return False
            logger.warning(
                "alert_retry",
                issuer=issuer,
                webhook_type=webhook_type,
                destination=safe_url,
                error=_redact_value(str(exc)),
                attempt=attempt + 1,
                metric="alert_retried_total",
            )
        except Exception as exc:
            logger.error(
                "alert_failed",
                issuer=issuer,
                webhook_type=webhook_type,
                destination=safe_url,
                error=_redact_value(str(exc)),
                attempt=attempt + 1,
                metric="alert_failed_total",
            )
            return False

        delay = min(max_delay, base_delay * (2 ** attempt))
        delay = delay * (0.5 + random.random() * 0.5)  # jitter
        await asyncio.sleep(delay)
    return False


async def dispatch_alerts(flagged: list[dict]) -> None:
    """POST one webhook call per flagged issuer. Logs and continues on failure."""
    if not ALERT_WEBHOOK_URL or not flagged:
        return

    valid, reason = _validate_destination(ALERT_WEBHOOK_URL)
    if not valid:
        logger.error(
            "alert_destination_rejected",
            reason=reason,
            destination=_redact_url(ALERT_WEBHOOK_URL),
            metric="alert_rejected_total",
        )
        return

    timeout_seconds = _env_float("ALERT_WEBHOOK_TIMEOUT_SECONDS", 5.0)
    timeout = httpx.Timeout(
        connect=timeout_seconds,
        read=timeout_seconds,
        write=timeout_seconds,
        pool=timeout_seconds,
    )

    async with httpx.AsyncClient(timeout=timeout) as client:
        for anomaly in flagged:
            issuer = anomaly["issuer"]
            dedup_key = _dedup_key(ALERT_WEBHOOK_TYPE, anomaly)
            if _is_duplicate(dedup_key):
                logger.info(
                    "alert_deduplicated",
                    issuer=issuer,
                    webhook_type=ALERT_WEBHOOK_TYPE,
                    metric="alert_deduplicated_total",
                )
                continue

            payload = _build_payload(anomaly, ALERT_WEBHOOK_TYPE)
            try:
                body = _serialize_payload(payload)
            except ValueError:
                logger.error(
                    "alert_payload_rejected",
                    issuer=issuer,
                    webhook_type=ALERT_WEBHOOK_TYPE,
                    reason="payload_too_large",
                    metric="alert_failed_total",
                )
                continue

            await _post_with_retries(client, ALERT_WEBHOOK_URL, body, issuer, ALERT_WEBHOOK_TYPE)
