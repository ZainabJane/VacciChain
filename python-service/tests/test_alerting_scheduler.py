import pytest
from unittest.mock import AsyncMock, MagicMock, patch


# ============================================================================
# alerting.dispatch_alerts
# ============================================================================

@pytest.mark.asyncio
async def test_dispatch_alerts_no_url_skips(monkeypatch):
    """No webhook URL → no HTTP call made."""
    monkeypatch.setenv("ALERT_WEBHOOK_URL", "")
    import importlib, alerting
    importlib.reload(alerting)

    with patch("alerting.httpx.AsyncClient") as mock_client:
        await alerting.dispatch_alerts([{"issuer": "GTEST", "total_issued": 60}])
    mock_client.assert_not_called()


@pytest.mark.asyncio
async def test_dispatch_alerts_empty_list_skips(monkeypatch):
    """Empty flagged list → no HTTP call made."""
    monkeypatch.setenv("ALERT_WEBHOOK_URL", "https://hooks.example.com/slack")
    import importlib, alerting
    importlib.reload(alerting)

    with patch("alerting.httpx.AsyncClient") as mock_client:
        await alerting.dispatch_alerts([])
    mock_client.assert_not_called()


@pytest.mark.asyncio
async def test_dispatch_alerts_slack_payload(monkeypatch):
    """Slack webhook sends correct payload shape."""
    monkeypatch.setenv("ALERT_WEBHOOK_URL", "https://hooks.example.com/slack")
    monkeypatch.setenv("ALERT_WEBHOOK_TYPE", "slack")
    import importlib, alerting
    importlib.reload(alerting)

    mock_response = MagicMock()
    mock_response.raise_for_status = MagicMock()
    mock_post = AsyncMock(return_value=mock_response)
    mock_client = AsyncMock()
    mock_client.post = mock_post
    mock_client.__aenter__ = AsyncMock(return_value=mock_client)
    mock_client.__aexit__ = AsyncMock(return_value=None)

    with patch("alerting.httpx.AsyncClient", return_value=mock_client):
        await alerting.dispatch_alerts([{"issuer": "GMALICIOUS", "total_issued": 75}])

    mock_post.assert_called_once()
    _, kwargs = mock_post.call_args
    payload = kwargs["json"]
    assert "text" in payload
    assert "GMALICIOUS" in payload["text"]
    assert "75" in payload["text"]


@pytest.mark.asyncio
async def test_dispatch_alerts_pagerduty_payload(monkeypatch):
    """PagerDuty webhook sends correct payload shape."""
    monkeypatch.setenv("ALERT_WEBHOOK_URL", "https://events.pagerduty.com/v2/enqueue")
    monkeypatch.setenv("ALERT_WEBHOOK_TYPE", "pagerduty")
    monkeypatch.setenv("PAGERDUTY_ROUTING_KEY", "test-routing-key")
    import importlib, alerting
    importlib.reload(alerting)

    mock_response = MagicMock()
    mock_response.raise_for_status = MagicMock()
    mock_post = AsyncMock(return_value=mock_response)
    mock_client = AsyncMock()
    mock_client.post = mock_post
    mock_client.__aenter__ = AsyncMock(return_value=mock_client)
    mock_client.__aexit__ = AsyncMock(return_value=None)

    with patch("alerting.httpx.AsyncClient", return_value=mock_client):
        await alerting.dispatch_alerts([{"issuer": "GMALICIOUS", "total_issued": 75}])

    _, kwargs = mock_post.call_args
    payload = kwargs["json"]
    assert payload["routing_key"] == "test-routing-key"
    assert payload["event_action"] == "trigger"
    assert payload["payload"]["custom_details"]["issuer"] == "GMALICIOUS"
    assert payload["payload"]["custom_details"]["record_count"] == 75


@pytest.mark.asyncio
async def test_dispatch_alerts_email_payload(monkeypatch):
    """Email webhook sends correct payload shape."""
    monkeypatch.setenv("ALERT_WEBHOOK_URL", "https://api.example.com/email")
    monkeypatch.setenv("ALERT_WEBHOOK_TYPE", "email")
    monkeypatch.setenv("ALERT_EMAIL_TO", "admin@example.com")
    import importlib, alerting
    importlib.reload(alerting)

    mock_response = MagicMock()
    mock_response.raise_for_status = MagicMock()
    mock_post = AsyncMock(return_value=mock_response)
    mock_client = AsyncMock()
    mock_client.post = mock_post
    mock_client.__aenter__ = AsyncMock(return_value=mock_client)
    mock_client.__aexit__ = AsyncMock(return_value=None)

    with patch("alerting.httpx.AsyncClient", return_value=mock_client):
        await alerting.dispatch_alerts([{"issuer": "GMALICIOUS", "total_issued": 75}])

    _, kwargs = mock_post.call_args
    payload = kwargs["json"]
    assert payload["to"] == "admin@example.com"
    assert "GMALICIOUS" in payload["body"]


@pytest.mark.asyncio
async def test_dispatch_alerts_http_error_continues(monkeypatch):
    """HTTP failure on one alert does not raise; logs and continues."""
    monkeypatch.setenv("ALERT_WEBHOOK_URL", "https://hooks.example.com/slack")
    monkeypatch.setenv("ALERT_WEBHOOK_TYPE", "slack")
    import importlib, alerting
    importlib.reload(alerting)

    mock_post = AsyncMock(side_effect=Exception("connection refused"))
    mock_client = AsyncMock()
    mock_client.post = mock_post
    mock_client.__aenter__ = AsyncMock(return_value=mock_client)
    mock_client.__aexit__ = AsyncMock(return_value=None)

    with patch("alerting.httpx.AsyncClient", return_value=mock_client):
        # Should not raise
        await alerting.dispatch_alerts([
            {"issuer": "GISSUER1", "total_issued": 60},
            {"issuer": "GISSUER2", "total_issued": 80},
        ])

    assert mock_post.call_count == 2


# ============================================================================
# #195 — outbound webhook hardening
# ============================================================================

def _reload_alerting(monkeypatch, **env):
    """Reload alerting with a clean, hardened environment."""
    defaults = {
        "ALERT_WEBHOOK_URL": "https://hooks.example.com/slack",
        "ALERT_WEBHOOK_TYPE": "slack",
        "ALERT_WEBHOOK_TIMEOUT": "5",
        "ALERT_WEBHOOK_MAX_RETRIES": "2",
        "ALERT_WEBHOOK_BACKOFF_BASE": "0.01",
        "ALERT_WEBHOOK_MAX_PAYLOAD_BYTES": "4096",
        "ALERT_WEBHOOK_ALLOWED_HOSTS": "hooks.example.com,events.pagerduty.com,api.example.com",
        "ALERT_DEDUP_WINDOW_SECONDS": "0",
    }
    defaults.update(env)
    for key, value in defaults.items():
        monkeypatch.setenv(key, value)
    import importlib, alerting
    importlib.reload(alerting)
    return alerting


def _mock_client(post_side_effect=None, post_return=None):
    mock_response = MagicMock()
    mock_response.status_code = 200
    mock_response.raise_for_status = MagicMock()
    mock_post = AsyncMock(return_value=post_return or mock_response)
    if post_side_effect is not None:
        mock_post = AsyncMock(side_effect=post_side_effect)
    mock_client = AsyncMock()
    mock_client.post = mock_post
    mock_client.__aenter__ = AsyncMock(return_value=mock_client)
    mock_client.__aexit__ = AsyncMock(return_value=None)
    return mock_client, mock_post


@pytest.mark.asyncio
async def test_webhook_client_uses_strict_timeout(monkeypatch):
    """httpx.AsyncClient is constructed with a strict, bounded timeout."""
    alerting = _reload_alerting(monkeypatch, ALERT_WEBHOOK_TIMEOUT="5")
    mock_client, _ = _mock_client()

    with patch("alerting.httpx.AsyncClient", return_value=mock_client) as mock_cls:
        await alerting.dispatch_alerts([{"issuer": "GTEST", "total_issued": 60}])

    mock_cls.assert_called_once()
    _, kwargs = mock_cls.call_args
    timeout = kwargs.get("timeout")
    assert timeout is not None
    if isinstance(timeout, (int, float)):
        assert 0 < timeout <= 30
    else:
        assert 0 < timeout.connect <= 30
        assert 0 < timeout.read <= 30


@pytest.mark.asyncio
async def test_webhook_timeout_is_clamped(monkeypatch):
    """Absurdly large timeout values are clamped to a safe ceiling."""
    alerting = _reload_alerting(monkeypatch, ALERT_WEBHOOK_TIMEOUT="9999")
    mock_client, _ = _mock_client()

    with patch("alerting.httpx.AsyncClient", return_value=mock_client) as mock_cls:
        await alerting.dispatch_alerts([{"issuer": "GTEST", "total_issued": 60}])

    _, kwargs = mock_cls.call_args
    timeout = kwargs.get("timeout")
    value = timeout if isinstance(timeout, (int, float)) else timeout.read
    assert value <= 30


@pytest.mark.asyncio
async def test_oversized_payload_rejected(monkeypatch):
    """Payloads exceeding the configured byte limit are not sent."""
    alerting = _reload_alerting(monkeypatch, ALERT_WEBHOOK_MAX_PAYLOAD_BYTES="64")
    mock_client, mock_post = _mock_client()

    with patch("alerting.httpx.AsyncClient", return_value=mock_client):
        await alerting.dispatch_alerts([
            {"issuer": "G" + "X" * 500, "total_issued": 60},
        ])

    mock_post.assert_not_called()


@pytest.mark.asyncio
async def test_oversized_payload_is_truncated_or_rejected(monkeypatch):
    """Large flagged lists never produce an unbounded request body."""
    alerting = _reload_alerting(monkeypatch, ALERT_WEBHOOK_MAX_PAYLOAD_BYTES="2048")
    mock_client, mock_post = _mock_client()

    flagged = [{"issuer": f"GISSUER{i}", "total_issued": 60} for i in range(500)]
    with patch("alerting.httpx.AsyncClient", return_value=mock_client):
        await alerting.dispatch_alerts(flagged)

    for call in mock_post.call_args_list:
        _, kwargs = call
        body = kwargs.get("json")
        if body is not None:
            import json
            assert len(json.dumps(body).encode("utf-8")) <= 2048


@pytest.mark.asyncio
async def test_non_https_destination_rejected(monkeypatch):
    """Plain http:// webhook destinations are refused."""
    alerting = _reload_alerting(monkeypatch, ALERT_WEBHOOK_URL="http://hooks.example.com/slack")
    mock_client, mock_post = _mock_client()

    with patch("alerting.httpx.AsyncClient", return_value=mock_client):
        await alerting.dispatch_alerts([{"issuer": "GTEST", "total_issued": 60}])

    mock_post.assert_not_called()


@pytest.mark.asyncio
async def test_private_ip_destination_rejected(monkeypatch):
    """Destinations resolving to private/loopback addresses are refused."""
    alerting = _reload_alerting(monkeypatch, ALERT_WEBHOOK_URL="https://127.0.0.1/slack")
    mock_client, mock_post = _mock_client()

    with patch("alerting.httpx.AsyncClient", return_value=mock_client):
        await alerting.dispatch_alerts([{"issuer": "GTEST", "total_issued": 60}])

    mock_post.assert_not_called()


@pytest.mark.asyncio
async def test_non_allowlisted_host_rejected(monkeypatch):
    """Hosts outside the allowlist are refused."""
    alerting = _reload_alerting(
        monkeypatch,
        ALERT_WEBHOOK_URL="https://evil.example.org/slack",
        ALERT_WEBHOOK_ALLOWED_HOSTS="hooks.example.com",
    )
    mock_client, mock_post = _mock_client()

    with patch("alerting.httpx.AsyncClient", return_value=mock_client):
        await alerting.dispatch_alerts([{"issuer": "GTEST", "total_issued": 60}])

    mock_post.assert_not_called()


@pytest.mark.asyncio
async def test_routing_key_redacted_from_logs(monkeypatch, caplog):
    """PagerDuty routing key never appears in log output."""
    secret = "test-routing-key"
    alerting = _reload_alerting(
        monkeypatch,
        ALERT_WEBHOOK_URL="https://events.pagerduty.com/v2/enqueue",
        ALERT_WEBHOOK_TYPE="pagerduty",
        PAGERDUTY_ROUTING_KEY=secret,
    )
    mock_client, _ = _mock_client()

    with caplog.at_level("DEBUG"):
        with patch("alerting.httpx.AsyncClient", return_value=mock_client):
            await alerting.dispatch_alerts([{"issuer": "GTEST", "total_issued": 60}])

    assert secret not in caplog.text


@pytest.mark.asyncio
async def test_secret_redacted_from_error_logs(monkeypatch, caplog):
    """Secrets are redacted even when delivery fails and the error is logged."""
    secret = "test-routing-key"
    alerting = _reload_alerting(
        monkeypatch,
        ALERT_WEBHOOK_URL="https://events.pagerduty.com/v2/enqueue",
        ALERT_WEBHOOK_TYPE="pagerduty",
        PAGERDUTY_ROUTING_KEY=secret,
        ALERT_WEBHOOK_MAX_RETRIES="0",
    )
    mock_client, _ = _mock_client(post_side_effect=Exception(f"boom {secret}"))

    with caplog.at_level("DEBUG"):
        with patch("alerting.httpx.AsyncClient", return_value=mock_client):
            await alerting.dispatch_alerts([{"issuer": "GTEST", "total_issued": 60}])

    assert secret not in caplog.text


@pytest.mark.asyncio
async def test_retryable_error_is_retried_with_backoff(monkeypatch):
    """5xx/connection errors are retried up to the configured bound."""
    alerting = _reload_alerting(
        monkeypatch,
        ALERT_WEBHOOK_MAX_RETRIES="2",
        ALERT_WEBHOOK_BACKOFF_BASE="0.01",
    )
    mock_client, mock_post = _mock_client(post_side_effect=Exception("connection reset"))

    with patch("alerting.httpx.AsyncClient", return_value=mock_client):
        await alerting.dispatch_alerts([{"issuer": "GTEST", "total_issued": 60}])

    # 1 initial attempt + 2 retries
    assert mock_post.call_count == 3


@pytest.mark.asyncio
async def test_retry_attempts_are_bounded(monkeypatch):
    """Retry count never exceeds ALERT_WEBHOOK_MAX_RETRIES."""
    alerting = _reload_alerting(
        monkeypatch,
        ALERT_WEBHOOK_MAX_RETRIES="1",
        ALERT_WEBHOOK_BACKOFF_BASE="0.01",
    )
    mock_client, mock_post = _mock_client(post_side_effect=Exception("timeout"))

    with patch("alerting.httpx.AsyncClient", return_value=mock_client):
        await alerting.dispatch_alerts([{"issuer": "GTEST", "total_issued": 60}])

    assert mock_post.call_count == 2


@pytest.mark.asyncio
async def test_4xx_error_is_not_retried(monkeypatch):
    """Client errors (4xx) are permanent and must not be retried."""
    alerting = _reload_alerting(
        monkeypatch,
        ALERT_WEBHOOK_MAX_RETRIES="3",
        ALERT_WEBHOOK_BACKOFF_BASE="0.01",
    )
    import httpx

    request = httpx.Request("POST", "https://hooks.example.com/slack")
    response = httpx.Response(400, request=request)
    error = httpx.HTTPStatusError("bad request", request=request, response=response)

    mock_client, mock_post = _mock_client(post_side_effect=error)

    with patch("alerting.httpx.AsyncClient", return_value=mock_client):
        await alerting.dispatch_alerts([{"issuer": "GTEST", "total_issued": 60}])

    assert mock_post.call_count == 1


@pytest.mark.asyncio
async def test_duplicate_alert_suppressed_within_window(monkeypatch):
    """Identical alerts inside the dedup window are sent only once."""
    alerting = _reload_alerting(monkeypatch, ALERT_DEDUP_WINDOW_SECONDS="300")
    mock_client, mock_post = _mock_client()

    alert = {"issuer": "GDUP", "total_issued": 60}
    with patch("alerting.httpx.AsyncClient", return_value=mock_client):
        await alerting.dispatch_alerts([alert])
        await alerting.dispatch_alerts([alert])

    assert mock_post.call_count == 1


@pytest.mark.asyncio
async def test_duplicate_suppression_is_observable(monkeypatch, caplog):
    """Suppressed duplicates are logged for observability."""
    alerting = _reload_alerting(monkeypatch, ALERT_DEDUP_WINDOW_SECONDS="300")
    mock_client, _ = _mock_client()

    alert = {"issuer": "GDUP", "total_issued": 60}
    with caplog.at_level("DEBUG"):
        with patch("alerting.httpx.AsyncClient", return_value=mock_client):
            await alerting.dispatch_alerts([alert])
            await alerting.dispatch_alerts([alert])

    assert "duplicate" in caplog.text.lower()


@pytest.mark.asyncio
async def test_failure_and_retry_are_observable(monkeypatch, caplog):
    """Delivery failures and retries are logged."""
    alerting = _reload_alerting(
        monkeypatch,
        ALERT_WEBHOOK_MAX_RETRIES="1",
        ALERT_WEBHOOK_BACKOFF_BASE="0.01",
    )
    mock_client, _ = _mock_client(post_side_effect=Exception("connection refused"))

    with caplog.at_level("DEBUG"):
        with patch("alerting.httpx.AsyncClient", return_value=mock_client):
            await alerting.dispatch_alerts([{"issuer": "GTEST", "total_issued": 60}])

    text = caplog.text.lower()
    assert "retry" in text or "failed" in text or "error" in text


# ============================================================================
# scheduler._run_anomaly_check
# ============================================================================

@pytest.mark.asyncio
async def test_run_anomaly_check_dispatches_flagged():
    """_run_anomaly_check calls dispatch_alerts with flagged issuers."""
    flagged = [{"issuer": "GMALICIOUS", "total_issued": 99}]

    with patch("scheduler.anomaly_detection", new=AsyncMock(return_value={"flagged_issuers": flagged})), \
         patch("scheduler.dispatch_alerts", new=AsyncMock()) as mock_dispatch:
        from scheduler import _run_anomaly_check
        await _run_anomaly_check()

    mock_dispatch.assert_called_once_with(flagged)


@pytest.mark.asyncio
async def test_run_anomaly_check_no_flagged():
    """_run_anomaly_check calls dispatch_alerts with empty list when none flagged."""
    with patch("scheduler.anomaly_detection", new=AsyncMock(return_value={"flagged_issuers": []})), \
         patch("scheduler.dispatch_alerts", new=AsyncMock()) as mock_dispatch:
        from scheduler import _run_anomaly_check
        await _run_anomaly_check()

    mock_dispatch.assert_called_once_with([])


@pytest.mark.asyncio
async def test_run_anomaly_check_handles_exception():
    """_run_anomaly_check swallows exceptions from anomaly_detection."""
    with patch("scheduler.anomaly_detection", new=AsyncMock(side_effect=Exception("backend down"))), \
         patch("scheduler.dispatch_alerts", new=AsyncMock()) as mock_dispatch:
        from scheduler import _run_anomaly_check
        await _run_anomaly_check()  # must not raise

    mock_dispatch.assert_not_called()
