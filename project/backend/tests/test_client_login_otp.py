"""Client login second factor (OTP) tests — Lot 2."""

from __future__ import annotations

import os
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.routes import client_auth
from app.core.database import Base, get_db
from app.core.security import hash_password
from app.main import app
from app.models.saas_master import Plan
from app.models.saas_tenant import (
    AppNotification,
    EmailOtp,
    Organization,
    OrgMember,
    OrgMemberRole,
    OrgStatus,
)
from app.services.platform_config import set_setting
from app.services.seed_service import seed_all

_engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
_SessionLocal = sessionmaker(bind=_engine, expire_on_commit=False)

_OTP_CODES: dict[str, str] = {}


def _capture_otp_email(db, *, to_email, full_name, code, expire_minutes=10, lang="fr"):
    _OTP_CODES[to_email.lower()] = code
    return {"sent_smtp": False, "console_logged": True}


@pytest.fixture
def client():
    Base.metadata.drop_all(bind=_engine)
    Base.metadata.create_all(bind=_engine)

    def override_get_db():
        db = _SessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    with _SessionLocal() as db:
        seed_all(db)

    original = client_auth.send_otp_email
    client_auth.send_otp_email = _capture_otp_email
    try:
        with TestClient(app) as test_client:
            yield test_client
    finally:
        client_auth.send_otp_email = original
        app.dependency_overrides.pop(get_db, None)


def _verified_account() -> tuple[str, str]:
    """Create an onboarded org with a verified, active owner; return (email, password)."""
    with _SessionLocal() as db:
        free = db.query(Plan).filter(Plan.slug == "free").one()
        org = Organization(
            name="Login OTP Test",
            slug="login-otp-test",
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
            requests_this_month=0,
            billing_month=datetime.now(timezone.utc).strftime("%Y-%m"),
        )
        db.add(org)
        db.flush()
        member = OrgMember(
            org_id=org.id,
            first_name="Login",
            last_name="Owner",
            full_name="Login Owner",
            email="login-otp-owner@example.com",
            password_hash=hash_password("correct-horse-1"),
            role=OrgMemberRole.owner,
            email_verified=True,
            is_active=True,
        )
        db.add(member)
        db.commit()
        return member.email, "correct-horse-1"


def _login(client, email, password):
    resp = client.post("/api/v1/client/auth/login", json={"email": email, "password": password})
    assert resp.status_code == 200, resp.text
    return resp.json()


def test_login_requires_otp_and_issues_token_after_verify(client):
    email, password = _verified_account()
    _OTP_CODES.clear()

    challenge = _login(client, email, password)
    assert challenge["requires_otp"] is True
    assert challenge.get("access_token") in (None, "")

    code = _OTP_CODES[email]
    verified = client.post(
        "/api/v1/client/auth/verify-otp", json={"email": email, "code": code}
    )
    assert verified.status_code == 200, verified.text
    assert verified.json()["access_token"]


def test_login_otp_does_not_notify_new_organization(client):
    email, password = _verified_account()
    _OTP_CODES.clear()

    challenge = _login(client, email, password)
    client.post("/api/v1/client/auth/verify-otp", json={"email": email, "code": _OTP_CODES[email]})

    with _SessionLocal() as db:
        client_notices = (
            db.query(AppNotification)
            .filter(
                AppNotification.category == "account",
                AppNotification.target_type == "client",
            )
            .count()
        )
        assert client_notices == 0, "login OTP must not fire onboarding notifications"


def test_login_otp_wrong_code_increments_attempts(client):
    email, password = _verified_account()
    _OTP_CODES.clear()

    _login(client, email, password)
    wrong = "000000" if _OTP_CODES[email] != "000000" else "999999"
    resp = client.post("/api/v1/client/auth/verify-otp", json={"email": email, "code": wrong})
    assert resp.status_code == 400

    with _SessionLocal() as db:
        otp = (
            db.query(EmailOtp)
            .filter(EmailOtp.purpose == "login", EmailOtp.consumed_at.is_(None))
            .one()
        )
        assert otp.attempts == 1


def test_resend_otp_works_for_verified_member_with_login_purpose(client):
    email, password = _verified_account()
    _OTP_CODES.clear()

    _login(client, email, password)
    with _SessionLocal() as db:
        db.query(EmailOtp).filter(EmailOtp.consumed_at.is_(None)).update(
            {"created_at": datetime.now(timezone.utc) - timedelta(seconds=3600)}
        )
        db.commit()

    resent = client.post(
        "/api/v1/client/auth/resend-otp",
        json={"email": email, "language": "fr", "purpose": "login"},
    )
    assert resent.status_code == 200, resent.text
    assert resent.json().get("already_verified") is not True
    assert _OTP_CODES[email]


def test_login_otp_toggle_off_returns_token_directly(client):
    email, password = _verified_account()
    with _SessionLocal() as db:
        set_setting(db, "otp", "required_on_login", "false")

    challenge = _login(client, email, password)
    assert challenge.get("requires_otp") is not True
    assert challenge["access_token"]


def test_register_verify_still_notifies_on_first_verification(client):
    """The register purpose keeps its onboarding notifications."""
    with _SessionLocal() as db:
        free = db.query(Plan).filter(Plan.slug == "free").one()
        org = Organization(
            name="Register Verify Test",
            slug="register-verify-test",
            country="BJ",
            currency="XOF",
            plan_id=free.id,
            status=OrgStatus.pending_verification,
            onboarding_completed=False,
            onboarding_step=1,
            max_requests=free.max_requests,
            max_apps=free.max_apps,
            max_members=free.max_members,
            history_days=free.history_days,
            requests_this_month=0,
            billing_month=datetime.now(timezone.utc).strftime("%Y-%m"),
        )
        db.add(org)
        db.flush()
        member = OrgMember(
            org_id=org.id,
            first_name="Register",
            last_name="Owner",
            full_name="Register Owner",
            email="register-verify-owner@example.com",
            password_hash=hash_password("correct-horse-2"),
            role=OrgMemberRole.owner,
            email_verified=False,
            is_active=True,
        )
        db.add(member)
        db.commit()
        email = member.email

    code = "123456"
    with _SessionLocal() as db:
        member = db.query(OrgMember).filter(OrgMember.email == email).one()
        otp = EmailOtp(
            member_id=member.id,
            email=member.email,
            code_hash=client_auth._hash_otp(email, code),
            purpose="register_verify",
            expires_at=datetime.now(timezone.utc) + timedelta(minutes=10),
        )
        db.add(otp)
        db.commit()

    resp = client.post("/api/v1/client/auth/verify-otp", json={"email": email, "code": code})
    assert resp.status_code == 200, resp.text

    with _SessionLocal() as db:
        notices = (
            db.query(AppNotification)
            .filter(
                AppNotification.category == "account",
                AppNotification.target_type == "client",
            )
            .count()
        )
        assert notices >= 1, "register verification must still notify the client"
