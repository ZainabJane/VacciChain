import asyncio
import os
import httpx
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
from slowapi import Limiter
from slowapi.util import get_remote_address
from schemas import BatchVerifyRequest, BatchVerifyResponse, WalletResult

router = APIRouter(tags=["Batch"])
limiter = Limiter(key_func=get_remote_address)


def _rate_limit_exceeded_handler(request: Request, exc: Exception) -> JSONResponse:
    """Return a safe, non-leaking 429 body for abusive batch traffic."""
    return JSONResponse(
        status_code=429,
        content={"detail": "Rate limit exceeded. Please retry later."},
        headers={"Retry-After": "60"},
    )

BACKEND_URL = os.getenv("BACKEND_URL", "http://backend:4000")


def _env_int(name: str, default: int, minimum: int, maximum: int) -> int:
    """Read a bounded integer from the environment, clamped to documented limits."""
    try:
        value = int(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        value = default
    return max(minimum, min(maximum, value))


# Documented limits: batch size 1..100, concurrency 1..20.
BATCH_MAX_SIZE = _env_int("BATCH_MAX_SIZE", 100, 1, 100)
BATCH_CONCURRENCY = _env_int("BATCH_CONCURRENCY", 5, 1, 20)


# Access policy (see docs/analytics-access-policy.md): this batch route is
# intentionally public, mirroring the public `/verify/:wallet` endpoint. It only
# returns per-wallet vaccination status and never exposes protected analytics
# data, so no service authentication is required here.
@router.post(
    "/verify",
    response_model=BatchVerifyResponse,
    summary="Bulk verify Stellar wallet vaccination status",
    description=(
        "Accepts up to **100** Stellar public-key addresses and returns the vaccination "
        "status for each one by querying the on-chain verification endpoint.\n\n"
        "- Each address must be a valid Stellar public key starting with `G`.\n"
        "- Wallets that cannot be reached are returned with an `error` field instead of "
        "`vaccinated`/`record_count`.\n\n"
        "**Auth:** No authentication required — mirrors the public `/verify/:wallet` endpoint. "
        "This route is intentionally public per the documented access policy and returns no "
        "protected analytics data."
    ),
    responses={
        400: {"description": "Request contains more than 100 wallets"},
        429: {"description": "Rate limit exceeded"},
    },
)
@limiter.limit("30/minute")
@limiter.limit("5/second")
async def batch_verify(request: Request, body: BatchVerifyRequest):
    """
    Verify vaccination status for multiple wallets in a single request.

    Accepts a list of Stellar wallet addresses and returns their vaccination status
    by querying the backend's public verification endpoint for each wallet.

    Args:
        request (BatchVerifyRequest): Request containing a list of wallet addresses

    Returns:
        BatchVerifyResponse: Response containing verification results for each wallet

    Raises:
        HTTPException: 400 if more than 100 wallets are provided
        HTTPException: 500 if the backend API is unreachable

    Note:
        - Maximum 100 wallets per request
        - No authentication required (intentionally public per the access policy;
          only per-wallet verification status is returned, never analytics data)
        - Individual wallet lookup failures do not fail the entire request
    """
    # Enforce size limits before any expensive work (dedupe + fan-out).
    if len(body.wallets) > BATCH_MAX_SIZE:
        raise HTTPException(
            status_code=400,
            detail=f"Maximum {BATCH_MAX_SIZE} wallets per request",
        )

    # Deduplicate while preserving order to avoid redundant backend fan-out.
    unique_wallets = list(dict.fromkeys(body.wallets))

    request_id = getattr(request.state, "request_id", None) or request.headers.get("X-Request-ID")
    headers = {"X-Request-ID": request_id} if request_id else {}

    semaphore = asyncio.Semaphore(BATCH_CONCURRENCY)

    async def verify_one(client: httpx.AsyncClient, wallet: str) -> WalletResult:
        async with semaphore:
            try:
                res = await client.get(
                    f"{BACKEND_URL}/v1/verify/{wallet}",
                    timeout=10,
                    headers=headers,
                )
                if res.status_code >= 400:
                    return WalletResult(
                        wallet=wallet,
                        error=f"Backend returned status {res.status_code}",
                    )
                data = res.json()
                return WalletResult(
                    wallet=wallet,
                    vaccinated=data.get("vaccinated", False),
                    record_count=data.get("record_count", 0),
                )
            except Exception:
                # Never leak internal exception details to callers.
                return WalletResult(wallet=wallet, error="Verification unavailable")

    async with httpx.AsyncClient() as client:
        results: list[WalletResult] = await asyncio.gather(
            *(verify_one(client, wallet) for wallet in unique_wallets)
        )

    return BatchVerifyResponse(results=results, total=len(results))
