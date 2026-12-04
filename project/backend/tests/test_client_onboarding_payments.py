"""Client onboarding checkout tests: real providers must confirm before activation."""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from starlette.requests import Request as StarletteRequest

from app.api.routes import client_onboarding, client_portal, payment_webhooks
from app.core.database import Base, get_db
from app.core.security import create_client_token, hash_password
from app.main import app
from app.models import Application, ApplicationStatus
from app.models.saas_master import Plan
from app.models.saas_tenant import (
    AppNotification,
    Organization,
    OrgInvitation,
    OrgMember,
    OrgMemberRole,
    OrgAddon,
    OrgStatus,
    Payment,
)
from app.api.routes.client_auth import hash_invitation_token
from app.services.seed_service import seed_all
from app.services.client_sessions import issue_client_session
from app.services.quota_service import check_and_consume_quota


_engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
_SessionLocal = sessionmaker(bind=_engine, expire_on_commit=False)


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

    try:
        with TestClient(app) as test_client:
            yield test_client
    finally:
        app.dependency_overrides.pop(get_db, None)


def _client_credentials(*, onboarded: bool = False):
    with _SessionLocal() as db:
        free = db.query(Plan).filter(Plan.slug == "free").one()
        org = Organization(
            name="Onboarding Payments Test",
            slug="onboarding-payments-test",
            country="BJ",
            currency="XOF",
            plan_id=free.id,
            status=OrgStatus.active if onboarded else OrgStatus.onboarding,
            onboarding_completed=onboarded,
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
            first_name="Test",
            last_name="Owner",
            full_name="Test Owner",
            email="owner-onboarding-payment@example.com",
            password_hash="not-used-in-this-test",
            role=OrgMemberRole.owner,
            email_verified=True,
            is_active=True,
        )
        db.add(member)
        db.commit()
        token, _ = create_client_token(
            member.id,
            org.id,
            member.email,
            member.role.value,
            email_verified=True,
            onboarding_completed=onboarded,
        )
        return org.id, {"Authorization": f"Bearer {token}"}


def test_sandbox_checkout_activates_onboarding_immediately(client, monkeypatch):
    org_id, headers = _client_credentials()
    monkeypatch.setattr(
        client_onboarding,
        "get_bool",
        lambda db, group, key, default=False: True
        if (group, key) == ("payment", "sandbox_checkout_enabled")
        else default,
    )

    response = client.post(
        "/api/v1/client/onboarding/complete-payment",
        headers=headers,
        json={
            "plan_slug": "starter",
            "billing_cycle": "monthly",
            "provider": "sandbox",
        },
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["completed"] is True
    assert body["org"]["onboarding_completed"] is True
    assert body["org"]["plan_slug"] == "starter"
    with _SessionLocal() as db:
        org = db.get(Organization, org_id)
        payment = db.query(Payment).filter(Payment.org_id == org_id).one()
        assert org.onboarding_completed is True
        assert payment.provider == "sandbox"
        assert payment.status == "succeeded"


def test_paypal_checkout_stays_pending_until_capture_and_capture_is_idempotent(client, monkeypatch):
    org_id, headers = _client_credentials()
    monkeypatch.setattr(
        client_onboarding,
        "get_setting",
        lambda db, group, key, default="": "configured" if key in {"paypal_client_id", "paypal_secret"} else default,
    )
    monkeypatch.setattr(
        client_onboarding,
        "initiate_paypal_order",
        lambda *args, **kwargs: {
            "provider_ref": "PAYPAL-ORDER-123",
            "checkout_url": "https://paypal.example/checkout",
        },
    )

    response = client.post(
        "/api/v1/client/onboarding/complete-payment",
        headers=headers,
        json={
            "plan_slug": "starter",
            "billing_cycle": "monthly",
            "provider": "paypal",
        },
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["completed"] is False
    assert body["status"] == "pending"
    assert body["checkout_url"] == "https://paypal.example/checkout"
    with _SessionLocal() as db:
        org = db.get(Organization, org_id)
        payment = db.query(Payment).filter(Payment.org_id == org_id).one()
        assert org.onboarding_completed is False
        assert payment.status == "pending"

    monkeypatch.setattr(
        client_onboarding,
        "capture_paypal_order",
        lambda *args, **kwargs: {"status": "succeeded"},
    )
    capture = client.post(
        "/api/v1/client/onboarding/payments/paypal/capture",
        params={"order_id": "PAYPAL-ORDER-123"},
        headers=headers,
    )
    assert capture.status_code == 200, capture.text
    assert capture.json()["completed"] is True
    assert capture.json()["org"]["onboarding_completed"] is True

    with _SessionLocal() as db:
        org = db.get(Organization, org_id)
        valid_until = org.sub_valid_until

    duplicate_capture = client.post(
        "/api/v1/client/onboarding/payments/paypal/capture",
        params={"order_id": "PAYPAL-ORDER-123"},
        headers=headers,
    )
    assert duplicate_capture.status_code == 200, duplicate_capture.text
    with _SessionLocal() as db:
        org = db.get(Organization, org_id)
        payment = db.query(Payment).filter(Payment.org_id == org_id).one()
        assert org.sub_valid_until == valid_until
        assert payment.status == "succeeded"


def test_pawapay_onboarding_activates_only_after_provider_status_confirmation(client, monkeypatch):
    org_id, headers = _client_credentials()
    monkeypatch.setattr(
        client_onboarding,
        "get_setting",
        lambda db, group, key, default="": "configured" if key == "pawapay_api_key" else default,
    )
    monkeypatch.setattr(
        client_onboarding,
        "initiate_pawapay_payment",
        lambda *args, **kwargs: {
            "provider_ref": "PAWAPAY-DEPOSIT-123",
            "checkout_url": "https://pawapay.example/checkout",
        },
    )

    response = client.post(
        "/api/v1/client/onboarding/complete-payment",
        headers=headers,
        json={
            "plan_slug": "starter",
            "billing_cycle": "monthly",
            "provider": "pawapay",
            "phone": "+2290165556665",
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["completed"] is False
    with _SessionLocal() as db:
        assert db.get(Organization, org_id).onboarding_completed is False

    monkeypatch.setattr(
        client_onboarding,
        "verify_pawapay_deposit",
        lambda *args, **kwargs: {"status": "succeeded"},
    )
    status_response = client.get(
        "/api/v1/client/onboarding/payments/PAWAPAY-DEPOSIT-123/status",
        headers=headers,
    )
    assert status_response.status_code == 200, status_response.text
    assert status_response.json()["completed"] is True
    assert status_response.json()["org"]["onboarding_completed"] is True


def test_pawapay_addon_is_granted_only_after_confirmed_payment(client, monkeypatch):
    org_id, headers = _client_credentials(onboarded=True)
    with _SessionLocal() as db:
        org = db.get(Organization, org_id)
        starter = db.query(Plan).filter(Plan.slug == "starter").one()
        org.plan_id = starter.id
        org.max_apps = starter.max_apps
        db.commit()

    monkeypatch.setattr(
        client_portal,
        "get_bool",
        lambda db, group, key, default=False: True
        if (group, key) == ("payment", "pawapay_enabled")
        else default,
    )
    monkeypatch.setattr(
        client_portal,
        "initiate_pawapay_payment",
        lambda *args, **kwargs: {
            "provider_ref": "PAWAPAY-ADDON-123",
            "checkout_url": "https://pawapay.example/checkout",
        },
    )
    purchase = client.post(
        "/api/v1/client/portal/addons/purchase",
        headers=headers,
        json={"feature": "extraApps", "packs": 1, "provider": "pawapay", "phone": "+22997000000"},
    )
    assert purchase.status_code == 200, purchase.text
    assert purchase.json()["purchased"] is False
    assert purchase.json()["checkout_url"] == "https://pawapay.example/checkout"
    with _SessionLocal() as db:
        assert db.query(OrgAddon).filter(OrgAddon.org_id == org_id).count() == 0
        expected_addon_amount = db.query(Payment).filter(Payment.provider_ref == "PAWAPAY-ADDON-123").one().amount

    monkeypatch.setattr(
        client_portal,
        "verify_pawapay_deposit",
        lambda *args, **kwargs: {
            "status": "succeeded",
            "amount": expected_addon_amount,
            "currency": "XOF",
        },
    )
    status_response = client.get(
        "/api/v1/client/portal/payments/PAWAPAY-ADDON-123/status",
        headers=headers,
    )
    assert status_response.status_code == 200, status_response.text
    assert status_response.json()["status"] == "succeeded"
    assert status_response.json()["payment_type"] == "addon"
    with _SessionLocal() as db:
        addons = db.query(OrgAddon).filter(OrgAddon.org_id == org_id).all()
        assert len(addons) == 1
        assert addons[0].feature == "extraApps"
        assert addons[0].quantity == 1


def test_pawapay_subscription_upgrade_activates_only_after_confirmed_payment(client, monkeypatch):
    org_id, headers = _client_credentials(onboarded=True)
    monkeypatch.setattr(
        client_portal,
        "get_bool",
        lambda db, group, key, default=False: True
        if (group, key) == ("payment", "pawapay_enabled")
        else default,
    )
    monkeypatch.setattr(
        client_portal,
        "initiate_pawapay_payment",
        lambda *args, **kwargs: {
            "provider_ref": "PAWAPAY-UPGRADE-123",
            "checkout_url": "https://pawapay.example/checkout",
        },
    )
    response = client.post(
        "/api/v1/client/portal/subscription/change",
        headers=headers,
        json={
            "plan_slug": "starter",
            "billing_cycle": "monthly",
            "provider": "pawapay",
            "phone": "+22997000000",
            "return_url": "http://127.0.0.1:5173/app?payment=pawapay",
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["checkout_url"] == "https://pawapay.example/checkout"
    with _SessionLocal() as db:
        payment = db.query(Payment).filter(Payment.provider_ref == "PAWAPAY-UPGRADE-123").one()
        expected_amount = payment.amount
        assert payment.status == "pending"
        assert db.get(Organization, org_id).plan.slug == "free"

    monkeypatch.setattr(
        client_portal,
        "verify_pawapay_deposit",
        lambda *args, **kwargs: {
            "status": "succeeded",
            "amount": expected_amount,
            "currency": "XOF",
        },
    )
    status_response = client.get(
        "/api/v1/client/portal/payments/PAWAPAY-UPGRADE-123/status",
        headers=headers,
    )
    assert status_response.status_code == 200, status_response.text
    assert status_response.json()["status"] == "succeeded"
    with _SessionLocal() as db:
        assert db.get(Organization, org_id).plan.slug == "starter"


def test_archived_application_keeps_its_quota_slot_and_can_be_restored(client):
    org_id, headers = _client_credentials(onboarded=True)
    with _SessionLocal() as db:
        app_row = Application(
            name="Archive quota fixture",
            slug="archive-quota-fixture",
            organization_id=org_id,
            status=ApplicationStatus.active,
        )
        db.add(app_row)
        db.commit()
        app_id = app_row.id

    archived = client.delete(f"/api/v1/client/portal/apps/{app_id}", headers=headers)
    assert archived.status_code == 200, archived.text
    assert archived.json()["archived"] is True
    with _SessionLocal() as db:
        stored = db.get(Application, app_id)
        assert stored is not None
        assert stored.status == ApplicationStatus.archived

    over_limit = client.post(
        "/api/v1/client/portal/apps",
        headers=headers,
        json={"name": "Second app"},
    )
    assert over_limit.status_code == 403
    restored = client.post(f"/api/v1/client/portal/apps/{app_id}/restore", headers=headers)
    assert restored.status_code == 200, restored.text
    with _SessionLocal() as db:
        assert db.get(Application, app_id).status == ApplicationStatus.active


def test_quota_thresholds_create_in_app_notifications(client):
    org_id, _ = _client_credentials(onboarded=True)
    with _SessionLocal() as db:
        org = db.get(Organization, org_id)
        org.max_requests = 5
        org.requests_this_month = 3
        org.billing_month = datetime.now(timezone.utc).strftime("%Y-%m")
        db.commit()
        check_and_consume_quota(db, org_id)
        check_and_consume_quota(db, org_id)
        categories = {
            row.category
            for row in db.query(AppNotification).filter(AppNotification.org_id == org_id).all()
        }
        assert categories == {"quota_warning", "quota_limit"}


def test_invitation_acceptance_creates_verified_member_and_is_single_use(client):
    org_id, _ = _client_credentials(onboarded=True)
    raw_token = "one-time-invitation-token-for-test"
    with _SessionLocal() as db:
        org = db.get(Organization, org_id)
        org.max_members = 5
        owner = db.query(OrgMember).filter(OrgMember.org_id == org_id).one()
        db.add(
            OrgInvitation(
                org_id=org_id,
                email="new-member@example.com",
                role=OrgMemberRole.developer,
                token=hash_invitation_token(raw_token),
                invited_by=owner.id,
                expires_at=datetime.now(timezone.utc).replace(microsecond=0)
                + timedelta(days=2),
            )
        )
        db.commit()

    response = client.post(
        "/api/v1/client/auth/accept-invitation",
        json={
            "token": raw_token,
            "first_name": "New",
            "last_name": "Member",
            "password": "StrongPass1!",
            "accept_terms": True,
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["member"]["email"] == "new-member@example.com"
    assert body["member"]["email_verified"] is True
    assert body["member"]["role"] == "developer"
    assert body["org"]["id"] == org_id
    assert body["access_token"]

    reused = client.post(
        "/api/v1/client/auth/accept-invitation",
        json={
            "token": raw_token,
            "first_name": "New",
            "last_name": "Member",
            "password": "StrongPass1!",
            "accept_terms": True,
        },
    )
    assert reused.status_code == 410


def test_pawapay_webhook_verifies_and_activates_onboarding_idempotently(client, monkeypatch):
    org_id, _ = _client_credentials()
    provider_ref = "PAWAPAY-WEBHOOK-123"
    with _SessionLocal() as db:
        db.add(
            Payment(
                org_id=org_id,
                provider="pawapay",
                provider_ref=provider_ref,
                amount=17545,
                currency="XOF",
                amount_usd=29,
                billing_cycle="monthly",
                plan_slug="starter",
                payment_type="subscription",
                metadata_json='{"onboarding": true}',
                status="pending",
            )
        )
        db.commit()

    monkeypatch.setattr(
        payment_webhooks,
        "get_setting",
        lambda db, group, key, default="": "test-webhook-secret"
        if (group, key) == ("payment", "pawapay_webhook_secret")
        else default,
    )
    verification_calls = []

    def verify_deposit(db, deposit_id):
        verification_calls.append(deposit_id)
        return {
            "status": "succeeded",
            "amount": 17545,
            "currency": "XOF",
        }

    monkeypatch.setattr(payment_webhooks, "verify_pawapay_deposit", verify_deposit)
    headers = {"Authorization": "Bearer test-webhook-secret"}
    callback = {
        "depositId": provider_ref,
        "status": "COMPLETED",
        "amount": "17545",
        "currency": "XOF",
    }

    response = client.post(
        "/api/v1/payments/webhooks/pawapay",
        headers=headers,
        json=callback,
    )
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "succeeded"

    duplicate = client.post(
        "/api/v1/payments/webhooks/pawapay",
        headers=headers,
        json=callback,
    )
    assert duplicate.status_code == 200
    assert duplicate.json()["duplicate"] is True
    assert verification_calls == [provider_ref]

    with _SessionLocal() as db:
        org = db.get(Organization, org_id)
        payment = db.query(Payment).filter(Payment.provider_ref == provider_ref).one()
        assert org.onboarding_completed is True
        assert org.plan.slug == "starter"
        assert payment.status == "succeeded"


def test_pawapay_webhook_grants_addon_once_after_provider_confirmation(client, monkeypatch):
    org_id, _ = _client_credentials(onboarded=True)
    provider_ref = "PAWAPAY-ADDON-WEBHOOK-123"
    with _SessionLocal() as db:
        db.add(
            Payment(
                org_id=org_id,
                provider="pawapay",
                provider_ref=provider_ref,
                amount=3000,
                currency="XOF",
                amount_usd=5,
                plan_slug="starter",
                payment_type="addon",
                metadata_json=json.dumps({
                    "feature": "extraApps",
                    "packs": 1,
                    "quantity": 1,
                    "unit_price_usd": 5,
                    "validity_days": 30,
                }),
                status="pending",
            )
        )
        db.commit()
    monkeypatch.setattr(
        payment_webhooks,
        "get_setting",
        lambda db, group, key, default="": "test-webhook-secret"
        if (group, key) == ("payment", "pawapay_webhook_secret")
        else default,
    )
    monkeypatch.setattr(
        payment_webhooks,
        "verify_pawapay_deposit",
        lambda *args, **kwargs: {"status": "succeeded", "amount": 3000, "currency": "XOF"},
    )
    callback = {
        "depositId": provider_ref,
        "status": "COMPLETED",
        "amount": "3000",
        "currency": "XOF",
    }
    headers = {"Authorization": "Bearer test-webhook-secret"}

    response = client.post("/api/v1/payments/webhooks/pawapay", headers=headers, json=callback)
    assert response.status_code == 200, response.text
    duplicate = client.post("/api/v1/payments/webhooks/pawapay", headers=headers, json=callback)
    assert duplicate.status_code == 200
    assert duplicate.json()["duplicate"] is True
    with _SessionLocal() as db:
        addons = db.query(OrgAddon).filter(OrgAddon.org_id == org_id, OrgAddon.feature == "extraApps").all()
        assert len(addons) == 1
        assert addons[0].quantity == 1


def test_pawapay_webhook_rejects_bad_bearer_token(client, monkeypatch):
    monkeypatch.setattr(
        payment_webhooks,
        "get_setting",
        lambda db, group, key, default="": "expected-secret"
        if (group, key) == ("payment", "pawapay_webhook_secret")
        else default,
    )
    response = client.post(
        "/api/v1/payments/webhooks/pawapay",
        headers={"Authorization": "Bearer wrong-secret"},
        json={"depositId": "no-deposit", "status": "COMPLETED"},
    )
    assert response.status_code == 401


def test_paypal_webhook_activates_only_captured_orders_and_is_idempotent(client, monkeypatch):
    org_id, _ = _client_credentials()
    provider_ref = "PAYPAL-WEBHOOK-ORDER-456"
    with _SessionLocal() as db:
        db.add(
            Payment(
                org_id=org_id,
                provider="paypal",
                provider_ref=provider_ref,
                amount=17545,
                currency="XOF",
                amount_usd=29,
                billing_cycle="monthly",
                plan_slug="starter",
                payment_type="subscription",
                metadata_json='{"onboarding": true}',
                status="pending",
            )
        )
        db.commit()

    monkeypatch.setattr(payment_webhooks, "verify_paypal_webhook", lambda *args, **kwargs: True)
    event = {
        "id": "WH-EVENT-123",
        "event_type": "PAYMENT.CAPTURE.COMPLETED",
        "resource": {
            "id": "PAYPAL-CAPTURE-456",
            "amount": {"currency_code": "USD", "value": "29.00"},
            "supplementary_data": {"related_ids": {"order_id": provider_ref}},
        },
    }

    response = client.post("/api/v1/payments/webhooks/paypal", json=event)
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "succeeded"

    duplicate = client.post("/api/v1/payments/webhooks/paypal", json=event)
    assert duplicate.status_code == 200
    assert duplicate.json()["duplicate"] is True

    with _SessionLocal() as db:
        org = db.get(Organization, org_id)
        payment = db.query(Payment).filter(Payment.provider_ref == provider_ref).one()
        assert org.onboarding_completed is True
        assert org.plan.slug == "starter"
        assert payment.status == "succeeded"


def test_paypal_order_approval_does_not_activate_the_plan(client, monkeypatch):
    org_id, _ = _client_credentials()
    provider_ref = "PAYPAL-APPROVAL-ONLY-789"
    with _SessionLocal() as db:
        db.add(
            Payment(
                org_id=org_id,
                provider="paypal",
                provider_ref=provider_ref,
                amount=17545,
                currency="XOF",
                amount_usd=29,
                billing_cycle="monthly",
                plan_slug="starter",
                payment_type="subscription",
                metadata_json='{"onboarding": true}',
                status="pending",
            )
        )
        db.commit()

    monkeypatch.setattr(payment_webhooks, "verify_paypal_webhook", lambda *args, **kwargs: True)
    response = client.post(
        "/api/v1/payments/webhooks/paypal",
        json={
            "id": "WH-APPROVED",
            "event_type": "CHECKOUT.ORDER.APPROVED",
            "resource": {"id": provider_ref},
        },
    )
    assert response.status_code == 200
    assert response.json()["status"] == "awaiting_capture"
    with _SessionLocal() as db:
        org = db.get(Organization, org_id)
        payment = db.query(Payment).filter(Payment.provider_ref == provider_ref).one()
        assert org.onboarding_completed is False
        assert payment.status == "pending"


def test_client_sessions_are_device_tracked_and_revocable(client):
    org_id, _ = _client_credentials(onboarded=True)
    with _SessionLocal() as db:
        org = db.get(Organization, org_id)
        member = db.query(OrgMember).filter(OrgMember.org_id == org_id).one()

        def fake_request(user_agent, ip):
            return StarletteRequest(
                {
                    "type": "http",
                    "method": "POST",
                    "path": "/api/v1/client/auth/login",
                    "headers": [(b"user-agent", user_agent.encode("ascii"))],
                    "client": (ip, 12345),
                }
            )

        token_current, _ = issue_client_session(
            db, member, org, fake_request("TestBrowser/1.0", "192.0.2.10")
        )
        token_other, _ = issue_client_session(
            db, member, org, fake_request("OtherBrowser/2.0", "192.0.2.11")
        )

    current_headers = {"Authorization": f"Bearer {token_current}"}
    other_headers = {"Authorization": f"Bearer {token_other}"}
    listed = client.get("/api/v1/client/portal/sessions", headers=current_headers)
    assert listed.status_code == 200, listed.text
    assert len(listed.json()["sessions"]) == 2
    current = next(item for item in listed.json()["sessions"] if item["is_current"])
    assert current["user_agent"] == "TestBrowser/1.0"
    assert current["ip_address"] == "192.0.2.10"
    audit = client.get("/api/v1/client/portal/audit-logs", headers=current_headers)
    assert audit.status_code == 200, audit.text
    assert any(event["action"] == "session.created" for event in audit.json()["events"])

    revoked = client.delete("/api/v1/client/portal/sessions/others", headers=current_headers)
    assert revoked.status_code == 200, revoked.text
    assert revoked.json()["revoked"] == 1
    assert client.get("/api/v1/client/auth/me", headers=other_headers).status_code == 401
    assert client.get("/api/v1/client/auth/me", headers=current_headers).status_code == 200

    closed = client.delete("/api/v1/client/portal/sessions/current", headers=current_headers)
    assert closed.status_code == 200, closed.text
    assert closed.json()["revoked"] is True
    assert client.get("/api/v1/client/auth/me", headers=current_headers).status_code == 401


def test_downgrade_is_scheduled_until_paid_period_ends(client):
    org_id, headers = _client_credentials(onboarded=True)
    with _SessionLocal() as db:
        org = db.get(Organization, org_id)
        enterprise = db.query(Plan).filter(Plan.slug == "enterprise").one()
        org.plan_id = enterprise.id
        org.status = OrgStatus.active
        org.billing_cycle = "yearly"
        org.max_requests = enterprise.max_requests
        org.max_apps = enterprise.max_apps
        org.max_members = enterprise.max_members
        org.history_days = enterprise.history_days
        org.sub_valid_until = datetime.now(timezone.utc) + timedelta(days=40)
        db.commit()
        paid_until = org.sub_valid_until

    scheduled = client.post(
        "/api/v1/client/portal/subscription/change",
        headers=headers,
        json={"plan_slug": "starter", "billing_cycle": "monthly", "provider": "sandbox"},
    )
    assert scheduled.status_code == 200, scheduled.text
    assert scheduled.json()["scheduled"] is True
    assert scheduled.json()["org"]["plan_slug"] == "enterprise"
    assert scheduled.json()["org"]["scheduled_plan_slug"] == "starter"

    with _SessionLocal() as db:
        org = db.get(Organization, org_id)
        assert org.scheduled_at.replace(tzinfo=timezone.utc) == paid_until.replace(tzinfo=timezone.utc)
        org.scheduled_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        db.commit()

    current = client.get("/api/v1/client/auth/me", headers=headers)
    assert current.status_code == 200, current.text
    assert current.json()["org"]["plan_slug"] == "starter"
    assert current.json()["org"]["status"] == "past_due"
    blocked_analysis = client.post(
        "/api/v1/analyze/quick",
        headers=headers,
        json={"data": [{"metric": 1}], "analysis": ["summary"], "include_ai": False},
    )
    assert blocked_analysis.status_code == 402


def test_owner_can_schedule_and_cancel_organization_closure(client, monkeypatch):
    org_id, headers = _client_credentials(onboarded=True)
    monkeypatch.setattr(client_portal, "send_email", lambda *args, **kwargs: {"sent_smtp": False})
    with _SessionLocal() as db:
        owner = db.query(OrgMember).filter(OrgMember.org_id == org_id).one()
        owner.password_hash = hash_password("CurrentPassword1!")
        db.commit()
        org_name = db.get(Organization, org_id).name

    scheduled = client.post(
        "/api/v1/client/portal/account/deletion",
        headers=headers,
        json={
            "password": "CurrentPassword1!",
            "confirmation_name": org_name,
            "language": "en",
        },
    )
    assert scheduled.status_code == 200, scheduled.text
    assert scheduled.json()["scheduled"] is True
    assert scheduled.json()["scope"] == "organization"
    assert scheduled.json()["org"]["deletion_requested_at"]

    cancelled = client.post(
        "/api/v1/client/portal/account/deletion/cancel",
        headers=headers,
        json={"password": "CurrentPassword1!", "language": "en"},
    )
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["cancelled"] is True
    assert cancelled.json()["org"]["deletion_requested_at"] is None

    with _SessionLocal() as db:
        org = db.get(Organization, org_id)
        assert org.is_archived is False
        assert org.scheduled_purge_at is None


def test_client_sessions_are_listed_and_revocable(client):
    org_id, _ = _client_credentials(onboarded=True)
    with _SessionLocal() as db:
        org = db.get(Organization, org_id)
        member = db.query(OrgMember).filter(OrgMember.org_id == org_id).one()

        def fake_request(user_agent, ip):
            return StarletteRequest(
                {
                    "type": "http",
                    "method": "POST",
                    "path": "/api/v1/client/auth/login",
                    "headers": [(b"user-agent", user_agent.encode("ascii"))],
                    "client": (ip, 12345),
                }
            )

        token_current, _ = issue_client_session(
            db, member, org, fake_request("TestBrowser/1.0", "192.0.2.10")
        )
        token_other, _ = issue_client_session(
            db, member, org, fake_request("OtherBrowser/2.0", "192.0.2.11")
        )

    current_headers = {"Authorization": f"Bearer {token_current}"}
    other_headers = {"Authorization": f"Bearer {token_other}"}
    listed = client.get("/api/v1/client/portal/sessions", headers=current_headers)
    assert listed.status_code == 200, listed.text
    assert len(listed.json()["sessions"]) == 2
    current = next(item for item in listed.json()["sessions"] if item["is_current"])
    assert current["user_agent"] == "TestBrowser/1.0"
    assert current["ip_address"] == "192.0.2.10"

    revoked = client.delete("/api/v1/client/portal/sessions/others", headers=current_headers)
    assert revoked.status_code == 200, revoked.text
    assert revoked.json()["revoked"] == 1
    assert client.get("/api/v1/client/auth/me", headers=other_headers).status_code == 401
    assert client.get("/api/v1/client/auth/me", headers=current_headers).status_code == 200

    closed = client.delete("/api/v1/client/portal/sessions/current", headers=current_headers)
    assert closed.status_code == 200, closed.text
    assert closed.json()["revoked"] is True
    assert client.get("/api/v1/client/auth/me", headers=current_headers).status_code == 401
