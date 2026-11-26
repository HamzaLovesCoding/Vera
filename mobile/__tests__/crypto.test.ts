/**
 * End-to-end crypto (docs/ARCHITECTURE.md "Cryptography"): round trips, formats, and fixed vectors
 * produced by PyNaCl (the libsodium binding the backend's seed script and tests use), so the phone,
 * the dashboard and the seed data all agree byte for byte.
 */
import {
  CryptoError,
  b64,
  cryptoReady,
  decryptPrivateKey,
  decryptText,
  derivePasswordKeys,
  encryptPrivateKey,
  encryptText,
  fingerprint,
  generateIdentity,
  identityMatches,
  newJournalKey,
  newKdfSalt,
  sealTo,
  secretboxV1Open,
  secretboxV1Seal,
  unb64,
  unseal,
} from '../src/crypto/vera';

/** Generated with PyNaCl 1.6 (libsodium) - see the "Mobile" section of docs/DECISIONS.md. */
const PYNACL = {
  password: 'correct horse battery staple',
  salt: 'AAECAwQFBgcICQoLDA0ODw==',
  kekHex: '32559019e75cc002ebb59d666c0638c031e892eae582ace85d116a6bb09e14c0',
  authKey: 'IJKg2bEjLvnC77bYpsz6HWSk9kp6CJ3Dvl4rZ5WgvXI=',
  secretboxKey: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=',
  secretboxText: 'Heard a voice near the bus stop — café ☕',
  secretboxV1:
    'v1:AAECAwQFBgcICQoLDA0ODxAREhMUFRYXh0yuqN0+l2C1mek8pzuYnBaaWT2j6sMwzVPmXQ2vJPIz12ar5EAfjWLRR+chqNHBYVth9SbRk8EQrQIB7w==',
  x25519Sk: 'QkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkI=',
  x25519Pk: 'EyxEK+AQ+9V+cmAzKKp25x/MwVA6riGTJ9FNnJmT9HI=',
  sealedJk:
    'r2wp15G/8T3h4iZ/tXhx6yQ76HAdNYvNvUXv1mCAHUzJollln6XS8esKINP8kOdj7BocxrXlszxAY54q6eE0PvT4wWi+hVEIJZmcjnPzd7g=',
  jk: 'BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=',
  fingerprint: 'dfa2ace5da6655db',
  encryptedPrivateKey: 'v1:CQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJrzPGKD/QjjDeYODsfHAvS+hLyf53fJu7FKSk39y+WpNiPoGIVKWUX5Crzb4qKXr4',
};

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

beforeAll(async () => {
  await cryptoReady();
});

describe('password keys (Argon2id split)', () => {
  test('matches PyNaCl: kek = seed[0:32], auth key = base64(seed[32:64])', () => {
    const { kek, authKey } = derivePasswordKeys(PYNACL.password, PYNACL.salt);
    expect(hex(kek)).toBe(PYNACL.kekHex);
    expect(authKey).toBe(PYNACL.authKey);
    expect(unb64(authKey)).toHaveLength(32);
  });

  test('a different password or salt gives different keys', () => {
    const a = derivePasswordKeys('one password here', PYNACL.salt);
    const b = derivePasswordKeys('two password here', PYNACL.salt);
    const c = derivePasswordKeys('one password here', newKdfSalt());
    expect(a.authKey).not.toBe(b.authKey);
    expect(a.authKey).not.toBe(c.authKey);
    expect(hex(a.kek)).not.toBe(a.authKey);
  });

  test('refuses weak or absurd server limits and bad salts', () => {
    expect(() => derivePasswordKeys('pw', PYNACL.salt, 1)).toThrow(CryptoError);
    expect(() => derivePasswordKeys('pw', PYNACL.salt, 2, 1024)).toThrow(CryptoError);
    expect(() => derivePasswordKeys('pw', PYNACL.salt, 99)).toThrow(CryptoError);
    expect(() => derivePasswordKeys('pw', b64(new Uint8Array(8)))).toThrow(CryptoError);
  });

  test('new salts are 16 random bytes', () => {
    const s1 = newKdfSalt();
    expect(unb64(s1)).toHaveLength(16);
    expect(newKdfSalt()).not.toBe(s1);
  });
});

describe('secretbox "v1:" format', () => {
  test('opens a PyNaCl ciphertext (nonce || box, base64 with padding)', () => {
    expect(decryptText(PYNACL.secretboxV1, unb64(PYNACL.secretboxKey))).toBe(PYNACL.secretboxText);
  });

  test('round trip with unicode and an empty string', () => {
    const key = newJournalKey();
    for (const text of ['', 'Plain words.', 'Voice by the window — éè 🙂 你好']) {
      const blob = encryptText(text, key);
      expect(blob.startsWith('v1:')).toBe(true);
      expect(unb64(blob.slice(3)).length).toBe(24 + 16 + new TextEncoder().encode(text).length);
      expect(decryptText(blob, key)).toBe(text);
    }
  });

  test('fresh nonce every time', () => {
    const key = newJournalKey();
    expect(secretboxV1Seal('same', key)).not.toBe(secretboxV1Seal('same', key));
  });

  test('wrong key, tampering and unknown formats fail with CryptoError', () => {
    const key = newJournalKey();
    const blob = encryptText('private', key);
    expect(() => decryptText(blob, newJournalKey())).toThrow(CryptoError);
    const raw = unb64(blob.slice(3));
    raw[raw.length - 1] ^= 0x01;
    expect(() => secretboxV1Open('v1:' + b64(raw), key)).toThrow(CryptoError);
    expect(() => secretboxV1Open('v2:' + blob.slice(3), key)).toThrow(CryptoError);
    expect(() => secretboxV1Open('v1:' + b64(new Uint8Array(10)), key)).toThrow(CryptoError);
    expect(() => secretboxV1Seal('x', new Uint8Array(16))).toThrow(CryptoError);
  });
});

describe('identity, private-key backup and sealed journal keys', () => {
  test('unseals a PyNaCl sealed box and checks the fingerprint', () => {
    const identity = { publicKey: PYNACL.x25519Pk, secretKey: unb64(PYNACL.x25519Sk) };
    expect(b64(unseal(PYNACL.sealedJk, identity))).toBe(PYNACL.jk);
    expect(fingerprint(PYNACL.x25519Pk)).toBe(PYNACL.fingerprint);
    expect(identityMatches(identity)).toBe(true);
  });

  test('decrypts a PyNaCl private-key backup with the password kek', () => {
    const { kek } = derivePasswordKeys(PYNACL.password, PYNACL.salt);
    expect(b64(decryptPrivateKey(PYNACL.encryptedPrivateKey, kek))).toBe(PYNACL.x25519Sk);
  });

  test('backup round trip; wrong password cannot open it', () => {
    const identity = generateIdentity();
    const { kek } = derivePasswordKeys('a long test password', PYNACL.salt);
    const backup = encryptPrivateKey(identity.secretKey, kek);
    expect(decryptPrivateKey(backup, kek)).toEqual(identity.secretKey);
    const other = derivePasswordKeys('another long password', PYNACL.salt).kek;
    expect(() => decryptPrivateKey(backup, other)).toThrow(CryptoError);
  });

  test('seal to a recipient; only that recipient can open it (48 bytes overhead)', () => {
    const alice = generateIdentity();
    const bob = generateIdentity();
    const jk = newJournalKey();
    const sealed = sealTo(jk, bob.publicKey);
    expect(unb64(sealed)).toHaveLength(32 + 48);
    expect(unseal(sealed, bob)).toEqual(jk);
    expect(() => unseal(sealed, alice)).toThrow(CryptoError);
    expect(() => sealTo(jk, b64(new Uint8Array(31)))).toThrow(CryptoError);
  });

  test('identityMatches catches a secret key that belongs to someone else', () => {
    const a = generateIdentity();
    const b = generateIdentity();
    expect(identityMatches(a)).toBe(true);
    expect(identityMatches({ publicKey: a.publicKey, secretKey: b.secretKey })).toBe(false);
  });

  test('fingerprints are 16 lower-case hex characters and differ per key', () => {
    const f1 = fingerprint(generateIdentity().publicKey);
    expect(f1).toMatch(/^[0-9a-f]{16}$/);
    expect(fingerprint(generateIdentity().publicKey)).not.toBe(f1);
  });
});
