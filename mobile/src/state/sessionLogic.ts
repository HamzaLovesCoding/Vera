/**
 * Account and key handling, exactly as docs/ARCHITECTURE.md ("Cryptography") describes.
 * Kept free of React so it can be tested and reused by scripts.
 */
import { ApiError, NetworkError, type Api } from '../api/client';
import type { KeyGrant, PatientSettings, User } from '../api/types';
import {
  b64,
  cryptoReady,
  decryptPrivateKey,
  derivePasswordKeys,
  encryptPrivateKey,
  generateIdentity,
  identityMatches,
  newJournalKey,
  newKdfSalt,
  sealTo,
  unb64,
  unseal,
  type Identity,
} from '../crypto/vera';
import { S } from '../strings';

/** Journal keys by version. */
export type Keyring = Map<number, Uint8Array>;

export type SessionData = {
  token: string;
  user: User;
  identity: Identity;
  keys: Keyring;
};

export type AuthFailureReason =
  | 'invalid'
  | 'rateLimited'
  | 'emailTaken'
  | 'notPatient'
  | 'key'
  | 'network'
  | 'other';

export class AuthFailure extends Error {
  constructor(
    readonly reason: AuthFailureReason,
    message: string,
  ) {
    super(message);
  }
}

/** Gives the UI a moment to show "working…" before the (blocking) Argon2id call. */
const nextFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 60));

function toAuthFailure(err: unknown, context: 'login' | 'register'): AuthFailure {
  if (err instanceof AuthFailure) return err;
  if (err instanceof NetworkError) return new AuthFailure('network', S.common.errorNetwork);
  if (err instanceof ApiError) {
    if (err.status === 429) return new AuthFailure('rateLimited', S.auth.errorRateLimited);
    if (context === 'login' && (err.status === 401 || err.status === 403)) {
      return new AuthFailure('invalid', S.auth.errorInvalid);
    }
    if (context === 'register' && err.status === 409) return new AuthFailure('emailTaken', S.auth.errorEmailTaken);
    return new AuthFailure('other', err.detail ? S.common.errorWithDetail(err.detail) : S.common.errorGeneric);
  }
  return new AuthFailure('other', S.common.errorGeneric);
}

export function settingsOf(user: User | null | undefined): PatientSettings | null {
  return user?.settings ?? null;
}

/** Opens every grant this phone can open. Grants it can't open are skipped (shown as locked). */
export function openGrants(grants: KeyGrant[], identity: Identity): Keyring {
  const keys: Keyring = new Map();
  for (const grant of grants) {
    try {
      keys.set(grant.key_version, unseal(grant.sealed_key, identity));
    } catch {
      // A grant sealed to another key; leave that version locked.
    }
  }
  return keys;
}

export async function loadKeyring(api: Api, identity: Identity): Promise<Keyring> {
  return openGrants(await api.keys.mine(), identity);
}

/** Seals every journal key version to a clinician (sharing approval). */
export function sealAllVersions(keys: Keyring, recipientPublicKey: string, currentVersion: number): KeyGrant[] {
  const grants: KeyGrant[] = [];
  for (let version = 1; version <= currentVersion; version += 1) {
    const key = keys.get(version);
    if (!key) throw new Error(`Journal key version ${version} is not available on this phone`);
    grants.push({ key_version: version, sealed_key: sealTo(key, recipientPublicKey) });
  }
  return grants;
}

/**
 * Creates journal key version `version` sealed to the patient and to every active clinician
 * (GET /keys/recipients), and uploads it (POST /keys/journal).
 */
export async function createJournalKeyVersion(
  api: Api,
  user: User,
  identity: Identity,
  version: number,
): Promise<Uint8Array> {
  const key = newJournalKey();
  let recipients: { user_id: string; public_key: string }[] = [];
  if (version > 1) {
    recipients = await api.keys.recipients();
  }
  if (!recipients.some((r) => r.user_id === user.id)) {
    recipients = [{ user_id: user.id, public_key: identity.publicKey }, ...recipients];
  }
  const grants = recipients.map((r) => ({
    recipient_user_id: r.user_id,
    // Always seal to our own key for ourselves, whatever the server lists.
    sealed_key: sealTo(key, r.user_id === user.id ? identity.publicKey : r.public_key),
  }));
  await api.keys.createVersion(version, grants);
  return key;
}

export async function registerPatient(
  api: Api,
  setToken: (token: string | null) => void,
  input: { email: string; password: string; displayName: string },
): Promise<SessionData> {
  try {
    await cryptoReady();
    await nextFrame();
    const kdfSalt = newKdfSalt();
    const { kek, authKey } = derivePasswordKeys(input.password, kdfSalt);
    const identity = generateIdentity();
    const res = await api.auth.register({
      email: input.email.trim(),
      password_auth_key: authKey,
      role: 'patient',
      display_name: input.displayName.trim(),
      kdf_salt: kdfSalt,
      public_key: identity.publicKey,
      encrypted_private_key: encryptPrivateKey(identity.secretKey, kek),
    });
    kek.fill(0);
    setToken(res.access_token);
    const key = await createJournalKeyVersion(api, res.user, identity, 1);
    const user = await api.me.get();
    return { token: res.access_token, user, identity, keys: new Map([[1, key]]) };
  } catch (err) {
    throw toAuthFailure(err, 'register');
  }
}

export async function loginPatient(
  api: Api,
  setToken: (token: string | null) => void,
  input: { email: string; password: string },
): Promise<SessionData> {
  try {
    await cryptoReady();
    const email = input.email.trim();
    const params = await api.auth.params(email);
    await nextFrame();
    const { kek, authKey } = derivePasswordKeys(input.password, params.kdf_salt, params.opslimit, params.memlimit);
    const res = await api.auth.login(email, authKey);
    if (res.user.role !== 'patient') {
      kek.fill(0);
      throw new AuthFailure('notPatient', S.auth.errorNotPatient);
    }
    let secretKey: Uint8Array;
    try {
      secretKey = decryptPrivateKey(res.encrypted_private_key, kek);
    } catch {
      throw new AuthFailure('key', S.auth.errorKey);
    } finally {
      kek.fill(0);
    }
    const identity: Identity = { publicKey: res.public_key, secretKey };
    if (!identityMatches(identity)) throw new AuthFailure('key', S.auth.errorKey);
    setToken(res.access_token);
    let user = await api.me.get();
    let keys = await loadKeyring(api, identity);
    if ((user.settings?.current_key_version ?? 0) === 0) {
      keys = new Map([[1, await createJournalKeyVersion(api, user, identity, 1)]]);
      user = await api.me.get();
    }
    return { token: res.access_token, user, identity, keys };
  } catch (err) {
    setToken(null);
    throw toAuthFailure(err, 'login');
  }
}

/** After a revoke: a new journal key version for all future entries. */
export async function rotateJournalKey(api: Api, user: User, identity: Identity): Promise<{ version: number; key: Uint8Array }> {
  const current = (await api.me.get()).settings?.current_key_version ?? 0;
  const version = current + 1;
  const key = await createJournalKeyVersion(api, user, identity, version);
  return { version, key };
}

// ---- what the phone keeps in the secure store ------------------------------------------------

export type StoredSession = { token: string; user: User };
export type StoredIdentity = { userId: string; publicKey: string; secretKey: string };

export function serializeIdentity(userId: string, identity: Identity): string {
  const value: StoredIdentity = { userId, publicKey: identity.publicKey, secretKey: b64(identity.secretKey) };
  return JSON.stringify(value);
}

export function parseIdentity(raw: string | null, userId: string): Identity | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as StoredIdentity;
    if (value.userId !== userId) return null;
    return { publicKey: value.publicKey, secretKey: unb64(value.secretKey) };
  } catch {
    return null;
  }
}

export function parseStoredSession(raw: string | null): StoredSession | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as StoredSession;
    return value && typeof value.token === 'string' && value.user && typeof value.user.id === 'string' ? value : null;
  } catch {
    return null;
  }
}
