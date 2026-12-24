"""APScheduler job that runs anomaly detection and fires alerts."""
import os

import structlog
from apscheduler.schedulers.asyncio import AsyncIOScheduler

from alerting import dispatch_alerts
from routes.analytics import anomaly_detection

logger = structlog.get_logger(service="scheduler")

SCHEDULE_MINUTES = int(os.getenv("ANOMALY_SCHEDULE_MINUTES", "15"))


def _env_threshold(name: str, default: float) -> float:
    """Read a configurable anomaly threshold from the environment."""
    raw = os.getenv(name)
    if raw is None:
        return default
    try:
        return float(raw)
    except ValueError:
        logger.warning("invalid_threshold_config", name=name, value=raw, default=default)
        return default


# Thresholds are configurable per environment; alerts are advisory only and
# never automatically penalize an issuer until a human completes review.
ANOMALY_THRESHOLD = _env_threshold("ANOMALY_THRESHOLD", 3.0)
EVIDENCE_SUMMARY_MAX_CHARS = int(os.getenv("ANOMALY_EVIDENCE_MAX_CHARS", "500"))

scheduler = AsyncIOScheduler()


def _bounded_evidence_summary(flagged_issuer: dict) -> str:
    """Build a bounded, privacy-safe evidence summary for a flagged issuer.

    Only aggregate metrics are included; no raw identifiers or payloads.
    """
    parts = []
    for key in ("issuer_id", "metric", "score", "threshold", "window", "sample_count"):
        value = flagged_issuer.get(key)
        if value is not None:
            parts.append(f"{key}={value}")
    summary = "; ".join(parts) if parts else "no_evidence_available"
    if len(summary) > EVIDENCE_SUMMARY_MAX_CHARS:
        summary = summary[: EVIDENCE_SUMMARY_MAX_CHARS - 3] + "..."
    return summary


def _build_alert(flagged_issuer: dict) -> dict:
    """Wrap a flagged issuer in a reviewable alert payload."""
    return {
        "issuer_id": flagged_issuer.get("issuer_id"),
        "score": flagged_issuer.get("score"),
        "threshold": ANOMALY_THRESHOLD,
        "evidence_summary": _bounded_evidence_summary(flagged_issuer),
        "review_status": "pending_review",
        "auto_penalize": False,
    }


async def _run_anomaly_check() -> None:
    try:
        result = await anomaly_detection(threshold=ANOMALY_THRESHOLD)
        flagged = result.get("flagged_issuers", [])
        alerts = [_build_alert(issuer) for issuer in flagged]
        logger.info(
            "anomaly_check_complete",
            flagged_count=len(flagged),
            alert_count=len(alerts),
            threshold=ANOMALY_THRESHOLD,
            review_status="pending_review",
            auto_penalize=False,
        )
        await dispatch_alerts(alerts)
    except Exception as exc:
        logger.error("anomaly_check_failed", error=str(exc))


def start_scheduler() -> None:
    scheduler.add_job(_run_anomaly_check, "interval", minutes=SCHEDULE_MINUTES, id="anomaly_check")
    scheduler.start()
    logger.info(
        "scheduler_started",
        interval_minutes=SCHEDULE_MINUTES,
        threshold=ANOMALY_THRESHOLD,
    )


def stop_scheduler() -> None:
    scheduler.shutdown(wait=False)
    logger.info("scheduler_stopped")