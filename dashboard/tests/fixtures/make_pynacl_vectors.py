"""Makes pynacl-vectors.json, the fixed test vectors the crypto tests compare against.

PyNaCl wraps the same libsodium the dashboard uses, and the backend's seed script and tests
use it (backend/client_crypto.py), so matching these values byte for byte proves the formats
agree. All keys here are made-up, test-only values.

    python make_pynacl_vectors.py > pynacl-vectors.json    # needs PyNaCl (pip install pynacl)

The sealed box uses a fresh random key each run, so only `sealed_grant.sealed_key` changes.
"""

import base64, hashlib, json
import nacl
import nacl.pwhash, nacl.secret, nacl.public, nacl.hash, nacl.encoding, nacl.bindings

b64 = lambda b: base64.b64encode(b).decode()

# 1. Argon2id split (ARCHITECTURE.md section 1)
password = "correct horse battery staple"
salt = bytes(range(16))
seed = nacl.pwhash.argon2id.kdf(64, password.encode("utf-8"), salt,
                                opslimit=nacl.pwhash.argon2id.OPSLIMIT_INTERACTIVE,
                                memlimit=nacl.pwhash.argon2id.MEMLIMIT_INTERACTIVE)
out = {
  "_about": "Fixed test vectors generated with PyNaCl " + nacl.__version__ + " (the backend's library), using made-up test-only keys. They prove the dashboard reads exactly what the backend and seed script write.",
  "pwhash": {
    "password": password, "salt_b64": b64(salt),
    "opslimit": nacl.pwhash.argon2id.OPSLIMIT_INTERACTIVE,
    "memlimit": nacl.pwhash.argon2id.MEMLIMIT_INTERACTIVE,
    "kek_b64": b64(seed[:32]), "password_auth_key": b64(seed[32:]),
  }
}

# 2. v1 secretbox text (journal key) with a fixed key and nonce
jk = bytes([7]) * 32
nonce = bytes(range(24))
text = "Heard my name from the hallway. Felt tense, then steadier after the check-in. éè — \U0001F33F"
box = nacl.secret.SecretBox(jk)
enc = box.encrypt(text.encode("utf-8"), nonce)  # nonce || ciphertext
assert enc[:24] == nonce
out["secretbox_text"] = {"jk_b64": b64(jk), "text": text, "payload": "v1:" + b64(bytes(enc))}

# 3. v1 private key encrypted with a fixed kek
clin_sk = nacl.public.PrivateKey(bytes([2]) * 32)
kek = bytes([9]) * 32
enc_sk = nacl.secret.SecretBox(kek).encrypt(bytes(clin_sk), bytes([5]) * 24)
out["private_key"] = {"kek_b64": b64(kek), "encrypted_private_key": "v1:" + b64(bytes(enc_sk)),
                      "private_key_b64": b64(bytes(clin_sk)), "public_key_b64": b64(bytes(clin_sk.public_key))}

# 4. Sealed journal-key grant to that clinician (crypto_box_seal)
sealed = nacl.public.SealedBox(clin_sk.public_key).encrypt(jk)
out["sealed_grant"] = {"sealed_key": b64(bytes(sealed)), "jk_b64": b64(jk)}

# 5. Fingerprint: first 16 hex chars of BLAKE2b-256(pk)
pk = bytes(clin_sk.public_key)
fp_stdlib = hashlib.blake2b(pk, digest_size=32).hexdigest()[:16]
fp_nacl = nacl.hash.generichash(pk, digest_size=32, encoder=nacl.encoding.HexEncoder).decode()[:16]
assert fp_stdlib == fp_nacl
out["fingerprint"] = {"public_key_b64": b64(pk), "fingerprint": fp_stdlib}

print(json.dumps(out, indent=2, ensure_ascii=False))
