import os
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query
import httpx
from auth import require_analytics_auth

router = APIRouter(tags=["Analytics"], dependencies=[Depends(require_analytics_auth)])

BACKEND_URL = os.getenv("BACKEND_URL", "http://backend:4000")
# Anomaly threshold: flag issuers with more than this many mints in the dataset
ANOMALY_THRESHOLD = int(os.getenv("ANOMALY_THRESHOLD", "50"))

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


@router.get("/ready")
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


@router.get("/rates")
async def vaccination_rates(
    region: Optional[str] = Query(default=None),
    days: Optional[int] = Query(default=None),
):
    """
    Get vaccination counts grouped by vaccine name.

    Fetches all VaccinationMinted events from the backend and aggregates
    the count of mints per vaccine type, optionally filtered by region and
    a bounded time window. Groups below the privacy aggregation threshold
    are suppressed.

    Returns:
        dict: A dictionary containing:
            - rates (dict): Vaccine name -> count mapping
            - total_mints (int): Total number of vaccination mints
            - suppressed_groups (int): Number of groups hidden by privacy threshold
            - filters (dict): Applied region and time-window filters
            - last_updated (str | None): Most recent event timestamp
            - source_status (str): current | stale | partial | unavailable

    Raises:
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


@router.get("/issuers")
async def issuer_activity(
    region: Optional[str] = Query(default=None),
    days: Optional[int] = Query(default=None),
):
    """
    Get issuer activity statistics.

    Fetches all VaccinationMinted events and aggregates statistics per issuer,
    including total mints and the most recent ledger where they minted.
    Optionally filtered by region and a bounded time window; issuers below
    the privacy aggregation threshold are suppressed.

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


@router.get("/anomalies")
async def anomaly_detection(
    region: Optional[str] = Query(default=None),
    days: Optional[int] = Query(default=None),
):
    """
    Detect anomalous issuer activity.

    Flags issuers whose total mint count exceeds the ANOMALY_THRESHOLD.
    This can help identify suspicious or unusual minting patterns.
    Optionally filtered by region and a bounded time window; issuers below
    the privacy aggregation threshold are suppressed.

    Returns:
        dict: A dictionary containing:
            - flagged_issuers (list): List of issuers exceeding the threshold, each containing:
                - issuer (str): Issuer address
                - total_issued (int): Total number of mints by this issuer
            - threshold (int): The anomaly threshold value
            - filters (dict): Applied region and time-window filters
            - last_updated (str | None): Most recent event timestamp
            - source_status (str): current | stale | partial | unavailable

    Raises:
        HTTPException: If the backend API is unreachable or filters are invalid
    """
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
