from unittest.mock import patch

from zepp_export.client import ZeppClient


def test_stress_request_uses_configured_timezone(monkeypatch):
    monkeypatch.setenv("ZEPP_TIMEZONE", "Europe/Berlin")
    client = ZeppClient(token="token", user_id="user-id")

    with patch.object(client, "_request", return_value={"items": []}) as request:
        assert client.get_stress("2026-12-14", "2026-12-14") == []

    assert request.call_args.kwargs["headers"]["timezone"] == "Europe/Berlin"
