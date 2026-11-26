"""Encryption at rest for structured data (AES-256-GCM, `cryptography` package).

How it works
------------
* Columns declared with `Encrypted("table.column")` are stored in PostgreSQL as text like
  `a1:<base64(nonce12 || ciphertext || tag16)>`. The app encrypts on write and decrypts on read,
  so the rest of the code just sees normal Python values (int, bool, str, list...).
* The plaintext is the value as JSON, padded with spaces to a multiple of 32 bytes. Padding
  means a boolean's ciphertext has the same length for true and false (and "none" vs "possible"
  for an enum), so the length of the stored value doesn't give it away.
* The column name is used as AES-GCM "associated data", so a ciphertext copied from one column
  into another fails to decrypt instead of silently being accepted.
* The key comes from DATA_ENCRYPTION_KEY (32 bytes). Sub-keys for other purposes (e.g. the
  keyed hash used to look up an email) are derived from it with HKDF, never reused directly.

This is NOT the end-to-end encryption used for free text: the server holds this key, so the
server can read these values. See docs/PRIVACY.md for exactly what that means.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
from functools import lru_cache
from typing import Any

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from sqlalchemy import Text
from sqlalchemy.types import TypeDecorator

from app.config import get_settings

PREFIX = "a1:"
NONCE_BYTES = 12
PAD_BLOCK = 32


class AtRestDecryptionError(Exception):
    """The stored value could not be decrypted (wrong key, tampered or swapped value)."""


class AtRestCipher:
    def __init__(self, key: bytes):
        if len(key) != 32:
            raise ValueError("AES-256 needs a 32-byte key")
        self._aead = AESGCM(key)
        self._key = key

    # ---- raw bytes ------------------------------------------------------------------------
    def encrypt_bytes(self, plaintext: bytes, purpose: str) -> str:
        nonce = os.urandom(NONCE_BYTES)
        ct = self._aead.encrypt(nonce, plaintext, _aad(purpose))
        return PREFIX + base64.b64encode(nonce + ct).decode("ascii")

    def decrypt_bytes(self, token: str, purpose: str) -> bytes:
        if not isinstance(token, str) or not token.startswith(PREFIX):
            raise AtRestDecryptionError("value is not in the a1: at-rest format")
        try:
            raw = base64.b64decode(token[len(PREFIX):], validate=True)
        except ValueError as exc:
            raise AtRestDecryptionError("value is not valid base64") from exc
        if len(raw) < NONCE_BYTES + 16:
            raise AtRestDecryptionError("value is too short")
        try:
            return self._aead.decrypt(raw[:NONCE_BYTES], raw[NONCE_BYTES:], _aad(purpose))
        except InvalidTag as exc:
            raise AtRestDecryptionError("authentication failed (wrong key, or value was altered)") from exc

    # ---- JSON values ----------------------------------------------------------------------
    def encrypt_value(self, value: Any, purpose: str) -> str:
        text = json.dumps(value, separators=(",", ":"), ensure_ascii=False)
        data = text.encode("utf-8")
        padded_len = ((len(data) // PAD_BLOCK) + 1) * PAD_BLOCK
        data = data + b" " * (padded_len - len(data))  # JSON ignores trailing whitespace
        return self.encrypt_bytes(data, purpose)

    def decrypt_value(self, token: str, purpose: str) -> Any:
        return json.loads(self.decrypt_bytes(token, purpose).decode("utf-8"))

    # ---- derived sub-keys -----------------------------------------------------------------
    def subkey(self, label: str) -> bytes:
        return HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=label.encode()).derive(self._key)


def _aad(purpose: str) -> bytes:
    return f"vera:{purpose}".encode("utf-8")


@lru_cache
def get_cipher() -> AtRestCipher:
    return AtRestCipher(get_settings().data_key_bytes())


def reset_cipher_cache() -> None:
    get_cipher.cache_clear()
    _subkey.cache_clear()


@lru_cache
def _subkey(label: str) -> bytes:
    return get_cipher().subkey(label)


def keyed_hash(label: str, message: str) -> str:
    """HMAC-SHA256 (hex) with a sub-key derived from DATA_ENCRYPTION_KEY."""
    return hmac.new(_subkey(label), message.encode("utf-8"), hashlib.sha256).hexdigest()


def keyed_hash_bytes(label: str, message: str) -> bytes:
    return hmac.new(_subkey(label), message.encode("utf-8"), hashlib.sha256).digest()


class Encrypted(TypeDecorator):
    """A column whose value is stored AES-256-GCM encrypted (JSON-serialisable Python values).

    `purpose` should be "table.column"; it is bound into the ciphertext as associated data.
    NULL stays NULL (so the database can tell that an optional field is empty, but not its value).
    """

    impl = Text
    cache_ok = True

    def __init__(self, purpose: str):
        super().__init__()
        self.purpose = purpose

    def process_bind_param(self, value, dialect):
        if value is None:
            return None
        return get_cipher().encrypt_value(value, self.purpose)

    def process_result_value(self, value, dialect):
        if value is None:
            return None
        return get_cipher().decrypt_value(value, self.purpose)

    def copy(self, **kw):
        return Encrypted(self.purpose)
