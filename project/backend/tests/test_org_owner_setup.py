"""Owner account activation e-mail tests (Master creates org without password)."""

from __future__ import annotations

import os
import re

# Set test environment BEFORE any app imports
os.environ["DATABASE_URL"] = "sqlite://"
os.environ["APP_ENV"] = "testing"
os.environ["DEBUG"] = "true"
os.environ["API_KEY_HASH_SECRET"] = "test-secret"
os.environ["DASHBOARD_ADMIN_USERNAME"] = "admin"
os.environ["DASHBOARD_ADMIN_PASSWORD"] = "test-dashboard-password"
os.environ["DASHBOARD_ADMIN_EMAIL"] = "admin@example.com"
os.environ["DASHBOARD_LOGIN_PER_MINUTE"] = "1000"

from app.core.config import get_settings

get_settings.cache_clear()

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.api.routes import auth as auth_routes
from app.api.routes import master_admin
from app.core.database import SessionLocal
from app.main import app
from app.models.saas_tenant import OrgMember, Organization

ADMIN = {"email": "admin@example.com", "password": "test-dashboard-password"}
_OTP_CODES: dict[str, str] = {}
_CAPTURED_EMAILS: list[dict] = []


def _capture_test_email(db, *, to_email, subject, text_body, html_body=None, dev_note=None):
    match = re.search(r"MASTER OTP CODE: (\d{6})", dev_note or "")
    if match:
        _OTP_CODES[to_email.lower()] = match.group(1)
    _CAPTURED_EMAILS.append(
        {
            "to": to_email,
            "subject": subject,
            "text_body": text_body,
            "html_body": html_body,
            "dev_note": dev_note or "",
        }
    )
    return {"sent_smtp": False, "console_logged": True}


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


@pytest.fixture(scope="module", autouse=True)
def capture_emails():
    original_auth = auth_routes.send_email
    original_master = master_admin.send_email
    auth_routes.send_email = _capture_test_email
    master_admin.send_email = _capture_test_email
    yield
    auth_routes.send_email = original_auth
    master_admin.send_email = original_master


def _master_token(client) -> str:
    challenge = client.post("/api/v1/auth/login", json=ADMIN)
    assert challenge.status_code == 200, challenge.text
    code = _OTP_CODES[ADMIN["email"]]
    verified = client.post("/api/v1/auth/verify-otp", json={"email": ADMIN["email"], "code": code})
    assert verified.status_code == 200, verified.text
    return verified.json()["access_token"]


def _auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def _create_org(client, token: str, email: str, name: str, **extra) -> dict:
    payload = {
        "org_name": name,
        "owner_first_name": "Ada",
        "owner_last_name": "Lovelace",
        "owner_email": email,
        "plan_slug": "free",
    }
    payload.update(extra)
    resp = client.post("/api/v1/master/organizations", headers=_auth(token), json=payload)
    assert resp.status_code == 201, resp.text
    return resp.json()


def _setup_link_email(email: str) -> dict:
    matches = [e for e in _CAPTURED_EMAILS if email in e["to"].lower()]
    assert matches, f"an activation e-mail must be sent to {email}"
    return matches[-1]


def test_org_created_without_password_sends_setup_email(client):
    token = _master_token(client)
    _CAPTURED_EMAILS.clear()

    org = _create_org(client, token, "ada-setup@example.com", "Setup Email Co")
    assert org["id"]

    email = _setup_link_email("ada-setup@example.com")
    assert "Activez votre compte" in email["subject"]
    match = re.search(r"/app/setup-password\?token=([A-Za-z0-9_\-]+)", email["text_body"])
    assert match, "setup URL with token must be in the e-mail body"
    assert email["html_body"] and "setup-password?token=" in email["html_body"]
    assert "7 jours" in email["text_body"]

    with SessionLocal() as db:
        member = db.query(OrgMember).filter(OrgMember.email == "ada-setup@example.com").one()
        assert member.setup_token_hash, "token hash must be stored (never the raw token)"
        assert member.setup_token_hash != match.group(1)
        assert member.setup_token_expires_at is not None
        # The raw token from the e-mail must hash to the stored value.
        from app.api.routes.client_auth import hash_invitation_token

        assert member.setup_token_hash == hash_invitation_token(match.group(1))


def test_org_created_with_empty_string_password_sends_setup_email(client):
    """The Master UI sends "" when the admin leaves the field blank."""
    token = _master_token(client)
    _CAPTURED_EMAILS.clear()

    org = _create_org(
        client,
        token,
        "eve-blank@example.com",
        "Blank Password Co",
        owner_password="",
    )
    assert org["id"]
    email = _setup_link_email("eve-blank@example.com")
    assert "/app/setup-password?token=" in email["text_body"]


def test_org_created_with_password_skips_setup_email(client):
    token = _master_token(client)
    _CAPTURED_EMAILS.clear()

    _create_org(
        client,
        token,
        "bob-direct@example.com",
        "Direct Password Co",
        owner_password="Str0ng!pass",
    )

    assert not [
        e for e in _CAPTURED_EMAILS if "bob-direct@example.com" in e["to"].lower()
    ], "no setup e-mail when a password is provided"

    with SessionLocal() as db:
        member = db.query(OrgMember).filter(OrgMember.email == "bob-direct@example.com").one()
        assert member.setup_token_hash is None
        from app.core.security import verify_password

        assert verify_password("Str0ng!pass", member.password_hash)


def test_setup_account_activates_password_and_allows_login(client):
    token = _master_token(client)
    _CAPTURED_EMAILS.clear()

    _create_org(client, token, "carol-setup@example.com", "Setup Flow Co")
    email = _setup_link_email("carol-setup@example.com")
    raw_token = re.search(r"/app/setup-password\?token=([A-Za-z0-9_\-]+)", email["text_body"]).group(1)

    resp = client.post(
        "/api/v1/client/auth/setup-account",
        json={"token": raw_token, "password": "N3w!Password", "phone": "+22995000000"},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["access_token"]

    # Token is single-use.
    replay = client.post(
        "/api/v1/client/auth/setup-account",
        json={"token": raw_token, "password": "An0ther!Pass"},
    )
    assert replay.status_code in (404, 410), replay.text

    # The owner can now log in with the chosen password.
    login = client.post(
        "/api/v1/client/auth/login",
        json={"email": "carol-setup@example.com", "password": "N3w!Password"},
    )
    assert login.status_code == 200, login.text

    with SessionLocal() as db:
        org = (
            db.query(Organization)
            .join(OrgMember, OrgMember.org_id == Organization.id)
            .filter(OrgMember.email == "carol-setup@example.com")
            .one()
        )
        assert org.phone == "+22995000000"


def test_setup_account_rejects_expired_token(client):
    token = _master_token(client)
    _CAPTURED_EMAILS.clear()

    _create_org(client, token, "dave-expired@example.com", "Expired Link Co")
    email = _setup_link_email("dave-expired@example.com")
    raw_token = re.search(r"/app/setup-password\?token=([A-Za-z0-9_\-]+)", email["text_body"]).group(1)

    from datetime import datetime, timedelta, timezone

    from app.api.routes.client_auth import hash_invitation_token

    with SessionLocal() as db:
        member = db.query(OrgMember).filter(OrgMember.email == "dave-expired@example.com").one()
        member.setup_token_expires_at = datetime.now(timezone.utc) - timedelta(days=1)
        db.commit()

    resp = client.post(
        "/api/v1/client/auth/setup-account",
        json={"token": raw_token, "password": "V4lid!Password"},
    )
    assert resp.status_code == 410, resp.text


def test_setup_account_rejects_unknown_token(client):
    resp = client.post(
        "/api/v1/client/auth/setup-account",
        json={"token": "x" * 32, "password": "V4lid!Password"},
    )
    assert resp.status_code == 404, resp.text
