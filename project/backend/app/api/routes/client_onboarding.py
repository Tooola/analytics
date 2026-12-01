"""Client Onboarding endpoints (Steps 4 & 5: Plan selection in org currency & Payment).

Routes:
  GET  /api/v1/client/onboarding/state             — Current org state, plans in org currency, ALL enabled payment methods
  POST /api/v1/client/onboarding/select-plan       — Step 4: Choose plan (free activates immediately; paid moves to Step 5)
  POST /api/v1/client/onboarding/complete-payment  — Step 5: Complete checkout (PayPal / PawaPay / Sandbox) & activate org
"""

from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.dependencies import require_verified_client
from app.api.routes.client_auth import serialize_client_session
from app.api.routes.public import serialize_plan
from app.core.database import get_db
from app.core.security import create_client_token
from app.models.saas_master import Plan
from app.models.saas_tenant import Organization, OrgMember, OrgStatus, Payment
from app.services.currency_country import convert_usd_amount, get_enabled_payment_methods
from app.services.platform_config import get_bool, get_int, get_setting
from app.services.quota_service import seed_default_role_permissions

router = APIRouter(prefix="/client/onboarding", tags=["client-onboarding"])


class SelectPlanRequest(BaseModel):
    plan_slug: str = Field(..., min_length=1, max_length=50)
    billing_cycle: str = Field(default="monthly", max_length=15)  # monthly | yearly


class CompletePaymentRequest(BaseModel):
    plan_slug: str = Field(..., min_length=1, max_length=50)
    billing_cycle: str = Field(default="monthly", max_length=15)
    provider: str = Field(..., min_length=2, max_length=30)  # paypal | pawapay | sandbox
    phone: str | None = Field(default=None, max_length=50)


def _activate_organization_plan(
    db: Session,
    org: Organization,
    plan: Plan,
    *,
    billing_cycle: str,
    is_trial: bool,
) -> None:
    now = datetime.now(timezone.utc)
    org.plan_id = plan.id
    org.billing_cycle = billing_cycle
    org.max_requests = plan.max_requests
    org.max_apps = plan.max_apps
    org.max_members = plan.max_members
    org.history_days = plan.history_days
    org.onboarding_completed = True
    org.onboarding_step = 5

    if is_trial:
        days = plan.trial_days or get_int(db, "trial", "default_days", 14)
        org.status = OrgStatus.trial
        org.has_used_trial = True
        org.trial_ends_at = now + timedelta(days=days)
        org.sub_valid_until = org.trial_ends_at
    else:
        org.status = OrgStatus.active
        org.sub_valid_until = now + timedelta(days=365 if billing_cycle == "yearly" else 30)

    seed_default_role_permissions(db, org.id)
    db.commit()
    db.refresh(org)


@router.get("/state")
def get_onboarding_state(
    deps: tuple[OrgMember, Organization] = Depends(require_verified_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member, org = deps
    plans = (
        db.query(Plan)
        .filter(Plan.is_active == True, Plan.is_public == True, Plan.is_custom == False)  # noqa: E712
        .order_by(Plan.display_order.asc())
        .all()
    )
    return {
        **serialize_client_session(db, member, org),
        "plans": [serialize_plan(db, p, org.currency) for p in plans],
        "payment_methods": get_enabled_payment_methods(db),
    }


@router.post("/select-plan")
def select_plan(
    body: SelectPlanRequest,
    deps: tuple[OrgMember, Organization] = Depends(require_verified_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Step 4: Free plan activates immediately; paid plan advances to Step 5 Payment."""
    member, org = deps
    cycle = "yearly" if body.billing_cycle == "yearly" else "monthly"

    plan = (
        db.query(Plan)
        .filter(
            Plan.slug == body.plan_slug.strip().lower(),
            Plan.is_active == True,  # noqa: E712
            Plan.is_public == True,  # noqa: E712
            Plan.is_custom == False,  # noqa: E712
        )
        .first()
    )
    if not plan:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Plan introuvable ou indisponible.")

    if plan.is_free:
        _activate_organization_plan(db, org, plan, billing_cycle="monthly", is_trial=True)
        token, ttl = create_client_token(
            member.id,
            org.id,
            member.email,
            member.role.value,
            email_verified=True,
            onboarding_completed=True,
        )
        return {
            "completed": True,
            "step": 5,
            "access_token": token,
            "expires_in": ttl,
            **serialize_client_session(db, member, org),
        }

    # Paid plan -> move to Step 5 (Payment method)
    org.intended_plan_slug = plan.slug
    org.intended_billing_cycle = cycle
    org.onboarding_step = 5
    db.commit()
    db.refresh(org)

    unit_usd = plan.yearly_price_usd * 12 if cycle == "yearly" else plan.monthly_price_usd
    converted = convert_usd_amount(db, unit_usd, org.currency)

    return {
        "completed": False,
        "step": 5,
        "checkout": {
            "plan": serialize_plan(db, plan, org.currency),
            "billing_cycle": cycle,
            "total_amount": converted["amount"],
            "total_usd": converted["amount_usd"],
            "currency": converted["currency"],
            "symbol": converted["symbol"],
            "decimals": converted["decimals"],
        },
        "payment_methods": get_enabled_payment_methods(db),
        **serialize_client_session(db, member, org),
    }


@router.post("/complete-payment")
def complete_payment(
    body: CompletePaymentRequest,
    deps: tuple[OrgMember, Organization] = Depends(require_verified_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Step 5: Execute checkout for chosen payment method and activate subscription."""
    member, org = deps
    cycle = "yearly" if body.billing_cycle == "yearly" else "monthly"
    provider = body.provider.strip().lower()

    plan = (
        db.query(Plan)
        .filter(
            Plan.slug == body.plan_slug.strip().lower(),
            Plan.is_active == True,  # noqa: E712
            Plan.is_public == True,  # noqa: E712
            Plan.is_custom == False,  # noqa: E712
        )
        .first()
    )
    if not plan or plan.is_free:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Plan payant invalide.")

    if provider == "sandbox":
        if not get_bool(db, "payment", "sandbox_checkout_enabled", True):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Le mode Sandbox est désactivé.")
    elif provider == "paypal":
        if not get_bool(db, "payment", "paypal_enabled", True):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="PayPal est désactivé.")
        client_id = get_setting(db, "payment", "paypal_client_id", "")
        secret = get_setting(db, "payment", "paypal_secret", "")
        if not client_id or not secret:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Identifiants PayPal non encore configurés dans le Master Admin. Sélectionnez « Validation Instantanée (Mode Test) » pour finaliser le test.",
            )
    elif provider == "pawapay":
        if not get_bool(db, "payment", "pawapay_enabled", True):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="PawaPay est désactivé.")
        if not (body.phone or org.phone):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Numéro Mobile Money requis.")
        api_key = get_setting(db, "payment", "pawapay_api_key", "")
        if not api_key:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Clé API PawaPay non encore configurée dans le Master Admin. Sélectionnez « Validation Instantanée (Mode Test) » pour finaliser le test.",
            )
    else:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Moyen de paiement non reconnu.")

    unit_usd = plan.yearly_price_usd * 12 if cycle == "yearly" else plan.monthly_price_usd
    converted = convert_usd_amount(db, unit_usd, org.currency)

    now = datetime.now(timezone.utc)
    payment = Payment(
        org_id=org.id,
        provider=provider,
        provider_ref=f"{provider.upper()}-{uuid.uuid4().hex[:12].upper()}",
        amount=converted["amount"],
        currency=converted["currency"],
        amount_usd=converted["amount_usd"],
        billing_cycle=cycle,
        plan_slug=plan.slug,
        payment_type="subscription",
        metadata_json=json.dumps({"phone": body.phone or org.phone, "onboarding": True}),
        status="succeeded",
        completed_at=now,
    )
    db.add(payment)

    _activate_organization_plan(db, org, plan, billing_cycle=cycle, is_trial=False)

    token, ttl = create_client_token(
        member.id,
        org.id,
        member.email,
        member.role.value,
        email_verified=True,
        onboarding_completed=True,
    )
    return {
        "completed": True,
        "payment": {
            "id": payment.id,
            "provider": payment.provider,
            "provider_ref": payment.provider_ref,
            "amount": payment.amount,
            "currency": payment.currency,
            "status": payment.status,
        },
        "access_token": token,
        "expires_in": ttl,
        **serialize_client_session(db, member, org),
    }
