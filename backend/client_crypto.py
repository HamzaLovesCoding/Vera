"""Client-side crypto, done exactly the way the mobile app and dashboard do it (PyNaCl = libsodium).

The API server NEVER imports this module (a test checks that). Only `seed.py` and the tests use
it, to act as a real client: derive keys from a password, make an identity keypair, encrypt
free text end to end, and seal journal keys to readers. See docs/ARCHITECTURE.md "Cryptography".
"""

from __future__ import annotations

import base64
import hashlib
import os
from dataclasses import dataclass

import nacl.public
import nacl.pwhash
import nacl.secret
import nacl.utils

OPSLIMIT_INTERACTIVE = nacl.pwhash.argon2id.OPSLIMIT_INTERACTIVE  # 2
MEMLIMIT_INTERACTIVE = nacl.pwhash.argon2id.MEMLIMIT_INTERACTIVE  # 64 MiB
E2E_PREFIX = "v1:"


def b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def unb64(text: str) -> bytes:
    return base64.b64decode(text, validate=True)


def derive_keys(password: str, salt: bytes, opslimit: int = OPSLIMIT_INTERACTIVE,
                memlimit: int = MEMLIMIT_INTERACTIVE) -> tuple[bytes, str]:
    """seed = crypto_pwhash(64, password, salt, ...argon2id13). Returns (kek, password_auth_key)."""
    seed = nacl.pwhash.argon2id.kdf(64, password.encode("utf-8"), salt, opslimit=opslimit, memlimit=memlimit)
    return seed[:32], b64(seed[32:])


def secretbox_encrypt(key: bytes, plaintext: bytes) -> str:
    """'v1:' + base64(nonce24 || crypto_secretbox_easy(plaintext, nonce, key))."""
    nonce = nacl.utils.random(nacl.secret.SecretBox.NONCE_SIZE)
    return E2E_PREFIX + b64(bytes(nacl.secret.SecretBox(key).encrypt(plaintext, nonce)))


def secretbox_decrypt(key: bytes, blob: str) -> bytes:
    if not blob.startswith(E2E_PREFIX):
        raise ValueError("not a v1: ciphertext")
    raw = unb64(blob[len(E2E_PREFIX):])
    return nacl.secret.SecretBox(key).decrypt(raw[24:], raw[:24])


def encrypt_text(journal_key: bytes, text: str) -> str:
    return secretbox_encrypt(journal_key, text.encode("utf-8"))


def decrypt_text(journal_key: bytes, blob: str) -> str:
    return secretbox_decrypt(journal_key, blob).decode("utf-8")


def seal(secret: bytes, recipient_public_key_b64: str) -> str:
    """base64(crypto_box_seal(secret, recipient_public_key))."""
    return b64(nacl.public.SealedBox(nacl.public.PublicKey(unb64(recipient_public_key_b64))).encrypt(secret))


def unseal(sealed_b64: str, private_key: nacl.public.PrivateKey) -> bytes:
    return nacl.public.SealedBox(private_key).decrypt(unb64(sealed_b64))


def fingerprint(public_key_b64: str) -> str:
    """First 16 hex chars of crypto_generichash(32, pk) (BLAKE2b-256)."""
    return hashlib.blake2b(unb64(public_key_b64), digest_size=32).hexdigest()[:16]


def new_journal_key() -> bytes:
    return nacl.utils.random(32)


def _derive(label: str, n: int) -> bytes:
    return hashlib.blake2b(label.encode("utf-8"), digest_size=64).digest()[:n]


@dataclass
class ClientIdentity:
    """Everything a signed-in client holds for one account."""

    email: str
    password: str
    salt: bytes
    kek: bytes
    auth_key: str
    private_key: nacl.public.PrivateKey
    encrypted_private_key: str

    @property
    def public_key(self) -> str:
        return b64(bytes(self.private_key.public_key))

    @classmethod
    def create(cls, email: str, password: str, *, deterministic_label: str | None = None,
               opslimit: int = OPSLIMIT_INTERACTIVE, memlimit: int = MEMLIMIT_INTERACTIVE) -> ClientIdentity:
        """New account keys. With `deterministic_label` (seed data only) the salt and keypair are
        derived from that public label, so a reseed recreates identical keys. Those keys are NOT
        secret — fine for synthetic demo accounts, never for real ones."""
        if deterministic_label:
            salt = _derive(f"{deterministic_label}:salt", 16)
            private_key = nacl.public.PrivateKey(_derive(f"{deterministic_label}:x25519", 32))
        else:
            salt = os.urandom(16)
            private_key = nacl.public.PrivateKey.generate()
        kek, auth_key = derive_keys(password, salt, opslimit, memlimit)
        encrypted_sk = secretbox_encrypt(kek, bytes(private_key))
        return cls(email, password, salt, kek, auth_key, private_key, encrypted_sk)

    @classmethod
    def from_login(cls, email: str, password: str, kdf_salt_b64: str, encrypted_private_key: str,
                   opslimit: int = OPSLIMIT_INTERACTIVE, memlimit: int = MEMLIMIT_INTERACTIVE) -> ClientIdentity:
        """What a new device does after GET /auth/params + POST /auth/login."""
        salt = unb64(kdf_salt_b64)
        kek, auth_key = derive_keys(password, salt, opslimit, memlimit)
        private_key = nacl.public.PrivateKey(secretbox_decrypt(kek, encrypted_private_key))
        return cls(email, password, salt, kek, auth_key, private_key, encrypted_private_key)

    def register_body(self, role: str, display_name: str) -> dict:
        return {
            "email": self.email,
            "password_auth_key": self.auth_key,
            "role": role,
            "display_name": display_name,
            "kdf_salt": b64(self.salt),
            "public_key": self.public_key,
            "encrypted_private_key": self.encrypted_private_key,
        }

    def login_body(self) -> dict:
        return {"email": self.email, "password_auth_key": self.auth_key}


def deterministic_journal_key(label: str, version: int) -> bytes:
    """Seed data only (see ClientIdentity.create)."""
    return _derive(f"{label}:journal-key:v{version}", 32)
