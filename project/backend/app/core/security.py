"""Security utilities — API key generation, hashing, and verification.

API keys are never stored in plain text. We store only a SHA-256 hash of
the key so that a database compromise does not expose usable keys. The raw
key is shown to the user exactly once at creation time.

Dashboard operator accounts (React login) use bcrypt password hashes and
short-lived JWT bearer tokens — see the bottom of this module.
"""

from __future__ import annotations

import base64
import hashlib
import secrets
import string
from datetime import datetime, timezone

import bcrypt
import jwt
from cryptography.fernet import Fernet, InvalidToken

from app.core.config import settings

# Character set for generated API keys — alphanumeric, unambiguous.
_KEY_ALPHABET = string.ascii_letters + string.digits


def generate_api_key() -> str:
    """Generate a new random API key (40 URL-safe characters)."""
    prefix = settings.api_key_prefix
    if prefix and not prefix.endswith("_"):
        prefix += "_"
    return prefix + "".join(secrets.choice(_KEY_ALPHABET) for _ in range(40))


def hash_api_key(raw_key: str) -> str:
    """Return a deterministic SHA-256 hash of *raw_key*.

    SHA-256 is appropriate here because API keys are high-entropy random
    strings, so rainbow tables are not a concern. We mix in a deployment
    secret to prevent hash comparison across environments.
    """
    payload = f"{settings.api_key_hash_secret}:{raw_key}"
    return hashlib.sha256(payload.encode()).hexdigest()


def verify_api_key(raw_key: str, stored_hash: str) -> bool:
    """Constant-time comparison of a raw key against a stored hash."""
    candidate = hash_api_key(raw_key)
    return secrets.compare_digest(candidate, stored_hash)


# ─── Dashboard login (operator accounts) ────────────────────────────────────
# bcrypt is used directly: passlib 1.7.4 (its last release) is broken with
# bcrypt >= 4.1 and unmaintained.


def hash_password(raw_password: str) -> str:
    """Hash a dashboard password with bcrypt (salted, adaptive cost).

    bcrypt only considers the first 72 bytes of a password — plenty for
    operator credentials (secrets.token_urlsafe-style).
    """
    return bcrypt.hashpw(raw_password.encode(), bcrypt.gensalt()).decode()


def verify_password(raw_password: str, password_hash: str) -> bool:
    """Check a raw password against a stored bcrypt hash."""
    try:
        return bcrypt.checkpw(raw_password.encode(), password_hash.encode())
    except (ValueError, TypeError):
        return False


def _master_jwt_secret() -> str:
    return settings.master_jwt_secret or settings.api_key_hash_secret


def _client_jwt_secret() -> str:
    return settings.client_jwt_secret or f"{settings.api_key_hash_secret}:client-portal"


def _fernet() -> Fernet:
    raw_key = settings.settings_encryption_key or settings.api_key_hash_secret
    digest = hashlib.sha256(raw_key.encode("utf-8")).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def encrypt_secret(plaintext: str) -> str:
    """Encrypt a platform setting secret at rest using Fernet (AES-128-CBC + HMAC)."""
    if not plaintext:
        return ""
    return _fernet().encrypt(plaintext.encode("utf-8")).decode("utf-8")


def decrypt_secret(ciphertext: str) -> str:
    """Decrypt a stored platform secret; returns plaintext or empty string on invalid token."""
    if not ciphertext:
        return ""
    try:
        return _fernet().decrypt(ciphertext.encode("utf-8")).decode("utf-8")
    except InvalidToken:
        return ciphertext


def create_dashboard_token(user_id: str, username: str) -> tuple[str, int]:
    """Create a signed master/dashboard JWT (HS256). Returns (token, ttl_seconds)."""
    now = datetime.now(timezone.utc)
    ttl_seconds = settings.dashboard_token_expire_minutes * 60
    payload = {
        "sub": user_id,
        "username": username,
        "type": "dashboard",
        "portal": "master",
        "iat": int(now.timestamp()),
        "exp": int(now.timestamp()) + ttl_seconds,
    }
    token = jwt.encode(payload, _master_jwt_secret(), algorithm="HS256")
    return token, ttl_seconds


def decode_dashboard_token(token: str) -> dict:
    """Decode and validate a master/dashboard JWT.

    Raises ``jwt.PyJWTError`` (incl. expiry) on any problem.
    """
    return jwt.decode(token, _master_jwt_secret(), algorithms=["HS256"])


# ---------------------------------------------------------------------------
# Client (organisation) JWT — completely separate secret & type from master
# ---------------------------------------------------------------------------

def create_client_token(
    member_id: str,
    org_id: str,
    email: str,
    role: str,
    *,
    email_verified: bool = True,
    onboarding_completed: bool = False,
    impersonated: bool = False,
    ttl_override_seconds: int | None = None,
    session_id: str | None = None,
) -> tuple[str, int]:
    """Create a signed client JWT for an org member. Returns (token, ttl_seconds)."""
    now = datetime.now(timezone.utc)
    ttl_seconds = ttl_override_seconds or (settings.dashboard_token_expire_minutes * 60)
    payload = {
        "sub": member_id,
        "org_id": org_id,
        "email": email,
        "role": role,
        "email_verified": email_verified,
        "onboarding_completed": onboarding_completed,
        "impersonated": impersonated,
        "type": "client",
        "portal": "client",
        "iat": int(now.timestamp()),
        "exp": int(now.timestamp()) + ttl_seconds,
    }
    if session_id:
        payload["jti"] = session_id
    token = jwt.encode(payload, _client_jwt_secret(), algorithm="HS256")
    return token, ttl_seconds


def decode_client_token(token: str) -> dict:
    """Decode and validate a client JWT. Raises ``jwt.PyJWTError`` on any problem."""
    payload = jwt.decode(token, _client_jwt_secret(), algorithms=["HS256"])
    if payload.get("type") != "client":
        raise jwt.InvalidTokenError("Token type mismatch: expected 'client'")
    return payload
