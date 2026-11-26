#!/usr/bin/env node
// Smoke check against a running Vera backend. It does what the dashboard does when a clinician
// signs in, with no browser:
//
//   1. turns the password into two keys with Argon2id, here in this process,
//   2. signs in with one key and unlocks the private key with the other (in memory only),
//   3. loads every shared patient's summary, flags, journal keys and reflections,
//   4. unseals the journal keys and decrypts the reflection text.
//
// It prints one PASS or FAIL line per check, then a final PASS or FAIL, and exits 0 or 1.
// It never prints reflection text or keys, and it writes nothing to disk.
//
//   npm run smoke                     # sign-in and decrypt check
//   npm run smoke -- --revoke         # also: share, then stop sharing, with throwaway accounts
//
// Settings (environment variables):
//   VERA_API_URL or NEXT_PUBLIC_API_URL   backend address (default http://localhost:8000)
//   VERA_SMOKE_EMAIL, VERA_SMOKE_PASSWORD  clinician to sign in as (default: the first demo
//                                          clinician created by backend/seed.py)
//
// --revoke registers a throwaway patient and a throwaway clinician on the backend you point it
// at, links them with an invite code, checks that the clinician can decrypt the patient's
// reflection, has the patient stop sharing, checks that the clinician's very next request is
// refused, and then deletes both accounts. The demo accounts are not touched.

import sodiumPackage from "libsodium-wrappers-sumo";

const BASE = (process.env.VERA_API_URL || process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(/\/+$/, "");
const API = `${BASE}/api/v1`;
// Dr. Rivera, a synthetic demo clinician created by backend/seed.py (demo data, not a secret).
const DEMO_EMAIL = "rivera.demo@vera.example";
const DEMO_PASSWORD = "vera-demo-2026";
const EMAIL = (process.env.VERA_SMOKE_EMAIL || DEMO_EMAIL).trim().toLowerCase();
const PASSWORD = process.env.VERA_SMOKE_PASSWORD || DEMO_PASSWORD;
const WITH_REVOKE = process.argv.includes("--revoke");
const DAYS = 60;

let sodium;
let failures = 0;
const secrets = []; // every key this script holds, zeroed before it exits

function report(ok, label, detail) {
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` - ${detail}` : ""}`);
  return ok;
}

function info(text) {
  console.log(`      ${text}`);
}

// ---------------------------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------------------------

/** Calls the API (paths under /api/v1, or under the server root with `root: true`). */
async function call(method, path, { token, body, root = false } = {}) {
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetch(`${root ? BASE : API}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      redirect: "error",
    });
  } catch (error) {
    return { status: 0, data: null, error: error?.cause?.code || error?.message || "network error" };
  }
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { status: res.status, data };
}

function detailOf(response) {
  if (response.status === 0) return `could not reach ${BASE} (${response.error})`;
  const detail = response.data && typeof response.data.detail === "string" ? `: ${response.data.detail}` : "";
  return `HTTP ${response.status}${detail}`;
}

// ---------------------------------------------------------------------------------------------
// Crypto (the same formats as dashboard/lib/crypto.ts and docs/ARCHITECTURE.md)
// ---------------------------------------------------------------------------------------------

const b64 = (bytes) => sodium.to_base64(bytes, sodium.base64_variants.ORIGINAL);
const unb64 = (text) => sodium.from_base64(text, sodium.base64_variants.ORIGINAL);
const utf8 = new TextDecoder("utf-8", { fatal: true });

function keep(bytes) {
  secrets.push(bytes);
  return bytes;
}

function wipeAll() {
  for (const bytes of secrets.splice(0)) sodium.memzero(bytes);
}

/** seed = crypto_pwhash(64, ...); kek = seed[0:32] stays here, seed[32:64] signs in. */
function deriveKeys(password, params) {
  if (params.alg !== "argon2id13") throw new Error(`unsupported KDF ${params.alg}`);
  if (params.opslimit < sodium.crypto_pwhash_OPSLIMIT_INTERACTIVE || params.memlimit < sodium.crypto_pwhash_MEMLIMIT_INTERACTIVE) {
    throw new Error("the server asked for weaker KDF limits than the contract allows");
  }
  const salt = unb64(params.kdf_salt);
  if (salt.length !== sodium.crypto_pwhash_SALTBYTES) throw new Error("kdf_salt must be 16 bytes");
  const seed = sodium.crypto_pwhash(64, password, salt, params.opslimit, params.memlimit, sodium.crypto_pwhash_ALG_ARGON2ID13);
  const kek = keep(seed.slice(0, 32));
  const authKey = b64(seed.slice(32, 64));
  sodium.memzero(seed);
  return { kek, authKey };
}

/** "v1:" + base64(nonce24 || crypto_secretbox_easy(...)). */
function sealV1(bytes, key) {
  const nonce = sodium.randombytes_buf(sodium.crypto_secretbox_NONCEBYTES);
  const box = sodium.crypto_secretbox_easy(bytes, nonce, key);
  const out = new Uint8Array(nonce.length + box.length);
  out.set(nonce);
  out.set(box, nonce.length);
  return `v1:${b64(out)}`;
}

function openV1(blob, key) {
  if (typeof blob !== "string" || !blob.startsWith("v1:")) throw new Error("not a v1: ciphertext");
  const raw = unb64(blob.slice(3));
  const n = sodium.crypto_secretbox_NONCEBYTES;
  return sodium.crypto_secretbox_open_easy(raw.slice(n), raw.slice(0, n), key);
}

function fingerprint(publicKey) {
  return sodium.to_hex(sodium.crypto_generichash(32, publicKey, null)).slice(0, 16);
}

// ---------------------------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------------------------

/** Signs in exactly like the dashboard. Returns null (after reporting) if anything fails. */
async function signIn(email, password, label) {
  const params = await call("GET", `/auth/params?email=${encodeURIComponent(email)}`);
  if (!report(params.status === 200, `${label}: sign-in parameters`, params.status === 200 ? "" : detailOf(params))) return null;
  let keys;
  try {
    keys = deriveKeys(password, params.data);
  } catch (error) {
    report(false, `${label}: derive keys with Argon2id`, error.message);
    return null;
  }
  const login = await call("POST", "/auth/login", { body: { email, password_auth_key: keys.authKey } });
  if (!report(login.status === 200, `${label}: sign in`, login.status === 200 ? `as ${login.data.user.display_name}` : detailOf(login))) {
    if (login.status === 401 && email === DEMO_EMAIL) info("Has the backend seed run? In the backend folder: python -m seed");
    return null;
  }
  let privateKey;
  try {
    privateKey = keep(openV1(login.data.encrypted_private_key, keys.kek));
  } catch {
    report(false, `${label}: unlock the private key in memory`, "the key couldn't be decrypted");
    return null;
  }
  sodium.memzero(keys.kek);
  const publicKey = keep(sodium.crypto_scalarmult_base(privateKey));
  const matches = b64(publicKey) === login.data.public_key;
  report(matches, `${label}: unlock the private key in memory`, `fingerprint ${fingerprint(publicKey).replace(/(.{4})(?=.)/g, "$1 ")}`);
  if (!matches) return null;
  return { token: login.data.access_token, user: login.data.user, publicKey, privateKey };
}

/** Unseals journal-key grants: crypto_box_seal_open(sealed, pk, sk). */
function unsealGrants(grants, me) {
  const keys = new Map();
  let failed = 0;
  for (const grant of grants) {
    try {
      const jk = sodium.crypto_box_seal_open(unb64(grant.sealed_key), me.publicKey, me.privateKey);
      if (jk.length !== 32) throw new Error("wrong length");
      keys.set(grant.key_version, keep(jk));
    } catch {
      failed += 1;
    }
  }
  return { keys, failed };
}

function decryptAll(reflections, keys) {
  const counts = { decrypted: 0, noKey: 0, noText: 0, failed: 0 };
  const texts = [];
  for (const r of reflections) {
    if (!r.text_ciphertext) {
      counts.noText += 1;
      continue;
    }
    const jk = keys.get(r.key_version);
    if (!jk) {
      counts.noKey += 1;
      continue;
    }
    try {
      const plain = openV1(r.text_ciphertext, jk);
      texts.push(utf8.decode(plain));
      sodium.memzero(plain);
      counts.decrypted += 1;
    } catch {
      counts.failed += 1;
    }
  }
  return { counts, texts };
}

function looksLikeSummary(s) {
  return (
    s &&
    Array.isArray(s.episodes_by_day) &&
    s.distress &&
    Array.isArray(s.distress.pairs) &&
    Array.isArray(s.top_triggers) &&
    Array.isArray(s.themes_by_week) &&
    Array.isArray(s.health_by_day)
  );
}

async function checkPatient(me, patient) {
  const label = patient.display_name;
  const pid = encodeURIComponent(patient.patient_id);

  const summary = await call("GET", `/clinician/patients/${pid}/summary?days=${DAYS}`, { token: me.token });
  const summaryOk = summary.status === 200 && looksLikeSummary(summary.data);
  report(
    summaryOk,
    `${label}: summary`,
    summaryOk
      ? `${summary.data.episodes_by_day.length} days, ${summary.data.distress.pairs.length} before/after pairs, ` +
          `${summary.data.top_triggers.length} triggers, ${summary.data.health_by_day.length} health days`
      : detailOf(summary),
  );

  const insights = await call("GET", `/clinician/patients/${pid}/insights`, { token: me.token });
  const disabled = insights.data?.disabled === true;
  const insightsOk = insights.status === 200 && (disabled || Array.isArray(insights.data?.baseline_flags));
  report(
    insightsOk,
    `${label}: flags to discuss`,
    insightsOk ? (disabled ? "analysis is turned off by the patient" : `${insights.data.baseline_flags.length} flags`) : detailOf(insights),
  );

  const grants = await call("GET", `/clinician/patients/${pid}/keys`, { token: me.token });
  if (!report(grants.status === 200 && Array.isArray(grants.data), `${label}: journal keys`, grants.status === 200 ? "" : detailOf(grants))) {
    return 0;
  }
  const { keys, failed } = unsealGrants(grants.data, me);
  report(failed === 0, `${label}: unseal journal keys`, `versions held: ${[...keys.keys()].join(", ") || "none"}${failed ? `, ${failed} failed` : ""}`);

  const from = summaryOk ? summary.data.episodes_by_day.map((d) => d.date).sort()[0] : undefined;
  const reflections = await call("GET", `/clinician/patients/${pid}/reflections${from ? `?from=${from}` : ""}`, { token: me.token });
  if (!report(reflections.status === 200 && Array.isArray(reflections.data), `${label}: reflections`, reflections.status === 200 ? "" : detailOf(reflections))) {
    return 0;
  }
  const { counts } = decryptAll(reflections.data, keys);
  report(
    counts.failed === 0,
    `${label}: decrypt reflections`,
    `${counts.decrypted} of ${reflections.data.length} decrypted` +
      (counts.noKey ? `, ${counts.noKey} use a key version not shared with you` : "") +
      (counts.noText ? `, ${counts.noText} without text` : "") +
      (counts.failed ? `, ${counts.failed} failed` : ""),
  );
  return counts.decrypted;
}

async function signInAndDecrypt() {
  console.log(`Vera dashboard smoke check against ${BASE}\n`);
  const health = await call("GET", "/healthz", { root: true });
  if (!report(health.status === 200, "Backend is up", health.status === 200 ? `database ${health.data?.database}` : detailOf(health))) {
    info("Start it as backend/README.md describes, then run this again.");
    return;
  }
  const me = await signIn(EMAIL, PASSWORD, "Clinician");
  if (!me) return;
  report(me.user.role === "clinician", "Account is a clinician account", me.user.role);

  const patients = await call("GET", "/clinician/patients", { token: me.token });
  const listOk = patients.status === 200 && Array.isArray(patients.data);
  const synthetic = listOk ? patients.data.filter((p) => p.is_synthetic).length : 0;
  report(
    listOk && patients.data.length > 0,
    "Patients who share with this clinician",
    listOk ? `${patients.data.length} (${synthetic} with synthetic demo data)` : detailOf(patients),
  );
  if (!listOk) return;

  let decrypted = 0;
  for (const patient of patients.data) decrypted += await checkPatient(me, patient);
  report(decrypted > 0, "At least one reflection decrypted in this process", `${decrypted} in total`);
}

// ---------------------------------------------------------------------------------------------
// --revoke: share, read, stop sharing, check the next request is refused
// ---------------------------------------------------------------------------------------------

async function register(role, displayName, tag) {
  const email = `smoke-${role}-${tag}@smoke.vera.example`; // .example is reserved: no real inbox
  const password = b64(sodium.randombytes_buf(24)); // random, never printed
  const salt = sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES);
  const { kek, authKey } = deriveKeys(password, {
    kdf_salt: b64(salt),
    opslimit: sodium.crypto_pwhash_OPSLIMIT_INTERACTIVE,
    memlimit: sodium.crypto_pwhash_MEMLIMIT_INTERACTIVE,
    alg: "argon2id13",
  });
  const pair = sodium.crypto_box_keypair();
  keep(pair.privateKey);
  const res = await call("POST", "/auth/register", {
    body: {
      email,
      password_auth_key: authKey,
      role,
      display_name: displayName,
      kdf_salt: b64(salt),
      public_key: b64(pair.publicKey),
      encrypted_private_key: sealV1(pair.privateKey, kek),
    },
  });
  sodium.memzero(kek);
  if (!report(res.status === 201, `Register a throwaway ${role}`, res.status === 201 ? "" : detailOf(res))) return null;
  return { token: res.data.access_token, user: res.data.user, publicKey: pair.publicKey, privateKey: pair.privateKey };
}

async function revokeCheck() {
  console.log("\nShare and stop-sharing check (throwaway accounts)\n");
  const tag = sodium.to_hex(sodium.randombytes_buf(4));
  const patient = await register("patient", "Smoke test patient", tag);
  const clinician = patient && (await register("clinician", "Smoke test clinician", tag));
  try {
    if (!patient || !clinician) return;
    const pid = encodeURIComponent(patient.user.id);

    // Patient: a journal key (version 1) sealed to themselves, and one encrypted reflection.
    const jk = keep(sodium.randombytes_buf(32));
    const setup = await call("POST", "/keys/journal", {
      token: patient.token,
      body: { key_version: 1, grants: [{ recipient_user_id: patient.user.id, sealed_key: b64(sodium.crypto_box_seal(jk, patient.publicKey)) }] },
    });
    if (!report(setup.status === 201, "Patient sets up a journal key", setup.status === 201 ? "" : detailOf(setup))) return;
    const text = `Smoke test reflection ${tag}`;
    const created = await call("POST", "/reflections", {
      token: patient.token,
      body: {
        recorded_at: new Date().toISOString(),
        text_ciphertext: sealV1(sodium.from_string(text), jk),
        key_version: 1,
        type: "other",
        theme: "Smoke test",
        triggers: [],
      },
    });
    if (!report(created.status === 201, "Patient saves an encrypted reflection", created.status === 201 ? "" : detailOf(created))) return;

    // Invite code -> clinician's request -> patient approves with the key sealed to the clinician.
    const invite = await call("POST", "/sharing/invites", { token: patient.token });
    if (!report(invite.status === 201, "Patient creates an invite code", invite.status === 201 ? "" : detailOf(invite))) return;
    const request = await call("POST", "/clinician/access-requests", {
      token: clinician.token,
      body: { code: invite.data.code },
    });
    if (!report(request.status === 201 && request.data?.status === "pending", "Clinician requests access with the code", request.status === 201 ? "" : detailOf(request))) return;

    const pending = await call("GET", "/sharing/requests", { token: patient.token });
    const mine = Array.isArray(pending.data) ? pending.data.find((r) => r.id === request.data.id) : null;
    const fpOk = Boolean(mine) && mine.clinician.fingerprint === fingerprint(clinician.publicKey);
    if (!report(fpOk, "Patient sees the request with the clinician's real fingerprint", mine ? mine.clinician.fingerprint : detailOf(pending))) return;
    const approve = await call("POST", `/sharing/requests/${encodeURIComponent(mine.id)}/approve`, {
      token: patient.token,
      body: { grants: [{ key_version: 1, sealed_key: b64(sodium.crypto_box_seal(jk, unb64(mine.clinician.public_key))) }] },
    });
    if (!report(approve.status === 200, "Patient approves", approve.status === 200 ? "" : detailOf(approve))) return;

    // Clinician reads and decrypts.
    const grants = await call("GET", `/clinician/patients/${pid}/keys`, { token: clinician.token });
    const { keys } = unsealGrants(Array.isArray(grants.data) ? grants.data : [], clinician);
    const reflections = await call("GET", `/clinician/patients/${pid}/reflections`, { token: clinician.token });
    const { texts } = decryptAll(Array.isArray(reflections.data) ? reflections.data : [], keys);
    if (!report(texts.length === 1 && texts[0] === text, "Clinician decrypts the shared reflection", `${texts.length} decrypted`)) return;

    // Patient stops sharing; the clinician's very next requests are refused.
    const revoke = await call("DELETE", `/sharing/clinicians/${encodeURIComponent(clinician.user.id)}`, { token: patient.token });
    if (!report(revoke.status === 204, "Patient stops sharing", revoke.status === 204 ? "" : detailOf(revoke))) return;
    for (const path of ["summary?days=30", "insights", "keys", "reflections"]) {
      const after = await call("GET", `/clinician/patients/${pid}/${path}`, { token: clinician.token });
      report(after.status === 403, `Next ${path.split("?")[0]} request is refused`, `HTTP ${after.status}`);
    }
    const listed = await call("GET", "/clinician/patients", { token: clinician.token });
    report(Array.isArray(listed.data) && listed.data.length === 0, "Patient is gone from the clinician's list", "");
    const statuses = await call("GET", "/clinician/access-requests", { token: clinician.token });
    const status = Array.isArray(statuses.data) ? statuses.data.find((r) => r.id === request.data.id)?.status : undefined;
    report(status === "revoked", "Request now shows as revoked", status ?? detailOf(statuses));
  } finally {
    for (const account of [clinician, patient]) {
      if (!account) continue;
      const gone = await call("DELETE", "/me", { token: account.token });
      report(gone.status === 204, `Delete the throwaway ${account.user.role}`, gone.status === 204 ? "" : detailOf(gone));
    }
  }
}

// ---------------------------------------------------------------------------------------------

async function main() {
  await sodiumPackage.ready;
  sodium = sodiumPackage;
  try {
    await signInAndDecrypt();
    if (WITH_REVOKE) await revokeCheck();
  } finally {
    wipeAll();
  }
  console.log(`\n${failures === 0 ? "PASS" : "FAIL"}: ${failures === 0 ? "all checks passed" : `${failures} check(s) failed`}`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((error) => {
  wipeAll();
  console.error(`FAIL: ${error?.message || error}`);
  process.exitCode = 1;
});
