"""Format checks for values the CLIENT encrypts with libsodium.

The server never decrypts these. It only checks that they have the agreed shape
(docs/ARCHITECTURE.md, "Cryptography"), so a client bug is caught at the API instead of
turning into unreadable data later. All binary values are standard base64 WITH padding.
"""

from __future__ import annotations

import base64
import binascii
import hashlib

E2E_PREFIX = "v1:"
NONCE_BYTES = 24  # crypto_secretbox_NONCEBYTES
MAC_BYTES = 16  # crypto_secretbox_MACBYTES
PUBLIC_KEY_BYTES = 32  # crypto_box_PUBLICKEYBYTES
SECRET_KEY_BYTES = 32  # crypto_box_SECRETKEYBYTES
SEAL_BYTES = 48  # crypto_box_SEALBYTES (ephemeral public key 32 + MAC 16)
JOURNAL_KEY_BYTES = 32
KDF_SALT_BYTES = 16
AUTH_KEY_BYTES = 32

MAX_TEXT_CIPHERTEXT_CHARS = 200_000  # ~145 KB of text; reflections are much shorter


def b64decode_strict(value: str, what: str) -> bytes:
    if not isinstance(value, str) or value == "":
        raise ValueError(f"{what} must be a non-empty base64 string")
    try:
        return base64.b64decode(value, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError(f"{what} must be standard base64 with padding (not URL-safe)") from exc


def check_b64_length(value: str, what: str, length: int) -> str:
    raw = b64decode_strict(value, what)
    if len(raw) != length:
        raise ValueError(f"{what} must decode to exactly {length} bytes (got {len(raw)})")
    return value


def check_secretbox_blob(value: str, what: str, *, plaintext_len: int | None = None,
                         max_chars: int = MAX_TEXT_CIPHERTEXT_CHARS) -> str:
    """'v1:' + base64(nonce24 || crypto_secretbox_easy(...))."""
    if not isinstance(value, str) or not value.startswith(E2E_PREFIX):
        raise ValueError(f"{what} must start with 'v1:' (client-side libsodium ciphertext)")
    if len(value) > max_chars:
        raise ValueError(f"{what} is too long")
    raw = b64decode_strict(value[len(E2E_PREFIX):], what)
    minimum = NONCE_BYTES + MAC_BYTES
    if plaintext_len is not None:
        expected = minimum + plaintext_len
        if len(raw) != expected:
            raise ValueError(f"{what} must decode to exactly {expected} bytes: nonce(24) + MAC(16) + {plaintext_len}")
    elif len(raw) < minimum:
        raise ValueError(f"{what} is too short to be nonce(24) + secretbox ciphertext")
    return value


def check_public_key(value: str) -> str:
    return check_b64_length(value, "public_key", PUBLIC_KEY_BYTES)


def check_kdf_salt(value: str) -> str:
    return check_b64_length(value, "kdf_salt", KDF_SALT_BYTES)


def check_auth_key(value: str) -> str:
    return check_b64_length(value, "password_auth_key", AUTH_KEY_BYTES)


def check_sealed_key(value: str) -> str:
    return check_b64_length(value, "sealed_key", SEAL_BYTES + JOURNAL_KEY_BYTES)


def check_encrypted_private_key(value: str) -> str:
    return check_secretbox_blob(value, "encrypted_private_key", plaintext_len=SECRET_KEY_BYTES, max_chars=200)


def check_text_ciphertext(value: str, what: str = "ciphertext") -> str:
    return check_secretbox_blob(value, what)


def fingerprint(public_key_b64: str) -> str:
    """First 16 hex chars of BLAKE2b-256(pk) — same as libsodium crypto_generichash(32, pk)."""
    raw = base64.b64decode(public_key_b64)
    return hashlib.blake2b(raw, digest_size=32).hexdigest()[:16]
