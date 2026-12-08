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
from decimal import Decimal, InvalidOperation
from typing import Any

import pycountry
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.dependencies import require_verified_client
from app.api.routes.client_auth import serialize_client_session
from app.api.routes.public import serialize_plan
from app.core.database import get_db
from app.core.urls import resolve_redirect_url
from app.models.saas_master import CurrencyRate, Plan
from app.models.saas_tenant import Organization, OrgMember, OrgStatus, Payment
from app.services.currency_country import convert_usd_amount, get_enabled_payment_methods
from app.services.payments_service import (
    capture_paypal_order,
    initiate_pawapay_payment,
    initiate_paypal_order,
    verify_pawapay_deposit,
)
from app.services.client_sessions import issue_client_session
from app.services.platform_config import get_bool, get_int, get_setting
from app.services.onetime_pricing import (
    apply_onetime_entitlement_to_org,
    compute_onetime_quote,
    get_onetime_settings,
    normalize_billing_cycle,
)
from app.services.quota_service import seed_default_role_permissions
from app.services.notifications_service import notify_payment_transition

router = APIRouter(prefix="/client/onboarding", tags=["client-onboarding"])


class SelectPlanRequest(BaseModel):
    plan_slug: str = Field(..., min_length=1, max_length=50)
    billing_cycle: str = Field(default="monthly", max_length=15)  # monthly | yearly | one_time
    duration_days: int | None = Field(default=None, ge=1, le=365)
    extra_requests: int = Field(default=0, ge=0, le=500_000)
    extra_apps: int = Field(default=0, ge=0, le=500)
    extra_members: int = Field(default=0, ge=0, le=500)
    extra_history_days: int = Field(default=0, ge=0, le=3650)


class CompletePaymentRequest(BaseModel):
    plan_slug: str = Field(..., min_length=1, max_length=50)
    billing_cycle: str = Field(default="monthly", max_length=15)
    provider: str = Field(..., min_length=2, max_length=30)  # paypal | pawapay | sandbox
    phone: str | None = Field(default=None, max_length=50)
    return_url: str | None = Field(default=None, max_length=500)
    cancel_url: str | None = Field(default=None, max_length=500)
    duration_days: int | None = Field(default=None, ge=1, le=365)
    extra_requests: int = Field(default=0, ge=0, le=500_000)
    extra_apps: int = Field(default=0, ge=0, le=500)
    extra_members: int = Field(default=0, ge=0, le=500)
    extra_history_days: int = Field(default=0, ge=0, le=3650)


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
    org.max_requests_per_day = plan.max_requests_per_day
    org.max_requests_per_week = plan.max_requests_per_week
    org.max_apps = plan.max_apps
    org.max_members = plan.max_members
    org.history_days = plan.history_days
    org.expiry_warning_sent_at = None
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


def _country_alpha3(country_code: str) -> str:
    country = pycountry.countries.get(alpha_2=(country_code or "BJ").upper())
    return country.alpha_3 if country else "BEN"


def _is_onboarding_payment(payment: Payment) -> bool:
    try:
        return bool(json.loads(payment.metadata_json or "{}").get("onboarding"))
    except (TypeError, ValueError):
        return False


def _amount_matches(actual: Any, expected: Any) -> bool:
    try:
        return Decimal(str(actual)) == Decimal(str(expected))
    except (InvalidOperation, TypeError, ValueError):
        return False


def _finish_onboarding_payment(
    db: Session,
    member: OrgMember,
    org: Organization,
    payment: Payment,
    request: Request,
    background_tasks: BackgroundTasks,
) -> dict[str, Any]:
    """Activate the selected plan only after a provider confirms payment."""
    was_pending = payment.status == "pending"
    plan = (
        db.query(Plan)
        .filter(Plan.slug == payment.plan_slug, Plan.is_active == True)  # noqa: E712
        .first()
    )
    if not plan:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Le plan associé au paiement n'est plus disponible.")

    payment.status = "succeeded"
    payment.completed_at = payment.completed_at or datetime.now(timezone.utc)
    if not org.onboarding_completed:
        meta: dict[str, Any] = {}
        try:
            meta = json.loads(payment.metadata_json or "{}")
        except (TypeError, ValueError):
            meta = {}
        if payment.billing_cycle == "one_time":
            apply_onetime_entitlement_to_org(
                db,
                org,
                plan,
                meta.get("one_time_allocation") if isinstance(meta, dict) else None,
            )
            seed_default_role_permissions(db, org.id)
            db.commit()
            db.refresh(org)
        else:
            _activate_organization_plan(
                db,
                org,
                plan,
                billing_cycle=payment.billing_cycle or "monthly",
                is_trial=False,
            )
    else:
        # A provider may redirect/retry its callback. Do not extend the
        # subscription a second time for the same already-completed payment.
        db.commit()
    if was_pending:
        notify_payment_transition(db, payment, org, "succeeded", background_tasks)
        db.commit()
    token, ttl = issue_client_session(db, member, org, request)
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
    currency_rate = (
        db.query(CurrencyRate)
        .filter(CurrencyRate.code == org.currency)
        .first()
    )
    return {
        **serialize_client_session(db, member, org),
        "plans": [serialize_plan(db, p, org.currency) for p in plans],
        "payment_methods": get_enabled_payment_methods(db),
        "one_time_settings": get_onetime_settings(db),
        "exchange_rate_source": currency_rate.rate_source if currency_rate else "seed",
        "exchange_rate_as_of": currency_rate.rate_as_of.isoformat() if currency_rate and currency_rate.rate_as_of else None,
    }


@router.post("/select-plan")
def select_plan(
    body: SelectPlanRequest,
    request: Request,
    deps: tuple[OrgMember, Organization] = Depends(require_verified_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Step 4: Free plan activates immediately; paid plan advances to Step 5 Payment."""
    member, org = deps
    cycle = normalize_billing_cycle(body.billing_cycle)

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
        token, ttl = issue_client_session(db, member, org, request)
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

    if cycle == "one_time":
        quote = compute_onetime_quote(
            db,
            plan,
            org.currency,
            duration_days=body.duration_days,
            extra_requests=body.extra_requests,
            extra_apps=body.extra_apps,
            extra_members=body.extra_members,
            extra_history_days=body.extra_history_days,
        )
        return {
            "completed": False,
            "step": 5,
            "checkout": {
                "plan": serialize_plan(db, plan, org.currency),
                "billing_cycle": "one_time",
                "total_amount": quote["net_amount"],
                "total_usd": quote["net_usd"],
                "gross_amount": quote["gross_amount"],
                "savings_amount": quote["savings_amount"],
                "discount_percent": quote["discount_percent"],
                "duration_days": quote["duration_days"],
                "one_time_quote": quote,
                "currency": quote["currency"],
                "symbol": quote["symbol"],
                "decimals": quote["decimals"],
            },
            "payment_methods": get_enabled_payment_methods(db),
            **serialize_client_session(db, member, org),
        }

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
    request: Request,
    background_tasks: BackgroundTasks,
    deps: tuple[OrgMember, Organization] = Depends(require_verified_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Step 5: Start checkout; only sandbox or provider confirmation activates the plan."""
    member, org = deps
    if org.onboarding_completed:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="L'onboarding de cette organisation est déjà terminé.")

    cycle = normalize_billing_cycle(body.billing_cycle)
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
        if not get_bool(db, "payment", "sandbox_checkout_enabled", False):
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
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="PawaPay is disabled." if request.headers.get("accept-language", "fr").lower().startswith("en") else "PawaPay est désactivé.",
            )
        if not (body.phone or org.phone):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="A Mobile Money number is required." if request.headers.get("accept-language", "fr").lower().startswith("en") else "Un numéro Mobile Money est requis.",
            )
        api_key = get_setting(db, "payment", "pawapay_api_key", "")
        if not api_key:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Clé API PawaPay non encore configurée dans le Master Admin. Sélectionnez « Validation Instantanée (Mode Test) » pour finaliser le test.",
            )
    else:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Moyen de paiement non reconnu.")

    one_time_allocation: dict[str, Any] | None = None
    if cycle == "one_time":
        quote = compute_onetime_quote(
            db,
            plan,
            org.currency,
            duration_days=body.duration_days,
            extra_requests=body.extra_requests,
            extra_apps=body.extra_apps,
            extra_members=body.extra_members,
            extra_history_days=body.extra_history_days,
        )
        converted = {
            "amount": quote["net_amount"],
            "currency": quote["currency"],
            "amount_usd": quote["net_usd"],
            "rate_from_usd": quote.get("rate_from_usd"),
            "effective_rate_from_usd": quote.get("effective_rate_from_usd"),
            "fx_buffer_percent": quote.get("fx_buffer_percent"),
        }
        one_time_allocation = {
            "duration_days": quote["duration_days"],
            "allocated_limits": quote["allocated_limits"],
            "extras": quote["extras"],
            "discount_percent": quote["discount_percent"],
        }
    else:
        unit_usd = plan.yearly_price_usd * 12 if cycle == "yearly" else plan.monthly_price_usd
        converted = convert_usd_amount(db, unit_usd, org.currency)

    now = datetime.now(timezone.utc)
    if provider == "sandbox":
        payment = Payment(
            org_id=org.id,
            provider="sandbox",
            provider_ref=f"SANDBOX-{uuid.uuid4().hex[:12].upper()}",
            amount=converted["amount"],
            currency=converted["currency"],
            amount_usd=converted["amount_usd"],
            billing_cycle=cycle,
            plan_slug=plan.slug,
            payment_type="subscription",
            metadata_json=json.dumps(
                {
                    "onboarding": True,
                    "rate_from_usd": converted.get("rate_from_usd"),
                    "effective_rate_from_usd": converted.get("effective_rate_from_usd"),
                    "fx_buffer_percent": converted.get("fx_buffer_percent"),
                    **({"one_time_allocation": one_time_allocation} if one_time_allocation else {}),
                }
            ),
            status="succeeded",
            completed_at=now,
        )
        db.add(payment)
        db.flush()
        return _finish_onboarding_payment(db, member, org, payment, request, background_tasks)

    if provider == "paypal":
        paypal_return_url = resolve_redirect_url(
            request,
            explicit_url=body.return_url,
            default_path="/app/onboarding?payment=paypal",
            db=db,
        )
        paypal_cancel_url = resolve_redirect_url(
            request,
            explicit_url=body.cancel_url,
            default_path="/app/onboarding?payment=cancelled",
            db=db,
        )
        init = initiate_paypal_order(
            db,
            amount_usd=converted["amount_usd"],
            return_url=paypal_return_url,
            cancel_url=paypal_cancel_url,
        )
    else:
        phone = body.phone or org.phone or ""
        payment_language = "EN" if request.headers.get("accept-language", "fr").lower().startswith("en") else "FR"
        pawapay_return_url = resolve_redirect_url(
            request,
            explicit_url=body.return_url,
            default_path="/app/onboarding?payment=pawapay",
            db=db,
        )
        init = initiate_pawapay_payment(
            db,
            amount=converted["amount"],
            currency=converted["currency"],
            phone=phone,
            country_alpha3=_country_alpha3(org.country),
            return_url=pawapay_return_url,
            description=f"Plan {plan.name_en if payment_language == 'EN' else plan.name_fr}",
            language=payment_language,
        )

    payment = Payment(
        org_id=org.id,
        provider=provider,
        provider_ref=init["provider_ref"],
        amount=converted["amount"],
        currency=converted["currency"],
        amount_usd=converted["amount_usd"],
        billing_cycle=cycle,
        plan_slug=plan.slug,
        payment_type="subscription",
        metadata_json=json.dumps(
            {
                "phone": body.phone or org.phone,
                "onboarding": True,
                "rate_from_usd": converted.get("rate_from_usd"),
                "effective_rate_from_usd": converted.get("effective_rate_from_usd"),
                "fx_buffer_percent": converted.get("fx_buffer_percent"),
                **({"one_time_allocation": one_time_allocation} if one_time_allocation else {}),
            }
        ),
        status="pending",
    )
    db.add(payment)
    db.commit()
    return {
        "completed": False,
        "provider": provider,
        "provider_ref": payment.provider_ref,
        "status": payment.status,
        "checkout_url": init.get("checkout_url"),
    }


@router.post("/payments/paypal/capture")
def capture_onboarding_paypal(
    request: Request,
    background_tasks: BackgroundTasks,
    order_id: str = Query(..., min_length=1, max_length=255),
    deps: tuple[OrgMember, Organization] = Depends(require_verified_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member, org = deps
    payment = (
        db.query(Payment)
        .filter(
            Payment.org_id == org.id,
            Payment.provider == "paypal",
            Payment.provider_ref == order_id,
        )
        .with_for_update()
        .first()
    )
    if not payment or not _is_onboarding_payment(payment):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Paiement d'onboarding introuvable.")
    if org.onboarding_completed and payment.status != "succeeded":
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="L'onboarding est déjà terminé.")
    if payment.status == "succeeded":
        return _finish_onboarding_payment(db, member, org, payment, request, background_tasks)
    if payment.status != "pending":
        return {"completed": False, "status": payment.status, "provider_ref": order_id}

    result = capture_paypal_order(db, order_id)
    payment.status = result["status"]
    if result["status"] == "succeeded":
        return _finish_onboarding_payment(db, member, org, payment, request, background_tasks)
    db.commit()
    return {"completed": False, "status": payment.status, "provider_ref": order_id}


@router.get("/payments/{provider_ref}/status")
def get_onboarding_payment_status(
    provider_ref: str,
    request: Request,
    background_tasks: BackgroundTasks,
    deps: tuple[OrgMember, Organization] = Depends(require_verified_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member, org = deps
    payment = (
        db.query(Payment)
        .filter(Payment.org_id == org.id, Payment.provider_ref == provider_ref)
        .with_for_update()
        .first()
    )
    if not payment or not _is_onboarding_payment(payment):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Paiement d'onboarding introuvable.")
    if org.onboarding_completed and payment.status != "succeeded":
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="L'onboarding est déjà terminé.")
    if payment.status == "succeeded":
        return _finish_onboarding_payment(db, member, org, payment, request, background_tasks)
    if payment.provider != "pawapay" or payment.status != "pending":
        return {"completed": False, "provider_ref": provider_ref, "status": payment.status}

    result = verify_pawapay_deposit(db, provider_ref)
    if result.get("status") == "succeeded":
        if result.get("amount") is not None and not _amount_matches(result["amount"], payment.amount):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Montant confirmé différent du paiement attendu.")
        if result.get("currency") and str(result["currency"]).upper() != payment.currency.upper():
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Devise confirmée différente du paiement attendu.")
    payment.status = result["status"]
    if result["status"] == "succeeded":
        return _finish_onboarding_payment(db, member, org, payment, request, background_tasks)
    db.commit()
    return {"completed": False, "provider_ref": provider_ref, "status": payment.status}
