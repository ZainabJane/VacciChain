import json
import os
import re
import uuid
from contextlib import asynccontextmanager
from contextvars import ContextVar

import httpx
import structlog
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address
from starlette.middleware.base import BaseHTTPMiddleware

from routes.analytics import router as analytics_router
from routes.batch import router as batch_router
from routes.review import router as review_router
from scheduler import start_scheduler, stop_scheduler
from schemas import HealthResponse
from services.anomaly_review import get_review_config, init_review_audit

REQUEST_ID_HEADER = "X-Request-ID"
# Accept only safe, bounded identifiers from clients; anything else is replaced.
_REQUEST_ID_PATTERN = re.compile(r"^[A-Za-z0-9._:-]{1,128}$")

# Abuse-resistance bounds. These protect unauthenticated paths from
# resource-exhaustion (oversized bodies, huge batches, expensive queries).
MAX_REQUEST_BODY_BYTES = int(os.getenv("MAX_REQUEST_BODY_BYTES", str(256 * 1024)))
MAX_QUERY_STRING_BYTES = int(os.getenv("MAX_QUERY_STRING_BYTES", "2048"))
MAX_QUERY_PARAMS = int(os.getenv("MAX_QUERY_PARAMS", "32"))
MAX_QUERY_VALUE_LENGTH = int(os.getenv("MAX_QUERY_VALUE_LENGTH", "256"))
MAX_BATCH_ITEMS = int(os.getenv("MAX_BATCH_ITEMS", "100"))
MAX_BATCH_BODY_BYTES = int(os.getenv("MAX_BATCH_BODY_BYTES", str(128 * 1024)))
# Paths that must never be starved by abuse traffic (health/readiness probes).
_EXEMPT_RATE_LIMIT_PATHS = frozenset({"/health", "/ready"})
# Routes that are subject to the global default rate limit.
_RATE_LIMITED_PREFIXES = ("/analytics", "/batch")
DEFAULT_RATE_LIMIT = os.getenv("DEFAULT_RATE_LIMIT", "60/minute")
BATCH_RATE_LIMIT = os.getenv("BATCH_RATE_LIMIT", "10/minute")
ANALYTICS_RATE_LIMIT = os.getenv("ANALYTICS_RATE_LIMIT", "30/minute")

request_id_ctx: ContextVar[str] = ContextVar("request_id", default="-")


def get_request_id() -> str:
    """Return the current request's correlation ID (for downstream calls)."""
    return request_id_ctx.get()


def _bind_request_id(logger, method_name, event_dict):
    event_dict.setdefault("request_id", request_id_ctx.get())
    return event_dict


def _resolve_request_id(raw: str | None) -> str:
    if raw and _REQUEST_ID_PATTERN.match(raw):
        return raw
    return uuid.uuid4().hex


structlog.configure(
    processors=[
        structlog.stdlib.add_log_level,
        _bind_request_id,
        structlog.processors.TimeStamper(fmt="iso"),
        structlog.processors.JSONRenderer(),
    ],
    wrapper_class=structlog.make_filtering_bound_logger(
        getattr(__import__("logging"), os.getenv("LOG_LEVEL", "INFO"))
    ),
)

logger = structlog.get_logger(service="python-service")


@asynccontextmanager
async def lifespan(app: FastAPI):
    review_config = get_review_config()
    init_review_audit(review_config)
    logger.info(
        "anomaly_review_initialized",
        environment=review_config.environment,
        thresholds=review_config.thresholds.as_dict(),
    )
    start_scheduler()
    yield
    stop_scheduler()


app = FastAPI(title="VacciChain Analytics", version="1.0.0", lifespan=lifespan)

limiter = Limiter(key_func=get_remote_address, default_limits=[DEFAULT_RATE_LIMIT])
app.state.limiter = limiter


def _rate_limit_exceeded(request: Request, exc: RateLimitExceeded) -> JSONResponse:
    """Return a safe, non-leaky 429 response for rate-limited requests."""
    logger.warning(
        "rate_limit_exceeded",
        path=request.url.path,
        method=request.method,
        detail=str(exc.detail),
    )
    response = JSONResponse(
        status_code=429,
        content={"detail": "Too many requests. Please retry later."},
    )
    response = request.app.state.limiter._inject_headers(
        response, request.state.view_rate_limit
    )
    return response


app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded)


class AbuseGuardMiddleware(BaseHTTPMiddleware):
    """Reject oversized payloads and abusive query strings before routing."""

    async def dispatch(self, request: Request, call_next):
        # Bound the query string (cheap, unauthenticated surface).
        raw_query = request.url.query or ""
        if len(raw_query.encode("utf-8")) > MAX_QUERY_STRING_BYTES:
            return JSONResponse(
                status_code=413,
                content={"detail": "Query string too large."},
            )
        if len(request.query_params) > MAX_QUERY_PARAMS:
            return JSONResponse(
                status_code=413,
                content={"detail": "Too many query parameters."},
            )
        for value in request.query_params.values():
            if len(value) > MAX_QUERY_VALUE_LENGTH:
                return JSONResponse(
                    status_code=413,
                    content={"detail": "Query parameter value too long."},
                )

        # Bound the request body using declared length and actual bytes.
        content_length = request.headers.get("content-length")
        if content_length is not None:
            try:
                declared = int(content_length)
            except ValueError:
                return JSONResponse(
                    status_code=400,
                    content={"detail": "Invalid Content-Length header."},
                )
            if declared > MAX_REQUEST_BODY_BYTES:
                return JSONResponse(
                    status_code=413,
                    content={"detail": "Request body too large."},
                )

        body = await request.body()
        if len(body) > MAX_REQUEST_BODY_BYTES:
            return JSONResponse(
                status_code=413,
                content={"detail": "Request body too large."},
            )

        # Bound batch inputs to prevent expensive unauthenticated work.
        if request.url.path.startswith("/batch") and body:
            try:
                payload = json.loads(body)
            except (ValueError, UnicodeDecodeError):
                payload = None
            if isinstance(payload, dict):
                items = payload.get("items")
                if isinstance(items, list) and len(items) > MAX_BATCH_ITEMS:
                    return JSONResponse(
                        status_code=413,
                        content={"detail": "Batch input too large."},
                    )
            if len(body) > MAX_BATCH_BODY_BYTES:
                return JSONResponse(
                    status_code=413,
                    content={"detail": "Batch payload too large."},
                )

        # Re-attach the body so downstream handlers can read it again.
        async def _receive():
            return {"type": "http.request", "body": body, "more_body": False}

        request._receive = _receive  # type: ignore[attr-defined]
        return await call_next(request)


app.add_middleware(AbuseGuardMiddleware)

app.include_router(analytics_router, prefix="/analytics")
app.include_router(review_router, prefix="/analytics/review")
app.include_router(batch_router, prefix="/batch")


@app.middleware("http")
async def log_requests(request: Request, call_next):
    request_id = _resolve_request_id(request.headers.get(REQUEST_ID_HEADER))
    request.state.request_id = request_id
    token = request_id_ctx.set(request_id)
    try:
        # Apply a global default rate limit to abuse-prone prefixes so that
        # unauthenticated bursts cannot starve critical operations.
        path = request.url.path
        if path not in _EXEMPT_RATE_LIMIT_PATHS and path.startswith(
            _RATE_LIMITED_PREFIXES
        ):
            limit = (
                BATCH_RATE_LIMIT
                if path.startswith("/batch")
                else ANALYTICS_RATE_LIMIT
            )
            limiter.limit(limit)(lambda: None)()
        response = await call_next(request)
        logger.info(
            "request",
            method=request.method,
            path=request.url.path,
            status=response.status_code,
            request_id=request_id,
        )
        response.headers[REQUEST_ID_HEADER] = request_id
        return response
    finally:
        request_id_ctx.reset(token)


@app.get("/health")
def health():
    return HealthResponse(status="ok")


@app.get("/ready")
async def ready():
    backend_url = os.getenv("BACKEND_URL", "http://backend:3000")
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            response = await client.get(f"{backend_url}/health")
        if response.status_code != 200:
            logger.warning("readiness_failed", dependency="backend", status=response.status_code)
            return JSONResponse(
                status_code=503,
                content={"status": "not_ready", "dependency": "backend"},
            )
    except httpx.HTTPError as exc:
        logger.warning("readiness_failed", dependency="backend", error=str(exc))
        return JSONResponse(
            status_code=503,
            content={"status": "not_ready", "dependency": "backend"},
        )
    return {"status": "ready"}
