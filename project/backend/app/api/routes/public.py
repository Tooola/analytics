"""Public endpoints (no auth required) — Auto-detected plans, currencies, CMS, email check, contact."""

from __future__ import annotations

import json
import re
from typing import Any

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.saas_master import CmsContent, ContactLead, CurrencyRate, Plan
from app.models.saas_tenant import OrgMember
from app.services.currency_market import refresh_market_rates
from app.core.logging import get_logger
from app.services.currency_country import (
    convert_usd_amount,
    detect_country_from_timezone,
    get_enabled_payment_methods,
    resolve_currency_for_country,
    validate_country_code,
)
from app.services.email_service import send_email
from app.services.email_templates import render_email
from app.services.platform_config import get_bool, get_setting
from app.services.notifications_service import notify_master_admins
from app.services.onetime_pricing import (
    DEFAULT_ONETIME_EXTRA_UNIT_PRICES_USD,
    _parse_addon_prices,
    compute_onetime_quote,
    get_onetime_settings,
)

router = APIRouter(prefix="/public", tags=["public"])
logger = get_logger(__name__)

_EMAIL_REGEX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def serialize_plan(
    db: Session,
    plan: Plan,
    target_currency: str,
) -> dict[str, Any]:
    monthly = convert_usd_amount(db, plan.monthly_price_usd, target_currency)
    yearly = convert_usd_amount(db, plan.yearly_price_usd, target_currency)
    global_ot_enabled = get_bool(db, "one_time", "enabled", True)
    one_time_available = bool(global_ot_enabled and plan.one_time_enabled and not plan.is_free and not plan.is_custom)
    one_time_quote = (
        compute_onetime_quote(db, plan, target_currency)
        if one_time_available
        else None
    )
    return {
        "id": plan.id,
        "slug": plan.slug,
        "name_fr": plan.name_fr,
        "name_en": plan.name_en,
        "description_fr": plan.description_fr,
        "description_en": plan.description_en,
        "tier": plan.tier.value if hasattr(plan.tier, "value") else str(plan.tier),
        "monthly_price": monthly["amount"],
        "yearly_price": yearly["amount"],
        "monthly_price_usd": plan.monthly_price_usd,
        "yearly_price_usd": plan.yearly_price_usd,
        "currency": monthly["currency"],
        "currency_symbol": monthly["symbol"],
        "currency_decimals": monthly["decimals"],
        "max_requests": plan.max_requests,
        "max_requests_per_day": plan.max_requests_per_day,
        "max_requests_per_week": plan.max_requests_per_week,
        "max_apps": plan.max_apps,
        "max_members": plan.max_members,
        "history_days": plan.history_days,
        "trial_days": plan.trial_days,
        "one_time_enabled": one_time_available,
        "one_time_discount_percent": float(plan.one_time_discount_percent or 0.0) if one_time_available else 0.0,
        "one_time_duration_days": int(plan.one_time_duration_days or 30),
        "one_time_price": one_time_quote["net_amount"] if one_time_quote else 0.0,
        "one_time_gross_price": one_time_quote["gross_amount"] if one_time_quote else 0.0,
        "one_time_savings": one_time_quote["savings_amount"] if one_time_quote else 0.0,
        "one_time_price_usd": one_time_quote["net_usd"] if one_time_quote else 0.0,
        "one_time_gross_price_usd": one_time_quote["gross_usd"] if one_time_quote else 0.0,
        "addon_unit_prices_usd": _parse_addon_prices(plan) if one_time_available else dict(DEFAULT_ONETIME_EXTRA_UNIT_PRICES_USD),
        "ai_enabled": plan.ai_enabled,
        "ai_priority": plan.ai_priority,
        "support_level": plan.support_level,
        "features": json.loads(plan.features_json) if plan.features_json else [],
        "is_free": plan.is_free,
        "is_featured": plan.is_featured,
        "display_order": plan.display_order,
    }


class PublicOneTimeQuoteRequest(BaseModel):
    plan_slug: str = Field(..., min_length=1, max_length=50)
    currency: str | None = Field(default=None, max_length=10)
    country: str | None = Field(default=None, max_length=10)
    duration_days: int | None = Field(default=None, ge=1, le=365)
    extra_requests: int = Field(default=0, ge=0, le=500_000)
    extra_apps: int = Field(default=0, ge=0, le=500)
    extra_members: int = Field(default=0, ge=0, le=500)
    extra_history_days: int = Field(default=0, ge=0, le=3650)


@router.post("/onetime-quote")
def get_public_onetime_quote(
    body: PublicOneTimeQuoteRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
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
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Plan introuvable.")
    target_currency = (body.currency or "").strip().upper()
    if not target_currency:
        target_currency = resolve_currency_for_country(db, body.country or "US", None)
    return compute_onetime_quote(
        db,
        plan,
        target_currency,
        duration_days=body.duration_days,
        extra_requests=body.extra_requests,
        extra_apps=body.extra_apps,
        extra_members=body.extra_members,
        extra_history_days=body.extra_history_days,
    )


@router.get("/currencies")
def get_currencies(db: Session = Depends(get_db)) -> dict[str, Any]:
    """Return active currency conversion rates managed by Master Admin."""
    try:
        refresh_market_rates(db, allow_background=True)
    except Exception as exc:
        logger.warning("Currency rate refresh failed; serving last-known rates: %s", exc)
    currencies = [
        {
            "code": c.code,
            "symbol": c.symbol,
            "name_fr": c.name_fr,
            "name_en": c.name_en,
            "rate_from_usd": c.rate_from_usd,
            "decimals": c.decimals,
            "rate_source": c.rate_source,
            "rate_as_of": c.rate_as_of.isoformat() if c.rate_as_of else None,
            "is_manual_override": c.is_manual_override,
        }
        for c in db.query(CurrencyRate).filter(CurrencyRate.is_active == True).order_by(CurrencyRate.code).all()  # noqa: E712
    ]
    return {"currencies": currencies}


@router.get("/plans")
def get_public_plans(
    request: Request,
    country: str | None = Query(default=None, description="Optional ISO-2 country code"),
    currency: str | None = Query(default=None, description="Optional currency hint"),
    timezone: str | None = Query(default=None, description="Browser IANA timezone for automatic detection"),
    locale: str | None = Query(default=None, description="Browser locale for automatic detection"),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Return public active plans automatically converted to the visitor's detected country currency."""
    try:
        refresh_market_rates(db, allow_background=True)
    except Exception as exc:
        logger.warning("Currency rate refresh failed; serving last-known rates: %s", exc)

    header_country = request.headers.get("CF-IPCountry") or request.headers.get("X-Country-Code")
    raw_country = country or header_country or detect_country_from_timezone(timezone, locale)
    try:
        country_code = validate_country_code(raw_country)
    except ValueError:
        country_code = "US"

    target_currency = resolve_currency_for_country(db, country_code, currency)
    target_rate = (
        db.query(CurrencyRate)
        .filter(CurrencyRate.code == target_currency)
        .first()
    )

    plans = (
        db.query(Plan)
        .filter(Plan.is_active == True, Plan.is_public == True, Plan.is_custom == False)  # noqa: E712
        .order_by(Plan.display_order.asc())
        .all()
    )
    return {
        "country": country_code,
        "currency": target_currency,
        "exchange_rate_source": target_rate.rate_source if target_rate else "seed",
        "exchange_rate_as_of": target_rate.rate_as_of.isoformat() if target_rate and target_rate.rate_as_of else None,
        "plans": [serialize_plan(db, p, target_currency) for p in plans],
        "payment_methods": get_enabled_payment_methods(db),
        "one_time_settings": get_onetime_settings(db),
    }


@router.get("/check-email")
def check_email_availability(
    email: str = Query(..., min_length=3, max_length=255),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Live availability check during registration Step 1."""
    normalized = email.strip().lower()
    if not _EMAIL_REGEX.match(normalized):
        return {"valid": False, "available": False}
    existing = (
        db.query(OrgMember)
        .filter(OrgMember.email == normalized, OrgMember.email_verified == True)  # noqa: E712
        .first()
    )
    return {"valid": True, "available": existing is None}


@router.get("/cms/landing")
def get_landing_cms(db: Session = Depends(get_db)) -> dict[str, Any]:
    """Return Landing Page CMS sections (FR & EN)."""
    rows = db.query(CmsContent).all()
    sections: dict[str, dict[str, dict[str, str]]] = {}
    for row in rows:
        sections.setdefault(row.section, {})[row.key] = {
            "fr": row.value_fr or "",
            "en": row.value_en or "",
        }
    return {"sections": sections}


class ContactLeadIn(BaseModel):
    name: str = Field(..., min_length=2, max_length=200)
    email: EmailStr
    company: str | None = Field(default=None, max_length=200)
    volume: str | None = Field(default=None, max_length=80)
    message: str | None = Field(default=None, max_length=4000)


@router.post("/contact")
def submit_contact_lead(
    body: ContactLeadIn,
    background_tasks: BackgroundTasks,
    request: Request,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Persist custom/VIP contact inquiry from Landing Page & notify ITTIQ."""
    lead = ContactLead(
        name=body.name.strip(),
        email=body.email.strip().lower(),
        company=(body.company or "").strip() or None,
        volume_estimate=body.volume,
        message=(body.message or "").strip() or None,
    )
    db.add(lead)
    db.commit()
    db.refresh(lead)
    notify_master_admins(
        db,
        title_fr="Nouvelle demande commerciale",
        title_en="New sales inquiry",
        body_fr=f"{lead.name} a envoyé une demande sur mesure.",
        body_en=f"{lead.name} submitted an enterprise inquiry.",
        category="lead",
        action_url="tab:payments",
        background_tasks=background_tasks,
    )
    db.commit()

    admin_email = get_setting(db, "smtp", "from_email", "support@civictinz.com")
    accept_lang = (request.headers.get("accept-language") or "fr").strip().lower()
    email_lang = "en" if accept_lang.startswith("en") else "fr"
    notification = render_email(
        db,
        "contact_lead_notification",
        email_lang,
        {
            "name": lead.name,
            "email": lead.email,
            "company": lead.company or lead.name,
            "volume": lead.volume_estimate or "-",
            "message": lead.message or "-",
        },
    )
    send_email(
        db,
        to_email=admin_email,
        subject=notification["subject"],
        text_body=notification["text_body"],
        html_body=notification["html_body"] or None,
        dev_note=f"CONTACT LEAD from {lead.email} ({lead.company or lead.name})",
    )
    return {"success": True, "id": lead.id}
