/**
 * Register, log in on a "new phone", share with a clinician and rotate keys, against an in-memory
 * fake server that stores only what the real one stores (no network). Checks that the server never
 * receives the password or any key in the clear.
 */
import { ApiError, type Api } from '../src/api/client';
import type { KeyGrant, RegisterBody, User } from '../src/api/types';
import { decryptText, encryptText, generateIdentity, unseal, type Identity } from '../src/crypto/vera';
import {
  AuthFailure,
  loginPatient,
  openGrants,
  parseIdentity,
  parseStoredSession,
  registerPatient,
  rotateJournalKey,
  sealAllVersions,
  serializeIdentity,
} from '../src/state/sessionLogic';

type Grant = { version: number; recipient: string; sealed: string };

function fakeServer() {
  const s = {
    registered: null as RegisterBody | null,
    user: null as User | null,
    currentVersion: 0,
    grants: [] as Grant[],
    clinicians: [] as { user_id: string; public_key: string }[],
    requests: [] as string[],
  };
  const me = (): User => ({
    ...(s.user as User),
    settings: {
      analysis_enabled: true,
      save_context_transcripts: false,
      earbud_audio: false,
      haptics: true,
      health_sharing_enabled: false,
      current_key_version: s.currentVersion,
    },
  });
  const api = {
    auth: {
      register: async (body: RegisterBody) => {
        s.requests.push(JSON.stringify(body));
        s.registered = body;
        s.user = { id: 'patient-1', email: body.email, role: 'patient', display_name: body.display_name, is_synthetic: false };
        return { access_token: 'token-1', token_type: 'bearer', user: me() };
      },
      params: async () => ({ kdf_salt: s.registered!.kdf_salt, opslimit: 2, memlimit: 67108864, alg: 'argon2id13' }),
      login: async (_email: string, key: string) => {
        s.requests.push(key);
        if (key !== s.registered!.password_auth_key) throw new ApiError(401, 'Invalid email or password');
        return {
          access_token: 'token-2',
          token_type: 'bearer',
          user: me(),
          kdf_salt: s.registered!.kdf_salt,
          public_key: s.registered!.public_key,
          encrypted_private_key: s.registered!.encrypted_private_key,
        };
      },
    },
    me: { get: async () => me() },
    keys: {
      mine: async (): Promise<KeyGrant[]> =>
        s.grants.filter((g) => g.recipient === 'patient-1').map((g) => ({ key_version: g.version, sealed_key: g.sealed })),
      recipients: async () => [{ user_id: 'patient-1', public_key: s.registered!.public_key }, ...s.clinicians],
      createVersion: async (version: number, grants: { recipient_user_id: string; sealed_key: string }[]) => {
        if (version !== s.currentVersion + 1) throw new ApiError(409, 'key_version must be current + 1');
        s.requests.push(JSON.stringify(grants));
        for (const g of grants) s.grants.push({ version, recipient: g.recipient_user_id, sealed: g.sealed_key });
        s.currentVersion = version;
      },
    },
  } as unknown as Api;
  return { s, api };
}

const PASSWORD = 'a long practice password';

test('register: the server gets an auth key, a salt, a public key and an encrypted private key only', async () => {
  const { s, api } = fakeServer();
  const tokens: (string | null)[] = [];
  const session = await registerPatient(api, (t) => tokens.push(t), { email: ' ana@example.org ', password: PASSWORD, displayName: ' Ana ' });

  expect(tokens).toEqual(['token-1']);
  expect(s.registered).toMatchObject({ email: 'ana@example.org', role: 'patient', display_name: 'Ana' });
  expect(s.registered!.encrypted_private_key.startsWith('v1:')).toBe(true);
  expect(s.requests.join(' ')).not.toContain(PASSWORD);
  // Journal key v1 is sealed to the patient only.
  expect(s.currentVersion).toBe(1);
  expect(s.grants).toHaveLength(1);
  expect(unseal(s.grants[0].sealed, session.identity)).toEqual(session.keys.get(1));
});

test('login on a new phone recovers the identity and the journal key', async () => {
  const { s, api } = fakeServer();
  const first = await registerPatient(api, () => undefined, { email: 'ana@example.org', password: PASSWORD, displayName: 'Ana' });
  const journalEntry = encryptText('Heard voices near the window.', first.keys.get(1)!);

  const second = await loginPatient(api, () => undefined, { email: 'ana@example.org', password: PASSWORD });
  expect(second.identity.publicKey).toBe(first.identity.publicKey);
  expect(second.identity.secretKey).toEqual(first.identity.secretKey);
  expect(decryptText(journalEntry, second.keys.get(1)!)).toBe('Heard voices near the window.');
  expect(s.currentVersion).toBe(1); // no new key version was created
});

test('wrong password: a calm "invalid" failure and no token kept', async () => {
  const { api } = fakeServer();
  await registerPatient(api, () => undefined, { email: 'ana@example.org', password: PASSWORD, displayName: 'Ana' });
  const tokens: (string | null)[] = [];
  const attempt = loginPatient(api, (t) => tokens.push(t), { email: 'ana@example.org', password: 'not the password' });
  await expect(attempt).rejects.toBeInstanceOf(AuthFailure);
  await expect(attempt).rejects.toMatchObject({ reason: 'invalid' });
  expect(tokens).toEqual([null]);
});

test('approve a clinician (seal every version), then rotate after a revoke', async () => {
  const { s, api } = fakeServer();
  const session = await registerPatient(api, () => undefined, { email: 'ana@example.org', password: PASSWORD, displayName: 'Ana' });
  const clinician: Identity = generateIdentity();

  const grants = sealAllVersions(session.keys, clinician.publicKey, 1);
  expect(grants.map((g) => g.key_version)).toEqual([1]);
  expect(openGrants(grants, clinician).get(1)).toEqual(session.keys.get(1));
  expect(() => sealAllVersions(session.keys, clinician.publicKey, 2)).toThrow();

  // While shared, a new version is sealed to the clinician too ...
  s.clinicians = [{ user_id: 'clinician-1', public_key: clinician.publicKey }];
  const v2 = await rotateJournalKey(api, s.user!, session.identity);
  expect(v2.version).toBe(2);
  expect(s.grants.filter((g) => g.version === 2).map((g) => g.recipient).sort()).toEqual(['clinician-1', 'patient-1']);

  // ... and after the revoke the next version is sealed to the patient only.
  s.clinicians = [];
  const v3 = await rotateJournalKey(api, s.user!, session.identity);
  expect(v3.version).toBe(3);
  expect(s.grants.filter((g) => g.version === 3).map((g) => g.recipient)).toEqual(['patient-1']);
  const mine = openGrants(await api.keys.mine(), session.identity);
  expect([...mine.keys()].sort()).toEqual([1, 2, 3]);
  expect(openGrants(s.grants.filter((g) => g.version === 3).map((g) => ({ key_version: 3, sealed_key: g.sealed })), clinician).size).toBe(0);
});

test('stored identity and session are checked before use', () => {
  const identity = generateIdentity();
  const raw = serializeIdentity('patient-1', identity);
  expect(parseIdentity(raw, 'patient-1')).toEqual(identity);
  expect(parseIdentity(raw, 'someone-else')).toBeNull();
  expect(parseIdentity('{not json', 'patient-1')).toBeNull();
  expect(parseStoredSession(JSON.stringify({ token: 't', user: { id: 'u' } }))).toMatchObject({ token: 't' });
  expect(parseStoredSession(JSON.stringify({ token: 1 }))).toBeNull();
  expect(parseStoredSession(null)).toBeNull();
});
