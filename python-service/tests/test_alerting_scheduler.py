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


# ============================================================================
# monitoring config validation (routing, ownership, runbooks)
# ============================================================================

import logging
import os
import re
from pathlib import Path

import yaml


REPO_ROOT = Path(__file__).resolve().parents[2]
MONITORING_DIR = REPO_ROOT / "monitoring"


def _load_yaml_with_env(path: Path, env: dict) -> dict:
    """Load a YAML file, substituting ${VAR} placeholders from env."""
    raw = path.read_text()
    for key, value in env.items():
        raw = raw.replace("${" + key + "}", value)
    return yaml.safe_load(raw)


def _placeholder_env() -> dict:
    return {
        "SLACK_WEBHOOK_URL": "https://hooks.slack.example.com/services/T000/B000/XXXX",
        "PAGERDUTY_ROUTING_KEY": "pd-placeholder-routing-key",
        "ALERT_EMAIL": "oncall@example.com",
        "SMTP_HOST": "smtp.example.com",
        "SMTP_PORT": "587",
        "SMTP_USER": "alerts@example.com",
        "SMTP_PASSWORD": "smtp-placeholder-password",
    }


def test_alertmanager_critical_receiver_has_all_channels():
    """Critical receiver must include Slack, PagerDuty, and email configs."""
    config = _load_yaml_with_env(MONITORING_DIR / "alertmanager.yml", _placeholder_env())

    receivers = {r["name"]: r for r in config.get("receivers", [])}
    assert "critical" in receivers, "alertmanager.yml must define a 'critical' receiver"

    critical = receivers["critical"]
    config_types = {c.get("type") for c in critical.get("slack_configs", [])}
    assert "slack" in config_types, "critical receiver must include a Slack config"

    assert critical.get("pagerduty_configs"), "critical receiver must include PagerDuty configs"
    assert critical.get("email_configs"), "critical receiver must include email configs"


def test_alertmanager_critical_routes_resolve_to_critical_receiver():
    """Critical and Backup.* routes must resolve to the 'critical' receiver."""
    config = _load_yaml_with_env(MONITORING_DIR / "alertmanager.yml", _placeholder_env())

    routes = config.get("route", {}).get("routes", [])
    matched = {}
    for route in routes:
        matchers = route.get("matchers", [])
        for matcher in matchers:
            if "severity" in matcher and "critical" in matcher:
                matched["severity=critical"] = route.get("receiver")
            if "Backup" in matcher:
                matched["Backup.*"] = route.get("receiver")

    assert matched.get("severity=critical") == "critical", \
        "severity=critical route must resolve to the 'critical' receiver"
    assert matched.get("Backup.*") == "critical", \
        "Backup.* route must resolve to the 'critical' receiver"


def test_critical_alerts_have_owner_runbook_and_escalation():
    """Every critical alert must declare owner, runbook_url, and escalation path."""
    alerts = yaml.safe_load((MONITORING_DIR / "alerts.yml").read_text())
    groups = alerts.get("groups", [])

    critical_alerts = []
    for group in groups:
        for rule in group.get("rules", []):
            labels = rule.get("labels", {})
            if labels.get("severity") == "critical":
                critical_alerts.append(rule)

    assert critical_alerts, "alerts.yml must define at least one critical alert"

    for rule in critical_alerts:
        alert_name = rule.get("alert", "<unnamed>")
        labels = rule.get("labels", {})
        annotations = rule.get("annotations", {})

        assert labels.get("owner"), f"{alert_name}: critical alert missing 'owner' label"
        assert annotations.get("runbook_url"), f"{alert_name}: critical alert missing 'runbook_url' annotation"
        assert labels.get("escalation") or annotations.get("escalation"), \
            f"{alert_name}: critical alert missing escalation path"


def test_critical_alert_runbooks_exist():
    """Each runbook_url referenced by a critical alert must point to an existing file."""
    alerts = yaml.safe_load((MONITORING_DIR / "alerts.yml").read_text())
    groups = alerts.get("groups", [])

    checked = 0
    for group in groups:
        for rule in group.get("rules", []):
            labels = rule.get("labels", {})
            if labels.get("severity") != "critical":
                continue
            runbook_url = rule.get("annotations", {}).get("runbook_url")
            if not runbook_url:
                continue
            checked += 1
            # Resolve repo-relative path from the runbook URL
            rel = re.sub(r"^https?://[^/]+/", "", runbook_url)
            candidate = REPO_ROOT / rel
            assert candidate.exists(), \
                f"{rule.get('alert')}: runbook file not found at {candidate}"

    assert checked > 0, "expected at least one critical alert with a runbook_url"


# ============================================================================
# secret masking in alerting payloads and logs
# ============================================================================

@pytest.mark.asyncio
async def test_dispatch_alerts_masks_secrets_in_payload_and_logs(monkeypatch, caplog):
    """Rendered payloads and log records must not expose webhook URLs, routing keys, or SMTP passwords."""
    slack_url = "https://hooks.slack.example.com/services/SECRET-SLACK-TOKEN"
    routing_key = "SECRET-PD-ROUTING-KEY"
    smtp_password = "SECRET-SMTP-PASSWORD"

    monkeypatch.setenv("ALERT_WEBHOOK_URL", slack_url)
    monkeypatch.setenv("ALERT_WEBHOOK_TYPE", "slack")
    monkeypatch.setenv("PAGERDUTY_ROUTING_KEY", routing_key)
    monkeypatch.setenv("SMTP_PASSWORD", smtp_password)
    import importlib, alerting
    importlib.reload(alerting)

    mock_response = MagicMock()
    mock_response.raise_for_status = MagicMock()
    mock_post = AsyncMock(return_value=mock_response)
    mock_client = AsyncMock()
    mock_client.post = mock_post
    mock_client.__aenter__ = AsyncMock(return_value=mock_client)
    mock_client.__aexit__ = AsyncMock(return_value=None)

    with caplog.at_level(logging.DEBUG, logger="alerting"):
        with patch("alerting.httpx.AsyncClient", return_value=mock_client):
            await alerting.dispatch_alerts([{"issuer": "GMALICIOUS", "total_issued": 75}])

    # Payload must not contain raw secrets
    _, kwargs = mock_post.call_args
    payload_str = str(kwargs.get("json", ""))
    assert slack_url not in payload_str
    assert routing_key not in payload_str
    assert smtp_password not in payload_str

    # Log records must not contain raw secrets
    log_text = "\n".join(rec.getMessage() for rec in caplog.records)
    assert slack_url not in log_text
    assert routing_key not in log_text
    assert smtp_password not in log_text
