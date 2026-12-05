"""AES-256-GCM encryption for structured data at rest.

This is *server-side* encryption: the server holds the key, so it protects a
leaked database dump or backup, not a compromised running server. Journal text
is protected separately with end-to-end encryption (see docs/PRIVACY.md).

Columns typed `EncryptedJSON` are stored as `v1:<base64(nonce || ciphertext)>`.
The version prefix leaves room for key rotation later.
"""
from __future__ import annotations

import base64
import json
import os
from typing import Any, Optional

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from sqlalchemy.types import Text, TypeDecorator

from .config import settings

_PREFIX = "v1:"
_NONCE_BYTES = 12


def encrypt_value(value: Any, key: Optional[bytes] = None) -> str:
    aes = AESGCM(key or settings.data_key)
    nonce = os.urandom(_NONCE_BYTES)
    plaintext = json.dumps(value, separators=(",", ":")).encode()
    return _PREFIX + base64.b64encode(nonce + aes.encrypt(nonce, plaintext, None)).decode()


def decrypt_value(token: str, key: Optional[bytes] = None) -> Any:
    if not token.startswith(_PREFIX):
        raise ValueError("Unrecognised ciphertext format")
    raw = base64.b64decode(token[len(_PREFIX):])
    aes = AESGCM(key or settings.data_key)
    return json.loads(aes.decrypt(raw[:_NONCE_BYTES], raw[_NONCE_BYTES:], None))


class EncryptedJSON(TypeDecorator):
    """Any JSON-serialisable value, AES-256-GCM encrypted in the column."""

    impl = Text
    cache_ok = True

    def process_bind_param(self, value: Any, dialect: Any) -> Optional[str]:
        if value is None:
            return None
        return encrypt_value(value)

    def process_result_value(self, value: Optional[str], dialect: Any) -> Any:
        if value is None:
            return None
        return decrypt_value(value)
