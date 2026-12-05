/**
 * Browser side of Vera's end-to-end encryption (libsodium, sumo build because
 * it includes crypto_pwhash). Byte-compatible with mobile/src/crypto/e2e.ts and
 * backend/e2e_reference.py; see the scheme summary in docs/PRIVACY.md.
 */
import _sodium from "libsodium-wrappers-sumo";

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

let sodium: typeof _sodium;
export async function ready() {
  await _sodium.ready;
  sodium = _sodium;
}

const V = () => sodium.base64_variants.URLSAFE_NO_PADDING;
export const b64e = (u: Uint8Array) => sodium.to_base64(u, V());
export const b64d = (s: string) => sodium.from_base64(s, V());

export function newIdentity(): Identity {
  const kp = sodium.crypto_box_keypair();
  return { publicKey: kp.publicKey, privateKey: kp.privateKey };
}

const kek = (password: string, salt: Uint8Array, ops: number, mem: number) =>
  sodium.crypto_pwhash(32, password, salt, ops, mem, sodium.crypto_pwhash_ALG_ARGON2ID13);

export function wrapIdentity(id: Identity, password: string): KeyBackup {
  const ops = sodium.crypto_pwhash_OPSLIMIT_INTERACTIVE;
  const mem = sodium.crypto_pwhash_MEMLIMIT_INTERACTIVE;
  const salt = sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES);
  const nonce = sodium.randombytes_buf(sodium.crypto_secretbox_NONCEBYTES);
  return {
    public_key: b64e(id.publicKey),
    wrapped_private_key: b64e(sodium.crypto_secretbox_easy(id.privateKey, nonce, kek(password, salt, ops, mem))),
    wrap_nonce: b64e(nonce),
    wrap_salt: b64e(salt),
    wrap_opslimit: ops,
    wrap_memlimit: mem,
  };
}

export function unwrapIdentity(k: KeyBackup, password: string): Identity {
  const key = kek(password, b64d(k.wrap_salt), k.wrap_opslimit, k.wrap_memlimit);
  return {
    publicKey: b64d(k.public_key),
    privateKey: sodium.crypto_secretbox_open_easy(b64d(k.wrapped_private_key), b64d(k.wrap_nonce), key),
  };
}

export function openEnvelope(sealed: string, id: Identity): Uint8Array {
  return sodium.crypto_box_seal_open(b64d(sealed), id.publicKey, id.privateKey);
}

export function decryptText(blob: E2EBlob, key: Uint8Array, patientId: string, kind: "entry" | "checkin"): string {
  return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
    null,
    b64d(blob.ciphertext),
    `vera|${patientId}|${kind}`,
    b64d(blob.nonce),
    key,
    "text",
  );
}

export function fingerprint(publicKeyB64: string): string {
  const hex = sodium.to_hex(sodium.crypto_generichash(16, b64d(publicKeyB64), null));
  return hex.match(/.{4}/g)!.join(" ");
}
