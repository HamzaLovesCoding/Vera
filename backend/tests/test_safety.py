import httpx
import pytest
import respx

from app.config import get_settings
from app.services import sms

CONTACT = {"name": "Jordan (sister)", "phone_e164": "+12025550134",
           "preset_message": "This is Maya. I'm having a hard time and could use a call."}


@pytest.fixture
def with_contact(patient):
    assert patient.put("/api/v1/safety/contact", json=CONTACT).status_code == 200
    return patient


@pytest.fixture
def no_network_for_sms(monkeypatch):
    """Fail loudly if anything tries to send an SMS or open an HTTP connection."""
    calls = []

    def boom(*args, **kwargs):
        calls.append(args)
        raise AssertionError("send_sms must not be called")

    monkeypatch.setattr(sms, "send_sms", boom)
    monkeypatch.setattr("app.routers.safety.send_sms", boom)
    with respx.mock(assert_all_called=False) as router:
        route = router.route().mock(side_effect=AssertionError("no HTTP request may be made"))
        yield calls, route


def test_contact_crud(patient):
    assert patient.get("/api/v1/safety/contact").status_code == 404
    assert patient.put("/api/v1/safety/contact", json=CONTACT).json() == CONTACT
    assert patient.get("/api/v1/safety/contact").json() == CONTACT
    updated = {**CONTACT, "preset_message": "Please call me when you can."}
    assert patient.put("/api/v1/safety/contact", json=updated).status_code == 200
    assert patient.get("/api/v1/safety/contact").json() == updated


def test_contact_validation(patient, clinician):
    assert patient.put("/api/v1/safety/contact", json={**CONTACT, "phone_e164": "202-555-0134"}).status_code == 422
    assert patient.put("/api/v1/safety/contact", json={**CONTACT, "preset_message": ""}).status_code == 422
    assert clinician.get("/api/v1/safety/contact").status_code == 403


def test_text_contact_needs_a_contact(patient, no_network_for_sms):
    assert patient.post("/api/v1/safety/text-contact", json={}).status_code == 404


def test_dry_run_is_the_default_and_makes_no_network_call(with_contact, no_network_for_sms):
    calls, route = no_network_for_sms
    assert get_settings().safety_dry_run is True
    r = with_contact.post("/api/v1/safety/text-contact", json={"lat": 37.7749295, "lon": -122.4194155, "accuracy_m": 12.4})
    assert r.status_code == 200
    body = r.json()
    assert body["mode"] == "dry_run"
    assert body["message_preview"].startswith(CONTACT["preset_message"])
    assert "https://maps.google.com/?q=37.77493,-122.41942" in body["message_preview"]
    assert "within about 12 m" in body["message_preview"]
    assert body["to_masked"] == "+1••••••0134"
    assert calls == [] and not route.called


def test_dry_run_without_location(with_contact, no_network_for_sms):
    body = with_contact.post("/api/v1/safety/text-contact", json={"lat": None, "lon": None}).json()
    assert body["message_preview"] == CONTACT["preset_message"]


def test_not_configured_when_dry_run_is_off_but_twilio_is_missing(with_contact, no_network_for_sms, monkeypatch):
    calls, route = no_network_for_sms
    monkeypatch.setattr(get_settings(), "safety_dry_run", False)
    monkeypatch.setattr(get_settings(), "twilio_account_sid", "AC123")  # only one of three set
    body = with_contact.post("/api/v1/safety/text-contact", json={}).json()
    assert body["mode"] == "not_configured"
    assert calls == [] and not route.called


def test_dry_run_wins_even_when_twilio_is_configured(with_contact, no_network_for_sms, monkeypatch):
    calls, route = no_network_for_sms
    s = get_settings()
    monkeypatch.setattr(s, "twilio_account_sid", "ACtest")
    monkeypatch.setattr(s, "twilio_auth_token", "secret")
    monkeypatch.setattr(s, "twilio_from_number", "+12025550100")
    assert with_contact.post("/api/v1/safety/text-contact", json={}).json()["mode"] == "dry_run"
    assert calls == [] and not route.called


@pytest.fixture
def live_twilio(monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "safety_dry_run", False)
    monkeypatch.setattr(s, "twilio_account_sid", "ACtest")
    monkeypatch.setattr(s, "twilio_auth_token", "secret-token")
    monkeypatch.setattr(s, "twilio_from_number", "+12025550100")


def test_sent_only_when_fully_configured_uses_twilio_rest(with_contact, live_twilio):
    with respx.mock(assert_all_called=True) as router:
        route = router.post("https://api.twilio.com/2010-04-01/Accounts/ACtest/Messages.json").mock(
            return_value=httpx.Response(201, json={"sid": "SM123"}))
        r = with_contact.post("/api/v1/safety/text-contact", json={"lat": 1.5, "lon": 2.25})
    assert r.status_code == 200 and r.json()["mode"] == "sent"
    sent = route.calls.last.request
    form = dict(httpx.QueryParams(sent.content.decode()))
    assert form["To"] == CONTACT["phone_e164"] and form["From"] == "+12025550100"
    assert form["Body"].startswith(CONTACT["preset_message"]) and "1.50000,2.25000" in form["Body"]
    assert sent.headers["Authorization"].startswith("Basic ")


def test_twilio_failure_is_a_calm_502(with_contact, live_twilio):
    with respx.mock() as router:
        router.post(url__regex=r"https://api\.twilio\.com/.*").mock(return_value=httpx.Response(400, json={"code": 21211}))
        r = with_contact.post("/api/v1/safety/text-contact", json={})
    assert r.status_code == 502 and "messaging app" in r.json()["detail"]


def test_live_texts_are_rate_limited(with_contact, live_twilio):
    with respx.mock() as router:
        router.post(url__regex=r"https://api\.twilio\.com/.*").mock(return_value=httpx.Response(201, json={"sid": "SM1"}))
        codes = [with_contact.post("/api/v1/safety/text-contact", json={}).status_code for _ in range(6)]
    assert codes == [200] * 5 + [429]


def test_network_guard_blocks_real_connections():
    import os
    import socket

    assert not any(os.environ.get(v) for v in ("HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"))
    with pytest.raises(RuntimeError, match="blocked"):
        httpx.get("https://api.twilio.com/", timeout=1)
    # Loopback is blocked too: an HTTP proxy on localhost could forward a request anywhere.
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        with pytest.raises(RuntimeError, match="blocked"):
            sock.connect(("127.0.0.1", 9))
