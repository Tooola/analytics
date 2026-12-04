"""Tests for Master/Client forgot-password, dynamic email i18n/URLs, and currency resilience."""

from __future__ import annotations

import os
import re
import urllib.error
from datetime import datetime, timedelta, timezone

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

from app.api.routes import auth as auth_routes
from app.api.routes import client_auth
from app.api.routes import master_admin
from app.api.routes import public as public_routes
from app.core.database import SessionLocal
from app.core.ratelimit import limiter
from app.core.security import hash_password
from app.main import app
from app.models import DashboardOtp
from app.models.saas_master import ContactLead, CurrencyRate, Plan
from app.models.saas_tenant import AppNotification, EmailOtp, Organization, OrgMember, OrgMemberRole, OrgSession, OrgStatus
from app.services import currency_market
from app.services.currency_country import resolve_currency_rate
from app.services.platform_config import set_setting

ADMIN = {"email": "admin@example.com", "password": "test-dashboard-password"}
_CAPTURED_EMAILS: list[dict] = []


def _capture_email(db, *, to_email, subject, text_body, html_body=None, dev_note=None):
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
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture(autouse=True)
def reset_state():
    _CAPTURED_EMAILS.clear()
    currency_market.reset_market_cache_for_tests()
    orig_auth = auth_routes.send_email
    orig_client = client_auth.send_email
    orig_master = master_admin.send_email
    orig_public = public_routes.send_email
    auth_routes.send_email = _capture_email
    client_auth.send_email = _capture_email
    master_admin.send_email = _capture_email
    public_routes.send_email = _capture_email
    try:
        yield
    finally:
        auth_routes.send_email = orig_auth
        client_auth.send_email = orig_client
        master_admin.send_email = orig_master
        public_routes.send_email = orig_public
        currency_market.reset_market_cache_for_tests()
        storage = getattr(limiter, "_storage", None)
        if storage is not None and hasattr(storage, "reset"):
            storage.reset()


def _extract_code(pattern: str) -> str:
    for item in reversed(_CAPTURED_EMAILS):
        m = re.search(pattern, item["dev_note"])
        if m:
            return m.group(1)
    raise AssertionError(f"Pattern {pattern!r} not found in {_CAPTURED_EMAILS}")


def _master_token(client: TestClient, password: str = ADMIN["password"]) -> str:
    login_resp = client.post("/api/v1/auth/login", json={"email": ADMIN["email"], "password": password})
    assert login_resp.status_code == 200, login_resp.text
    code = _extract_code(r"MASTER OTP CODE: (\d{6})")
    verify_resp = client.post("/api/v1/auth/verify-otp", json={"email": ADMIN["email"], "code": code})
    assert verify_resp.status_code == 200, verify_resp.text
    return verify_resp.json()["access_token"]


def test_master_forgot_and_reset_password_flow_and_i18n(client: TestClient):
    with SessionLocal() as db:
        db.query(DashboardOtp).delete()
        db.commit()

    # Unknown email returns neutral 200 without sending email
    unknown = client.post("/api/v1/auth/forgot-password", json={"email": "nobody@example.com"})
    assert unknown.status_code == 200
    assert len(_CAPTURED_EMAILS) == 0

    # English Accept-Language renders EN template
    req_resp = client.post(
        "/api/v1/auth/forgot-password",
        json={"email": ADMIN["email"]},
        headers={"Accept-Language": "en-US,en;q=0.9"},
    )
    assert req_resp.status_code == 200, req_resp.text
    assert req_resp.json()["success"] is True
    assert "Reset your Open Analytics AI password" in _CAPTURED_EMAILS[-1]["subject"]
    reset_code = _extract_code(r"MASTER RESET OTP CODE: (\d{6})")

    # Reset code must NOT work on login /verify-otp
    cross_verify = client.post("/api/v1/auth/verify-otp", json={"email": ADMIN["email"], "code": reset_code})
    assert cross_verify.status_code == 400

    # Wrong code on /reset-password fails cleanly
    wrong_reset = client.post(
        "/api/v1/auth/reset-password",
        json={"email": ADMIN["email"], "code": "000000", "new_password": "NewMasterPassword2026!"},
    )
    assert wrong_reset.status_code == 400

    # Valid code updates password
    ok_reset = client.post(
        "/api/v1/auth/reset-password",
        json={"email": ADMIN["email"], "code": reset_code, "new_password": "NewMasterPassword2026!"},
    )
    assert ok_reset.status_code == 200, ok_reset.text
    assert ok_reset.json()["success"] is True

    # Old password fails, new password works
    old_login = client.post("/api/v1/auth/login", json=ADMIN)
    assert old_login.status_code == 401

    token = _master_token(client, password="NewMasterPassword2026!")
    assert token

    # Restore original admin password for isolation
    client.patch(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {token}"},
        json={"current_password": "NewMasterPassword2026!", "new_password": ADMIN["password"]},
    )


def test_client_forgot_and_reset_password_revokes_sessions(client: TestClient):
    email = "reset-client@example.com"
    with SessionLocal() as db:
        free = db.query(Plan).filter(Plan.slug == "free").one()
        org = Organization(
            name="Reset Flow Org",
            slug="reset-flow-org",
            country="BJ",
            currency="XOF",
            plan_id=free.id,
            status=OrgStatus.active,
            onboarding_completed=True,
            onboarding_step=5,
            max_requests=free.max_requests,
            max_apps=free.max_apps,
            max_members=free.max_members,
            history_days=free.history_days,
        )
        db.add(org)
        db.flush()
        member = OrgMember(
            org_id=org.id,
            first_name="Kofi",
            last_name="Mensah",
            full_name="Kofi Mensah",
            email=email,
            password_hash=hash_password("OldPass123!"),
            role=OrgMemberRole.owner,
            email_verified=True,
            is_active=True,
        )
        db.add(member)
        db.flush()
        db.add(
            OrgSession(
                session_id="sess-before-reset",
                org_id=org.id,
                member_id=member.id,
                expires_at=datetime.now(timezone.utc) + timedelta(hours=2),
            )
        )
        set_setting(db, "otp", "required_on_login", "false")
        db.commit()

    # English password reset request
    forgot = client.post(
        "/api/v1/client/auth/forgot-password",
        json={"email": email, "language": "en"},
    )
    assert forgot.status_code == 200, forgot.text
    assert "Reset your Open Analytics AI password" in _CAPTURED_EMAILS[-1]["subject"]
    reset_code = _extract_code(r"CLIENT RESET OTP CODE for [^:]+: (\d{6})")

    # Password reset OTP must NOT log user in via /client/auth/verify-otp
    cross_otp = client.post("/api/v1/client/auth/verify-otp", json={"email": email, "code": reset_code})
    assert cross_otp.status_code == 400

    # Weak password rejected
    weak = client.post(
        "/api/v1/client/auth/reset-password",
        json={"email": email, "code": reset_code, "new_password": "weak"},
    )
    assert weak.status_code == 422

    # Valid reset updates password and revokes active session
    ok = client.post(
        "/api/v1/client/auth/reset-password",
        json={"email": email, "code": reset_code, "new_password": "NewStrong2026!"},
    )
    assert ok.status_code == 200, ok.text
    assert ok.json()["success"] is True

    with SessionLocal() as db:
        sess = db.get(OrgSession, "sess-before-reset")
        assert sess is not None and sess.revoked_at is not None

    # Login with old password rejected, new password succeeds
    fail_login = client.post("/api/v1/client/auth/login", json={"email": email, "password": "OldPass123!"})
    assert fail_login.status_code == 401
    ok_login = client.post("/api/v1/client/auth/login", json={"email": email, "password": "NewStrong2026!"})
    assert ok_login.status_code == 200
    assert ok_login.json()["access_token"]

    with SessionLocal() as db:
        set_setting(db, "otp", "required_on_login", "true")


def test_master_create_org_uses_dynamic_origin_and_language(client: TestClient):
    token = _master_token(client)
    _CAPTURED_EMAILS.clear()
    resp = client.post(
        "/api/v1/master/organizations",
        headers={
            "Authorization": f"Bearer {token}",
            "Origin": "https://j-ola-sun.com",
            "Accept-Language": "en-US,en;q=0.9",
        },
        json={
            "org_name": "Dynamic Origin Org",
            "owner_first_name": "Jane",
            "owner_last_name": "Doe",
            "owner_email": "jane-origin@example.com",
            "plan_slug": "free",
        },
    )
    assert resp.status_code == 201, resp.text
    assert len(_CAPTURED_EMAILS) == 1
    mail = _CAPTURED_EMAILS[0]
    assert "https://j-ola-sun.com/app/setup-password?token=" in mail["text_body"]
    assert "127.0.0.1" not in mail["text_body"]
    assert "Activate your" in mail["subject"]


def test_public_contact_respects_accept_language(client: TestClient):
    resp = client.post(
        "/api/v1/public/contact",
        headers={"Accept-Language": "en"},
        json={"name": "Alice Smith", "email": "alice@corp.io", "company": "Corp"},
    )
    assert resp.status_code == 200, resp.text
    lead_id = resp.json()["id"]
    try:
        assert len(_CAPTURED_EMAILS) == 1
        assert "Enterprise request" in _CAPTURED_EMAILS[0]["subject"]
    finally:
        with SessionLocal() as db:
            db.query(AppNotification).filter(AppNotification.category == "lead").delete()
            db.query(ContactLead).filter(ContactLead.id == lead_id).delete()
            db.commit()


def test_currency_static_buffer_memory_cache_and_circuit_breaker(client: TestClient, monkeypatch):
    # 1) Empty DB gets seeded with static local buffer on resolve_currency_rate
    with SessionLocal() as db:
        db.query(CurrencyRate).delete()
        db.commit()
        rate = resolve_currency_rate(db, "XOF")
        assert rate.code == "XOF"
        assert rate.rate_source == currency_market.BUFFER_RATE_SOURCE
        assert rate.rate_from_usd > 0

    # 2) Simulate stale DB rows + network outage -> circuit breaker opens after 1 call
    calls = {"count": 0}

    def failing_urlopen(*args, **kwargs):
        calls["count"] += 1
        raise urllib.error.URLError("offline")

    monkeypatch.setattr(currency_market.urllib.request, "urlopen", failing_urlopen)
    with SessionLocal() as db:
        db.query(CurrencyRate).update({CurrencyRate.rate_as_of: None})
        db.commit()
        with pytest.raises(RuntimeError):
            currency_market.refresh_market_rates(db, force=False, allow_background=False)
        assert calls["count"] == 1

        # Second immediate call skips network completely due to circuit breaker
        second = currency_market.refresh_market_rates(db, force=False, allow_background=False)
        assert second["skipped"] is True
        assert second["circuit_open"] is True
        assert calls["count"] == 1

    # 3) Public endpoint still returns HTTP 200 immediately using cached/buffer rates
    pub_resp = client.get("/api/v1/public/currencies")
    assert pub_resp.status_code == 200, pub_resp.text
    codes = {c["code"] for c in pub_resp.json()["currencies"]}
    assert "XOF" in codes
    assert calls["count"] == 1
