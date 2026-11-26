from client_crypto import fingerprint, new_journal_key, seal, unseal
from tests.conftest import link


def test_patch_settings_is_partial(patient):
    r = patient.patch("/api/v1/me/settings", json={"analysis_enabled": True})
    assert r.status_code == 200
    assert r.json()["analysis_enabled"] is True and r.json()["haptics"] is True
    r = patient.patch("/api/v1/me/settings", json={"earbud_audio": True, "haptics": False})
    s = r.json()
    assert s["analysis_enabled"] is True and s["earbud_audio"] is True and s["haptics"] is False
    assert patient.get("/api/v1/me").json()["settings"] == s


def test_settings_cannot_change_key_version_or_unknown_fields(patient):
    assert patient.patch("/api/v1/me/settings", json={"current_key_version": 9}).status_code == 422
    assert patient.patch("/api/v1/me/settings", json={"dark_mode": True}).status_code == 422


def test_clinician_has_no_patient_settings(clinician):
    assert clinician.patch("/api/v1/me/settings", json={"haptics": False}).status_code == 403


def test_first_journal_key_is_version_1(patient):
    jk = patient.setup_journal_key()
    assert patient.get("/api/v1/me").json()["settings"]["current_key_version"] == 1
    grants = patient.get("/api/v1/keys/journal").json()
    assert [g["key_version"] for g in grants] == [1]
    assert unseal(grants[0]["sealed_key"], patient.identity.private_key) == jk


def test_journal_key_rules(patient, make_clinician):
    jk = new_journal_key()
    self_grant = {"recipient_user_id": patient.id, "sealed_key": seal(jk, patient.identity.public_key)}
    # must be current + 1
    assert patient.post("/api/v1/keys/journal", json={"key_version": 2, "grants": [self_grant]}).status_code == 409
    # must include the patient
    stranger = make_clinician()
    other = {"recipient_user_id": stranger.id, "sealed_key": seal(jk, stranger.identity.public_key)}
    assert patient.post("/api/v1/keys/journal", json={"key_version": 1, "grants": [other]}).status_code == 422
    # only actively linked clinicians
    assert patient.post("/api/v1/keys/journal", json={"key_version": 1, "grants": [self_grant, other]}).status_code == 403
    # no duplicates
    assert patient.post("/api/v1/keys/journal", json={"key_version": 1, "grants": [self_grant, self_grant]}).status_code == 422
    # sealed_key must be a crypto_box_seal of 32 bytes (80 bytes)
    bad = {"recipient_user_id": patient.id, "sealed_key": seal(b"short", patient.identity.public_key)}
    assert patient.post("/api/v1/keys/journal", json={"key_version": 1, "grants": [bad]}).status_code == 422
    assert patient.post("/api/v1/keys/journal", json={"key_version": 1, "grants": [self_grant]}).status_code == 201


def test_recipients_are_patient_and_active_clinicians(linked, make_clinician):
    p, c = linked
    pending = make_clinician()
    code = p.post("/api/v1/sharing/invites").json()["code"]
    pending.post("/api/v1/clinician/access-requests", json={"code": code})
    people = p.get("/api/v1/keys/recipients").json()
    assert [x["user_id"] for x in people] == [p.id, c.id]
    assert people[1]["fingerprint"] == fingerprint(c.identity.public_key)
    assert people[1]["role"] == "clinician"


def test_rotation_to_v2_with_linked_clinician(linked):
    p, c = linked
    jk2 = new_journal_key()
    grants = [{"recipient_user_id": x["user_id"], "sealed_key": seal(jk2, x["public_key"])}
              for x in p.get("/api/v1/keys/recipients").json()]
    r = p.post("/api/v1/keys/journal", json={"key_version": 2, "grants": grants})
    assert r.status_code == 201 and r.json()["current_key_version"] == 2
    mine = c.get(f"/api/v1/clinician/patients/{p.id}/keys").json()
    assert [g["key_version"] for g in mine] == [1, 2]
    assert unseal(mine[1]["sealed_key"], c.identity.private_key) == jk2


def test_clinician_journal_grants_cover_active_patients_only(linked, make_patient):
    p, c = linked
    other = make_patient()
    other.setup_journal_key()
    rows = c.get("/api/v1/keys/journal").json()
    assert {r["patient_id"] for r in rows} == {p.id}
    assert p.get("/api/v1/sharing/audit-log").json()[0]["action"] == "downloaded_keys"


def test_patient_only_and_clinician_only_routes(patient, clinician):
    assert clinician.post("/api/v1/keys/journal", json={"key_version": 1, "grants": []}).status_code in (403, 422)
    assert clinician.get("/api/v1/keys/recipients").status_code == 403
    assert patient.get("/api/v1/clinician/patients").status_code == 403


def test_link_helper_produces_active_link(make_patient, make_clinician):
    p = make_patient()
    p.setup_journal_key()
    c = make_clinician()
    link(p, c)
    assert [x["clinician"]["user_id"] for x in p.get("/api/v1/sharing/clinicians").json()] == [c.id]
