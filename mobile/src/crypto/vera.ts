/**
 * Vera's end-to-end crypto, exactly as specified in docs/ARCHITECTURE.md ("Cryptography").
 *
 * - Password -> Argon2id (crypto_pwhash, 64 bytes) -> kek = seed[0:32] (stays on the phone),
 *   auth_key = base64(seed[32:64]) (the login secret the server stores a hash of).
 * - Identity: X25519 keypair (crypto_box_keypair). The secret key is backed up to the server as
 *   "v1:" + base64(nonce24 || crypto_secretbox_easy(sk, nonce, kek)).
 * - Journal key (JK, 32 random bytes, versioned): free text is stored as
 *   "v1:" + base64(nonce24 || crypto_secretbox_easy(utf8(text), nonce, JK)).
 * - Sharing a JK: base64(crypto_box_seal(JK, recipient_public_key)).
 * - Fingerprint: first 16 hex chars of crypto_generichash(32, public_key) (BLAKE2b-256).
 *
 * All binary values are standard base64 WITH padding (base64_variants.ORIGINAL).
 *
 * Only functions that react-native-libsodium offers on BOTH native (JSI) and web
 * (libsodium-wrappers-sumo) are used here.
 */
import sodium, { loadSumoVersion, ready } from 'react-native-libsodium';

import { bytesToBase64, base64ToBytes } from '../util/base64';
import { utf8Decode, utf8Encode } from '../util/utf8';

// Web only: crypto_pwhash is in the "sumo" build of libsodium. No-op on iOS/Android.
loadSumoVersion();

export const V1_PREFIX = 'v1:';
export const KDF_SALT_BYTES = 16;
export const SEED_BYTES = 64;
export const KEY_BYTES = 32;
export const NONCE_BYTES = 24;
export const MAC_BYTES = 16;
export const SEAL_OVERHEAD = 48;

/** Argon2id INTERACTIVE limits (libsodium constants; the same on every platform). */
export const OPSLIMIT_INTERACTIVE = 2;
export const MEMLIMIT_INTERACTIVE = 67108864;
/** Upper bounds we accept from the server, so a bad server can't freeze the phone. */
const OPSLIMIT_MAX = 8;
const MEMLIMIT_MAX = 268435456;

let readyPromise: Promise<void> | null = null;

/** Resolves once libsodium is usable. Call (and await) before any other function here. */
export function cryptoReady(): Promise<void> {
  if (!readyPromise) readyPromise = Promise.resolve(ready).then(() => undefined);
  return readyPromise;
}

export class CryptoError extends Error {}

export const b64 = (bytes: Uint8Array): string => bytesToBase64(bytes);
export const unb64 = (value: string): Uint8Array => base64ToBytes(value);

export function randomBytes(length: number): Uint8Array {
  return sodium.randombytes_buf(length) as Uint8Array;
}

export function newKdfSalt(): string {
  return b64(randomBytes(KDF_SALT_BYTES));
}

export type DerivedKeys = {
  /** Key-encryption key: never leaves the phone. */
  kek: Uint8Array;
  /** Base64 login secret sent to the server instead of the password. */
  authKey: string;
};

/**
 * Turns the password into the two keys. The server's opslimit/memlimit must be at least the
 * INTERACTIVE values (so a bad server can't make the keys weaker) and at most a sane upper bound.
 */
export function derivePasswordKeys(
  password: string,
  kdfSaltB64: string,
  opslimit: number = OPSLIMIT_INTERACTIVE,
  memlimit: number = MEMLIMIT_INTERACTIVE,
): DerivedKeys {
  const salt = unb64(kdfSaltB64);
  if (salt.length !== KDF_SALT_BYTES) throw new CryptoError('kdf_salt must be 16 bytes');
  if (opslimit < OPSLIMIT_INTERACTIVE || opslimit > OPSLIMIT_MAX) throw new CryptoError('Unsafe opslimit');
  if (memlimit < MEMLIMIT_INTERACTIVE || memlimit > MEMLIMIT_MAX) throw new CryptoError('Unsafe memlimit');
  const seed = sodium.crypto_pwhash(
    SEED_BYTES,
    password,
    salt,
    opslimit,
    memlimit,
    sodium.crypto_pwhash_ALG_ARGON2ID13,
  ) as Uint8Array;
  return { kek: seed.slice(0, 32), authKey: b64(seed.slice(32, 64)) };
}

export type Identity = { publicKey: string; secretKey: Uint8Array };

export function generateIdentity(): Identity {
  const kp = sodium.crypto_box_keypair() as { publicKey: Uint8Array; privateKey: Uint8Array };
  return { publicKey: b64(kp.publicKey), secretKey: kp.privateKey };
}

/** "v1:" + base64(nonce24 || crypto_secretbox_easy(message, nonce, key)). */
export function secretboxV1Seal(message: Uint8Array | string, key: Uint8Array): string {
  if (key.length !== KEY_BYTES) throw new CryptoError('Key must be 32 bytes');
  const nonce = randomBytes(NONCE_BYTES);
  const bytes = typeof message === 'string' ? utf8Encode(message) : message;
  const box = sodium.crypto_secretbox_easy(bytes, nonce, key) as Uint8Array;
  const out = new Uint8Array(nonce.length + box.length);
  out.set(nonce, 0);
  out.set(box, nonce.length);
  return V1_PREFIX + b64(out);
}

/** Opens a "v1:" secretbox blob. Throws CryptoError when the key is wrong or data was changed. */
export function secretboxV1Open(blob: string, key: Uint8Array): Uint8Array {
  if (!blob.startsWith(V1_PREFIX)) throw new CryptoError('Unknown ciphertext format');
  const raw = unb64(blob.slice(V1_PREFIX.length));
  if (raw.length < NONCE_BYTES + MAC_BYTES) throw new CryptoError('Ciphertext too short');
  const nonce = raw.slice(0, NONCE_BYTES);
  const box = raw.slice(NONCE_BYTES);
  try {
    return sodium.crypto_secretbox_open_easy(box, nonce, key) as Uint8Array;
  } catch {
    throw new CryptoError('Could not decrypt');
  }
}

export function encryptText(text: string, journalKey: Uint8Array): string {
  return secretboxV1Seal(utf8Encode(text), journalKey);
}

export function decryptText(blob: string, journalKey: Uint8Array): string {
  return utf8Decode(secretboxV1Open(blob, journalKey));
}

export function encryptPrivateKey(secretKey: Uint8Array, kek: Uint8Array): string {
  return secretboxV1Seal(secretKey, kek);
}

export function decryptPrivateKey(blob: string, kek: Uint8Array): Uint8Array {
  const sk = secretboxV1Open(blob, kek);
  if (sk.length !== KEY_BYTES) throw new CryptoError('Private key has the wrong length');
  return sk;
}

/** base64(crypto_box_seal(message, recipientPublicKey)). */
export function sealTo(message: Uint8Array, recipientPublicKeyB64: string): string {
  const pk = unb64(recipientPublicKeyB64);
  if (pk.length !== KEY_BYTES) throw new CryptoError('Public key must be 32 bytes');
  return b64(sodium.crypto_box_seal(message, pk) as Uint8Array);
}

export function unseal(sealedB64: string, identity: Identity): Uint8Array {
  try {
    return sodium.crypto_box_seal_open(unb64(sealedB64), unb64(identity.publicKey), identity.secretKey) as Uint8Array;
  } catch {
    throw new CryptoError('Could not open sealed key');
  }
}

/** True when the secret key really belongs to the public key (seal a test value and open it). */
export function identityMatches(identity: Identity): boolean {
  try {
    const probe = randomBytes(16);
    const opened = unseal(sealTo(probe, identity.publicKey), identity);
    return opened.length === probe.length && opened.every((v, i) => v === probe[i]);
  } catch {
    return false;
  }
}

export function newJournalKey(): Uint8Array {
  return randomBytes(KEY_BYTES);
}

/** First 16 hex chars of BLAKE2b-256(public key). */
export function fingerprint(publicKeyB64: string): string {
  const digest = sodium.crypto_generichash(32, unb64(publicKeyB64), null) as Uint8Array;
  let hex = '';
  for (const byte of digest) hex += byte.toString(16).padStart(2, '0');
  return hex.slice(0, 16);
}
