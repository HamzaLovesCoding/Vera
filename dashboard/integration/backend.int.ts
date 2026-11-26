// Integration test against a RUNNING backend, using the dashboard's own code (lib/), not a
// copy of it. Not part of `npm test` (unit tests never touch the network). Run it with:
//
//   npm run test:integration
//
// Settings: VERA_API_URL (default http://localhost:8000), VERA_SMOKE_EMAIL and
// VERA_SMOKE_PASSWORD (default: Dr. Rivera, a synthetic demo clinician from backend/seed.py).
//
// The second part registers a throwaway patient and a throwaway clinician, shares, stops
// sharing, and deletes both accounts at the end. The demo accounts are not changed.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AccessEndedError, createApiClient, type ApiClient } from "@/lib/api";
import { registerClinician, signIn } from "@/lib/auth";
import {
  deriveKeys,
  encryptPrivateKey,
  encryptTextV1,
  fromBase64,
  loadSodium,
  newIdentityKeypair,
  newKdfSalt,
  sealToPublicKey,
  toBase64,
} from "@/lib/crypto";
import { decryptReflections, loadJournalKeys } from "@/lib/journal";
import { noActiveLink, windowStart } from "@/lib/patientView";
import { SessionStore } from "@/lib/session";
import type { PatientLink, Summary } from "@/lib/types";

const BASE = (process.env.VERA_API_URL || process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(/\/+$/, "");
const EMAIL = process.env.VERA_SMOKE_EMAIL || "rivera.demo@vera.example";
const PASSWORD = process.env.VERA_SMOKE_PASSWORD || "vera-demo-2026";
const DAYS = 60;

/** Plain JSON call for the patient-side routes, which the dashboard doesn't have. */
async function raw(method: string, path: string, token?: string, body?: unknown) {
  const res = await fetch(`${BASE}/api/v1${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}

describe("demo clinician: sign in, load and decrypt (dashboard code)", () => {
  const store = new SessionStore();
  let client: ApiClient;
  let patients: PatientLink[] = [];

  beforeAll(async () => {
    client = createApiClient({ baseUrl: BASE, session: store });
    await signIn(EMAIL, PASSWORD, { api: client, session: store });
  });
  afterAll(() => store.signOut("user"));

  it("unlocks a private key that matches the server's public key", () => {
    expect(store.current?.user.role).toBe("clinician");
    expect(store.current?.serverKeyMismatch).toBe(false);
    expect(store.current?.fingerprint).toMatch(/^[0-9a-f]{16}$/);
  });

  it("lists patients who share", async () => {
    patients = await client.patients();
    expect(patients.length).toBeGreaterThan(0);
  });

  it("gets 422 (shown as 'not available') for an address that isn't a patient id", async () => {
    await expect(client.summary("not-a-patient-id", DAYS)).rejects.toMatchObject({ status: 422 });
    expect(store.current).not.toBeNull(); // not a 401/403: nothing is wiped
  });

  it("loads every patient's summary and flags, and decrypts their reflections", async () => {
    let decrypted = 0;
    for (const patient of patients) {
      const pid = patient.patient_id;
      const summary: Summary = await client.summary(pid, DAYS);
      expect(Array.isArray(summary.episodes_by_day)).toBe(true);
      expect(summary.episodes_by_day.length).toBe(DAYS);
      expect(Array.isArray(summary.distress.pairs)).toBe(true);

      const insights = await client.insights(pid);
      expect("disabled" in insights ? insights.disabled : Array.isArray(insights.baseline_flags)).toBe(true);

      const keys = await loadJournalKeys(client, store, pid, store.patientEpoch(pid));
      expect(keys.failed).toEqual([]);

      const reflections = await client.reflections(pid, { from: windowStart(summary, DAYS) });
      const states = await decryptReflections(store, pid, reflections);
      expect(states.filter((s) => s.state === "unreadable")).toEqual([]);
      decrypted += states.filter((s) => s.state === "ok").length;
      store.wipePatient(pid, "left-view");
    }
    expect(decrypted).toBeGreaterThan(0);
  });
});

describe("share, then stop sharing (throwaway accounts, dashboard code on the clinician side)", () => {
  const store = new SessionStore();
  let client: ApiClient;
  let patientToken = "";
  let patientId = "";
  const text = `Integration test reflection ${Date.now()}`;

  beforeAll(async () => {
    const sodium = await loadSodium();
    const tag = sodium.to_hex(sodium.randombytes_buf(4));
    const password = await toBase64(sodium.randombytes_buf(24));

    // The patient, done the way the phone app does it.
    const kdfSalt = await newKdfSalt();
    const { kek, passwordAuthKey } = await deriveKeys(password, kdfSalt);
    const patientKeys = await newIdentityKeypair();
    const registered = await raw("POST", "/auth/register", undefined, {
      email: `int-patient-${tag}@integration.vera.example`,
      password_auth_key: passwordAuthKey,
      role: "patient",
      display_name: "Integration test patient",
      kdf_salt: kdfSalt,
      public_key: await toBase64(patientKeys.publicKey),
      encrypted_private_key: await encryptPrivateKey(patientKeys.privateKey, kek),
    });
    expect(registered.status).toBe(201);
    patientToken = registered.data.access_token;
    patientId = registered.data.user.id;

    const jk = sodium.randombytes_buf(32);
    expect(
      (
        await raw("POST", "/keys/journal", patientToken, {
          key_version: 1,
          grants: [{ recipient_user_id: patientId, sealed_key: await sealToPublicKey(jk, patientKeys.publicKey) }],
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await raw("POST", "/reflections", patientToken, {
          recorded_at: new Date().toISOString(),
          text_ciphertext: await encryptTextV1(text, jk),
          key_version: 1,
          type: "other",
          theme: "Integration test",
          triggers: [],
        })
      ).status,
    ).toBe(201);

    // The clinician, with the dashboard's own registration code.
    client = createApiClient({ baseUrl: BASE, session: store });
    await registerClinician(
      { displayName: "Integration test clinician", email: `int-clinician-${tag}@integration.vera.example`, password },
      { api: client, session: store },
    );

    // Invite -> request -> the patient checks the fingerprint and approves.
    const invite = await raw("POST", "/sharing/invites", patientToken);
    expect(invite.status).toBe(201);
    const created = await client.requestAccess(invite.data.code);
    expect(created.status).toBe("pending");
    const pending = await raw("GET", "/sharing/requests", patientToken);
    const request = pending.data.find((r: { id: string }) => r.id === created.id);
    expect(request.clinician.fingerprint).toBe(store.current?.fingerprint);
    const approved = await raw("POST", `/sharing/requests/${request.id}/approve`, patientToken, {
      grants: [{ key_version: 1, sealed_key: await sealToPublicKey(jk, await fromBase64(request.clinician.public_key)) }],
    });
    expect(approved.status).toBe(200);
    sodium.memzero(jk);
    sodium.memzero(kek);
    sodium.memzero(patientKeys.privateKey);
  });

  afterAll(async () => {
    if (store.token) await raw("DELETE", "/me", store.token);
    store.signOut("user");
    if (patientToken) await raw("DELETE", "/me", patientToken);
  });

  it("shows the request as active and the patient in the list", async () => {
    expect(noActiveLink(await client.accessRequests(), patientId)).toBe(false);
    expect((await client.patients()).map((p) => p.patient_id)).toContain(patientId);
  });

  it("decrypts the patient's reflection in this process", async () => {
    const keys = await loadJournalKeys(client, store, patientId, store.patientEpoch(patientId));
    expect(keys.versions).toEqual([1]);
    const states = await decryptReflections(store, patientId, await client.reflections(patientId));
    expect(states.map((s) => s.text)).toEqual([text]);
  });

  it("wipes the keys on the very next request after the patient stops sharing", async () => {
    const held = store.journalKey(patientId, 1);
    expect(held).toBeTruthy();
    const clinicianId = store.current?.user.id;
    expect((await raw("DELETE", `/sharing/clinicians/${clinicianId}`, patientToken)).status).toBe(204);

    await expect(client.summary(patientId, DAYS)).rejects.toBeInstanceOf(AccessEndedError);
    expect(store.hasPatientKeys(patientId)).toBe(false);
    expect(Array.from(held ?? [])).toEqual(new Array(32).fill(0)); // zeroed, not just dropped
    await expect(client.patientKeys(patientId)).rejects.toBeInstanceOf(AccessEndedError);
    await expect(client.reflections(patientId)).rejects.toBeInstanceOf(AccessEndedError);
    expect(noActiveLink(await client.accessRequests(), patientId)).toBe(true);
  });
});
