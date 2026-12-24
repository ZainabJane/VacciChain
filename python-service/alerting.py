"""Webhook alerting for anomaly detection results."""
import os
from datetime import datetime, timezone
from typing import Any

import httpx
import structlog

logger = structlog.get_logger(service="alerting")

ALERT_WEBHOOK_URL = os.getenv("ALERT_WEBHOOK_URL", "")
ALERT_WEBHOOK_TYPE = os.getenv("ALERT_WEBHOOK_TYPE", "slack").lower()  # slack | pagerduty | email

# Anomaly review workflow configuration (all overridable per environment).
# ANOMALY_THRESHOLD: minimum record count for an issuer to be flagged as high-volume.
ANOMALY_THRESHOLD = int(os.getenv("ANOMALY_THRESHOLD", "1000"))
# ANOMALY_REVIEW_EVIDENCE_MAX_ITEMS: max number of entries kept in any evidence list.
ANOMALY_REVIEW_EVIDENCE_MAX_ITEMS = int(os.getenv("ANOMALY_REVIEW_EVIDENCE_MAX_ITEMS", "10"))
# ANOMALY_REVIEW_EVIDENCE_MAX_BYTES: max serialized size of the evidence summary.
ANOMALY_REVIEW_EVIDENCE_MAX_BYTES = int(os.getenv("ANOMALY_REVIEW_EVIDENCE_MAX_BYTES", "2048"))

# Human review statuses. Alerts are advisory only and never auto-penalize issuers.
REVIEW_STATUS_PENDING = "pending"
REVIEW_STATUS_DISMISSED = "dismissed"
REVIEW_STATUS_ESCALATED = "escalated"
REVIEW_STATUSES = (REVIEW_STATUS_PENDING, REVIEW_STATUS_DISMISSED, REVIEW_STATUS_ESCALATED)

# Aggregate-only fields allowed in the evidence summary (no PII, no record payloads).
_EVIDENCE_AGGREGATE_FIELDS = (
    "total_issued",
    "record_count",
    "baseline_count",
    "baseline_avg",
    "ratio",
    "z_score",
    "window_hours",
    "distinct_recipients",
    "distinct_batches",
)


def _truncate_evidence(evidence: dict[str, Any], max_bytes: int) -> dict[str, Any]:
    """Shrink an evidence summary until its serialized size fits within max_bytes."""
    import json

    if max_bytes <= 0:
        return {}
    if len(json.dumps(evidence, default=str)) <= max_bytes:
        return evidence
    trimmed = dict(evidence)
    # Drop list entries first, then scalar aggregates, until it fits.
    for key in list(trimmed):
        value = trimmed[key]
        if isinstance(value, list):
            while value and len(json.dumps(trimmed, default=str)) > max_bytes:
                value = value[:-1]
            trimmed[key] = value
    for key in list(trimmed):
        if len(json.dumps(trimmed, default=str)) <= max_bytes:
            break
        if not isinstance(trimmed[key], list):
            trimmed.pop(key, None)
    return trimmed


def build_evidence_summary(anomaly: dict) -> dict[str, Any]:
    """Build a bounded, privacy-safe evidence summary from aggregate anomaly data.

    Only aggregate counts/ratios and capped lists are included; issuer identifiers,
    recipient details and any other PII are deliberately excluded.
    """
    evidence: dict[str, Any] = {
        "anomaly_type": anomaly.get("anomaly_type", "high_mint_volume"),
        "threshold": anomaly.get("threshold", ANOMALY_THRESHOLD),
    }
    for field in _EVIDENCE_AGGREGATE_FIELDS:
        if field in anomaly and anomaly[field] is not None:
            evidence[field] = anomaly[field]
    if "total_issued" in anomaly and "total_issued" not in evidence:
        evidence["total_issued"] = anomaly["total_issued"]
    # Capped list of per-window aggregate counts (no identifiers).
    windows = anomaly.get("window_counts") or anomaly.get("recent_counts") or []
    if isinstance(windows, list):
        evidence["window_counts"] = [
            w if isinstance(w, (int, float)) else {"count": w.get("count")}
            for w in windows[:ANOMALY_REVIEW_EVIDENCE_MAX_ITEMS]
        ]
    return _truncate_evidence(evidence, ANOMALY_REVIEW_EVIDENCE_MAX_BYTES)


def build_review_metadata(anomaly: dict) -> dict[str, Any]:
    """Attach human review status and metadata; alerts never auto-penalize issuers."""
    status = str(anomaly.get("review_status", REVIEW_STATUS_PENDING)).lower()
    if status not in REVIEW_STATUSES:
        status = REVIEW_STATUS_PENDING
    return {
        "status": status,
        "auto_penalize": False,
        "reviewed_by": anomaly.get("reviewed_by"),
        "reviewed_at": anomaly.get("reviewed_at"),
        "review_note": anomaly.get("review_note"),
        "requires_human_review": status == REVIEW_STATUS_PENDING,
    }


def redact_secret(value: str, visible: int = 4) -> str:
    """Mask a secret value, keeping only a short suffix for correlation."""
    if not value:
        return ""
    if len(value) <= visible:
        return "*" * len(value)
    return "*" * (len(value) - visible) + value[-visible:]


def redact_url(url: str) -> str:
    """Mask a webhook URL, preserving only scheme and host for debugging."""
    if not url:
        return ""
    try:
        parsed = httpx.URL(url)
        host = parsed.host or ""
        return f"{parsed.scheme}://{host}/***"
    except Exception:
        return "***"


def redact_email(address: str) -> str:
    """Mask an email address, preserving only the domain."""
    if not address:
        return ""
    if "@" not in address:
        return "***"
    _, domain = address.split("@", 1)
    return f"***@{domain}"


def _build_payload(anomaly: dict, webhook_type: str) -> dict[str, Any]:
    issuer = anomaly["issuer"]
    count = anomaly["total_issued"]
    ts = datetime.now(timezone.utc).isoformat()
    evidence = build_evidence_summary(anomaly)
    review = build_review_metadata(anomaly)
    text = (
        f"[VacciChain] Anomaly detected — issuer: {issuer}, "
        f"type: high_mint_volume, record_count: {count}, timestamp: {ts}, "
        f"review_status: {review['status']} (advisory only, no automatic penalty)"
    )
    if webhook_type == "pagerduty":
        return {
            "routing_key": os.getenv("PAGERDUTY_ROUTING_KEY", ""),
            "event_action": "trigger",
            "payload": {
                "summary": text,
                "severity": "warning",
                "source": "vaccichain-analytics",
                "custom_details": {
                    "issuer": issuer,
                    "record_count": count,
                    "timestamp": ts,
                    "evidence_summary": evidence,
                    "review": review,
                },
            },
        }
    if webhook_type == "email":
        body = (
            f"{text}\n\n"
            f"Review status: {review['status']}\n"
            f"Evidence summary: {evidence}\n"
            "This alert is advisory; no automatic penalty has been applied."
        )
        return {
            "to": os.getenv("ALERT_EMAIL_TO", ""),
            "subject": "VacciChain Anomaly Alert",
            "body": body,
            "evidence_summary": evidence,
            "review": review,
        }
    # default: Slack
    return {
        "text": text,
        "blocks": [
            {"type": "section", "text": {"type": "mrkdwn", "text": text}},
            {
                "type": "context",
                "elements": [
                    {
                        "type": "mrkdwn",
                        "text": f"Review status: *{review['status']}* · Evidence: `{evidence}`",
                    }
                ],
            },
        ],
        "evidence_summary": evidence,
        "review": review,
    }


async def dispatch_alerts(flagged: list[dict]) -> None:
    """POST one webhook call per flagged issuer. Logs and continues on failure."""
    if not ALERT_WEBHOOK_URL or not flagged:
        return
    async with httpx.AsyncClient(timeout=10) as client:
        for anomaly in flagged:
            payload = _build_payload(anomaly, ALERT_WEBHOOK_TYPE)
            try:
                res = await client.post(ALERT_WEBHOOK_URL, json=payload)
                res.raise_for_status()
                logger.info(
                    "alert_sent",
                    issuer=anomaly["issuer"],
                    webhook_type=ALERT_WEBHOOK_TYPE,
                    review_status=payload.get("review", {}).get("status", REVIEW_STATUS_PENDING),
                    webhook_url=redact_url(ALERT_WEBHOOK_URL),
                )
            except Exception as exc:
                logger.error(
                    "alert_failed",
                    issuer=anomaly["issuer"],
                    webhook_type=ALERT_WEBHOOK_TYPE,
                    webhook_url=redact_url(ALERT_WEBHOOK_URL),
                    error=redact_secret(str(exc), visible=0),
                )
