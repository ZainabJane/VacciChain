import pytest
import asyncio
import os
import time
from unittest.mock import patch, AsyncMock, MagicMock
from httpx import AsyncClient, ASGITransport
from main import app


# ============================================================================
# Analytics Access Policy
# ============================================================================
# Analytics routes (/analytics/rates, /analytics/issuers, /analytics/anomalies)
# are protected. Callers must present either:
#   * a valid service API key via the X-API-Key header, or
#   * a valid JWT (Authorization: Bearer <token>) whose role is "issuer".
# Missing or invalid credentials -> 401 Unauthorized.
# Valid credentials without the issuer role -> 403 Forbidden.
# ============================================================================

TEST_API_KEY = "test-analytics-api-key"
TEST_JWT_SECRET = "test-jwt-signing-secret"


def _make_jwt(role: str, exp_offset: int = 3600, secret: str = TEST_JWT_SECRET) -> str:
    """Build a signed HS256 JWT for tests using the shared secret."""
    import jwt

    payload = {
        "sub": "test-user",
        "role": role,
        "exp": int(time.time()) + exp_offset,
    }
    return jwt.encode(payload, secret, algorithm="HS256")


@pytest.fixture
def analytics_auth_env(monkeypatch):
    """Configure analytics auth settings for the duration of a test."""
    monkeypatch.setenv("ANALYTICS_API_KEY", TEST_API_KEY)
    monkeypatch.setenv("JWT_SECRET", TEST_JWT_SECRET)
    # Reload settings so the auth dependency picks up the test values.
    import importlib
    import config
    importlib.reload(config)
    import routes.analytics as analytics_module
    importlib.reload(analytics_module)
    yield


@pytest.fixture
def mock_fetch_events():
    """Patch _fetch_events so analytics tests don't hit a real backend."""
    with patch("routes.analytics._fetch_events", new_callable=AsyncMock) as m:
        yield m


@pytest.fixture
def mock_backend_client():
    """Mock httpx.AsyncClient for batch verify tests."""
    with patch("routes.batch.httpx.AsyncClient") as m:
        yield m


@pytest.mark.asyncio
async def test_health():
    """Test health check endpoint."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"


# ============================================================================
# Analytics Endpoint Tests
# ============================================================================

@pytest.mark.asyncio
async def test_analytics_rates(mock_fetch_events, analytics_auth_env):
    """Test vaccination rates endpoint with multiple vaccines."""
    mock_fetch_events.return_value = [
        {"payload": {"vaccine_name": "COVID-19"}, "ledger": 100},
        {"payload": {"vaccine_name": "COVID-19"}, "ledger": 101},
        {"payload": {"vaccine_name": "Flu"}, "ledger": 102},
        {"payload": {"vaccine_name": "Measles"}, "ledger": 103},
    ]
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/analytics/rates", headers={"X-API-Key": TEST_API_KEY})
    
    assert res.status_code == 200
    body = res.json()
    assert body["total_mints"] == 4
    assert body["rates"]["COVID-19"] == 2
    assert body["rates"]["Flu"] == 1
    assert body["rates"]["Measles"] == 1


@pytest.mark.asyncio
async def test_analytics_rates_empty(mock_fetch_events, analytics_auth_env):
    """Test vaccination rates with no events."""
    mock_fetch_events.return_value = []
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/analytics/rates", headers={"X-API-Key": TEST_API_KEY})
    
    assert res.status_code == 200
    body = res.json()
    assert body["total_mints"] == 0
    assert body["rates"] == {}


@pytest.mark.asyncio
async def test_analytics_rates_missing_vaccine_name(mock_fetch_events, analytics_auth_env):
    """Test vaccination rates handles missing vaccine_name gracefully."""
    mock_fetch_events.return_value = [
        {"payload": {"vaccine_name": "COVID-19"}, "ledger": 100},
        {"payload": {}, "ledger": 101},  # Missing vaccine_name
        {"payload": {"1": "Flu"}, "ledger": 102},  # Alternative format
    ]
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/analytics/rates", headers={"X-API-Key": TEST_API_KEY})
    
    assert res.status_code == 200
    body = res.json()
    assert body["total_mints"] == 3
    assert "COVID-19" in body["rates"]


@pytest.mark.asyncio
async def test_analytics_issuers(mock_fetch_events, analytics_auth_env):
    """Test issuer activity endpoint."""
    mock_fetch_events.return_value = [
        {"payload": {"issuer": "GISSUER1"}, "ledger": 100},
        {"payload": {"issuer": "GISSUER1"}, "ledger": 101},
        {"payload": {"issuer": "GISSUER2"}, "ledger": 102},
        {"payload": {"issuer": "GISSUER2"}, "ledger": 105},
    ]
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/analytics/issuers", headers={"X-API-Key": TEST_API_KEY})
    
    assert res.status_code == 200
    body = res.json()
    assert len(body["issuers"]) == 2
    
    # Find issuers in response
    issuer1 = next((i for i in body["issuers"] if i["issuer"] == "GISSUER1"), None)
    issuer2 = next((i for i in body["issuers"] if i["issuer"] == "GISSUER2"), None)
    
    assert issuer1 is not None
    assert issuer1["total_issued"] == 2
    assert issuer1["last_ledger"] == 101
    
    assert issuer2 is not None
    assert issuer2["total_issued"] == 2
    assert issuer2["last_ledger"] == 105


@pytest.mark.asyncio
async def test_analytics_issuers_empty(mock_fetch_events, analytics_auth_env):
    """Test issuer activity with no events."""
    mock_fetch_events.return_value = []
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/analytics/issuers", headers={"X-API-Key": TEST_API_KEY})
    
    assert res.status_code == 200
    body = res.json()
    assert body["issuers"] == []


@pytest.mark.asyncio
async def test_analytics_issuers_missing_issuer(mock_fetch_events, analytics_auth_env):
    """Test issuer activity handles missing issuer field."""
    mock_fetch_events.return_value = [
        {"payload": {"issuer": "GISSUER1"}, "ledger": 100},
        {"payload": {}, "ledger": 101},  # Missing issuer
        {"payload": {"2": "GISSUER2"}, "ledger": 102},  # Alternative format
    ]
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/analytics/issuers", headers={"X-API-Key": TEST_API_KEY})
    
    assert res.status_code == 200
    body = res.json()
    assert len(body["issuers"]) >= 1


@pytest.mark.asyncio
async def test_analytics_anomalies(mock_fetch_events, analytics_auth_env):
    """Test anomaly detection endpoint."""
    # Create events with one issuer exceeding threshold (default 50)
    events = []
    for i in range(60):
        events.append({"payload": {"issuer": "GMALICIOUS"}, "ledger": 100 + i})
    for i in range(10):
        events.append({"payload": {"issuer": "GNORMAL"}, "ledger": 200 + i})
    
    mock_fetch_events.return_value = events
    
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/analytics/anomalies", headers={"X-API-Key": TEST_API_KEY})
    
    assert res.status_code == 200
    body = res.json()
    assert body["threshold"] == 50
    
    # GMALICIOUS should be flagged
    flagged_issuers = [f["issuer"] for f in body["flagged_issuers"]]
    assert "GMALICIOUS" in flagged_issuers
    assert "GNORMAL" not in flagged_issuers


@pytest.mark.asyncio
async def test_analytics_anomalies_no_flagged(mock_fetch_events, analytics_auth_env):
    """Test anomaly detection with no anomalies."""
    mock_fetch_events.return_value = [
        {"payload": {"issuer": "GISSUER1"}, "ledger": 100},
        {"payload": {"issuer": "GISSUER2"}, "ledger": 101},
    ]
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/analytics/anomalies", headers={"X-API-Key": TEST_API_KEY})
    
    assert res.status_code == 200
    body = res.json()
    assert body["flagged_issuers"] == []


# ============================================================================
# Analytics Authentication & Authorization Tests
# =====================================================================
ANALYTICS_ROUTES = [
    "/analytics/rates",
    "/analytics/issuers",
    "/analytics/anomalies",
]


@pytest.mark.asyncio
@pytest.mark.parametrize("route", ANALYTICS_ROUTES)
async def test_analytics_missing_credentials_returns_401(route, mock_fetch_events, analytics_auth_env):
    """Analytics routes reject requests with no credentials."""
    mock_fetch_events.return_value = []
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get(route)

    assert res.status_code == 401


@pytest.mark.asyncio
@pytest.mark.parametrize("route", ANALYTICS_ROUTES)
async def test_analytics_invalid_api_key_returns_401(route, mock_fetch_events, analytics_auth_env):
    """Analytics routes reject an incorrect API key."""
    mock_fetch_events.return_value = []
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get(route, headers={"X-API-Key": "wrong-api-key"})

    assert res.status_code == 401


@pytest.mark.asyncio
@pytest.mark.parametrize("route", ANALYTICS_ROUTES)
async def test_analytics_invalid_jwt_returns_401(route, mock_fetch_events, analytics_auth_env):
    """Analytics routes reject a malformed or wrongly signed JWT."""
    mock_fetch_events.return_value = []
    bad_token = _make_jwt("issuer", secret="not-the-right-secret")
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get(route, headers={"Authorization": f"Bearer {bad_token}"})

    assert res.status_code == 401


@pytest.mark.asyncio
@pytest.mark.parametrize("route", ANALYTICS_ROUTES)
async def test_analytics_expired_jwt_returns_401(route, mock_fetch_events, analytics_auth_env):
    """Analytics routes reject an expired JWT."""
    mock_fetch_events.return_value = []
    expired_token = _make_jwt("issuer", exp_offset=-60)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get(route, headers={"Authorization": f"Bearer {expired_token}"})

    assert res.status_code == 401


@pytest.mark.asyncio
@pytest.mark.parametrize("route", ANALYTICS_ROUTES)
async def test_analytics_non_issuer_jwt_returns_403(route, mock_fetch_events, analytics_auth_env):
    """A valid JWT without the issuer role is forbidden."""
    mock_fetch_events.return_value = []
    token = _make_jwt("viewer")
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get(route, headers={"Authorization": f"Bearer {token}"})

    assert res.status_code == 403


@pytest.mark.asyncio
@pytest.mark.parametrize("route", ANALYTICS_ROUTES)
async def test_analytics_valid_api_key_returns_200(route, mock_fetch_events, analytics_auth_env):
    """A valid service API key grants access to analytics routes."""
    mock_fetch_events.return_value = []
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get(route, headers={"X-API-Key": TEST_API_KEY})

    assert res.status_code == 200


@pytest.mark.asyncio
@pytest.mark.parametrize("route", ANALYTICS_ROUTES)
async def test_analytics_valid_issuer_jwt_returns_200(route, mock_fetch_events, analytics_auth_env):
    """A valid issuer JWT grants access to analytics routes."""
    mock_fetch_events.return_value = []
    token = _make_jwt("issuer")
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get(route, headers={"Authorization": f"Bearer {token}"})

    assert res.status_code == 200


@pytest.mark.asyncio
async def test_analytics_unauthorized_cannot_retrieve_data(mock_fetch_events, analytics_auth_env):
    """Unauthorized callers must not receive protected analytics payloads."""
    mock_fetch_events.return_value = [
        {"payload": {"vaccine_name": "COVID-19", "issuer": "GISSUER1"}, "ledger": 100},
=======
# Analytics Filter Tests (region + time window)
# ============================================================================

@pytest.mark.asyncio
async def test_analytics_rates_region_filter(mock_fetch_events):
    """Region filter restricts aggregates to the requested region."""
    mock_fetch_events.return_value = [
        {"payload": {"vaccine_name": "COVID-19", "region": "north"}, "ledger": 100},
        {"payload": {"vaccine_name": "COVID-19", "region": "north"}, "ledger": 101},
        {"payload": {"vaccine_name": "COVID-19", "region": "north"}, "ledger": 102},
        {"payload": {"vaccine_name": "Flu", "region": "south"}, "ledger": 103},
        {"payload": {"vaccine_name": "Flu", "region": "south"}, "ledger": 104},
        {"payload": {"vaccine_name": "Flu", "region": "south"}, "ledger": 105},
    ]
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/analytics/rates", params={"region": "north"})

    assert res.status_code == 200
    body = res.json()
    assert body["total_mints"] == 3
    assert body["rates"].get("COVID-19") == 3
    assert "Flu" not in body["rates"]


@pytest.mark.asyncio
async def test_analytics_rates_time_window_filter(mock_fetch_events):
    """Time-window filter restricts aggregates to the requested ledger range."""
    mock_fetch_events.return_value = [
        {"payload": {"vaccine_name": "COVID-19"}, "ledger": 100},
        {"payload": {"vaccine_name": "COVID-19"}, "ledger": 150},
        {"payload": {"vaccine_name": "COVID-19"}, "ledger": 200},
        {"payload": {"vaccine_name": "COVID-19"}, "ledger": 250},
    ]
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get(
            "/analytics/rates",
            params={"from_ledger": 120, "to_ledger": 220},
        )

    assert res.status_code == 200
    body = res.json()
    assert body["total_mints"] == 2


@pytest.mark.asyncio
async def test_analytics_filters_reject_inverted_window(mock_fetch_events):
    """from_ledger greater than to_ledger is rejected."""
    mock_fetch_events.return_value = []
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get(
            "/analytics/rates",
            params={"from_ledger": 500, "to_ledger": 100},
        )

    assert res.status_code in (400, 422)


@pytest.mark.asyncio
async def test_analytics_filters_reject_out_of_range_ledger(mock_fetch_events):
    """Negative or absurdly large ledger bounds are rejected."""
    mock_fetch_events.return_value = []
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res_negative = await client.get("/analytics/rates", params={"from_ledger": -1})
        res_huge = await client.get("/analytics/rates", params={"to_ledger": 10**12})

    assert res_negative.status_code in (400, 422)
    assert res_huge.status_code in (400, 422)


@pytest.mark.asyncio
async def test_analytics_filters_reject_invalid_region(mock_fetch_events):
    """Region values outside the allowed set are rejected."""
    mock_fetch_events.return_value = []
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/analytics/rates", params={"region": "not-a-real-region"})

    assert res.status_code in (400, 422)


@pytest.mark.asyncio
async def test_analytics_issuers_region_filter(mock_fetch_events):
    """Issuer activity respects the region filter."""
    mock_fetch_events.return_value = [
        {"payload": {"issuer": "GISSUER1", "region": "north"}, "ledger": 100},
        {"payload": {"issuer": "GISSUER1", "region": "north"}, "ledger": 101},
        {"payload": {"issuer": "GISSUER1", "region": "north"}, "ledger": 102},
        {"payload": {"issuer": "GISSUER2", "region": "south"}, "ledger": 103},
        {"payload": {"issuer": "GISSUER2", "region": "south"}, "ledger": 104},
        {"payload": {"issuer": "GISSUER2", "region": "south"}, "ledger": 105},
    ]
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/analytics/issuers", params={"region": "north"})

    assert res.status_code == 200
    body = res.json()
    issuers = {i["issuer"] for i in body["issuers"]}
    assert "GISSUER1" in issuers
    assert "GISSUER2" not in issuers


# ============================================================================
# Privacy Aggregation Threshold Tests
# ============================================================================

@pytest.mark.asyncio
async def test_analytics_rates_suppresses_small_groups(mock_fetch_events):
    """Groups below the privacy threshold are suppressed, not disclosed."""
    mock_fetch_events.return_value = [
        {"payload": {"vaccine_name": "COVID-19"}, "ledger": 100},
        {"payload": {"vaccine_name": "COVID-19"}, "ledger": 101},
        {"payload": {"vaccine_name": "COVID-19"}, "ledger": 102},
        {"payload": {"vaccine_name": "COVID-19"}, "ledger": 103},
        {"payload": {"vaccine_name": "COVID-19"}, "ledger": 104},
        {"payload": {"vaccine_name": "Rare"}, "ledger": 105},
    ]
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/analytics/rates")

    assert res.status_code == 401
    body = res.json()
    assert "rates" not in body
    assert "total_mints" not in body
    mock_fetch_events.assert_not_called()
    assert res.status_code == 200
    body = res.json()
    assert body["rates"].get("COVID-19") == 5
    # Small group must not be disclosed with an exact count
    assert "Rare" not in body["rates"]
    assert body.get("suppressed_groups", 0) >= 1


@pytest.mark.asyncio
async def test_analytics_issuers_suppresses_small_groups(mock_fetch_events):
    """Issuer activity suppresses issuers below the privacy threshold."""
    mock_fetch_events.return_value = [
        {"payload": {"issuer": "GBIG"}, "ledger": 100},
        {"payload": {"issuer": "GBIG"}, "ledger": 101},
        {"payload": {"issuer": "GBIG"}, "ledger": 102},
        {"payload": {"issuer": "GBIG"}, "ledger": 103},
        {"payload": {"issuer": "GBIG"}, "ledger": 104},
        {"payload": {"issuer": "GTINY"}, "ledger": 105},
    ]
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/analytics/issuers")

    assert res.status_code == 200
    body = res.json()
    issuers = {i["issuer"] for i in body["issuers"]}
    assert "GBIG" in issuers
    assert "GTINY" not in issuers


# ============================================================================
# Freshness / Provenance Tests
# ============================================================================

@pytest.mark.asyncio
async def test_analytics_rates_includes_freshness_metadata(mock_fetch_events):
    """Rates response exposes safe freshness and provenance fields."""
    mock_fetch_events.return_value = [
        {"payload": {"vaccine_name": "COVID-19"}, "ledger": 100},
        {"payload": {"vaccine_name": "COVID-19"}, "ledger": 101},
        {"payload": {"vaccine_name": "COVID-19"}, "ledger": 102},
        {"payload": {"vaccine_name": "COVID-19"}, "ledger": 103},
        {"payload": {"vaccine_name": "COVID-19"}, "ledger": 104},
    ]
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/analytics/rates")

    assert res.status_code == 200
    body = res.json()
    assert "last_updated" in body
    assert "source_status" in body
    assert body["source_status"] in ("ok", "stale", "partial", "unavailable")


@pytest.mark.asyncio
async def test_analytics_issuers_includes_freshness_metadata(mock_fetch_events):
    """Issuer response exposes safe freshness and provenance fields."""
    mock_fetch_events.return_value = [
        {"payload": {"issuer": "GISSUER1"}, "ledger": 100},
        {"payload": {"issuer": "GISSUER1"}, "ledger": 101},
        {"payload": {"issuer": "GISSUER1"}, "ledger": 102},
        {"payload": {"issuer": "GISSUER1"}, "ledger": 103},
        {"payload": {"issuer": "GISSUER1"}, "ledger": 104},
    ]
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/analytics/issuers")

    assert res.status_code == 200
    body = res.json()
    assert "last_updated" in body
    assert "source_status" in body
    assert body["source_status"] in ("ok", "stale", "partial", "unavailable")


@pytest.mark.asyncio
async def test_analytics_marks_unavailable_when_backend_fails(mock_fetch_events):
    """When the backend fetch fails, metrics are marked unavailable rather than implied fresh."""
    mock_fetch_events.side_effect = Exception("backend down")
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/analytics/rates")

    assert res.status_code in (200, 503)
    if res.status_code == 200:
        body = res.json()
        assert body.get("source_status") == "unavailable"


# ============================================================================
# Batch Verify Endpoint Tests
# ============================================================================

@pytest.mark.asyncio
async def test_batch_verify_limit():
    """Test batch verify rejects more than 100 wallets."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post("/batch/verify", json={"wallets": ["G" + "A" * 55] * 101})
    # FastAPI returns 422 for validation errors
    assert res.status_code in [400, 422]
    assert "100" in str(res.json())


@pytest.mark.asyncio
async def test_batch_verify_valid_wallets(mock_backend_client):
    """Test batch verify with valid wallet addresses."""
    mock_response = MagicMock()
    mock_response.json.return_value = {"vaccinated": True, "record_count": 2}
    mock_response.status_code = 200
    
    mock_client = AsyncMock()
    mock_client.get = AsyncMock(return_value=mock_response)
    mock_client.__aenter__ = AsyncMock(return_value=mock_client)
    mock_client.__aexit__ = AsyncMock(return_value=None)
    
    mock_backend_client.return_value = mock_client
    
    wallets = ["GBUQWP3BOUZX34ULNQG23RQ6F4YUSXHTBYICQJ2JTLU5VTDA7LUYXJQ"] * 3
    
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post("/batch/verify", json={"wallets": wallets})
    
    assert res.status_code == 200
    body = res.json()
    assert body["total"] == 3
    assert len(body["results"]) == 3


@pytest.mark.asyncio
async def test_batch_verify_mixed_results(mock_backend_client):
    """Test batch verify with mixed valid and invalid results."""
    # Mock successful response
    success_response = MagicMock()
    success_response.json.return_value = {"vaccinated": True, "record_count": 1}
    
    # Mock failed response
    error_response = MagicMock()
    error_response.json.side_effect = Exception("Connection error")
    
    mock_client = AsyncMock()
    mock_client.get = AsyncMock(side_effect=[success_response, error_response, success_response])
    mock_client.__aenter__ = AsyncMock(return_value=mock_client)
    mock_client.__aexit__ = AsyncMock(return_value=None)
    
    mock_backend_client.return_value = mock_client
    
    wallets = [
        "GBUQWP3BOUZX34ULNQG23RQ6F4YUSXHTBYICQJ2JTLU5VTDA7LUYXJQ",
        "GBUQWP3BOUZX34ULNQG23RQ6F4YUSXHTBYICQJ2JTLU5VTDA7LUYXJR",
        "GBUQWP3BOUZX34ULNQG23RQ6F4YUSXHTBYICQJ2JTLU5VTDA7LUYXJS",
    ]
    
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post("/batch/verify", json={"wallets": wallets})
    
    assert res.status_code == 200
    body = res.json()
    assert body["total"] == 3
    
    # Check for mix of successful and failed results
    results = body["results"]
    has_success = any("vaccinated" in r for r in results)
    has_error = any("error" in r for r in results)
    
    assert has_success or has_error


@pytest.mark.asyncio
async def test_batch_verify_empty_list():
    """Test batch verify with empty wallet list."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post("/batch/verify", json={"wallets": []})
    
    # Empty list may be rejected by validation or accepted
    if res.status_code == 200:
        body = res.json()
        assert body["total"] == 0
        assert body["results"] == []
    else:
        # Validation error is also acceptable
        assert res.status_code == 422


@pytest.mark.asyncio
async def test_batch_verify_single_wallet(mock_backend_client):
    """Test batch verify with single wallet."""
    mock_response = MagicMock()
    mock_response.json.return_value = {"vaccinated": False, "record_count": 0}
    
    mock_client = AsyncMock()
    mock_client.get = AsyncMock(return_value=mock_response)
    mock_client.__aenter__ = AsyncMock(return_value=mock_client)
    mock_client.__aexit__ = AsyncMock(return_value=None)
    
    mock_backend_client.return_value = mock_client
    
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post("/batch/verify", json={
            "wallets": ["GBUQWP3BOUZX34ULNQG23RQ6F4YUSXHTBYICQJ2JTLU5VTDA7LUYXJQ"]
        })
    
    assert res.status_code == 200
    body = res.json()
    assert body["total"] == 1
    assert len(body["results"]) == 1


# ============================================================================
# Integration Tests
# ============================================================================

@pytest.mark.asyncio
async def test_batch_verify_request_validation():
    """Test batch verify validates request format."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # Missing wallets field
        res = await client.post("/batch/verify", json={})
        assert res.status_code == 422  # Validation error
        
        # Invalid wallets format
        res = await client.post("/batch/verify", json={"wallets": "not-a-list"})
        assert res.status_code == 422


# ============================================================================
# Abuse / Resource-Exhaustion Tests (Backlog #201)
# ============================================================================

VALID_WALLET = "GBUQWP3BOUZX34ULNQG23RQ6F4YUSXHTBYICQJ2JTLU5VTDA7LUYXJQ"


def _assert_safe_error(res, allowed_statuses):
    """Limits must return a safe, non-leaky error response."""
    assert res.status_code in allowed_statuses, (
        f"expected one of {allowed_statuses}, got {res.status_code}: {res.text[:200]}"
    )
    # No internal details leaked in the error body
    body = res.text.lower()
    for leak in ("traceback", "stack trace", "sqlalchemy", "internal server error"):
        assert leak not in body


@pytest.mark.asyncio
async def test_connection_burst_does_not_starve_health():
    """A burst of concurrent requests must not take down critical operations."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        burst = await asyncio.gather(
            *[client.get("/health") for _ in range(50)],
            return_exceptions=True,
        )
    # Every request either succeeded or was rejected with a safe limit error
    for res in burst:
        if isinstance(res, Exception):
            continue
        assert res.status_code in (200, 429, 503)

    # Critical operation still available after the burst
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"


@pytest.mark.asyncio
async def test_oversized_payload_rejected_safely():
    """Oversized request bodies must be rejected with a safe error."""
    huge = "A" * (2 * 1024 * 1024)  # 2 MiB payload
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post("/batch/verify", json={"wallets": [huge]})
    _assert_safe_error(res, (400, 413, 422))


@pytest.mark.asyncio
async def test_oversized_batch_input_rejected():
    """Batch inputs far above the documented limit must be rejected safely."""
    wallets = [VALID_WALLET] * 5000
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post("/batch/verify", json={"wallets": wallets})
    _assert_safe_error(res, (400, 413, 422))


@pytest.mark.asyncio
async def test_batch_verify_limit_does_not_starve_health(mock_backend_client):
    """Rejected batch abuse must not block authenticated critical operations."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        abuse = await client.post("/batch/verify", json={"wallets": [VALID_WALLET] * 101})
        _assert_safe_error(abuse, (400, 413, 422))

        health = await client.get("/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"


@pytest.mark.asyncio
async def test_expensive_analytics_query_pattern(mock_fetch_events):
    """Large analytics datasets must be handled without unbounded work."""
    # Simulate a very large event stream with many distinct issuers
    mock_fetch_events.return_value = [
        {"payload": {"issuer": f"GISSUER{i % 500}", "vaccine_name": f"V{i % 50}"}, "ledger": i}
        for i in range(20000)
    ]
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/analytics/anomalies")
    # Either processed safely or rejected with a safe limit error
    _assert_safe_error(res, (200, 400, 413, 429, 503))
    if res.status_code == 200:
        body = res.json()
        assert "flagged_issuers" in body


@pytest.mark.asyncio
async def test_analytics_abuse_does_not_starve_health(mock_fetch_events):
    """Repeated expensive analytics calls must not starve critical operations."""
    mock_fetch_events.return_value = [
        {"payload": {"issuer": f"GISSUER{i % 100}"}, "ledger": i} for i in range(5000)
    ]
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        results = await asyncio.gather(
            *[client.get("/analytics/anomalies") for _ in range(10)],
            return_exceptions=True,
        )
        for res in results:
            if isinstance(res, Exception):
                continue
            _assert_safe_error(res, (200, 400, 413, 429, 503))

        health = await client.get("/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"

