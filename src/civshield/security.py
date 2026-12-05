"""Password hashing (Argon2) and signed access tokens (JWT, HS256)."""
from __future__ import annotations

import datetime as dt

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import Argon2Error, InvalidHashError, VerifyMismatchError

from .config import get_settings

_hasher = PasswordHasher()
MIN_PASSWORD_LENGTH = 10


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return _hasher.verify(password_hash, password)
    except (VerifyMismatchError, InvalidHashError, Argon2Error):
        return False


def create_token(user_id: int, purpose: str | None = None) -> str:
    """A sign-in token. With a purpose (e.g. "fb_oauth") it is valid only for that use, never as a sign-in token."""
    s = get_settings()
    now = dt.datetime.now(dt.timezone.utc)
    payload = {"sub": str(user_id), "iat": now, "exp": now + dt.timedelta(hours=s.token_hours)}
    if purpose:
        payload["pur"] = purpose
    return jwt.encode(payload, s.secret_key, algorithm="HS256")


def read_token(token: str, purpose: str | None = None) -> int | None:
    try:
        payload = jwt.decode(token, get_settings().secret_key, algorithms=["HS256"])
        if payload.get("pur") != purpose:
            return None
        return int(payload["sub"])
    except (jwt.PyJWTError, KeyError, ValueError):
        return None
