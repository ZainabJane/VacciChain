"""APScheduler job that runs anomaly detection and fires alerts."""
import os

import structlog
from apscheduler.schedulers.asyncio import AsyncIOScheduler

from alerting import dispatch_alerts
from routes.analytics import anomaly_detection

logger = structlog.get_logger(service="scheduler")

SCHEDULE_MINUTES = int(os.getenv("ANOMALY_SCHEDULE_MINUTES", "15"))


def _bounded_int_env(name: str, default: int, minimum: int = 1) -> int:
    """Parse an integer env var, falling back to a safe default on bad input."""
    raw = os.getenv(name)
    if raw is None:
        return default
    try:
        value = int(raw)
    except (TypeError, ValueError):
        logger.warning("invalid_env_value", name=name, value=raw, default=default)
        return default
    if value < minimum:
        logger.warning("env_value_below_minimum", name=name, value=value, minimum=minimum)
        return minimum
    return value


SCHEDULE_MINUTES = _bounded_int_env("ANOMALY_SCHEDULE_MINUTES", 15)
# Hard cap on how long a single anomaly check may run before APScheduler
# considers it timed out. Prevents overlapping runs from piling up.
JOB_TIMEOUT_SECONDS = _bounded_int_env("ANOMALY_JOB_TIMEOUT_SECONDS", 300)
# Maximum number of instances of the job allowed to run concurrently.
MAX_INSTANCES = _bounded_int_env("ANOMALY_MAX_INSTANCES", 1)

scheduler = AsyncIOScheduler()


def _summarize_dispatch(result) -> dict:
    """Extract observable counts from a dispatcher result.

    The hardened dispatcher returns a mapping with per-outcome counts. We
    tolerate older/partial return shapes so the scheduler never crashes on
    a dispatcher contract change.
    """
    if not isinstance(result, dict):
        return {"dispatched": 0, "deduplicated": 0, "failed": 0, "skipped": 0}
    return {
        "dispatched": int(result.get("dispatched", 0) or 0),
        "deduplicated": int(result.get("deduplicated", 0) or 0),
        "failed": int(result.get("failed", 0) or 0),
        "skipped": int(result.get("skipped", 0) or 0),
    }


async def _run_anomaly_check() -> None:
    try:
        result = await anomaly_detection()
        flagged = result.get("flagged_issuers", [])
        flagged_count = len(flagged)
        logger.info("anomaly_check_complete", flagged_count=flagged_count)

        if not flagged:
            logger.info(
                "alert_dispatch_skipped",
                reason="no_flagged_issuers",
                flagged_count=0,
            )
            return

        # Pass anomaly context into the hardened dispatcher so it can apply
        # destination validation, payload limits, redaction, and bounded
        # retry/dedup behavior. The scheduler itself performs no retries.
        context = {
            "source": "scheduler",
            "job_id": "anomaly_check",
            "flagged_count": flagged_count,
            "run_timestamp": result.get("timestamp"),
        }
        dispatch_result = await dispatch_alerts(flagged, context=context)
        summary = _summarize_dispatch(dispatch_result)

        log_kwargs = {
            "flagged_count": flagged_count,
            "dispatched_count": summary["dispatched"],
            "deduplicated_count": summary["deduplicated"],
            "failed_count": summary["failed"],
            "skipped_count": summary["skipped"],
        }
        if summary["failed"] > 0:
            logger.warning("alert_dispatch_partial_failure", **log_kwargs)
        else:
            logger.info("alert_dispatch_complete", **log_kwargs)
    except Exception as exc:
        # Never let an alerting failure crash the scheduler job; log and move on.
        logger.error("anomaly_check_failed", error=str(exc), exc_info=True)


def start_scheduler() -> None:
    scheduler.add_job(
        _run_anomaly_check,
        "interval",
        minutes=SCHEDULE_MINUTES,
        id="anomaly_check",
        max_instances=MAX_INSTANCES,
        coalesce=True,
        misfire_grace_time=JOB_TIMEOUT_SECONDS,
    )
    scheduler.start()
    logger.info(
        "scheduler_started",
        interval_minutes=SCHEDULE_MINUTES,
        job_timeout_seconds=JOB_TIMEOUT_SECONDS,
        max_instances=MAX_INSTANCES,
    )


def stop_scheduler() -> None:
    scheduler.shutdown(wait=False)
    logger.info("scheduler_stopped")