import re
from datetime import UTC, datetime, timedelta

from sqlalchemy import text

from client_crypto import fingerprint, seal
from tests.conftest import link


def invite(p):
    r = p.post("/api/v1/sharing/invites")
    assert r.status_code == 201
    return r.json()


def test_invite_code_format_and_expiry(patient):
    body = invite(patient)
    assert re.fullmatch(r"[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}", body["code"])
    expires = datetime.fromisoformat(body["expires_at"])
    assert timedelta(hours=23, minutes=59) < expires - datetime.now(UTC) <= timedelta(hours=24)


def test_code_works_once_with_or_without_dash_any_case(patient, make_clinician):
    code = invite(patient)["code"]
    c1, c2 = make_clinician(), make_clinician()
    r = c1.post("/api/v1/clinician/access-requests", json={"code": " " + code.replace("-", "").lower() + " "})
    assert r.status_code == 201 and r.json()["status"] == "pending"
    again = c2.post("/api/v1/clinician/access-requests", json={"code": code})
    assert again.status_code == 404  # single use


def test_bad_expired_and_malformed_codes_get_the_same_answer(patient, clinician, engine):
    code = invite(patient)["code"]
    with engine.begin() as conn:
        conn.execute(text("UPDATE invites SET expires_at = now() - interval '1 minute'"))
    answers = [clinician.post("/api/v1/clinician/access-requests", json={"code": c}).json()
               for c in (code, "ZZZZ-ZZZZ", "1111-0000")]
    assert len({a["detail"] for a in answers}) == 1


def test_code_guessing_is_rate_limited(clinician):
    codes = [clinician.post("/api/v1/clinician/access-requests", json={"code": "ABCD-EFGH"}).status_code for _ in range(11)]
    assert codes[:10] == [404] * 10 and codes[10] == 429


def test_pending_request_shows_clinician_fingerprint(patient, make_clinician):
    c = make_clinician(display_name="Dr. Lena Rivera")
    c.post("/api/v1/clinician/access-requests", json={"code": invite(patient)["code"]})
    pending = patient.get("/api/v1/sharing/requests").json()
    assert len(pending) == 1
    info = pending[0]["clinician"]
    assert info["display_name"] == "Dr. Lena Rivera" and info["email"] == c.identity.email
    assert info["fingerprint"] == fingerprint(c.identity.public_key) and len(info["fingerprint"]) == 16
    assert [r["status"] for r in c.get("/api/v1/clinician/access-requests").json()] == ["pending"]


def test_duplicate_request_while_pending_is_409(patient, clinician):
    clinician.post("/api/v1/clinician/access-requests", json={"code": invite(patient)["code"]})
    r = clinician.post("/api/v1/clinician/access-requests", json={"code": invite(patient)["code"]})
    assert r.status_code == 409


def test_approve_must_cover_every_key_version(patient, clinician):
    jk1 = patient.setup_journal_key()
    clinician.post("/api/v1/clinician/access-requests", json={"code": invite(patient)["code"]})
    req = patient.get("/api/v1/sharing/requests").json()[0]
    url = f"/api/v1/sharing/requests/{req['id']}/approve"
    assert patient.post(url, json={"grants": []}).status_code == 422
    assert patient.post(url, json={"grants": [{"key_version": 2, "sealed_key": seal(jk1, clinician.identity.public_key)}]}).status_code == 422
    ok = patient.post(url, json={"grants": [{"key_version": 1, "sealed_key": seal(jk1, clinician.identity.public_key)}]})
    assert ok.status_code == 200
    assert ok.json()["status"] == "active" and ok.json()["clinician"]["user_id"] == clinician.id
    assert patient.post(url, json={"grants": []}).status_code == 409  # already handled


def test_approve_with_no_journal_key_yet(patient, clinician):
    clinician.post("/api/v1/clinician/access-requests", json={"code": invite(patient)["code"]})
    req = patient.get("/api/v1/sharing/requests").json()[0]
    assert patient.post(f"/api/v1/sharing/requests/{req['id']}/approve", json={"grants": []}).status_code == 200
    assert clinician.get(f"/api/v1/clinician/patients/{patient.id}/keys").json() == []


def test_deny(patient, clinician):
    clinician.post("/api/v1/clinician/access-requests", json={"code": invite(patient)["code"]})
    req = patient.get("/api/v1/sharing/requests").json()[0]
    assert patient.post(f"/api/v1/sharing/requests/{req['id']}/deny").status_code == 204
    assert patient.get("/api/v1/sharing/requests").json() == []
    assert [r["status"] for r in clinician.get("/api/v1/clinician/access-requests").json()] == ["denied"]
    assert clinician.get(f"/api/v1/clinician/patients/{patient.id}/summary").status_code == 403
    actions = [a["action"] for a in patient.get("/api/v1/sharing/audit-log").json()]
    assert actions == ["access_denied", "access_requested"]


def test_patients_cannot_touch_each_others_requests(patient, make_patient, clinician):
    clinician.post("/api/v1/clinician/access-requests", json={"code": invite(patient)["code"]})
    req = patient.get("/api/v1/sharing/requests").json()[0]
    other = make_patient()
    assert other.post(f"/api/v1/sharing/requests/{req['id']}/approve", json={"grants": []}).status_code == 404
    assert other.post(f"/api/v1/sharing/requests/{req['id']}/deny").status_code == 404
    assert other.delete(f"/api/v1/sharing/clinicians/{clinician.id}").status_code == 404


def test_clinician_reads_write_the_patient_visible_audit_log(linked):
    p, c = linked
    for path in ("summary", "insights", "reflections", "keys"):
        assert c.get(f"/api/v1/clinician/patients/{p.id}/{path}").status_code == 200
    c.get("/api/v1/clinician/patients")
    log = p.get("/api/v1/sharing/audit-log").json()
    actions = [e["action"] for e in log]
    assert actions[:5] == ["viewed_patient_list", "downloaded_keys", "viewed_reflections", "viewed_insights", "viewed_summary"]
    assert actions[-2:] == ["access_approved", "access_requested"]
    assert all(e["clinician_display_name"] == c.display_name for e in log)
    assert log == sorted(log, key=lambda e: e["at"], reverse=True)


def test_sharing_routes_are_patient_only(clinician, patient):
    for method, path in [("post", "/api/v1/sharing/invites"), ("get", "/api/v1/sharing/requests"),
                         ("get", "/api/v1/sharing/clinicians"), ("get", "/api/v1/sharing/audit-log")]:
        assert getattr(clinician, method)(path).status_code == 403
    assert patient.post("/api/v1/clinician/access-requests", json={"code": "ABCD-EFGH"}).status_code == 403


def test_link_relink_after_revoke(linked):
    p, c = linked
    assert p.delete(f"/api/v1/sharing/clinicians/{c.id}").status_code == 204
    link(p, c)  # a new invite works again after a revoke
    assert [x["clinician"]["user_id"] for x in p.get("/api/v1/sharing/clinicians").json()] == [c.id]
    statuses = sorted(r["status"] for r in c.get("/api/v1/clinician/access-requests").json())
    assert statuses == ["active", "revoked"]
