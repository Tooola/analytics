"""Public endpoints (no auth required) — Auto-detected plans, currencies, CMS, email check, contact."""

from __future__ import annotations

import json
import re
from typing import Any

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.saas_master import CmsContent, ContactLead, CurrencyRate, Plan
from app.models.saas_tenant import OrgMember
from app.services.currency_country import (
    convert_usd_amount,
    detect_country_from_timezone,
    get_enabled_payment_methods,
    resolve_currency_for_country,
    validate_country_code,
)
from app.services.email_service import send_email
from app.services.platform_config import get_setting

router = APIRouter(prefix="/public", tags=["public"])

_EMAIL_REGEX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def serialize_plan(
    db: Session,
    plan: Plan,
    target_currency: str,
) -> dict[str, Any]:
    monthly = convert_usd_amount(db, plan.monthly_price_usd, target_currency)
    yearly = convert_usd_amount(db, plan.yearly_price_usd, target_currency)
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
        "max_apps": plan.max_apps,
        "max_members": plan.max_members,
        "history_days": plan.history_days,
        "trial_days": plan.trial_days,
        "ai_enabled": plan.ai_enabled,
        "ai_priority": plan.ai_priority,
        "support_level": plan.support_level,
        "features": json.loads(plan.features_json) if plan.features_json else [],
        "is_free": plan.is_free,
        "is_featured": plan.is_featured,
        "display_order": plan.display_order,
    }


@router.get("/currencies")
def get_currencies(db: Session = Depends(get_db)) -> dict[str, Any]:
    """Return active currency conversion rates managed by Master Admin."""
    currencies = [
        {
            "code": c.code,
            "symbol": c.symbol,
            "name_fr": c.name_fr,
            "name_en": c.name_en,
            "rate_from_usd": c.rate_from_usd,
            "decimals": c.decimals,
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
    header_country = request.headers.get("CF-IPCountry") or request.headers.get("X-Country-Code")
    raw_country = country or header_country or detect_country_from_timezone(timezone, locale)
    try:
        country_code = validate_country_code(raw_country)
    except ValueError:
        country_code = "US"

    target_currency = resolve_currency_for_country(db, country_code, currency)

    plans = (
        db.query(Plan)
        .filter(Plan.is_active == True, Plan.is_public == True, Plan.is_custom == False)  # noqa: E712
        .order_by(Plan.display_order.asc())
        .all()
    )
    return {
        "country": country_code,
        "currency": target_currency,
        "plans": [serialize_plan(db, p, target_currency) for p in plans],
        "payment_methods": get_enabled_payment_methods(db),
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
def submit_contact_lead(body: ContactLeadIn, db: Session = Depends(get_db)) -> dict[str, Any]:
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

    admin_email = get_setting(db, "smtp", "from_email", "support@civictinz.com")
    send_email(
        db,
        to_email=admin_email,
        subject=f"[Open Analytics AI] Demande Sur-Mesure — {lead.company or lead.name}",
        text_body=(
            f"Nom: {lead.name}\nEmail: {lead.email}\n"
            f"Structure: {lead.company or '-'}\nVolume: {lead.volume_estimate or '-'}\n\n"
            f"Message:\n{lead.message or '-'}"
        ),
        dev_note=f"CONTACT LEAD from {lead.email} ({lead.company or lead.name})",
    )
    return {"success": True, "id": lead.id}
