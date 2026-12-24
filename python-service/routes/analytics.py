import os
import time
from collections import defaultdict
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from datetime import datetime, timedelta, timezone
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query
import httpx
from auth import require_analytics_auth

# Access policy: every analytics endpoint (including /ready) requires a valid
# service credential via `require_analytics_auth`. The router-level dependency
# is the single source of truth; individual routes must not opt out of it.
router = APIRouter(tags=["Analytics"], dependencies=[Depends(require_analytics_auth)])

BACKEND_URL = os.getenv("BACKEND_URL", "http://backend:4000")
# Anomaly threshold: flag issuers with more than this many mints in the dataset
ANOMALY_THRESHOLD = int(os.getenv("ANOMALY_THRESHOLD", "50"))
# Environment-specific threshold overrides, e.g. ANOMALY_THRESHOLD_PRODUCTION=100
ANOMALY_ENV = os.getenv("ANOMALY_ENV", os.getenv("ENVIRONMENT", "default")).strip().lower()
# Maximum number of evidence entries included in an alert summary
ANOMALY_EVIDENCE_LIMIT = int(os.getenv("ANOMALY_EVIDENCE_LIMIT", "5"))
# Maximum number of characters of any evidence value included in an alert
ANOMALY_EVIDENCE_MAX_CHARS = int(os.getenv("ANOMALY_EVIDENCE_MAX_CHARS", "64"))

REVIEW_STATUS_PENDING = "pending_review"
REVIEW_STATUS_DISMISSED = "dismissed"
REVIEW_STATUS_ESCALATED = "escalated"
VALID_REVIEW_STATUSES = {
    REVIEW_STATUS_PENDING,
    REVIEW_STATUS_DISMISSED,
    REVIEW_STATUS_ESCALATED,
}

# In-memory alert store keyed by issuer address. Alerts are never used to
# automatically penalize issuers; they only record human review state.
_ALERTS: dict[str, dict] = {}
# Append-only audit log of review actions (dismissals and escalations).
_REVIEW_AUDIT_LOG: list[dict] = []


def get_anomaly_threshold() -> int:
    """
    Resolve the anomaly threshold for the current environment.

    Looks up ``ANOMALY_THRESHOLD_<ENV>`` first (e.g. ``ANOMALY_THRESHOLD_PRODUCTION``)
    and falls back to the generic ``ANOMALY_THRESHOLD`` value.

    Returns:
        int: The configured anomaly threshold.
    """
    env_key = f"ANOMALY_THRESHOLD_{ANOMALY_ENV.upper()}" if ANOMALY_ENV else ""
    raw = os.getenv(env_key) if env_key else None
    if raw is None:
        raw = os.getenv("ANOMALY_THRESHOLD", str(ANOMALY_THRESHOLD))
    try:
        return int(raw)
    except (TypeError, ValueError):
        return ANOMALY_THRESHOLD


def _mask_issuer(issuer: str) -> str:
    """Return a privacy-safe, truncated representation of an issuer address."""
    if len(issuer) <= 8:
        return "***"
    return f"{issuer[:4]}...{issuer[-4:]}"


def _bounded_value(value) -> str:
    """Coerce an evidence value to a bounded, privacy-safe string."""
    text = str(value)
    if len(text) > ANOMALY_EVIDENCE_MAX_CHARS:
        return text[:ANOMALY_EVIDENCE_MAX_CHARS] + "..."
    return text


def _build_evidence_summary(issuer: str, events: list) -> dict:
    """
    Build a bounded, privacy-safe evidence summary for an issuer alert.

    Only aggregate counts and a small, bounded sample of ledger numbers are
    included; no raw payloads or personal data are exposed.
    """
    ledgers = sorted(
        (e.get("ledger", 0) for e in events if isinstance(e.get("ledger", 0), int)),
        reverse=True,
    )
    sample_ledgers = [_bounded_value(ledger) for ledger in ledgers[:ANOMALY_EVIDENCE_LIMIT]]
    return {
        "issuer_masked": _mask_issuer(issuer),
        "total_issued": len(events),
        "sample_ledgers": sample_ledgers,
        "sample_size": len(sample_ledgers),
        "evidence_limit": ANOMALY_EVIDENCE_LIMIT,
    }


def _record_review_action(
    alert: dict,
    action: str,
    actor: str,
    reason: Optional[str],
) -> dict:
    """Record a review action in the audit log and update the alert status."""
    prior_status = alert["review_status"]
    timestamp = time.time()
    entry = {
        "issuer": alert["issuer"],
        "action": action,
        "actor": actor,
        "reason": reason,
        "prior_status": prior_status,
        "new_status": action,
        "timestamp": timestamp,
    }
    _REVIEW_AUDIT_LOG.append(entry)
    alert["review_status"] = action
    alert["review_history"].append(entry)
    alert["updated_at"] = timestamp
    return entry


class ReviewActionRequest(BaseModel):
    """Request body for dismissing or escalating an anomaly alert."""

    actor: str = Field(..., min_length=1, description="Identifier of the reviewer")
    reason: Optional[str] = Field(
        default=None,
        max_length=500,
        description="Optional human-readable reason for the review action",
    )
=======

# Abuse-protection bounds for expensive analytics queries.
MAX_EVENT_LIMIT = int(os.getenv("ANALYTICS_MAX_EVENT_LIMIT", "500"))
MAX_ANOMALY_THRESHOLD = int(os.getenv("ANALYTICS_MAX_ANOMALY_THRESHOLD", "100000"))
RATE_LIMIT_WINDOW_SECONDS = int(os.getenv("ANALYTICS_RATE_LIMIT_WINDOW", "60"))
RATE_LIMIT_MAX_REQUESTS = int(os.getenv("ANALYTICS_RATE_LIMIT_MAX_REQUESTS", "60"))

# Simple in-process sliding-window rate limiter keyed by client identity.
_rate_limit_buckets: dict[str, list[float]] = defaultdict(list)


def _client_key(request: Request) -> str:
    """Derive a rate-limit key from the authenticated caller or client host."""
    auth_header = request.headers.get("authorization")
    if auth_header:
        return f"auth:{hash(auth_header)}"
    client = request.client
    return f"ip:{client.host if client else 'unknown'}"


def _enforce_rate_limit(request: Request) -> None:
    """Raise a safe 429 when the caller exceeds the analytics request budget."""
    now = time.monotonic()
    window_start = now - RATE_LIMIT_WINDOW_SECONDS
    key = _client_key(request)
    bucket = [ts for ts in _rate_limit_buckets[key] if ts > window_start]
    if len(bucket) >= RATE_LIMIT_MAX_REQUESTS:
        _rate_limit_buckets[key] = bucket
        raise HTTPException(
            status_code=429,
            detail="Rate limit exceeded. Please retry later.",
            headers={"Retry-After": str(RATE_LIMIT_WINDOW_SECONDS)},
        )
    bucket.append(now)
    _rate_limit_buckets[key] = bucket


def _validate_limit(limit: int) -> int:
    """Validate a caller-supplied event limit against safe bounds."""
    if limit < 1 or limit > MAX_EVENT_LIMIT:
        raise HTTPException(
            status_code=400,
            detail=f"limit must be between 1 and {MAX_EVENT_LIMIT}",
        )
    return limit

# Bounded filter ranges (enforced consistently by API and UI)
MAX_REGION_LENGTH = 64
MAX_TIME_WINDOW_DAYS = 365
DEFAULT_TIME_WINDOW_DAYS = 30

# Privacy aggregation threshold: groups smaller than this are suppressed to
# prevent small-group disclosure (see privacy review for backlog #235).
MIN_AGGREGATION_COUNT = int(os.getenv("MIN_AGGREGATION_COUNT", "5"))

# Freshness: events older than this are reported as stale
STALE_AFTER_SECONDS = int(os.getenv("ANALYTICS_STALE_AFTER_SECONDS", "3600"))


def _validate_region(region: Optional[str]) -> Optional[str]:
    """Validate and normalize an optional region filter."""
    if region is None:
        return None
    region = region.strip()
    if not region:
        return None
    if len(region) > MAX_REGION_LENGTH:
        raise HTTPException(
            status_code=422,
            detail=f"region must be at most {MAX_REGION_LENGTH} characters",
        )
    if not all(c.isalnum() or c in "-_" for c in region):
        raise HTTPException(
            status_code=422,
            detail="region may only contain letters, digits, '-' and '_'",
        )
    return region


def _validate_time_window(days: Optional[int]) -> int:
    """Validate the bounded time-window filter (in days)."""
    if days is None:
        return DEFAULT_TIME_WINDOW_DAYS
    if days < 1 or days > MAX_TIME_WINDOW_DAYS:
        raise HTTPException(
            status_code=422,
            detail=f"days must be between 1 and {MAX_TIME_WINDOW_DAYS}",
        )
    return days


def _event_timestamp(event: dict) -> Optional[datetime]:
    """Extract a UTC timestamp from an event, if available."""
    raw = event.get("timestamp") or event.get("created_at") or event.get("ledger_close_time")
    if not raw:
        return None
    if isinstance(raw, datetime):
        return raw if raw.tzinfo else raw.replace(tzinfo=timezone.utc)
    try:
        text = str(raw).replace("Z", "+00:00")
        parsed = datetime.fromisoformat(text)
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _event_region(event: dict) -> Optional[str]:
    """Extract a region value from an event payload, if present."""
    payload = event.get("payload", {}) or {}
    region = payload.get("region") or payload.get("3")
    return str(region) if region else None


def _apply_filters(events: list, region: Optional[str], days: int) -> tuple[list, bool]:
    """
    Apply region and time-window filters to events.

    Returns:
        tuple: (filtered_events, partial) where partial is True when some
        events lacked timestamps and could not be reliably windowed.
    """
    cutoff = datetime.now(timezone.utc) - timedelta(days=days)
    filtered = []
    partial = False
    for e in events:
        if region is not None and _event_region(e) != region:
            continue
        ts = _event_timestamp(e)
        if ts is None:
            # Events without timestamps cannot be windowed; keep them but
            # mark the response as partial so the UI does not imply accuracy.
            partial = True
            filtered.append(e)
            continue
        if ts >= cutoff:
            filtered.append(e)
    return filtered, partial


def _freshness(events: list, partial: bool) -> dict:
    """Build safe last-updated and source-status provenance fields."""
    timestamps = [ts for ts in (_event_timestamp(e) for e in events) if ts is not None]
    last_updated = max(timestamps).isoformat() if timestamps else None
    now = datetime.now(timezone.utc)
    if not events:
        status = "unavailable"
    elif partial:
        status = "partial"
    elif last_updated and (now - max(timestamps)) > timedelta(seconds=STALE_AFTER_SECONDS):
        status = "stale"
    else:
        status = "current"
    return {
        "last_updated": last_updated,
        "source_status": status,
        "stale_after_seconds": STALE_AFTER_SECONDS,
    }


async def _fetch_events(event_type: str, limit: int = 500) -> list:
    """
    Fetch events from the backend API.

    Args:
        event_type (str): The type of event to fetch (e.g., "VaccinationMinted")
        limit (int): Maximum number of events to retrieve (default: 500)

    Returns:
        list: A list of event dictionaries

    Raises:
        httpx.HTTPError: If the backend API request fails
    """
    async with httpx.AsyncClient() as client:
        res = await client.get(
            f"{BACKEND_URL}/v1/events",
            params={"event_type": event_type, "limit": limit},
            timeout=10,
        )
        res.raise_for_status()
        return res.json().get("events", [])


async def check_backend_readiness() -> dict:
    """
    Lightweight readiness probe for the analytics service.

    Verifies that the backend dependency is reachable by issuing a minimal
    request. This is used by the python-service readiness endpoint so that
    failed dependency readiness removes the task from traffic without
    masking process crashes (exceptions propagate to the caller).

    Returns:
        dict: A dictionary containing:
            - ready (bool): True when the backend responded successfully
            - backend_url (str): The backend URL that was probed

    Raises:
        httpx.HTTPError: If the backend API request fails
    """
    async with httpx.AsyncClient() as client:
        res = await client.get(
            f"{BACKEND_URL}/events",
            params={"event_type": "VaccinationMinted", "limit": 1},
            timeout=5,
        )
        res.raise_for_status()
    return {"ready": True, "backend_url": BACKEND_URL}


@router.get("/ready", dependencies=[Depends(require_analytics_auth)])
async def readiness():
    """
    Readiness endpoint for the analytics service.

    Probes the backend dependency and reports readiness. Returns HTTP 503
    when the backend is unreachable so orchestrators can remove the task
    from traffic.

    Returns:
        dict: A dictionary containing:
            - ready (bool): True when the backend responded successfully
            - backend_url (str): The backend URL that was probed

    Raises:
        HTTPException: If the backend API is unreachable
    """
    try:
        return await check_backend_readiness()
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Backend dependency not ready: {exc}",
        ) from exc


@router.get("/rates", dependencies=[Depends(require_analytics_auth)])
async def vaccination_rates():
@router.get("/rates")
async def vaccination_rates(
    request: Request,
    limit: int = Query(default=MAX_EVENT_LIMIT, description="Maximum events to aggregate"),
@router.get("/rates")
async def vaccination_rates(
    region: Optional[str] = Query(default=None),
    days: Optional[int] = Query(default=None),
):
    """
    Get vaccination counts grouped by vaccine name.

    Fetches VaccinationMinted events from the backend and aggregates
    the count of mints per vaccine type.
    Fetches all VaccinationMinted events from the backend and aggregates
    the count of mints per vaccine type, optionally filtered by region and
    a bounded time window. Groups below the privacy aggregation threshold
    are suppressed.

    Args:
        limit (int): Maximum number of events to aggregate (bounded).

    Returns:
        dict: A dictionary containing:
            - rates (dict): Vaccine name -> count mapping
            - total_mints (int): Total number of vaccination mints
            - suppressed_groups (int): Number of groups hidden by privacy threshold
            - filters (dict): Applied region and time-window filters
            - last_updated (str | None): Most recent event timestamp
            - source_status (str): current | stale | partial | unavailable

    Raises:
        HTTPException: If the backend API is unreachable, the limit is invalid,
            or the caller is rate limited
    """
    _enforce_rate_limit(request)
    limit = _validate_limit(limit)
    events = await _fetch_events("VaccinationMinted", limit=limit)
        HTTPException: If the backend API is unreachable or filters are invalid
    """
    region = _validate_region(region)
    days = _validate_time_window(days)
    events = await _fetch_events("VaccinationMinted")
    filtered, partial = _apply_filters(events, region, days)
    counts: dict[str, int] = defaultdict(int)
    for e in filtered:
        vaccine = e.get("payload", {}).get("vaccine_name") or e.get("payload", {}).get("1")
        if vaccine:
            counts[str(vaccine)] += 1
    visible = {k: v for k, v in counts.items() if v >= MIN_AGGREGATION_COUNT}
    suppressed = len(counts) - len(visible)
    return {
        "rates": visible,
        "total_mints": len(filtered),
        "suppressed_groups": suppressed,
        "min_aggregation_count": MIN_AGGREGATION_COUNT,
        "filters": {"region": region, "days": days},
        **_freshness(filtered, partial),
    }


@router.get("/issuers", dependencies=[Depends(require_analytics_auth)])
async def issuer_activity():
@router.get("/issuers")
async def issuer_activity(
    request: Request,
    limit: int = Query(default=MAX_EVENT_LIMIT, description="Maximum events to aggregate"),
@router.get("/issuers")
async def issuer_activity(
    region: Optional[str] = Query(default=None),
    days: Optional[int] = Query(default=None),
):
    """
    Get issuer activity statistics.

    Fetches VaccinationMinted events and aggregates statistics per issuer,
    including total mints and the most recent ledger where they minted.
    Optionally filtered by region and a bounded time window; issuers below
    the privacy aggregation threshold are suppressed.

    Args:
        limit (int): Maximum number of events to aggregate (bounded).

    Returns:
        dict: A dictionary containing:
            - issuers (list): List of issuer statistics, each containing:
                - issuer (str): Issuer address
                - total_issued (int): Total number of mints by this issuer
                - last_ledger (int): Most recent ledger where this issuer minted
            - suppressed_issuers (int): Number of issuers hidden by privacy threshold
            - filters (dict): Applied region and time-window filters
            - last_updated (str | None): Most recent event timestamp
            - source_status (str): current | stale | partial | unavailable

    Raises:
        HTTPException: If the backend API is unreachable, the limit is invalid,
            or the caller is rate limited
    """
    _enforce_rate_limit(request)
    limit = _validate_limit(limit)
    events = await _fetch_events("VaccinationMinted", limit=limit)
        HTTPException: If the backend API is unreachable or filters are invalid
    """
    region = _validate_region(region)
    days = _validate_time_window(days)
    events = await _fetch_events("VaccinationMinted")
    filtered, partial = _apply_filters(events, region, days)
    stats: dict[str, dict] = {}
    for e in filtered:
        issuer = e.get("payload", {}).get("issuer") or e.get("payload", {}).get("2")
        if not issuer:
            continue
        issuer = str(issuer)
        if issuer not in stats:
            stats[issuer] = {"issuer": issuer, "total_issued": 0, "last_ledger": 0}
        stats[issuer]["total_issued"] += 1
        if e.get("ledger", 0) > stats[issuer]["last_ledger"]:
            stats[issuer]["last_ledger"] = e["ledger"]
    visible = [s for s in stats.values() if s["total_issued"] >= MIN_AGGREGATION_COUNT]
    suppressed = len(stats) - len(visible)
    return {
        "issuers": visible,
        "suppressed_issuers": suppressed,
        "min_aggregation_count": MIN_AGGREGATION_COUNT,
        "filters": {"region": region, "days": days},
        **_freshness(filtered, partial),
    }


@router.get("/anomalies", dependencies=[Depends(require_analytics_auth)])
async def anomaly_detection():
@router.get("/anomalies")
async def anomaly_detection(
    region: Optional[str] = Query(default=None),
    days: Optional[int] = Query(default=None),
):
    """
    Detect anomalous issuer activity and return reviewable alerts.

    Flags issuers whose total mint count exceeds the configured threshold for
    the current environment. Each alert carries a bounded, privacy-safe
    evidence summary and a human review status. Alerts never automatically
    penalize an issuer; a human must dismiss or escalate them.
    Flags issuers whose total mint count exceeds the ANOMALY_THRESHOLD.
    This can help identify suspicious or unusual minting patterns.
    Optionally filtered by region and a bounded time window; issuers below
    the privacy aggregation threshold are suppressed.

    Returns:
        dict: A dictionary containing:
            - flagged_issuers (list): List of issuers exceeding the threshold, each containing:
                - issuer (str): Issuer address
                - total_issued (int): Total number of mints by this issuer
                - evidence (dict): Bounded, privacy-safe evidence summary
                - review_status (str): Human review status
            - alerts (list): The same alerts with review metadata
            - threshold (int): The anomaly threshold value
            - environment (str): The environment used to resolve the threshold
            - filters (dict): Applied region and time-window filters
            - last_updated (str | None): Most recent event timestamp
            - source_status (str): current | stale | partial | unavailable

    Raises:
        HTTPException: If the backend API is unreachable or filters are invalid
    """
    threshold = get_anomaly_threshold()
    events = await _fetch_events("VaccinationMinted")
    events_by_issuer: dict[str, list] = defaultdict(list)
    for e in events:
        issuer = e.get("payload", {}).get("issuer") or e.get("payload", {}).get("2")
        if issuer:
            events_by_issuer[str(issuer)].append(e)

    flagged = []
    alerts = []
    for issuer, issuer_events in events_by_issuer.items():
        count = len(issuer_events)
        if count <= threshold:
            continue
        evidence = _build_evidence_summary(issuer, issuer_events)
        existing = _ALERTS.get(issuer)
        if existing is None:
            now = time.time()
            alert = {
                "issuer": issuer,
                "total_issued": count,
                "evidence": evidence,
                "review_status": REVIEW_STATUS_PENDING,
                "review_history": [],
                "created_at": now,
                "updated_at": now,
            }
            _ALERTS[issuer] = alert
        else:
            alert = existing
            alert["total_issued"] = count
            alert["evidence"] = evidence
            alert["updated_at"] = time.time()
        flagged.append(
            {
                "issuer": issuer,
                "total_issued": count,
                "evidence": evidence,
                "review_status": alert["review_status"],
            }
        )
        alerts.append(alert)

    return {
        "flagged_issuers": flagged,
        "alerts": alerts,
        "threshold": threshold,
        "environment": ANOMALY_ENV,
    }


@router.get("/anomalies/alerts")
async def list_anomaly_alerts(status: Optional[str] = None):
    """
    List anomaly alerts with their human review status.

    Args:
        status (str, optional): Filter alerts by review status.

    Returns:
        dict: A dictionary containing:
            - alerts (list): Alerts with review metadata
            - audit_log (list): Append-only audit log of review actions

    Raises:
        HTTPException: If an invalid status filter is provided
    """
    if status is not None and status not in VALID_REVIEW_STATUSES:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid review status: {status}",
        )
    alerts = list(_ALERTS.values())
    if status is not None:
        alerts = [a for a in alerts if a["review_status"] == status]
    return {"alerts": alerts, "audit_log": list(_REVIEW_AUDIT_LOG)}


@router.post("/anomalies/alerts/{issuer}/dismiss")
async def dismiss_anomaly_alert(issuer: str, request: ReviewActionRequest):
    """
    Dismiss an anomaly alert after human review.

    Dismissal records the actor, timestamp, reason, and prior status in the
    audit log. It does not penalize the issuer in any way.

    Args:
        issuer (str): The issuer address the alert belongs to.
        request (ReviewActionRequest): Reviewer identity and optional reason.

    Returns:
        dict: The updated alert and the recorded audit entry.

    Raises:
        HTTPException: If no alert exists for the issuer.
    """
    alert = _ALERTS.get(issuer)
    if alert is None:
        raise HTTPException(status_code=404, detail="Anomaly alert not found")
    entry = _record_review_action(
        alert, REVIEW_STATUS_DISMISSED, request.actor, request.reason
    )
    return {"alert": alert, "audit_entry": entry}


@router.post("/anomalies/alerts/{issuer}/escalate")
async def escalate_anomaly_alert(issuer: str, request: ReviewActionRequest):
    """
    Escalate an anomaly alert for further human review.

    Escalation records the actor, timestamp, reason, and prior status in the
    audit log. It does not automatically penalize the issuer.

    Args:
        issuer (str): The issuer address the alert belongs to.
        request (ReviewActionRequest): Reviewer identity and optional reason.

    Returns:
        dict: The updated alert and the recorded audit entry.

    Raises:
        HTTPException: If no alert exists for the issuer.
    """
    alert = _ALERTS.get(issuer)
    if alert is None:
        raise HTTPException(status_code=404, detail="Anomaly alert not found")
    entry = _record_review_action(
        alert, REVIEW_STATUS_ESCALATED, request.actor, request.reason
    )
    return {"alert": alert, "audit_entry": entry}
    region = _validate_region(region)
    days = _validate_time_window(days)
    events = await _fetch_events("VaccinationMinted")
    filtered, partial = _apply_filters(events, region, days)
    counts: dict[str, int] = defaultdict(int)
    for e in filtered:
        issuer = e.get("payload", {}).get("issuer") or e.get("payload", {}).get("2")
        if issuer:
            counts[str(issuer)] += 1
    flagged = [
        {"issuer": issuer, "total_issued": count}
        for issuer, count in counts.items()
        if count > ANOMALY_THRESHOLD and count >= MIN_AGGREGATION_COUNT
    ]
    return {
        "flagged_issuers": flagged,
        "threshold": ANOMALY_THRESHOLD,
        "min_aggregation_count": MIN_AGGREGATION_COUNT,
        "filters": {"region": region, "days": days},
        **_freshness(filtered, partial),
    }
