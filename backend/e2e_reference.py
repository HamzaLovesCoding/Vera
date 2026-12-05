"""Reference implementation of Vera's client-side end-to-end encryption, in Python.

The API server NEVER imports this file. It exists so that:
- the tests can act as a patient/clinician device and prove the server only
  ever handles ciphertext, and
- the seed script can create encrypted synthetic journal entries.

It must stay byte-compatible with mobile/src/crypto/e2e.ts and
dashboard/src/lib/e2e.ts. All three use libsodium primitives:

  identity key    crypto_box_keypair                      (X25519)
  key backup      crypto_pwhash (Argon2id13) -> crypto_secretbox_easy
  journal key     32 random bytes
  envelope        crypto_box_seal(journal_key, recipient_public_key)
  text            crypto_aead_xchacha20poly1305_ietf_encrypt,
                  additional data = "vera|<patient_id>|<kind>"
  encoding        base64 URL-safe, no padding (libsodium's default)
  fingerprint     crypto_generichash(16 bytes, public_key), hex
"""
from __future__ import annotations

import base64
from dataclasses import dataclass
from typing import Dict

import nacl.bindings as b
import nacl.encoding
import nacl.hash
import nacl.pwhash
import nacl.utils

# Matches crypto_pwhash_OPSLIMIT_INTERACTIVE / MEMLIMIT_INTERACTIVE (64 MiB),
# chosen so key unwrap is quick enough on a mid-range phone.
OPSLIMIT = nacl.pwhash.argon2id.OPSLIMIT_INTERACTIVE
MEMLIMIT = nacl.pwhash.argon2id.MEMLIMIT_INTERACTIVE


def b64e(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def b64d(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


@dataclass
class Identity:
    public_key: bytes
    private_key: bytes


def new_identity() -> Identity:
    pk, sk = b.crypto_box_keypair()
    return Identity(pk, sk)


def fingerprint(public_key: bytes) -> str:
    h = nacl.hash.blake2b(public_key, digest_size=16, encoder=nacl.encoding.RawEncoder)
    return " ".join(h.hex()[i : i + 4] for i in range(0, 32, 4))


def wrap_identity(identity: Identity, password: str, opslimit: int = OPSLIMIT, memlimit: int = MEMLIMIT) -> Dict:
    salt = nacl.utils.random(nacl.pwhash.argon2id.SALTBYTES)
    kek = nacl.pwhash.argon2id.kdf(32, password.encode(), salt, opslimit=opslimit, memlimit=memlimit)
    nonce = nacl.utils.random(b.crypto_secretbox_NONCEBYTES)
    return {
        "public_key": b64e(identity.public_key),
        "wrapped_private_key": b64e(b.crypto_secretbox(identity.private_key, nonce, kek)),
        "wrap_nonce": b64e(nonce),
        "wrap_salt": b64e(salt),
        "wrap_opslimit": opslimit,
        "wrap_memlimit": memlimit,
    }


def unwrap_identity(keys: Dict, password: str) -> Identity:
    kek = nacl.pwhash.argon2id.kdf(
        32,
        password.encode(),
        b64d(keys["wrap_salt"]),
        opslimit=keys["wrap_opslimit"],
        memlimit=keys["wrap_memlimit"],
    )
    sk = b.crypto_secretbox_open(b64d(keys["wrapped_private_key"]), b64d(keys["wrap_nonce"]), kek)
    return Identity(b64d(keys["public_key"]), sk)


def new_journal_key() -> bytes:
    return nacl.utils.random(32)


def seal_key(journal_key: bytes, recipient_public_key: bytes) -> str:
    return b64e(b.crypto_box_seal(journal_key, recipient_public_key))


def open_envelope(sealed: str, identity: Identity) -> bytes:
    return b.crypto_box_seal_open(b64d(sealed), identity.public_key, identity.private_key)


def _ad(patient_id: str, kind: str) -> bytes:
    return f"vera|{patient_id}|{kind}".encode()


def encrypt_text(text: str, journal_key: bytes, patient_id: str, kind: str, key_version: int) -> Dict:
    nonce = nacl.utils.random(b.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES)
    ct = b.crypto_aead_xchacha20poly1305_ietf_encrypt(text.encode(), _ad(patient_id, kind), nonce, journal_key)
    return {"ciphertext": b64e(ct), "nonce": b64e(nonce), "key_version": key_version}


def decrypt_text(blob: Dict, journal_key: bytes, patient_id: str, kind: str) -> str:
    pt = b.crypto_aead_xchacha20poly1305_ietf_decrypt(
        b64d(blob["ciphertext"]), _ad(patient_id, kind), b64d(blob["nonce"]), journal_key
    )
    return pt.decode()
