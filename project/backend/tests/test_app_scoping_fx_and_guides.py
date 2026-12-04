"""Tests for member app-level scoping, integration guide emails, FX buffer %, and org trial creation."""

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

from app.api.routes import auth as auth_routes
from app.api.routes import client_auth, client_portal
from app.core.database import SessionLocal
from app.core.ratelimit import limiter
from app.core.security import hash_api_key, hash_password
from app.main import app
from app.models import AnalysisRun, AnalysisStatus, Application, ApplicationStatus, Dataset
from app.models.saas_master import Plan
from app.models.saas_tenant import Organization, OrgMember, OrgMemberRole, OrgStatus
from app.services.currency_country import convert_usd_amount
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
    orig_auth = auth_routes.send_email
    orig_portal = client_portal.send_email
    auth_routes.send_email = _capture_email
    client_portal.send_email = _capture_email
    try:
        yield
    finally:
        auth_routes.send_email = orig_auth
        client_portal.send_email = orig_portal
        storage = getattr(limiter, "_storage", None)
        if storage is not None and hasattr(storage, "reset"):
            storage.reset()


def _master_token(client: TestClient) -> str:
    login_resp = client.post("/api/v1/auth/login", json=ADMIN)
    assert login_resp.status_code == 200, login_resp.text
    code = None
    for item in reversed(_CAPTURED_EMAILS):
        m = re.search(r"MASTER OTP CODE: (\d{6})", item["dev_note"])
        if m:
            code = m.group(1)
            break
    assert code is not None
    verify_resp = client.post("/api/v1/auth/verify-otp", json={"email": ADMIN["email"], "code": code})
    assert verify_resp.status_code == 200, verify_resp.text
    return verify_resp.json()["access_token"]


def _seed_org_owner(client: TestClient) -> tuple[str, dict[str, str], str, str]:
    owner_email = "owner-scope@example.com"
    with SessionLocal() as db:
        enterprise = db.query(Plan).filter(Plan.slug == "enterprise").one()
        org = Organization(
            name="Scope Corp",
            slug="scope-corp",
            country="BJ",
            currency="XOF",
            plan_id=enterprise.id,
            status=OrgStatus.active,
            onboarding_completed=True,
            onboarding_step=5,
            max_requests=enterprise.max_requests,
            max_apps=enterprise.max_apps,
            max_members=enterprise.max_members,
            history_days=enterprise.history_days,
        )
        db.add(org)
        db.flush()
        owner = OrgMember(
            org_id=org.id,
            first_name="Owner",
            last_name="One",
            full_name="Owner One",
            email=owner_email,
            password_hash=hash_password("OwnerPass123!"),
            role=OrgMemberRole.owner,
            email_verified=True,
            is_active=True,
        )
        db.add(owner)
        app1 = Application(
            name="App Alpha",
            slug="scope-corp-alpha",
            api_key_hash=hash_api_key("anal_alpha_123456"),
            organization_id=org.id,
            status=ApplicationStatus.active,
        )
        app2 = Application(
            name="App Beta",
            slug="scope-corp-beta",
            api_key_hash=hash_api_key("anal_beta_123456"),
            organization_id=org.id,
            status=ApplicationStatus.active,
        )
        db.add_all([app1, app2])
        db.flush()
        ds1 = Dataset(application_id=app1.id, name="Alpha Sales", slug="alpha-sales")
        ds2 = Dataset(application_id=app2.id, name="Beta Users", slug="beta-users")
        db.add_all([ds1, ds2])
        db.flush()
        db.add_all(
            [
                AnalysisRun(
                    application_id=app1.id,
                    dataset_id=ds1.id,
                    organization_id=org.id,
                    analysis_types="summary",
                    status=AnalysisStatus.completed,
                    row_count=10,
                ),
                AnalysisRun(
                    application_id=app2.id,
                    dataset_id=ds2.id,
                    organization_id=org.id,
                    analysis_types="trend",
                    status=AnalysisStatus.completed,
                    row_count=20,
                ),
            ]
        )
        set_setting(db, "otp", "required_on_login", "false")
        db.commit()
        org_id, app1_id, app2_id = org.id, app1.id, app2.id

    login_resp = client.post(
        "/api/v1/client/auth/login",
        json={"email": owner_email, "password": "OwnerPass123!"},
    )
    assert login_resp.status_code == 200, login_resp.text
    token = login_resp.json()["access_token"]
    return org_id, {"Authorization": f"Bearer {token}"}, app1_id, app2_id


def test_app_scoping_and_integration_guide_end_to_end(client: TestClient):
    _org_id, owner_headers, app1_id, app2_id = _seed_org_owner(client)

    # 1) Creating a new app returns an integration guide embedding the raw key & public host
    created_app = client.post(
        "/api/v1/client/portal/apps",
        headers={**owner_headers, "Host": "api.ainalytics.j-ola-sun.com", "X-Forwarded-Proto": "https"},
        json={"name": "Mobile Billing", "description": "Mobile connector"},
    )
    assert created_app.status_code == 201, created_app.text
    body = created_app.json()
    assert body["integration_guide"]["api_base_url"] == "https://api.ainalytics.j-ola-sun.com"
    assert body["api_key"] in body["integration_guide"]["markdown"]

    # 2) Owner invites developer scoped strictly to App Alpha with guide auto-sent
    _CAPTURED_EMAILS.clear()
    invite = client.post(
        "/api/v1/client/portal/team/invite",
        headers={**owner_headers, "Host": "api.ainalytics.j-ola-sun.com", "X-Forwarded-Proto": "https"},
        json={
            "email": "dev-alpha@example.com",
            "role": "developer",
            "language": "fr",
            "all_apps_access": False,
            "app_ids": [app1_id],
            "send_integration_guide": True,
        },
    )
    assert invite.status_code == 201, invite.text
    assert invite.json()["guide_sent"] is True
    assert len(_CAPTURED_EMAILS) == 2
    guide_mail = _CAPTURED_EMAILS[-1]
    assert "App Alpha" in guide_mail["subject"]
    assert "App Beta" not in guide_mail["text_body"]

    # Extract invitation token from invitation email dev_note
    invite_note = _CAPTURED_EMAILS[0]["dev_note"]
    m = re.search(r"token=([^\s]+)", invite_note)
    assert m is not None
    invite_token = m.group(1)

    # 3) Developer accepts invitation -> only sees App Alpha & its runs
    accepted = client.post(
        "/api/v1/client/auth/accept-invitation",
        json={
            "token": invite_token,
            "first_name": "Dev",
            "last_name": "Alpha",
            "password": "DevPassword123!",
            "accept_terms": True,
        },
    )
    assert accepted.status_code == 200, accepted.text
    dev_data = accepted.json()
    assert dev_data["member"]["all_apps_access"] is False
    assert dev_data["member"]["allowed_app_ids"] == [app1_id]
    dev_headers = {"Authorization": f"Bearer {dev_data['access_token']}"}

    dev_apps = client.get("/api/v1/client/portal/apps", headers=dev_headers)
    assert dev_apps.status_code == 200
    assert dev_apps.json()["scoped"] is True
    assert [a["id"] for a in dev_apps.json()["apps"]] == [app1_id]

    # Forbidden on App Beta (rotate, delete, guide)
    assert client.post(f"/api/v1/client/portal/apps/{app2_id}/rotate-key", headers=dev_headers).status_code == 403
    assert client.get(f"/api/v1/client/portal/apps/{app2_id}/integration-guide", headers=dev_headers).status_code == 403
    # Allowed on App Alpha guide
    alpha_guide = client.get(
        f"/api/v1/client/portal/apps/{app1_id}/integration-guide?language=en",
        headers={**dev_headers, "Host": "api.ainalytics.j-ola-sun.com", "X-Forwarded-Proto": "https"},
    )
    assert alpha_guide.status_code == 200
    assert "Integration Guide — App Alpha" in alpha_guide.json()["markdown"]

    # History is scoped strictly to App Alpha's runs
    dev_hist = client.get("/api/v1/client/portal/history", headers=dev_headers)
    assert dev_hist.status_code == 200
    runs = dev_hist.json()["runs"]
    assert len(runs) == 1
    assert runs[0]["application_name"] == "App Alpha"

    # 4) Owner sends manual guide email & expands access to App Beta
    member_id = dev_data["member"]["id"]
    sent_manual = client.post(
        f"/api/v1/client/portal/team/{member_id}/send-integration-guide",
        headers=owner_headers,
        json={"language": "en"},
    )
    assert sent_manual.status_code == 200
    assert sent_manual.json()["sent"] is True

    updated = client.patch(
        f"/api/v1/client/portal/team/{member_id}",
        headers=owner_headers,
        json={"all_apps_access": False, "app_ids": [app1_id, app2_id]},
    )
    assert updated.status_code == 200
    assert set(updated.json()["app_ids"]) == {app1_id, app2_id}

    dev_apps_after = client.get("/api/v1/client/portal/apps", headers=dev_headers)
    assert {a["id"] for a in dev_apps_after.json()["apps"]} == {app1_id, app2_id}


def test_fx_payment_buffer_percent_and_usd_exemption():
    with SessionLocal() as db:
        set_setting(db, "payment", "fx_buffer_percent", "2.0")
        db.commit()
        conv_xof = convert_usd_amount(db, 100.0, "XOF")
        assert conv_xof["fx_buffer_percent"] == 2.0
        assert conv_xof["amount"] > conv_xof["base_amount"]

        conv_usd = convert_usd_amount(db, 100.0, "USD")
        assert conv_usd["fx_buffer_percent"] == 0.0
        assert conv_usd["amount"] == 100.0

        set_setting(db, "payment", "fx_buffer_percent", "0")
        db.commit()
        conv_zero = convert_usd_amount(db, 100.0, "XOF")
        assert conv_zero["fx_buffer_percent"] == 0.0
        assert conv_zero["amount"] == conv_zero["base_amount"]
        set_setting(db, "payment", "fx_buffer_percent", "2.0")
        db.commit()


def test_master_create_org_supports_full_plan_fields_and_trial_days(client: TestClient):
    token = _master_token(client)
    resp = client.post(
        "/api/v1/master/organizations",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "org_name": "Full Fields VIP",
            "org_type": "fintech",
            "country": "CI",
            "currency": "XOF",
            "phone": "+22507000000",
            "plan_slug": "enterprise",
            "billing_cycle": "yearly",
            "status": "trial",
            "custom_trial_days": 21,
            "custom_max_requests": 90000,
            "custom_max_apps": 12,
            "custom_max_members": 25,
            "custom_history_days": 365,
            "owner_first_name": "Awa",
            "owner_last_name": "Kone",
            "owner_email": "awa-vip@example.com",
        },
    )
    assert resp.status_code == 201, resp.text
    data = resp.json()
    assert data["org_type"] == "fintech"
    assert data["currency"] == "XOF"
    assert data["status"] == "trial"
    assert data["max_requests"] == 90000
    assert data["max_apps"] == 12
    assert data["max_members"] == 25
    assert data["history_days"] == 365
    assert data["sub_valid_until"] is not None
    with SessionLocal() as db:
        created_org = db.get(Organization, data["id"])
        assert created_org is not None
        assert created_org.trial_ends_at is not None
