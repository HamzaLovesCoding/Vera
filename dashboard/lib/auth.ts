// Sign-in and registration, following docs/ARCHITECTURE.md section "Cryptography".
// The password is only ever used here, in the browser, to derive keys.

import { api as defaultApi, ApiError, type ApiClient } from "./api";
import {
  bytesEqual,
  CryptoFormatError,
  decryptPrivateKey,
  deriveKeys,
  encryptPrivateKey,
  fingerprintOf,
  fromBase64,
  newIdentityKeypair,
  newKdfSalt,
  publicKeyFromPrivate,
  toBase64,
  wipe,
} from "./crypto";
import { session as defaultSession, type SessionStore } from "./session";

export type AuthFailure =
  | "bad-credentials"
  | "not-clinician"
  | "key-unlock-failed"
  | "unsupported-params"
  | "email-taken"
  | "rate-limited";

export class AuthError extends Error {
  readonly reason: AuthFailure;

  constructor(reason: AuthFailure) {
    super(reason);
    this.name = "AuthError";
    this.reason = reason;
  }
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

interface Deps {
  api?: ApiClient;
  session?: SessionStore;
}

/** Derives keys from the password, signs in, and unlocks the private key in memory. */
export async function signIn(emailInput: string, password: string, deps: Deps = {}): Promise<void> {
  const client = deps.api ?? defaultApi;
  const store = deps.session ?? defaultSession;
  const email = normalizeEmail(emailInput);

  const params = await client.authParams(email);
  let kek: Uint8Array | null = null;
  let privateKey: Uint8Array | null = null;
  try {
    let passwordAuthKey: string;
    try {
      ({ kek, passwordAuthKey } = await deriveKeys(password, params.kdf_salt, params));
    } catch (error) {
      if (error instanceof CryptoFormatError) throw new AuthError("unsupported-params");
      throw error;
    }

    let res;
    try {
      res = await client.login(email, passwordAuthKey);
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 404 || error.status === 400)) {
        throw new AuthError("bad-credentials");
      }
      if (error instanceof ApiError && error.status === 429) throw new AuthError("rate-limited");
      throw error;
    }
    if (res.user.role !== "clinician") throw new AuthError("not-clinician");

    try {
      privateKey = await decryptPrivateKey(res.encrypted_private_key, kek);
    } catch {
      throw new AuthError("key-unlock-failed");
    }
    // Show the fingerprint of the key we actually hold, not just what the server says.
    const publicKey = await publicKeyFromPrivate(privateKey);
    let serverKeyMismatch = true;
    try {
      serverKeyMismatch = !(await bytesEqual(publicKey, await fromBase64(res.public_key, "public_key")));
    } catch {
      serverKeyMismatch = true;
    }
    store.start({
      token: res.access_token,
      user: res.user,
      publicKey,
      privateKey,
      fingerprint: await fingerprintOf(publicKey),
      serverKeyMismatch,
    });
    privateKey = null; // now owned by the session
  } finally {
    wipe(kek);
    wipe(privateKey);
  }
}

export interface RegisterInput {
  displayName: string;
  email: string;
  password: string;
}

/** Creates the keys in the browser and registers a clinician account. */
export async function registerClinician(input: RegisterInput, deps: Deps = {}): Promise<void> {
  const client = deps.api ?? defaultApi;
  const store = deps.session ?? defaultSession;
  const email = normalizeEmail(input.email);

  const kdfSalt = await newKdfSalt();
  const { kek, passwordAuthKey } = await deriveKeys(input.password, kdfSalt);
  const { privateKey } = await newIdentityKeypair();
  let handedToSession = false;
  try {
    const publicKey = await publicKeyFromPrivate(privateKey);
    const encryptedPrivateKey = await encryptPrivateKey(privateKey, kek);
    let res;
    try {
      res = await client.register({
        email,
        password_auth_key: passwordAuthKey,
        role: "clinician",
        display_name: input.displayName.trim(),
        kdf_salt: kdfSalt,
        public_key: await toBase64(publicKey),
        encrypted_private_key: encryptedPrivateKey,
      });
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) throw new AuthError("email-taken");
      if (error instanceof ApiError && error.status === 429) throw new AuthError("rate-limited");
      throw error;
    }
    store.start({
      token: res.access_token,
      user: res.user,
      publicKey,
      privateKey,
      fingerprint: await fingerprintOf(publicKey),
      serverKeyMismatch: false,
    });
    handedToSession = true; // the session owns (and later wipes) the private key
  } finally {
    wipe(kek);
    if (!handedToSession) wipe(privateKey);
  }
}
