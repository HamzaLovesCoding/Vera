// The API client must wipe a patient's keys and data the moment the server says 403
// (the patient stopped sharing), before the page even sees the error.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccessEndedError, ApiError, createApiClient, NetworkError, SessionEndedError } from "@/lib/api";
import { loadSodium, newIdentityKeypair, sealToPublicKey, encryptTextV1 } from "@/lib/crypto";
import { decryptReflections, loadJournalKeys } from "@/lib/journal";
import { SessionStore, type SessionEvent } from "@/lib/session";
import type { Reflection, User } from "@/lib/types";

const CLINICIAN: User = {
  id: "c-1",
  email: "clinician@example.test",
  display_name: "Dr. Test",
  role: "clinician",
  is_synthetic: true,
};

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;

function json(status: number, body: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function signedInStore() {
  const store = new SessionStore();
  const { publicKey, privateKey } = await newIdentityKeypair();
  store.start({
    token: "token-abc",
    user: CLINICIAN,
    publicKey,
    privateKey,
    fingerprint: "0011223344556677",
    serverKeyMismatch: false,
  });
  return store;
}

function makeClient(store: SessionStore, handler: Handler) {
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => handler(String(input), init ?? {}));
  const client = createApiClient({ baseUrl: "http://api.test", session: store, fetchImpl: fetchImpl as unknown as typeof fetch });
  return { client, fetchImpl };
}

function key(fill: number) {
  return new Uint8Array(32).fill(fill);
}

describe("403 -> wipe", () => {
  let store: SessionStore;
  let events: SessionEvent[];

  beforeEach(async () => {
    store = await signedInStore();
    events = [];
    store.subscribe((e) => events.push(e));
  });

  it("wipes that patient's journal keys from memory before the error reaches the page", async () => {
    const a1 = key(1);
    const a2 = key(2);
    const b1 = key(3);
    expect(store.setJournalKeys("patient-a", [[1, a1], [2, a2]], store.patientEpoch("patient-a"))).toBe(true);
    expect(store.setJournalKeys("patient-b", [[1, b1]], store.patientEpoch("patient-b"))).toBe(true);

    const { client } = makeClient(store, () => json(403, { detail: "access revoked" }));
    const error = await client.summary("patient-a", 60).catch((e) => e);

    expect(error).toBeInstanceOf(AccessEndedError);
    expect((error as AccessEndedError).patientId).toBe("patient-a");
    expect(store.journalKey("patient-a", 1)).toBeUndefined();
    expect(store.journalKey("patient-a", 2)).toBeUndefined();
    expect(store.hasPatientKeys("patient-a")).toBe(false);
    // The key bytes themselves were overwritten, not just dropped.
    expect(a1.every((b) => b === 0)).toBe(true);
    expect(a2.every((b) => b === 0)).toBe(true);
    // Other patients are untouched, and the clinician is still signed in.
    expect(store.journalKey("patient-b", 1)).toBe(b1);
    expect(b1.every((b) => b === 3)).toBe(true);
    expect(store.current).not.toBeNull();
    // Open views are told to drop this patient's data.
    expect(events).toContainEqual({ type: "patient-wiped", patientId: "patient-a", reason: "revoked" });
  });

  it("does it for every patient route: insights, reflections and keys", async () => {
    const { client } = makeClient(store, () => json(403, { detail: "access revoked" }));
    for (const call of [
      () => client.insights("p"),
      () => client.reflections("p"),
      () => client.patientKeys("p"),
      () => client.summary("p", 30),
    ]) {
      const k = key(9);
      store.setJournalKeys("p", [[1, k]], store.patientEpoch("p"));
      await expect(call()).rejects.toBeInstanceOf(AccessEndedError);
      expect(store.hasPatientKeys("p")).toBe(false);
      expect(k.every((b) => b === 0)).toBe(true);
    }
  });

  it("discards keys from a load that was still in flight when the 403 arrived", async () => {
    const epochBefore = store.patientEpoch("patient-a");
    const { client } = makeClient(store, () => json(403, { detail: "access revoked" }));
    await expect(client.reflections("patient-a")).rejects.toBeInstanceOf(AccessEndedError);

    // A keys response that was already on its way finishes after the wipe:
    const late = key(7);
    expect(store.setJournalKeys("patient-a", [[1, late]], epochBefore)).toBe(false);
    expect(store.hasPatientKeys("patient-a")).toBe(false);
    expect(late.every((b) => b === 0)).toBe(true);
  });

  it("wipes every patient when a 403 isn't tied to one patient", async () => {
    const a = key(1);
    const b = key(2);
    store.setJournalKeys("patient-a", [[1, a]], store.patientEpoch("patient-a"));
    store.setJournalKeys("patient-b", [[1, b]], store.patientEpoch("patient-b"));
    const epochOfUnseen = store.patientEpoch("patient-c");
    const { client } = makeClient(store, () => json(403, { detail: "forbidden" }));

    await expect(client.patients()).rejects.toBeInstanceOf(AccessEndedError);
    expect(store.hasPatientKeys("patient-a")).toBe(false);
    expect(store.hasPatientKeys("patient-b")).toBe(false);
    expect(a.every((x) => x === 0) && b.every((x) => x === 0)).toBe(true);
    expect(store.setJournalKeys("patient-c", [[1, key(5)]], epochOfUnseen)).toBe(false);
    expect(events).toContainEqual({ type: "all-patients-wiped", reason: "revoked" });
  });

  it("full flow: keys load and decrypt, then the next request is refused and everything is wiped", async () => {
    const s = await loadSodium();
    const me = store.current!;
    const jk = s.randombytes_buf(32);
    const sealed = await sealToPublicKey(jk, me.publicKey);
    const reflection: Reflection = {
      id: "r1",
      recorded_at: "2026-11-20T10:00:00Z",
      text_ciphertext: await encryptTextV1("Heard talking through the wall.", jk),
      key_version: 1,
      type: "voice",
      theme: "neighbours",
      distress_before: 4,
      distress_after: 2,
      extracted_distress: 3,
      triggers: ["noise"],
      voice_location: "outside",
      risk_flag: false,
    };
    let revoked = false;
    const { client } = makeClient(store, (url) => {
      if (revoked) return json(403, { detail: "access revoked" });
      if (url.endsWith("/keys")) return json(200, [{ key_version: 1, sealed_key: sealed }]);
      if (url.endsWith("/reflections")) return json(200, [reflection]);
      return json(404, { detail: "not found" });
    });

    const result = await loadJournalKeys(client, store, "p1", store.patientEpoch("p1"));
    expect(result).toEqual({ versions: [1], failed: [], stored: true });
    const decrypted = await decryptReflections(store, "p1", await client.reflections("p1"));
    expect(decrypted[0]).toMatchObject({ state: "ok", text: "Heard talking through the wall." });

    const held = store.journalKey("p1", 1)!;
    revoked = true; // the patient taps "Stop sharing"
    await expect(client.summary("p1", 60)).rejects.toBeInstanceOf(AccessEndedError);
    expect(store.journalKey("p1", 1)).toBeUndefined();
    expect(held.every((b) => b === 0)).toBe(true);
    // Without the key, the same ciphertext now shows as locked.
    expect((await decryptReflections(store, "p1", [reflection]))[0].state).toBe("locked");
  });
});

describe("other responses", () => {
  it("401 ends the session and wipes the private key", async () => {
    const store = await signedInStore();
    const sk = store.current!.privateKey;
    const k = key(4);
    store.setJournalKeys("p", [[1, k]], store.patientEpoch("p"));
    const { client } = makeClient(store, () => json(401, { detail: "expired" }));

    await expect(client.patients()).rejects.toBeInstanceOf(SessionEndedError);
    expect(store.current).toBeNull();
    expect(store.lastSignOut).toBe("expired");
    expect(sk.every((b) => b === 0)).toBe(true);
    expect(k.every((b) => b === 0)).toBe(true);
  });

  it("a wrong password at sign-in (401 without a token) is just an error", async () => {
    const store = new SessionStore();
    const { client } = makeClient(store, () => json(401, { detail: "bad credentials" }));
    const error = await client.login("a@b.test", "x").catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).not.toBeInstanceOf(SessionEndedError);
    expect((error as ApiError).status).toBe(401);
  });

  it("other errors don't wipe anything", async () => {
    const store = await signedInStore();
    const k = key(6);
    store.setJournalKeys("p", [[1, k]], store.patientEpoch("p"));
    const { client } = makeClient(store, () => json(500, { detail: "boom" }));
    const error = await client.summary("p", 60).catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(500);
    expect(store.journalKey("p", 1)).toBe(k);
  });

  it("network failures don't wipe anything either", async () => {
    const store = await signedInStore();
    store.setJournalKeys("p", [[1, key(6)]], store.patientEpoch("p"));
    const { client } = makeClient(store, () => {
      throw new TypeError("fetch failed");
    });
    await expect(client.summary("p", 60)).rejects.toBeInstanceOf(NetworkError);
    expect(store.hasPatientKeys("p")).toBe(true);
  });

  it("reads FastAPI validation details", async () => {
    const store = await signedInStore();
    const { client } = makeClient(store, () => json(422, { detail: [{ msg: "code is required" }] }));
    const error = (await client.requestAccess("").catch((e) => e)) as ApiError;
    expect(error.status).toBe(422);
    expect(error.detail).toBe("code is required");
  });
});

describe("requests", () => {
  it("send the bearer token, skip the HTTP cache and hit the contract's paths", async () => {
    const store = await signedInStore();
    const { client, fetchImpl } = makeClient(store, () => json(200, []));
    await client.summary("p 1", 30);
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://api.test/api/v1/clinician/patients/p%201/summary?days=30");
    expect(init.cache).toBe("no-store");
    expect(init.credentials).toBe("omit");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer token-abc");
  });

  it("ask only for the reflections in the window on screen", async () => {
    const store = await signedInStore();
    const { client, fetchImpl } = makeClient(store, () => json(200, []));
    await client.reflections("p1", { from: "2026-10-01" });
    await client.reflections("p1");
    expect(fetchImpl.mock.calls[0][0]).toBe("http://api.test/api/v1/clinician/patients/p1/reflections?from=2026-10-01");
    expect(fetchImpl.mock.calls[1][0]).toBe("http://api.test/api/v1/clinician/patients/p1/reflections");
  });

  it("read the clinician's access requests at the contract's path", async () => {
    const store = await signedInStore();
    const { client, fetchImpl } = makeClient(store, () => json(200, []));
    await client.accessRequests();
    expect(fetchImpl.mock.calls[0][0]).toBe("http://api.test/api/v1/clinician/access-requests");
  });

  it("don't call the server at all without a session", async () => {
    const store = new SessionStore();
    const { client, fetchImpl } = makeClient(store, () => json(200, []));
    await expect(client.patients()).rejects.toBeInstanceOf(SessionEndedError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("sign-in and registration go out without a token", async () => {
    const store = new SessionStore();
    const { client, fetchImpl } = makeClient(store, () =>
      json(200, { kdf_salt: "AAECAwQFBgcICQoLDA0ODw==", opslimit: 2, memlimit: 67108864, alg: "argon2id13" }),
    );
    await client.authParams("Dr+x@example.test");
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://api.test/api/v1/auth/params?email=Dr%2Bx%40example.test");
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  });
});

describe("session", () => {
  it("sign-out wipes the private key and all journal keys", async () => {
    const store = await signedInStore();
    const sk = store.current!.privateKey;
    const k = key(8);
    store.setJournalKeys("p", [[1, k]], store.patientEpoch("p"));
    store.signOut("user");
    expect(store.current).toBeNull();
    expect(store.token).toBeNull();
    expect(sk.every((b) => b === 0)).toBe(true);
    expect(k.every((b) => b === 0)).toBe(true);
  });

  it("never touches localStorage or sessionStorage", async () => {
    const touched: string[] = [];
    const spy = { getItem: () => (touched.push("get"), null), setItem: () => touched.push("set"), removeItem: () => touched.push("remove") };
    vi.stubGlobal("localStorage", spy);
    vi.stubGlobal("sessionStorage", spy);
    try {
      const store = await signedInStore();
      store.setJournalKeys("p", [[1, key(1)]], store.patientEpoch("p"));
      store.wipePatient("p", "left-view");
      store.signOut("user");
      expect(touched).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
