def test_healthz(client):
    r = client.get("/healthz")
    assert r.status_code == 200
    assert r.json()["database"] == "ok"
    assert r.json()["ml_mode"] == "mock"
    assert r.json()["safety_dry_run"] is True


def test_register_and_me(make_patient, make_clinician):
    p = make_patient()
    me = p.get("/api/v1/me").json()
    assert me["role"] == "patient" and me["settings"]["current_key_version"] == 0
    c = make_clinician()
    assert c.get("/api/v1/me").json()["settings"] is None
