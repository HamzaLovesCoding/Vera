/**
 * Client-side end-to-end encryption with libsodium.
 *
 * Must stay byte-compatible with backend/e2e_reference.py (which the backend
 * tests use to prove the scheme) and dashboard/src/lib/e2e.ts.
 *
 *   identity key    crypto_box_keypair (X25519), private key kept in the Keychain
 *   key backup      Argon2id(password) -> crypto_secretbox_easy(private key)
 *   journal key     32 random bytes, one per key version
 *   envelope        crypto_box_seal(journal key, recipient public key)
 *   text            XChaCha20-Poly1305, additional data "vera|<patientId>|<kind>"
 *   encoding        base64 URL-safe, no padding
 */
import sodium, { to_string } from 'react-native-libsodium';

const V = () => sodium.base64_variants.URLSAFE_NO_PADDING;
export const b64e = (u: Uint8Array) => sodium.to_base64(u, V());
export const b64d = (s: string) => sodium.from_base64(s, V());
/** Standard base64, for audio/images sent to the API (not crypto material). */
export const b64Standard = (u: Uint8Array) => sodium.to_base64(u, sodium.base64_variants.ORIGINAL);
export const b64StandardDecode = (s: string) => sodium.from_base64(s, sodium.base64_variants.ORIGINAL);

export type Kind = 'entry' | 'checkin';
export type E2EBlob = { ciphertext: string; nonce: string; key_version: number };
export type Identity = { publicKey: Uint8Array; privateKey: Uint8Array };
export type KeyBackup = {
  public_key: string;
  wrapped_private_key: string;
  wrap_nonce: string;
  wrap_salt: string;
  wrap_opslimit: number;
  wrap_memlimit: number;
};

export async function ready(): Promise<void> {
  await sodium.ready;
}

export function newIdentity(): Identity {
  const kp = sodium.crypto_box_keypair();
  return { publicKey: kp.publicKey, privateKey: kp.privateKey };
}

function kek(password: string, salt: Uint8Array, ops: number, mem: number): Uint8Array {
  return sodium.crypto_pwhash(32, password, salt, ops, mem, sodium.crypto_pwhash_ALG_ARGON2ID13);
}

export function wrapIdentity(id: Identity, password: string): KeyBackup {
  const ops = sodium.crypto_pwhash_OPSLIMIT_INTERACTIVE;
  const mem = sodium.crypto_pwhash_MEMLIMIT_INTERACTIVE;
  const salt = sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES);
  const nonce = sodium.randombytes_buf(sodium.crypto_secretbox_NONCEBYTES);
  const wrapped = sodium.crypto_secretbox_easy(id.privateKey, nonce, kek(password, salt, ops, mem));
  return {
    public_key: b64e(id.publicKey),
    wrapped_private_key: b64e(wrapped),
    wrap_nonce: b64e(nonce),
    wrap_salt: b64e(salt),
    wrap_opslimit: ops,
    wrap_memlimit: mem,
  };
}

export function unwrapIdentity(k: KeyBackup, password: string): Identity {
  const key = kek(password, b64d(k.wrap_salt), k.wrap_opslimit, k.wrap_memlimit);
  const sk = sodium.crypto_secretbox_open_easy(b64d(k.wrapped_private_key), b64d(k.wrap_nonce), key);
  return { publicKey: b64d(k.public_key), privateKey: sk };
}

export function newJournalKey(): Uint8Array {
  return sodium.randombytes_buf(32);
}

export function sealKey(journalKey: Uint8Array, recipientPublicKey: Uint8Array): string {
  return b64e(sodium.crypto_box_seal(journalKey, recipientPublicKey));
}

export function openEnvelope(sealed: string, id: Identity): Uint8Array {
  return sodium.crypto_box_seal_open(b64d(sealed), id.publicKey, id.privateKey);
}

const ad = (patientId: string, kind: Kind) => `vera|${patientId}|${kind}`;

export function encryptText(text: string, key: Uint8Array, patientId: string, kind: Kind, version: number): E2EBlob {
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  const ct = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(text, ad(patientId, kind), null, nonce, key);
  return { ciphertext: b64e(ct), nonce: b64e(nonce), key_version: version };
}

export function decryptText(blob: E2EBlob, key: Uint8Array, patientId: string, kind: Kind): string {
  const bytes = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
    null,
    b64d(blob.ciphertext),
    ad(patientId, kind),
    b64d(blob.nonce),
    key,
  );
  // react-native-libsodium has no 'text' output format (it always throws), so decode here.
  return to_string(bytes);
}

/** Short code both sides can compare to check a public key wasn't swapped by the server. */
export function fingerprint(publicKeyB64: string): string {
  const hex = sodium.to_hex(sodium.crypto_generichash(16, b64d(publicKeyB64), null));
  return hex.match(/.{4}/g)!.join(' ');
}
