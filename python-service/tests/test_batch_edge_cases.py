"""
Edge case / null value tests for POST /batch/verify.
Closes #345
"""

import asyncio

import pytest
from httpx import AsyncClient, ASGITransport
from main import app


def _make_wallets(count: int) -> list[str]:
    return [f"GADDR{str(i).zfill(51)}" for i in range(count)]


@pytest.mark.asyncio
async def test_batch_verify_empty_wallet_list_returns_error():
    """Empty wallet list is rejected by schema validation (min_length=1)."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post("/batch/verify", json={"wallets": []})
    # Pydantic min_length=1 → FastAPI returns 422 Unprocessable Entity
    assert res.status_code == 422


@pytest.mark.asyncio
async def test_batch_verify_missing_wallets_field():
    """Request body without 'wallets' field is rejected."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post("/batch/verify", json={})
    assert res.status_code == 422


@pytest.mark.asyncio
async def test_batch_verify_null_wallets_field():
    """Request body with null 'wallets' is rejected."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post("/batch/verify", json={"wallets": None})
    assert res.status_code == 422


@pytest.mark.asyncio
async def test_batch_verify_over_limit():
    """More than 100 wallets returns 400."""
    wallets = [f"GADDR{str(i).zfill(51)}" for i in range(101)]
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post("/batch/verify", json={"wallets": wallets})
    assert res.status_code in (400, 422)


@pytest.mark.asyncio
async def test_batch_verify_over_configured_limit_returns_400():
    """Batch size above the configured limit is rejected with 400."""
    from main import MAX_BATCH_SIZE

    wallets = [f"GADDR{str(i).zfill(51)}" for i in range(MAX_BATCH_SIZE + 1)]
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post("/batch/verify", json={"wallets": wallets})
    assert res.status_code == 400
    body = res.json()
    assert "detail" in body


@pytest.mark.asyncio
async def test_batch_verify_concurrency_is_bounded(monkeypatch):
    """Concurrent in-flight verifications never exceed the configured parallelism."""
    import main

    limit = getattr(main, "MAX_CONCURRENCY", 5)
    state = {"current": 0, "peak": 0}

    async def fake_verify(wallet):
        state["current"] += 1
        state["peak"] = max(state["peak"], state["current"])
        try:
            await asyncio.sleep(0.01)
            return {"wallet": wallet, "valid": True}
        finally:
            state["current"] -= 1

    monkeypatch.setattr(main, "verify_wallet", fake_verify, raising=False)

    wallets = [f"GADDR{str(i).zfill(51)}" for i in range(min(limit * 3, 30))]
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post("/batch/verify", json={"wallets": wallets})

    assert res.status_code == 200
    assert state["peak"] <= limit


@pytest.mark.asyncio
async def test_batch_verify_partial_failure_reports_per_item_error(monkeypatch):
    """A failing item yields a per-item error without failing the whole batch."""
    import main

    async def fake_verify(wallet):
        if wallet.endswith("1"):
            raise RuntimeError("boom")
        return {"wallet": wallet, "valid": True}

    monkeypatch.setattr(main, "verify_wallet", fake_verify, raising=False)

    wallets = [
        f"GADDR{str(i).zfill(50)}1" if i % 2 else f"GADDR{str(i).zfill(51)}"
        for i in range(4)
    ]
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post("/batch/verify", json={"wallets": wallets})

    assert res.status_code == 200
    results = res.json().get("results", res.json())
    assert isinstance(results, list)
    assert len(results) == len(wallets)
    errored = [r for r in results if r.get("error")]
    assert errored, "expected at least one per-item error"
    for item in errored:
        assert "boom" not in str(item.get("error", ""))


@pytest.mark.asyncio
async def test_batch_verify_propagates_request_id():
    """Incoming request ID is echoed back on the response."""
    request_id = "test-request-id-12345"
    wallets = [f"GADDR{str(i).zfill(51)}" for i in range(2)]
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post(
            "/batch/verify",
            json={"wallets": wallets},
            headers={"X-Request-ID": request_id},
        )
    assert res.status_code == 200
    assert res.headers.get("X-Request-ID") == request_id


@pytest.mark.asyncio
async def test_batch_verify_generates_request_id_when_absent():
    """A request ID is generated and returned when the client does not supply one."""
    wallets = [f"GADDR{str(i).zfill(51)}" for i in range(2)]
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post("/batch/verify", json={"wallets": wallets})
    assert res.status_code == 200
    generated = res.headers.get("X-Request-ID")
    assert generated
    assert "Traceback" not in generated


@pytest.mark.asyncio
async def test_batch_verify_oversized_payload_is_rejected_safely():
    """A very large batch payload is rejected with a safe error, not a crash."""
    from main import MAX_BATCH_SIZE

    wallets = _make_wallets(MAX_BATCH_SIZE * 10)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post("/batch/verify", json={"wallets": wallets})

    assert res.status_code in (400, 413, 422)
    body = res.text
    assert "Traceback" not in body
    assert "boom" not in body.lower()
    # Error response must not echo the entire oversized input back.
    assert len(body) < 10_000


@pytest.mark.asyncio
async def test_batch_verify_oversized_single_wallet_string_is_rejected():
    """A single absurdly long wallet string is rejected without server error."""
    huge = "G" + "A" * 100_000
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post("/batch/verify", json={"wallets": [huge]})

    assert res.status_code in (400, 413, 422)
    assert "Traceback" not in res.text


@pytest.mark.asyncio
async def test_batch_verify_burst_requests_return_safe_errors(monkeypatch):
    """A burst of concurrent requests either succeeds or fails safely (no 5xx)."""
    import main

    async def fake_verify(wallet):
        await asyncio.sleep(0.005)
        return {"wallet": wallet, "valid": True}

    monkeypatch.setattr(main, "verify_wallet", fake_verify, raising=False)

    wallets = _make_wallets(5)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        responses = await asyncio.gather(
            *[client.post("/batch/verify", json={"wallets": wallets}) for _ in range(25)],
            return_exceptions=True,
        )

    for res in responses:
        assert not isinstance(res, Exception), f"request raised: {res!r}"
        assert res.status_code < 500, f"unexpected server error: {res.status_code}"
        if res.status_code == 429:
            assert "Traceback" not in res.text
            assert res.headers.get("Retry-After") is not None or "detail" in res.json()


@pytest.mark.asyncio
async def test_batch_verify_rate_limit_returns_429_with_retry_after(monkeypatch):
    """When a rate limiter is configured, excess requests get 429 and Retry-After."""
    import main

    limiter = getattr(main, "batch_rate_limiter", None)
    if limiter is None:
        pytest.skip("no batch rate limiter configured")

    async def fake_verify(wallet):
        return {"wallet": wallet, "valid": True}

    monkeypatch.setattr(main, "verify_wallet", fake_verify, raising=False)

    wallets = _make_wallets(2)
    statuses = []
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        for _ in range(200):
            res = await client.post("/batch/verify", json={"wallets": wallets})
            statuses.append(res.status_code)
            if res.status_code == 429:
                assert res.headers.get("Retry-After") is not None
                assert "Traceback" not in res.text
                break

    assert 429 in statuses, "expected the rate limiter to trigger"


@pytest.mark.asyncio
async def test_batch_verify_repeated_expensive_queries_do_not_starve_health(monkeypatch):
    """Sustained batch load must not block lightweight authenticated/critical paths."""
    import main

    async def fake_verify(wallet):
        await asyncio.sleep(0.01)
        return {"wallet": wallet, "valid": True}

    monkeypatch.setattr(main, "verify_wallet", fake_verify, raising=False)

    wallets = _make_wallets(10)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        batch_tasks = [
            asyncio.create_task(client.post("/batch/verify", json={"wallets": wallets}))
            for _ in range(10)
        ]
        await asyncio.sleep(0)
        health = await client.get("/health")
        results = await asyncio.gather(*batch_tasks, return_exceptions=True)

    assert health.status_code == 200
    for res in results:
        assert not isinstance(res, Exception)
        assert res.status_code < 500
