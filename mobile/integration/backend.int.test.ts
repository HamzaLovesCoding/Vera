/**
 * Checks the app's own code (API client, sign-in, crypto, check-in, quick log, safety, health
 * and sharing helpers) against a RUNNING LOCAL backend that has the synthetic seed loaded.
 * It is not part of `npm test` (that never touches the network). Run it with:
 *
 *   cd backend && .venv/bin/uvicorn app.main:app --port 8000
 *   cd mobile  && npm run test:integration
 *
 * - Reads use the seeded synthetic patient (backend/seed.py: maya.demo@vera.example).
 * - Every write goes to a throwaway patient account that the test deletes at the end
 *   (DELETE /me removes every row tied to it), so the demo data stays as seeded.
 * - It refuses to run unless the server is local, uses mock ML, and reports SAFETY_DRY_RUN=true,
 *   so nothing can be texted. Phone numbers are fictional (+1-202-555-01xx).
 */
import { ApiError, createApi, type Api } from '../src/api/client';
import type { AnalyzeResponse, HealthDay, JournalItem, User } from '../src/api/types';
import { anyNotSure, buildCheckinBody, buildGroundingSteps, spokenSummary } from '../src/checkin/presentation';
import {
  cryptoReady,
  decryptPrivateKey,
  decryptText,
  derivePasswordKeys,
  encryptText,
  fingerprint,
  identityMatches,
  randomBytes,
  unseal,
  b64,
  type Identity,
} from '../src/crypto/vera';
import { syncHealth } from '../src/health/sync';
import type { HealthSource } from '../src/health/types';
import { distressPairs } from '../src/journal/model';
import { bannedPhrasesIn, followsLanguageRule } from '../src/language';
import { buildContactMessage, textTrustedContact } from '../src/safety/textContact';
import { placeholderPng, placeholderWav } from '../src/services/audio/placeholder';
import { auditActionLabel } from '../src/sharing/format';
import {
  AuthFailure,
  loadKeyring,
  loginPatient,
  registerPatient,
  rotateJournalKey,
  sealAllVersions,
  type SessionData,
} from '../src/state/sessionLogic';

const ROOT = (process.env.VERA_INTEGRATION_API ?? 'http://127.0.0.1:8000').replace(/\/+$/, '');
const BASE = `${ROOT}/api/v1`;
// Public demo credentials of the SYNTHETIC seed accounts (backend/seed.py). Never real people.
const DEMO_PASSWORD = process.env.VERA_DEMO_PASSWORD ?? 'vera-demo-2026';
const DEMO_PATIENT = process.env.VERA_DEMO_PATIENT ?? 'maya.demo@vera.example';
const DEMO_CLINICIAN = process.env.VERA_DEMO_CLINICIAN ?? 'rivera.demo@vera.example';
const FICTIONAL_PHONE = /^\+120255501\d\d$/;

const wav = () => ({ data: placeholderWav(), filename: 'checkin.wav', contentType: 'audio/wav' });
const png = () => ({ data: placeholderPng(), filename: 'frame.png', contentType: 'image/png' });

/** Node's own fetch (see integration/environment.js); jest-expo's fetch has no native side here. */
const nodeFetch = (globalThis as unknown as { __nodeFetch: typeof fetch }).__nodeFetch;

function newApi(): { api: Api; setToken: (t: string | null) => void } {
  let token: string | null = null;
  const api = createApi({ baseUrl: BASE, getToken: () => token, fetchImpl: nodeFetch });
  return { api, setToken: (t) => (token = t) };
}

async function expectStatus(promise: Promise<unknown>, status: number): Promise<void> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(status);
    return;
  }
  throw new Error(`expected HTTP ${status}, but the request succeeded`);
}

/** The dashboard signs clinicians in the same way; done here with the app's crypto helpers. */
async function loginClinician(email: string): Promise<{ api: Api; identity: Identity; user: User }> {
  const { api, setToken } = newApi();
  const params = await api.auth.params(email);
  const { kek, authKey } = derivePasswordKeys(DEMO_PASSWORD, params.kdf_salt, params.opslimit, params.memlimit);
  const res = await api.auth.login(email, authKey);
  const identity = { publicKey: res.public_key, secretKey: decryptPrivateKey(res.encrypted_private_key, kek) };
  kek.fill(0);
  expect(res.user.role).toBe('clinician');
  expect(identityMatches(identity)).toBe(true);
  setToken(res.access_token);
  return { api, identity, user: res.user };
}

function fakeHealthSource(days: HealthDay[]): HealthSource {
  return { availability: () => 'available', requestAccess: async () => undefined, readDays: async () => days };
}

function isoDay(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() - offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

let server: { status: string; ml_mode: string; safety_dry_run: boolean };

beforeAll(async () => {
  const host = new URL(ROOT).hostname;
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host) && process.env.VERA_INTEGRATION_ALLOW_REMOTE !== '1') {
    throw new Error(`Refusing to run against ${host}: this test writes data. Use a local backend.`);
  }
  const res = await nodeFetch(`${ROOT}/healthz`);
  server = await res.json();
  if (server.status !== 'ok') throw new Error('The backend is not healthy (GET /healthz).');
  if (server.safety_dry_run !== true) throw new Error('The backend must run with SAFETY_DRY_RUN=true.');
  if (server.ml_mode !== 'mock') throw new Error('The backend must run with USE_MOCK_ML=true (mock scenarios).');
  await cryptoReady();
});

describe('seeded synthetic patient (read only)', () => {
  const { api, setToken } = newApi();
  let session: SessionData;

  it('signs in with the same keys the seed derived (Argon2id, private key, journal keys)', async () => {
    session = await loginPatient(api, setToken, { email: DEMO_PATIENT, password: DEMO_PASSWORD });
    expect(session.user.role).toBe('patient');
    expect(session.user.is_synthetic).toBe(true);
    const current = session.user.settings?.current_key_version ?? 0;
    expect(current).toBeGreaterThanOrEqual(1);
    for (let v = 1; v <= current; v += 1) expect(session.keys.get(v)).toBeDefined();
  });

  it('decrypts every journal entry the seed encrypted (PyNaCl -> app)', async () => {
    const items: JournalItem[] = await api.journal();
    const reflections = items.filter((e) => e.kind === 'reflection');
    expect(reflections.length).toBeGreaterThan(10);
    let transcripts = 0;
    for (const entry of items) {
      if (entry.kind === 'reflection') {
        const key = session.keys.get(entry.item.key_version);
        expect(key).toBeDefined();
        const text = decryptText(entry.item.text_ciphertext, key as Uint8Array);
        expect(text.length).toBeGreaterThan(0);
        expect(bannedPhrasesIn(text)).toEqual([]);
      } else if (entry.item.transcript_ciphertext && entry.item.key_version) {
        decryptText(entry.item.transcript_ciphertext, session.keys.get(entry.item.key_version) as Uint8Array);
        transcripts += 1;
      }
    }
    // The before/after distress chart has data to show.
    expect(distressPairs(items).length).toBeGreaterThan(0);
    console.log(`journal: ${items.length} items, ${reflections.length} reflections decrypted, ${transcripts} transcripts`);
  });

  it('loads the read-only screens (insights, health, sharing, access history, safety contact)', async () => {
    const insights = await api.insights();
    expect(insights).toBeTruthy();
    const health = await api.health.list();
    expect(Array.isArray(health)).toBe(true);
    const clinicians = await api.sharing.clinicians();
    const requests = await api.sharing.requests();
    const audit = await api.sharing.auditLog();
    expect(Array.isArray(requests)).toBe(true);
    for (const link of clinicians) expect(fingerprint(link.clinician.public_key)).toMatch(/^[0-9a-f]{16}$/);
    for (const e of audit) expect(followsLanguageRule(auditActionLabel(e.action))).toBe(true);
    const contact = await api.safety.getContact();
    expect(contact.phone_e164).toMatch(FICTIONAL_PHONE);
    console.log(
      `screens: ${health.length} health days, ${clinicians.length} clinicians, ${audit.length} audit entries, ` +
        `actions: ${[...new Set(audit.map((e) => e.action))].join(', ')}`,
    );
  });

  it('runs every mock check-in scenario through the results and grounding helpers (nothing is stored)', async () => {
    const scenarios = await api.mlScenarios();
    const names = Object.keys(scenarios.scenarios.checkin ?? {});
    expect(names.length).toBeGreaterThan(0);
    const summary: string[] = [];
    let sawNotSure = false;
    for (const name of names) {
      const a: AnalyzeResponse = await api.checkins.analyze(wav(), png(), name);
      expect(typeof a.audio.speech_detected).toBe('boolean');
      expect(a.audio.confidence).toBeGreaterThanOrEqual(0);
      expect(a.audio.confidence).toBeLessThanOrEqual(1);
      // Everything the app may show or speak follows the language rule.
      for (const text of [a.audio.transcript, a.context?.neutral_reading, a.vision?.description, ...(a.vision?.objects ?? [])]) {
        if (text) expect(bannedPhrasesIn(text)).toEqual([]);
      }
      expect(followsLanguageRule(spokenSummary(a))).toBe(true);
      const steps = buildGroundingSteps(a.vision);
      expect(steps.length).toBe(5);
      if (anyNotSure(a)) sawNotSure = true;
      summary.push(`${name}${anyNotSure(a) ? ' (not sure)' : ''}`);
    }
    expect(sawNotSure).toBe(true);
    console.log(`check-in scenarios: ${summary.join(', ')}`);
  });
});

describe('throwaway patient (every write; deleted at the end)', () => {
  const email = `mobile-integration-${Date.now()}@vera.example`;
  let password = ''; // random, set once libsodium is ready
  const { api, setToken } = newApi();
  let session: SessionData;
  let deleted = false;
  let reflectionText = '';

  afterAll(async () => {
    if (session && !deleted) await api.me.deleteAccount().catch(() => undefined);
  });

  it('registers (new keypair, journal key v1) and signs in again on a "new phone"', async () => {
    password = b64(randomBytes(18));
    session = await registerPatient(api, setToken, { email, password, displayName: 'Integration check (synthetic)' });
    expect(session.user.settings?.current_key_version).toBe(1);
    const second = newApi();
    const again = await loginPatient(second.api, second.setToken, { email, password });
    expect(again.identity.publicKey).toBe(session.identity.publicKey);
    expect(b64(again.keys.get(1) as Uint8Array)).toBe(b64(session.keys.get(1) as Uint8Array));
  });

  it('saves settings', async () => {
    await api.me.updateSettings({ analysis_enabled: true, save_context_transcripts: true, haptics: true });
    const me = await api.me.get();
    expect(me.settings?.save_context_transcripts).toBe(true);
  });

  it('check-in: analyze -> save (encrypted transcript) -> after rating and grounding', async () => {
    const scenarios = await api.mlScenarios();
    const names = Object.keys(scenarios.scenarios.checkin ?? {});
    let a: AnalyzeResponse | null = null;
    for (const name of names) {
      const r = await api.checkins.analyze(wav(), png(), name);
      if (r.audio.speech_detected && r.audio.transcript) {
        a = r;
        break;
      }
    }
    expect(a).not.toBeNull();
    const analysis = a as AnalyzeResponse;
    const key = session.keys.get(1) as Uint8Array;
    const body = buildCheckinBody(analysis, {
      startedAt: new Date(),
      source: 'simulator',
      distressBefore: 4,
      transcriptCiphertext: encryptText(analysis.audio.transcript as string, key),
      keyVersion: 1,
    });
    const saved = await api.checkins.create(body);
    const patched = await api.checkins.update(saved.id, { distress_after: 2, grounding_completed: true });
    expect(patched.distress_after).toBe(2);
    expect(patched.grounding_completed).toBe(true);
    const listed = (await api.checkins.list()).find((c) => c.id === saved.id);
    expect(listed).toBeDefined();
    expect(decryptText(listed?.transcript_ciphertext as string, key)).toBe(analysis.audio.transcript);
  });

  it('quick log: transcribe -> extract -> save -> edit -> delete, and the risk flag', async () => {
    const { text } = await api.reflections.transcribe(wav());
    expect(text.length).toBeGreaterThan(0);
    const extraction = await api.reflections.extract(text);
    expect(['voice', 'vision', 'misreading', 'other']).toContain(extraction.type);
    const key = session.keys.get(1) as Uint8Array;
    const created = await api.reflections.create({
      recorded_at: new Date().toISOString(),
      text_ciphertext: encryptText(text, key),
      key_version: 1,
      type: extraction.type,
      theme: extraction.theme,
      distress_before: 3,
      distress_after: null,
      extracted_distress: extraction.distress,
      triggers: extraction.triggers,
      voice_location: extraction.type === 'voice' ? 'unsure' : null,
      risk_flag: extraction.risk_flag,
    });
    reflectionText = `${text} (edited)`;
    await api.reflections.update(created.id, { text_ciphertext: encryptText(reflectionText, key), key_version: 1 });
    const journal = await api.journal();
    const found = journal.find((e) => e.kind === 'reflection' && e.item.id === created.id);
    expect(found).toBeDefined();
    if (found?.kind === 'reflection') expect(decryptText(found.item.text_ciphertext, key)).toBe(reflectionText);

    const scenarios = await api.mlScenarios();
    const riskName = Object.keys(scenarios.scenarios.reflection ?? {}).find((n) => n.includes('risk'));
    const risky = riskName
      ? await api.reflections.extract('Synthetic demo text.', riskName)
      : await api.reflections.extract(scenarios.risk_demo_phrase ?? 'Synthetic demo text.');
    expect(risky.risk_flag).toBe(true);

    const extra = await api.reflections.create({
      recorded_at: new Date().toISOString(),
      text_ciphertext: encryptText('Synthetic demo entry to delete.', key),
      key_version: 1,
      type: 'other',
      theme: 'Synthetic demo',
      distress_before: null,
      distress_after: null,
      extracted_distress: null,
      triggers: [],
      voice_location: null,
      risk_flag: false,
    });
    await api.reflections.remove(extra.id);
    expect((await api.reflections.list()).some((r) => r.id === extra.id)).toBe(false);
  });

  it('safety: trusted contact and a DRY-RUN text that matches the offline fallback text', async () => {
    expect(server.safety_dry_run).toBe(true);
    const contact = {
      name: 'Ada (synthetic)',
      phone_e164: '+12025550123',
      preset_message: 'This is a Vera demo: please check in with me when you can.',
    };
    await api.safety.putContact(contact);
    expect(await api.safety.getContact()).toMatchObject(contact);
    const openComposer = jest.fn(async () => 'opened' as const);
    for (const coords of [
      { lat: 47.60621, lon: -122.33207, accuracy_m: 25 },
      { lat: null, lon: null, accuracy_m: null },
    ]) {
      const outcome = await textTrustedContact(
        {
          safeMode: true,
          textContact: (c) => api.safety.textContact(c),
          getContact: () => api.safety.getContact(),
          cachedContact: contact,
          openComposer,
        },
        coords,
      );
      expect(outcome.kind).toBe('dry-run');
      if (outcome.kind === 'dry-run') expect(outcome.preview).toBe(buildContactMessage(contact.preset_message, coords));
    }
    expect(openComposer).not.toHaveBeenCalled();
  });

  it('health: refused while sharing is off, shared after connecting, removed by "stop sharing"', async () => {
    const days: HealthDay[] = [
      { date: isoDay(2), sleep_minutes: 412, resting_hr: 61, hrv_ms: 48.5, steps: 7421 },
      { date: isoDay(1), sleep_minutes: 318, resting_hr: 66, hrv_ms: null, steps: 10233 },
    ];
    expect(await syncHealth(api, fakeHealthSource(days), 7)).toEqual({ kind: 'sharingOff' });
    await api.me.updateSettings({ health_sharing_enabled: true });
    expect(await syncHealth(api, fakeHealthSource(days), 7)).toEqual({ kind: 'shared', days: 2 });
    const listed = await api.health.list();
    expect(listed.map((d) => [d.date, d.sleep_minutes, d.steps])).toEqual(days.map((d) => [d.date, d.sleep_minutes, d.steps]));
    await api.health.deleteAll();
    const me = await api.me.get();
    expect(me.settings?.health_sharing_enabled).toBe(false);
    expect(await syncHealth(api, fakeHealthSource(days), 7)).toEqual({ kind: 'sharingOff' });
  });

  it('sharing: invite -> clinician request -> approve with sealed keys -> clinician reads -> revoke -> new key', async () => {
    const invite = await api.sharing.createInvite();
    const clinician = await loginClinician(DEMO_CLINICIAN);
    await clinician.api.request('POST', '/clinician/access-requests', { json: { code: invite.code } });

    const [req] = await api.sharing.requests();
    expect(req.clinician.user_id).toBe(clinician.user.id);
    expect(req.clinician.fingerprint?.toLowerCase()).toBe(fingerprint(req.clinician.public_key));
    const current = (await api.me.get()).settings?.current_key_version ?? 0;
    await api.sharing.approve(req.id, sealAllVersions(session.keys, req.clinician.public_key, current));
    expect((await api.sharing.clinicians()).map((l) => l.clinician.user_id)).toContain(clinician.user.id);

    // The clinician opens the sealed journal key and reads the patient's reflection.
    const pid = session.user.id;
    const grants = await clinician.api.request<{ key_version: number; sealed_key: string }[]>(
      'GET',
      `/clinician/patients/${pid}/keys`,
    );
    const clinicianKey = unseal(grants.find((g) => g.key_version === 1)?.sealed_key as string, clinician.identity);
    expect(b64(clinicianKey)).toBe(b64(session.keys.get(1) as Uint8Array));
    const theirs = await clinician.api.request<{ text_ciphertext: string; key_version: number }[]>(
      'GET',
      `/clinician/patients/${pid}/reflections`,
    );
    expect(theirs.map((r) => decryptText(r.text_ciphertext, clinicianKey))).toContain(reflectionText);

    // Revoke, then a new key version that only the patient can open.
    await api.sharing.revoke(clinician.user.id);
    await expectStatus(clinician.api.request('GET', `/clinician/patients/${pid}/keys`), 403);
    const rotated = await rotateJournalKey(api, session.user, session.identity);
    expect(rotated.version).toBe(2);
    const keyring = await loadKeyring(api, session.identity);
    expect(b64(keyring.get(2) as Uint8Array)).toBe(b64(rotated.key));

    const actions = (await api.sharing.auditLog()).map((e) => e.action);
    for (const a of ['access_requested', 'access_approved', 'downloaded_keys', 'viewed_reflections', 'access_revoked', 'access_refused']) {
      expect(actions).toContain(a);
    }
    console.log(`audit after sharing: ${actions.map(auditActionLabel).join(' | ')}`);
  });

  it('delete all my data: the account is gone and its password no longer works', async () => {
    await api.me.deleteAccount();
    deleted = true;
    const fresh = newApi();
    const failure: unknown = await loginPatient(fresh.api, fresh.setToken, { email, password }).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(AuthFailure);
    expect((failure as AuthFailure).reason).toBe('invalid');
  });
});
