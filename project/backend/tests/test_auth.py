"""Tests for dashboard authentication — login, JWT, and admin endpoint guards."""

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

# Clear the settings cache so it picks up test env vars
from app.core.config import get_settings
get_settings.cache_clear()

import pytest
from fastapi.testclient import TestClient
from app.main import app
from app.api.routes import auth as auth_routes
from app.core.database import SessionLocal
from app.models.saas_master import ContactLead, Plan
from app.models import User
from app.models.saas_tenant import AppNotification, Organization, OrgStatus, Payment, PushSubscription

ADMIN = {"email": "admin@example.com", "password": "test-dashboard-password"}
_OTP_CODES: dict[str, str] = {}
_CAPTURED_EMAILS: list[dict] = []


def _capture_test_email(db, *, to_email, subject, text_body, html_body=None, dev_note=None):
    match = re.search(r"MASTER OTP CODE: (\d{6})", dev_note or "")
    if match:
        _OTP_CODES[to_email.lower()] = match.group(1)
    _CAPTURED_EMAILS.append(
        {"to": to_email, "subject": subject, "text_body": text_body, "html_body": html_body}
    )
    return {"sent_smtp": False, "console_logged": True}


def _auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def test_master_overview_counts_settled_revenue_and_localizes_mrr(client, token):
    before = client.get("/api/v1/master/overview?country=BJ", headers=_auth(token))
    assert before.status_code == 200, before.text
    before_kpis = before.json()["kpis"]

    with SessionLocal() as db:
        starter = db.query(Plan).filter(Plan.slug == "starter").one()
        org = Organization(
            name="Master KPI currency fixture",
            slug="master-kpi-currency-fixture",
            country="BJ",
            currency="XOF",
            plan_id=starter.id,
            billing_cycle="yearly",
            status=OrgStatus.active,
            max_requests=starter.max_requests,
            max_apps=starter.max_apps,
            max_members=starter.max_members,
            history_days=starter.history_days,
        )
        db.add(org)
        db.flush()
        db.add_all(
            [
                Payment(
                    org_id=org.id,
                    provider="pawapay",
                    provider_ref="METRICS-SETTLED",
                    amount=7200,
                    currency="XOF",
                    amount_usd=12,
                    plan_slug="starter",
                    payment_type="subscription",
                    status="succeeded",
                ),
                Payment(
                    org_id=org.id,
                    provider="sandbox",
                    provider_ref="METRICS-SANDBOX",
                    amount=59400,
                    currency="XOF",
                    amount_usd=99,
                    plan_slug="enterprise",
                    payment_type="subscription",
                    status="succeeded",
                ),
                Payment(
                    org_id=org.id,
                    provider="pawapay",
                    provider_ref="METRICS-PENDING",
                    amount=59400,
                    currency="XOF",
                    amount_usd=99,
                    plan_slug="enterprise",
                    payment_type="subscription",
                    status="pending",
                ),
            ]
        )
        db.commit()
        org_id = org.id

    response = client.get(
        "/api/v1/master/overview?timezone=Africa%2FPorto-Novo&locale=fr-BJ",
        headers=_auth(token),
    )
    assert response.status_code == 200, response.text
    kpis = response.json()["kpis"]
    assert round(kpis["mrr_usd"] - before_kpis["mrr_usd"], 2) == 24.0
    assert round(kpis["revenue_total_usd"] - before_kpis["revenue_total_usd"], 2) == 12.0
    assert kpis["display_country"] == "BJ"
    assert kpis["display_currency"] == "XOF"
    assert kpis["mrr_local"] > kpis["mrr_usd"]

    with SessionLocal() as db:
        org = db.get(Organization, org_id)
        if org:
            db.delete(org)
            db.commit()


def test_master_notification_center_and_push_subscription(client, token):
    with SessionLocal() as db:
        user = db.query(User).filter(User.username == "admin").one()
        notification = AppNotification(
            target_type="master",
            target_id=user.id,
            category="lead",
            title_fr="Nouveau lead",
            title_en="New lead",
            body_fr="Une demande est arrivée.",
            body_en="A new inquiry arrived.",
        )
        db.add(notification)
        db.commit()
        notification_id = notification.id

    headers = _auth(token)
    listed = client.get("/api/v1/master/notifications", headers=headers)
    assert listed.status_code == 200, listed.text
    assert listed.json()["unread_count"] >= 1
    assert any(item["id"] == notification_id for item in listed.json()["notifications"])

    public_key = client.get("/api/v1/master/notifications/push/public-key", headers=headers)
    assert public_key.status_code == 200, public_key.text
    assert len(public_key.json()["public_key"]) > 40

    endpoint = "https://fcm.googleapis.com/fcm/send/test-subscription"
    subscribed = client.post(
        "/api/v1/master/notifications/push/subscription",
        headers=headers,
        json={"endpoint": endpoint, "keys": {"p256dh": "public-key", "auth": "auth-key"}},
    )
    assert subscribed.status_code == 200, subscribed.text
    with SessionLocal() as db:
        assert db.query(PushSubscription).filter(PushSubscription.endpoint == endpoint).count() == 1

    marked = client.post(f"/api/v1/master/notifications/{notification_id}/read", headers=headers)
    assert marked.status_code == 200, marked.text
    assert client.get("/api/v1/master/notifications", headers=headers).json()["unread_count"] == 0
    removed = client.delete(
        "/api/v1/master/notifications/push/subscription",
        params={"endpoint": endpoint},
        headers=headers,
    )
    assert removed.status_code == 200, removed.text


@pytest.fixture(scope="module")
def client():
    """Create a test client (lifespan seeds the admin user)."""
    with TestClient(app) as c:
        yield c


@pytest.fixture(scope="module", autouse=True)
def capture_master_otp_emails():
    original_send_email = auth_routes.send_email
    auth_routes.send_email = _capture_test_email
    yield
    auth_routes.send_email = original_send_email


def _complete_login(client, email=ADMIN["email"], password=ADMIN["password"]):
    challenge = client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert challenge.status_code == 200, challenge.text
    assert challenge.json()["requires_otp"] is True
    code = _OTP_CODES[email.lower()]
    verified = client.post("/api/v1/auth/verify-otp", json={"email": email, "code": code})
    assert verified.status_code == 200, verified.text
    return verified.json()


@pytest.fixture(scope="module")
def token(client):
    """Complete password + email OTP once per module and reuse the Master JWT."""
    return _complete_login(client)["access_token"]


class TestLogin:
    """Master login requires valid e-mail/password and a second OTP factor."""

    def test_login_seeded_admin_requires_otp_then_returns_token(self, client):
        resp = client.post("/api/v1/auth/login", json=ADMIN)
        assert resp.status_code == 200
        data = resp.json()
        assert data["requires_otp"] is True
        assert data["email"] == ADMIN["email"]
        assert data["otp_expires_in"] > 0
        assert "access_token" not in data
        verified = client.post(
            "/api/v1/auth/verify-otp",
            json={"email": ADMIN["email"], "code": _OTP_CODES[ADMIN["email"]]},
        )
        assert verified.status_code == 200
        assert verified.json()["token_type"] == "bearer"
        assert verified.json()["expires_in"] > 0
        assert verified.json()["username"] == "admin"
        assert len(verified.json()["access_token"]) > 20

    def test_login_wrong_password_returns_401(self, client):
        resp = client.post(
            "/api/v1/auth/login",
            json={"email": ADMIN["email"], "password": "wrong-password"},
        )
        assert resp.status_code == 401
        assert "invalides" in resp.json()["detail"].lower()

    def test_login_unknown_user_returns_401(self, client):
        """Same401 as a wrong password — never reveals user existence."""
        resp = client.post(
            "/api/v1/auth/login",
            json={"email": "no-such-user@example.com", "password": "whatever"},
        )
        assert resp.status_code == 401
        assert "invalides" in resp.json()["detail"].lower()

    def test_login_missing_fields_returns_422(self, client):
        resp = client.post("/api/v1/auth/login", json={})
        assert resp.status_code == 422


class TestCurrentUser:
    """GET /auth/me — token validation probe."""

    def test_me_with_valid_token(self, client, token):
        resp = client.get("/api/v1/auth/me", headers=_auth(token))
        assert resp.status_code == 200
        assert resp.json()["username"] == "admin"

    def test_me_without_token_returns_401(self, client):
        assert client.get("/api/v1/auth/me").status_code == 401

    def test_me_garbage_token_returns_401(self, client):
        resp = client.get("/api/v1/auth/me", headers=_auth("not-a-jwt"))
        assert resp.status_code == 401

    def test_operator_can_read_and_update_own_profile(self, client, token):
        me = client.get("/api/v1/auth/me", headers=_auth(token))
        assert me.status_code == 200
        assert me.json()["email"] == ADMIN["email"]

        updated = client.patch(
            "/api/v1/auth/me",
            headers=_auth(token),
            json={"email": ADMIN["email"]},
        )
        assert updated.status_code == 200, updated.text
        assert updated.json()["email"] == ADMIN["email"]

    def test_master_email_templates_are_editable_and_resettable(self, client, token):
        listing = client.get(
            "/api/v1/master/email-templates?language=en",
            headers=_auth(token),
        )
        assert listing.status_code == 200, listing.text
        rows = listing.json()
        assert any(row["template_key"] == "otp_verification" for row in rows)

        updated = client.put(
            "/api/v1/master/email-templates/otp_verification/en",
            headers=_auth(token),
            json={
                "subject": "Custom {{ code }}",
                "text_body": "Hello {{ full_name }}, code {{ code }}.",
                "html_body": None,
            },
        )
        assert updated.status_code == 200, updated.text

        customized = client.get(
            "/api/v1/master/email-templates?language=en",
            headers=_auth(token),
        ).json()
        otp = next(row for row in customized if row["template_key"] == "otp_verification")
        assert otp["subject"] == "Custom {{ code }}"
        assert otp["is_customized"] is True

        reset = client.post(
            "/api/v1/master/email-templates/otp_verification/en/reset",
            headers=_auth(token),
        )
        assert reset.status_code == 200, reset.text
        restored = client.get(
            "/api/v1/master/email-templates?language=en",
            headers=_auth(token),
        ).json()
        otp = next(row for row in restored if row["template_key"] == "otp_verification")
        assert otp["is_customized"] is False

    def test_master_otp_template_is_listed_for_master_ui(self, client, token):
        listing = client.get(
            "/api/v1/master/email-templates?language=fr",
            headers=_auth(token),
        )
        assert listing.status_code == 200, listing.text
        row = next(
            (r for r in listing.json() if r["template_key"] == "master_otp"), None
        )
        assert row is not None, "master_otp template must be editable from Master UI"
        assert set(row["placeholders"]) >= {"full_name", "code", "expire_minutes"}
        assert row["is_customized"] is False
        assert "{{ code }}" in row["subject"]

    def test_master_login_otp_email_renders_default_template(self, client):
        _CAPTURED_EMAILS.clear()
        resp = client.post("/api/v1/auth/login", json=ADMIN)
        assert resp.status_code == 200, resp.text
        assert _CAPTURED_EMAILS, "Master login must send an OTP e-mail"
        email = _CAPTURED_EMAILS[-1]
        code = _OTP_CODES[ADMIN["email"]]
        assert code in email["subject"]
        assert "Code de connexion Master" in email["subject"]
        assert code in email["text_body"]
        assert email["html_body"], "template must provide an HTML body"
        assert code in email["html_body"]

    def test_master_login_otp_email_uses_english_template(self, client):
        _CAPTURED_EMAILS.clear()
        resp = client.post(
            "/api/v1/auth/login",
            json=ADMIN,
            headers={"accept-language": "en-US,en;q=0.9"},
        )
        assert resp.status_code == 200, resp.text
        email = _CAPTURED_EMAILS[-1]
        assert "Master login code" in email["subject"]
        assert "Your Master login code is" in email["text_body"]

    def test_master_otp_template_override_applies_to_next_login(self, client, token):
        updated = client.put(
            "/api/v1/master/email-templates/master_otp/fr",
            headers=_auth(token),
            json={
                "subject": "CONNEXION {{ code }}",
                "text_body": "Code {{ code }} valable {{ expire_minutes }} min.",
                "html_body": "<p>Code : {{ code }}</p>",
            },
        )
        assert updated.status_code == 200, updated.text
        try:
            _CAPTURED_EMAILS.clear()
            resp = client.post("/api/v1/auth/login", json=ADMIN)
            assert resp.status_code == 200, resp.text
            email = _CAPTURED_EMAILS[-1]
            code = _OTP_CODES[ADMIN["email"]]
            assert email["subject"] == f"CONNEXION {code}"
            assert email["text_body"] == f"Code {code} valable 10 min."
            assert email["html_body"] == f"<p>Code : {code}</p>"
        finally:
            client.post(
                "/api/v1/master/email-templates/master_otp/fr/reset",
                headers=_auth(token),
            )

    def test_me_api_key_header_is_not_a_token(self, client):
        """An X-API-Key must never authenticate a dashboard route."""
        resp = client.get(
            "/api/v1/auth/me",
            headers={"X-API-Key": "anal_whatever"},
        )
        assert resp.status_code == 401


class TestMasterLeadReplies:
    """Master operators can answer a lead without leaving the back-office."""

    def test_reply_marks_lead_contacted_and_records_note(self, client, token):
        with SessionLocal() as db:
            lead = ContactLead(
                name="Awa Test",
                email="awa@example.com",
                company="Awa Labs",
                volume_estimate="10k",
                message="Nous souhaitons un devis.",
            )
            db.add(lead)
            db.commit()
            lead_id = lead.id

        resp = client.post(
            f"/api/v1/master/leads/{lead_id}/reply",
            headers=_auth(token),
            json={
                "message": "Merci pour votre demande, nous revenons vers vous.",
                "language": "fr",
                "mark_contacted": True,
            },
        )
        assert resp.status_code == 200, resp.text
        assert resp.json()["sent"] is True
        assert resp.json()["status"] == "contacted"

        with SessionLocal() as db:
            updated = db.get(ContactLead, lead_id)
            assert updated.status == "contacted"
            assert "Merci pour votre demande" in (updated.notes or "")


class TestAdminEndpointGuards:
    """Cross-tenant admin endpoints must require the dashboard JWT.

    Regression guard for the regenerate-key takeover hole: the guard
    must fire before any404 lookup.
    """

    def test_admin_list_requires_token(self, client):
        assert client.get("/api/v1/applications/admin/all").status_code == 401

    def test_admin_list_with_token(self, client, token):
        resp = client.get("/api/v1/applications/admin/all", headers=_auth(token))
        assert resp.status_code == 200
        assert isinstance(resp.json(), list)

    def test_admin_regenerate_key_requires_token(self, client):
        resp = client.post(
            "/api/v1/applications/admin/some-id/regenerate-key"
        )
        assert resp.status_code == 401  # guard fires before the404 lookup

    def test_admin_delete_requires_token(self, client):
        resp = client.delete("/api/v1/applications/admin/some-id")
        assert resp.status_code == 401

    def test_datasets_admin_endpoints_require_token(self, client):
        assert client.get("/api/v1/datasets/all").status_code == 401
        assert client.get("/api/v1/datasets/by-app/any-slug").status_code == 401

    def test_datasets_admin_with_token(self, client, token):
        resp = client.get("/api/v1/datasets/all", headers=_auth(token))
        assert resp.status_code == 200
        assert isinstance(resp.json(), list)
