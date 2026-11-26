// Crypto helpers must match docs/ARCHITECTURE.md exactly, and must interoperate with what the
// backend and seed script produce (PyNaCl). Vectors in fixtures/pynacl-vectors.json were made
// with PyNaCl using test-only keys.

import { describe, expect, it } from "vitest";
import vectors from "./fixtures/pynacl-vectors.json";
import {
  bytesEqual,
  CryptoFormatError,
  decryptBytesV1,
  decryptPrivateKey,
  decryptTextV1,
  DecryptionError,
  deriveKeys,
  encryptPrivateKey,
  encryptTextV1,
  fingerprintOf,
  groupFingerprint,
  loadSodium,
  newIdentityKeypair,
  newKdfSalt,
  publicKeyFromPrivate,
  sealToPublicKey,
  spellFingerprint,
  unsealJournalKey,
  V1_PREFIX,
} from "@/lib/crypto";

async function b64(bytes: Uint8Array) {
  const s = await loadSodium();
  return s.to_base64(bytes, s.base64_variants.ORIGINAL);
}
async function unb64(text: string) {
  const s = await loadSodium();
  return s.from_base64(text, s.base64_variants.ORIGINAL);
}

describe("password -> keys (crypto_pwhash split)", () => {
  it("matches PyNaCl's argon2id.kdf output, split into kek and password_auth_key", async () => {
    const v = vectors.pwhash;
    const { kek, passwordAuthKey } = await deriveKeys(v.password, v.salt_b64, {
      opslimit: v.opslimit,
      memlimit: v.memlimit,
      alg: "argon2id13",
    });
    expect(await b64(kek)).toBe(v.kek_b64);
    expect(passwordAuthKey).toBe(v.password_auth_key);
  });

  it("is seed[0:32] / base64(seed[32:64]) of crypto_pwhash(64, ..., INTERACTIVE, ARGON2ID13)", async () => {
    const s = await loadSodium();
    const salt = await newKdfSalt();
    const seed = s.crypto_pwhash(
      64,
      "a long clinician password",
      await unb64(salt),
      s.crypto_pwhash_OPSLIMIT_INTERACTIVE,
      s.crypto_pwhash_MEMLIMIT_INTERACTIVE,
      s.crypto_pwhash_ALG_ARGON2ID13,
    );
    const { kek, passwordAuthKey } = await deriveKeys("a long clinician password", salt);
    expect(kek).toHaveLength(32);
    expect(Array.from(kek)).toEqual(Array.from(seed.slice(0, 32)));
    expect(passwordAuthKey).toBe(await b64(seed.slice(32, 64)));
    // Standard base64 with padding, 32 bytes -> 44 characters.
    expect(passwordAuthKey).toMatch(/^[A-Za-z0-9+/]{43}=$/);
    // The login secret is not the key-encryption key.
    expect(passwordAuthKey).not.toBe(await b64(kek));
  });

  it("makes a fresh 16-byte salt each time", async () => {
    const a = await unb64(await newKdfSalt());
    const b = await unb64(await newKdfSalt());
    expect(a).toHaveLength(16);
    expect(Array.from(a)).not.toEqual(Array.from(b));
  });

  it("refuses weaker or unknown key-derivation settings from a server", async () => {
    const salt = vectors.pwhash.salt_b64;
    await expect(deriveKeys("pw", salt, { alg: "argon2i13", opslimit: 2, memlimit: 67108864 })).rejects.toBeInstanceOf(
      CryptoFormatError,
    );
    await expect(deriveKeys("pw", salt, { opslimit: 1, memlimit: 67108864 })).rejects.toBeInstanceOf(CryptoFormatError);
    await expect(deriveKeys("pw", salt, { opslimit: 2, memlimit: 8192 })).rejects.toBeInstanceOf(CryptoFormatError);
  });

  it("rejects a salt that isn't 16 bytes", async () => {
    await expect(deriveKeys("pw", await b64(new Uint8Array(15)))).rejects.toBeInstanceOf(CryptoFormatError);
    await expect(deriveKeys("pw", "not base64!!")).rejects.toBeInstanceOf(CryptoFormatError);
  });
});

describe('"v1:" secretbox text', () => {
  it("decrypts a reflection encrypted by PyNaCl (nonce24 || secretbox)", async () => {
    const v = vectors.secretbox_text;
    expect(await decryptTextV1(v.payload, await unb64(v.jk_b64))).toBe(v.text);
  });

  it("round-trips Unicode text", async () => {
    const s = await loadSodium();
    const key = s.randombytes_buf(32);
    const text = "Felt watched on the bus — then steadier. Ça va 🌿";
    const payload = await encryptTextV1(text, key);
    expect(payload.startsWith(V1_PREFIX)).toBe(true);
    expect(await decryptTextV1(payload, key)).toBe(text);
  });

  it("writes exactly 'v1:' + base64(nonce24 || crypto_secretbox_easy(utf8(text), nonce, key))", async () => {
    const s = await loadSodium();
    const key = s.randombytes_buf(32);
    const payload = await encryptTextV1("hello", key);
    const raw = await unb64(payload.slice(3));
    expect(raw).toHaveLength(24 + 16 + 5);
    const opened = s.crypto_secretbox_open_easy(raw.slice(24), raw.slice(0, 24), key);
    expect(new TextDecoder().decode(opened)).toBe("hello");
  });

  it("uses a new random nonce every time", async () => {
    const s = await loadSodium();
    const key = s.randombytes_buf(32);
    expect(await encryptTextV1("same", key)).not.toBe(await encryptTextV1("same", key));
  });

  it("refuses the wrong key, tampering, bad prefixes and truncated data", async () => {
    const s = await loadSodium();
    const key = s.randombytes_buf(32);
    const payload = await encryptTextV1("private words", key);
    await expect(decryptTextV1(payload, s.randombytes_buf(32))).rejects.toBeInstanceOf(DecryptionError);

    const raw = await unb64(payload.slice(3));
    raw[raw.length - 1] ^= 0x01;
    await expect(decryptTextV1(V1_PREFIX + (await b64(raw)), key)).rejects.toBeInstanceOf(DecryptionError);

    await expect(decryptTextV1(payload.replace("v1:", "v2:"), key)).rejects.toBeInstanceOf(CryptoFormatError);
    await expect(decryptTextV1(payload.slice(3), key)).rejects.toBeInstanceOf(CryptoFormatError);
    await expect(decryptTextV1("v1:AAAA", key)).rejects.toBeInstanceOf(CryptoFormatError);
    await expect(decryptTextV1("v1:%%%", key)).rejects.toBeInstanceOf(CryptoFormatError);
  });

  it("rejects keys that aren't 32 bytes", async () => {
    await expect(decryptBytesV1(vectors.secretbox_text.payload, new Uint8Array(16))).rejects.toBeInstanceOf(
      CryptoFormatError,
    );
  });
});

describe("identity keypair and encrypted private key", () => {
  it("opens a private key that PyNaCl encrypted with the kek", async () => {
    const v = vectors.private_key;
    const sk = await decryptPrivateKey(v.encrypted_private_key, await unb64(v.kek_b64));
    expect(await b64(sk)).toBe(v.private_key_b64);
    expect(await b64(await publicKeyFromPrivate(sk))).toBe(v.public_key_b64);
  });

  it("round-trips: 'v1:' + base64(nonce24 || secretbox(sk, nonce, kek))", async () => {
    const s = await loadSodium();
    const { publicKey, privateKey } = await newIdentityKeypair();
    expect(publicKey).toHaveLength(32);
    expect(privateKey).toHaveLength(32);
    const kek = s.randombytes_buf(32);
    const encrypted = await encryptPrivateKey(privateKey, kek);
    expect(encrypted.startsWith("v1:")).toBe(true);
    expect(await unb64(encrypted.slice(3))).toHaveLength(24 + 16 + 32);
    const opened = await decryptPrivateKey(encrypted, kek);
    expect(await bytesEqual(opened, privateKey)).toBe(true);
    expect(await bytesEqual(await publicKeyFromPrivate(opened), publicKey)).toBe(true);
    await expect(decryptPrivateKey(encrypted, s.randombytes_buf(32))).rejects.toBeInstanceOf(DecryptionError);
  });

  it("works end to end: password -> kek -> private key", async () => {
    const salt = await newKdfSalt();
    const { privateKey } = await newIdentityKeypair();
    const first = await deriveKeys("clinician password 123", salt);
    const stored = await encryptPrivateKey(privateKey, first.kek);
    // Later, on another device: the same password and salt give the same kek.
    const again = await deriveKeys("clinician password 123", salt);
    expect(again.passwordAuthKey).toBe(first.passwordAuthKey);
    expect(await bytesEqual(await decryptPrivateKey(stored, again.kek), privateKey)).toBe(true);
    const wrong = await deriveKeys("clinician password 124", salt);
    await expect(decryptPrivateKey(stored, wrong.kek)).rejects.toBeInstanceOf(DecryptionError);
  });
});

describe("journal key grants (crypto_box_seal)", () => {
  it("unseals a grant that PyNaCl's SealedBox made for this clinician", async () => {
    const pk = await unb64(vectors.private_key.public_key_b64);
    const sk = await unb64(vectors.private_key.private_key_b64);
    const jk = await unsealJournalKey(vectors.sealed_grant.sealed_key, pk, sk);
    expect(await b64(jk)).toBe(vectors.sealed_grant.jk_b64);
    // ...and that key opens the PyNaCl reflection text.
    expect(await decryptTextV1(vectors.secretbox_text.payload, jk)).toBe(vectors.secretbox_text.text);
  });

  it("seal/unseal round trip with base64(crypto_box_seal(JK, recipient_pk))", async () => {
    const s = await loadSodium();
    const clinician = await newIdentityKeypair();
    const jk = s.randombytes_buf(32);
    const sealed = await sealToPublicKey(jk, clinician.publicKey);
    expect(await unb64(sealed)).toHaveLength(32 + s.crypto_box_SEALBYTES);
    const opened = await unsealJournalKey(sealed, clinician.publicKey, clinician.privateKey);
    expect(await bytesEqual(opened, jk)).toBe(true);
  });

  it("can't open a grant sealed to someone else", async () => {
    const s = await loadSodium();
    const other = await newIdentityKeypair();
    const me = await newIdentityKeypair();
    const sealed = await sealToPublicKey(s.randombytes_buf(32), other.publicKey);
    await expect(unsealJournalKey(sealed, me.publicKey, me.privateKey)).rejects.toBeInstanceOf(DecryptionError);
  });

  it("rejects a grant whose content isn't a 32-byte key", async () => {
    const s = await loadSodium();
    const me = await newIdentityKeypair();
    const sealed = await sealToPublicKey(s.randombytes_buf(16), me.publicKey);
    await expect(unsealJournalKey(sealed, me.publicKey, me.privateKey)).rejects.toBeInstanceOf(CryptoFormatError);
  });
});

describe("fingerprints", () => {
  it("is the first 16 hex chars of BLAKE2b-256(pk), matching Python's hashlib", async () => {
    expect(await fingerprintOf(vectors.fingerprint.public_key_b64)).toBe(vectors.fingerprint.fingerprint);
    expect(await fingerprintOf(await unb64(vectors.fingerprint.public_key_b64))).toBe(vectors.fingerprint.fingerprint);
  });

  it("matches crypto_generichash(32, pk) for a fresh key", async () => {
    const s = await loadSodium();
    const { publicKey } = await newIdentityKeypair();
    const fp = await fingerprintOf(publicKey);
    expect(fp).toMatch(/^[0-9a-f]{16}$/);
    expect(fp).toBe(s.to_hex(s.crypto_generichash(32, publicKey, null)).slice(0, 16));
  });

  it("groups and spells fingerprints for reading aloud and screen readers", () => {
    expect(groupFingerprint("f20f6a39327fe114")).toBe("f20f 6a39 327f e114");
    expect(spellFingerprint("f20f6a39327fe114")).toBe("f 2 0 f, 6 a 3 9, 3 2 7 f, e 1 1 4");
  });
});
