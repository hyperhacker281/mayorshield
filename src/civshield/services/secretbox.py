"""Encryption for the access keys mayors enter. The key comes from CIVSHIELD_SECRET_KEY.

Without that setting the server makes up a new secret at every start, and anything encrypted
before a restart could never be read again. So nothing is stored until the setting exists.
"""
from __future__ import annotations

import base64
import hashlib
import os

from cryptography.fernet import Fernet, InvalidToken

from ..config import get_settings


class SecretError(Exception):
    pass


def available() -> bool:
    return bool(os.getenv("CIVSHIELD_SECRET_KEY"))


def _box() -> Fernet:
    if not available():
        raise SecretError("Set CIVSHIELD_SECRET_KEY on the server before saving access keys")
    digest = hashlib.sha256(("civshield-keys:" + get_settings().secret_key).encode()).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def seal(value: str) -> str:
    return _box().encrypt(value.encode()).decode()


def open_(sealed: str) -> str:
    try:
        return _box().decrypt(sealed.encode()).decode()
    except InvalidToken:
        raise SecretError("The stored key can no longer be read. Enter it again")
