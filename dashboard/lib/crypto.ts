// Cryptography for the dashboard, matching docs/ARCHITECTURE.md exactly.
//
//  1. Password -> keys: seed = crypto_pwhash(64, password, kdf_salt, OPSLIMIT_INTERACTIVE,
//     MEMLIMIT_INTERACTIVE, ALG_ARGON2ID13); kek = seed[0:32] (never leaves the browser);
//     password_auth_key = base64(seed[32:64]) (sent to the server as the login secret).
//  2. Identity keypair: X25519 from crypto_box_keypair(). The private key is stored on the
//     server as "v1:" + base64(nonce24 || crypto_secretbox_easy(sk, nonce, kek)).
//  3. Journal keys (JK): sealed to this clinician with crypto_box_seal; free text is
//     "v1:" + base64(nonce24 || crypto_secretbox_easy(utf8(text), nonce, JK)).
//  Fingerprint = first 16 hex chars of BLAKE2b-256 (crypto_generichash(32, pk)).
//  All binary values are standard base64 with padding (base64_variants.ORIGINAL).

import type sodiumModule from "libsodium-wrappers-sumo";

export type Sodium = typeof sodiumModule;

export const V1_PREFIX = "v1:";
export const KDF_SALT_BYTES = 16;
export const SEED_BYTES = 64;
export const KEY_BYTES = 32;
export const FINGERPRINT_HEX_CHARS = 16;

/** The input wasn't in a format this code understands (bad prefix, bad base64, wrong size). */
export class CryptoFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CryptoFormatError";
  }
}

/** Authentication failed: wrong key, or the ciphertext was changed. */
export class DecryptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DecryptionError";
  }
}

let sodiumPromise: Promise<Sodium> | null = null;

/** Loads libsodium (WebAssembly) once and waits until it is ready. */
export function loadSodium(): Promise<Sodium> {
  if (!sodiumPromise) {
    sodiumPromise = import("libsodium-wrappers-sumo").then(async (mod) => {
      const sodium = ((mod as { default?: Sodium }).default ?? mod) as Sodium;
      await sodium.ready;
      return sodium;
    });
    // If loading fails, allow a later retry instead of caching the failure.
    sodiumPromise.catch(() => {
      sodiumPromise = null;
    });
  }
  return sodiumPromise;
}

/** Best-effort wipe of secret bytes (JavaScript can't guarantee no copies exist). */
export function wipe(bytes: Uint8Array | null | undefined): void {
  if (bytes) bytes.fill(0);
}

function b64(s: Sodium, bytes: Uint8Array): string {
  return s.to_base64(bytes, s.base64_variants.ORIGINAL);
}

function unb64(s: Sodium, value: unknown, what: string): Uint8Array {
  if (typeof value !== "string" || value.length === 0) {
    throw new CryptoFormatError(`${what} is missing`);
  }
  try {
    return s.from_base64(value, s.base64_variants.ORIGINAL);
  } catch {
    throw new CryptoFormatError(`${what} is not valid base64`);
  }
}

export async function toBase64(bytes: Uint8Array): Promise<string> {
  return b64(await loadSodium(), bytes);
}

export async function fromBase64(value: string, what = "value"): Promise<Uint8Array> {
  return unb64(await loadSodium(), value, what);
}

// ---------------------------------------------------------------------------
// 1. Password -> keys
// ---------------------------------------------------------------------------

export interface KdfLimits {
  opslimit?: number;
  memlimit?: number;
  alg?: string;
}

export interface DerivedKeys {
  /** Key-encryption key. Stays in this browser; wipe it when done. */
  kek: Uint8Array;
  /** base64(seed[32:64]), the login secret the server checks. */
  passwordAuthKey: string;
}

/** A fresh random 16-byte salt for registration, as base64. */
export async function newKdfSalt(): Promise<string> {
  const s = await loadSodium();
  return b64(s, s.randombytes_buf(KDF_SALT_BYTES));
}

/**
 * Accepts the server's limits only if they are at least the contract's interactive
 * limits (so a server can't quietly weaken the hash) and not absurdly large.
 */
function checkLimits(s: Sodium, limits?: KdfLimits): { opslimit: number; memlimit: number } {
  const opslimit = limits?.opslimit ?? s.crypto_pwhash_OPSLIMIT_INTERACTIVE;
  const memlimit = limits?.memlimit ?? s.crypto_pwhash_MEMLIMIT_INTERACTIVE;
  if (limits?.alg !== undefined && limits.alg !== "argon2id13") {
    throw new CryptoFormatError(`unsupported key algorithm: ${limits.alg}`);
  }
  if (
    !Number.isInteger(opslimit) ||
    !Number.isInteger(memlimit) ||
    opslimit < s.crypto_pwhash_OPSLIMIT_INTERACTIVE ||
    memlimit < s.crypto_pwhash_MEMLIMIT_INTERACTIVE ||
    opslimit > s.crypto_pwhash_OPSLIMIT_SENSITIVE ||
    memlimit > s.crypto_pwhash_MEMLIMIT_MODERATE
  ) {
    throw new CryptoFormatError("unsupported key-derivation limits");
  }
  return { opslimit, memlimit };
}

/** Argon2id(password, salt) -> 64-byte seed, split into kek (local) and password_auth_key. */
export async function deriveKeys(password: string, kdfSaltB64: string, limits?: KdfLimits): Promise<DerivedKeys> {
  const s = await loadSodium();
  const salt = unb64(s, kdfSaltB64, "kdf_salt");
  if (salt.length !== s.crypto_pwhash_SALTBYTES) {
    throw new CryptoFormatError(`kdf_salt must be ${s.crypto_pwhash_SALTBYTES} bytes`);
  }
  const { opslimit, memlimit } = checkLimits(s, limits);
  const seed = s.crypto_pwhash(SEED_BYTES, password, salt, opslimit, memlimit, s.crypto_pwhash_ALG_ARGON2ID13);
  const kek = seed.slice(0, KEY_BYTES);
  const authBytes = seed.slice(KEY_BYTES, SEED_BYTES);
  const passwordAuthKey = b64(s, authBytes);
  wipe(seed);
  wipe(authBytes);
  return { kek, passwordAuthKey };
}

// ---------------------------------------------------------------------------
// "v1:" secretbox format
// ---------------------------------------------------------------------------

function sealV1(s: Sodium, message: Uint8Array, key: Uint8Array): string {
  if (key.length !== s.crypto_secretbox_KEYBYTES) throw new CryptoFormatError("key must be 32 bytes");
  const nonce = s.randombytes_buf(s.crypto_secretbox_NONCEBYTES);
  const box = s.crypto_secretbox_easy(message, nonce, key);
  const out = new Uint8Array(nonce.length + box.length);
  out.set(nonce, 0);
  out.set(box, nonce.length);
  return V1_PREFIX + b64(s, out);
}

function openV1(s: Sodium, payload: unknown, key: Uint8Array): Uint8Array {
  if (typeof payload !== "string" || !payload.startsWith(V1_PREFIX)) {
    throw new CryptoFormatError('expected a "v1:" payload');
  }
  if (key.length !== s.crypto_secretbox_KEYBYTES) throw new CryptoFormatError("key must be 32 bytes");
  const raw = unb64(s, payload.slice(V1_PREFIX.length), "ciphertext");
  const nonceBytes = s.crypto_secretbox_NONCEBYTES;
  if (raw.length < nonceBytes + s.crypto_secretbox_MACBYTES) {
    throw new CryptoFormatError("ciphertext is too short");
  }
  const nonce = raw.slice(0, nonceBytes);
  const box = raw.slice(nonceBytes);
  try {
    return s.crypto_secretbox_open_easy(box, nonce, key);
  } catch {
    throw new DecryptionError("could not decrypt: wrong key or damaged data");
  }
}

/** Encrypts bytes with a 32-byte key into the "v1:" format. */
export async function encryptBytesV1(message: Uint8Array, key: Uint8Array): Promise<string> {
  return sealV1(await loadSodium(), message, key);
}

/** Opens a "v1:" payload with a 32-byte key. Throws DecryptionError on a wrong key. */
export async function decryptBytesV1(payload: string, key: Uint8Array): Promise<Uint8Array> {
  return openV1(await loadSodium(), payload, key);
}

/** Encrypts UTF-8 text into the "v1:" format (used by tests and the smoke check). */
export async function encryptTextV1(text: string, key: Uint8Array): Promise<string> {
  return sealV1(await loadSodium(), new TextEncoder().encode(text), key);
}

/** Decrypts "v1:" free text (reflections, transcripts) with a journal key. */
export async function decryptTextV1(payload: string, key: Uint8Array): Promise<string> {
  const bytes = openV1(await loadSodium(), payload, key);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new DecryptionError("decrypted bytes are not valid UTF-8 text");
  } finally {
    wipe(bytes);
  }
}

// ---------------------------------------------------------------------------
// 2. Identity keypair
// ---------------------------------------------------------------------------

export interface IdentityKeys {
  publicKey: Uint8Array;
  privateKey: Uint8Array;
}

export async function newIdentityKeypair(): Promise<IdentityKeys> {
  const s = await loadSodium();
  const kp = s.crypto_box_keypair();
  return { publicKey: kp.publicKey, privateKey: kp.privateKey };
}

/** "v1:" + base64(nonce24 || crypto_secretbox_easy(sk, nonce, kek)) */
export async function encryptPrivateKey(privateKey: Uint8Array, kek: Uint8Array): Promise<string> {
  const s = await loadSodium();
  if (privateKey.length !== s.crypto_box_SECRETKEYBYTES) throw new CryptoFormatError("private key must be 32 bytes");
  return sealV1(s, privateKey, kek);
}

export async function decryptPrivateKey(encryptedPrivateKey: string, kek: Uint8Array): Promise<Uint8Array> {
  const s = await loadSodium();
  const sk = openV1(s, encryptedPrivateKey, kek);
  if (sk.length !== s.crypto_box_SECRETKEYBYTES) {
    wipe(sk);
    throw new CryptoFormatError("decrypted private key has the wrong length");
  }
  return sk;
}

/** Recomputes the X25519 public key from a private key. */
export async function publicKeyFromPrivate(privateKey: Uint8Array): Promise<Uint8Array> {
  const s = await loadSodium();
  return s.crypto_scalarmult_base(privateKey);
}

export async function bytesEqual(a: Uint8Array, b: Uint8Array): Promise<boolean> {
  if (a.length !== b.length) return false;
  const s = await loadSodium();
  return s.memcmp(a, b);
}

// ---------------------------------------------------------------------------
// 3. Journal keys (sealed boxes)
// ---------------------------------------------------------------------------

/** base64(crypto_box_seal(message, recipient_public_key)) */
export async function sealToPublicKey(message: Uint8Array, recipientPublicKey: Uint8Array): Promise<string> {
  const s = await loadSodium();
  return b64(s, s.crypto_box_seal(message, recipientPublicKey));
}

/** Opens a journal-key grant sealed to this clinician. Returns the 32-byte JK. */
export async function unsealJournalKey(
  sealedKeyB64: string,
  publicKey: Uint8Array,
  privateKey: Uint8Array,
): Promise<Uint8Array> {
  const s = await loadSodium();
  const sealed = unb64(s, sealedKeyB64, "sealed_key");
  let jk: Uint8Array;
  try {
    jk = s.crypto_box_seal_open(sealed, publicKey, privateKey);
  } catch {
    throw new DecryptionError("this key grant was not sealed to your key");
  }
  if (jk.length !== KEY_BYTES) {
    wipe(jk);
    throw new CryptoFormatError("journal key has the wrong length");
  }
  return jk;
}

// ---------------------------------------------------------------------------
// Fingerprints
// ---------------------------------------------------------------------------

/** First 16 hex chars of BLAKE2b-256(public key). Accepts raw bytes or base64. */
export async function fingerprintOf(publicKey: Uint8Array | string): Promise<string> {
  const s = await loadSodium();
  const pk = typeof publicKey === "string" ? unb64(s, publicKey, "public_key") : publicKey;
  return s.to_hex(s.crypto_generichash(32, pk, null)).slice(0, FINGERPRINT_HEX_CHARS);
}

/** "a1b2c3d4e5f6a7b8" -> "a1b2 c3d4 e5f6 a7b8" (easier to compare out loud). */
export function groupFingerprint(fingerprint: string): string {
  return (fingerprint.match(/.{1,4}/g) ?? []).join(" ");
}

/** Spells a fingerprint one character at a time, for screen readers. */
export function spellFingerprint(fingerprint: string): string {
  return (fingerprint.match(/.{1,4}/g) ?? []).map((group) => group.split("").join(" ")).join(", ");
}
