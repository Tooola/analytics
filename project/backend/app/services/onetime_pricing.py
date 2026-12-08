"""Server-side One-Time Pass pricing & entitlement service.

Computes non-recurring One-Time allocation totals from exact plan resources,
configurable extra resource allocations, duration, and Master-configured
remarkable discount percentages — converted cleanly into the org currency.
"""

from __future__ import annotations

import json
import math
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.models.saas_master import Plan
from app.models.saas_tenant import Organization, OrgStatus, Payment
from app.services.currency_country import convert_usd_amount
from app.services.platform_config import get_bool, get_float, get_setting

DEFAULT_ONETIME_EXTRA_UNIT_PRICES_USD: dict[str, float] = {
    "extraRequests": 4.0,     # per 500 requests
    "extraApps": 5.0,         # per 1 app
    "extraMembers": 5.0,      # per 2 members
    "extendedHistory": 8.0,   # per 90 days
}


def get_onetime_settings(db: Session) -> dict[str, Any]:
    """Return Master-configured global One-Time Pass settings."""
    enabled = get_bool(db, "one_time", "enabled", True)
    raw_presets = get_setting(db, "one_time", "duration_presets", "7,14,30,60,90")
    presets: list[int] = []
    for part in str(raw_presets or "").split(","):
        part = part.strip()
        if not part:
            continue
        try:
            days = max(1, min(365, int(part)))
            if days not in presets:
                presets.append(days)
        except ValueError:
            pass
    if not presets:
        presets = [7, 14, 30, 60, 90]
    default_discount = max(0.0, min(90.0, get_float(db, "one_time", "default_discount_percent", 25.0)))
    return {
        "enabled": enabled,
        "duration_presets": sorted(presets),
        "default_discount_percent": default_discount,
        "badge_text_fr": get_setting(db, "one_time", "badge_text_fr", "").strip(),
        "badge_text_en": get_setting(db, "one_time", "badge_text_en", "").strip(),
    }


def _parse_addon_prices(plan: Plan) -> dict[str, float]:
    prices = dict(DEFAULT_ONETIME_EXTRA_UNIT_PRICES_USD)
    if plan.addon_prices_json:
        try:
            raw = json.loads(plan.addon_prices_json)
            if isinstance(raw, dict):
                for key, val in raw.items():
                    try:
                        prices[str(key)] = max(0.0, float(val))
                    except (TypeError, ValueError):
                        pass
        except (TypeError, ValueError):
            pass
    return prices


def normalize_billing_cycle(cycle: str | None) -> str:
    raw = (cycle or "monthly").strip().lower()
    if raw == "yearly":
        return "yearly"
    if raw in ("one_time", "onetime", "one-time"):
        return "one_time"
    return "monthly"


def compute_onetime_quote(
    db: Session,
    plan: Plan,
    target_currency: str,
    *,
    duration_days: int | None = None,
    extra_requests: int = 0,
    extra_apps: int = 0,
    extra_members: int = 0,
    extra_history_days: int = 0,
) -> dict[str, Any]:
    """Compute server-authoritative One-Time Pass pricing & allocated limits."""
    if not get_bool(db, "one_time", "enabled", True) or plan.is_free or plan.is_custom or not bool(plan.one_time_enabled):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Ce forfait n'est pas disponible en paiement unique.",
        )

    eff_duration = int(duration_days if duration_days is not None else (plan.one_time_duration_days or 30))
    eff_duration = max(1, min(365, eff_duration))
    ext_req = max(0, int(extra_requests or 0))
    ext_apps = max(0, int(extra_apps or 0))
    ext_members = max(0, int(extra_members or 0))
    ext_history = max(0, int(extra_history_days or 0))

    prices = _parse_addon_prices(plan)
    base_30d_usd = max(1.0, float(plan.monthly_price_usd or 0.0))
    extras_30d_usd = (
        (ext_req / 500.0) * prices["extraRequests"]
        + ext_apps * prices["extraApps"]
        + (ext_members / 2.0) * prices["extraMembers"]
        + (ext_history / 90.0) * prices["extendedHistory"]
    )
    duration_factor = eff_duration / 30.0
    gross_usd = round(max(1.0, (base_30d_usd + extras_30d_usd) * duration_factor), 2)

    discount_pct = max(0.0, min(90.0, float(plan.one_time_discount_percent or 0.0)))
    net_usd = round(max(1.0, gross_usd * (1.0 - discount_pct / 100.0)), 2)
    savings_usd = round(max(0.0, gross_usd - net_usd), 2)

    gross_conv = convert_usd_amount(db, gross_usd, target_currency)
    net_conv = convert_usd_amount(db, net_usd, target_currency)
    savings_amount = round(max(0.0, float(gross_conv["amount"]) - float(net_conv["amount"])), net_conv["decimals"])

    alloc_requests = plan.max_requests if plan.max_requests < 0 else plan.max_requests + ext_req
    alloc_apps = plan.max_apps if plan.max_apps < 0 else plan.max_apps + ext_apps
    alloc_members = plan.max_members if plan.max_members < 0 else plan.max_members + ext_members
    alloc_history = plan.history_days if plan.history_days < 0 else plan.history_days + ext_history

    # Scale daily/weekly anti-pump caps proportionally if extra requests are allocated
    ratio = (
        (alloc_requests / plan.max_requests)
        if (plan.max_requests > 0 and alloc_requests > 0)
        else 1.0
    )
    alloc_day = (
        plan.max_requests_per_day
        if plan.max_requests_per_day < 0
        else max(plan.max_requests_per_day, math.ceil(plan.max_requests_per_day * ratio))
    )
    alloc_week = (
        plan.max_requests_per_week
        if plan.max_requests_per_week < 0
        else max(plan.max_requests_per_week, math.ceil(plan.max_requests_per_week * ratio))
    )

    return {
        "plan_slug": plan.slug,
        "duration_days": eff_duration,
        "target_duration_days": eff_duration,
        "billable_days": eff_duration,
        "active_duration_days": 0,
        "is_active_pass_plan": False,
        "action_blocked": False,
        "block_reason": "",
        "discount_percent": discount_pct,
        "gross_usd": gross_usd,
        "net_usd": net_usd,
        "savings_usd": savings_usd,
        "gross_amount": gross_conv["amount"],
        "net_amount": net_conv["amount"],
        "savings_amount": savings_amount,
        "currency": net_conv["currency"],
        "symbol": net_conv["symbol"],
        "decimals": net_conv["decimals"],
        "rate_from_usd": net_conv.get("rate_from_usd"),
        "effective_rate_from_usd": net_conv.get("effective_rate_from_usd"),
        "fx_buffer_percent": net_conv.get("fx_buffer_percent"),
        "allocated_limits": {
            "max_requests": alloc_requests,
            "max_requests_per_day": alloc_day,
            "max_requests_per_week": alloc_week,
            "max_apps": alloc_apps,
            "max_members": alloc_members,
            "history_days": alloc_history,
        },
        "extras": {
            "extra_requests": ext_req,
            "extra_apps": ext_apps,
            "extra_members": ext_members,
            "extra_history_days": ext_history,
        },
        "addon_unit_prices_usd": prices,
    }


def get_org_active_onetime_duration_days(
    db: Session,
    org: Organization,
    *,
    now: datetime | None = None,
) -> int:
    """Return active One-Time Pass total duration in days, or 0 if expired / not one_time."""
    now = now or datetime.now(timezone.utc)
    if (org.billing_cycle or "").lower() != "one_time" or not org.sub_valid_until:
        return 0
    valid_until = org.sub_valid_until
    if valid_until.tzinfo is None:
        valid_until = valid_until.replace(tzinfo=timezone.utc)
    if valid_until <= now:
        return 0

    plan_slug = org.plan.slug if org.plan else None
    query = db.query(Payment).filter(
        Payment.org_id == org.id,
        Payment.payment_type == "subscription",
        Payment.billing_cycle == "one_time",
        Payment.status == "succeeded",
    )
    if plan_slug:
        query = query.filter(Payment.plan_slug == plan_slug)
    latest_payment = query.order_by(Payment.completed_at.desc(), Payment.created_at.desc()).first()
    if latest_payment and latest_payment.metadata_json:
        try:
            meta = json.loads(latest_payment.metadata_json)
            alloc = meta.get("one_time_allocation") if isinstance(meta, dict) else None
            if isinstance(alloc, dict):
                dur = int(alloc.get("target_duration_days") or alloc.get("duration_days") or 0)
                if dur > 0:
                    return dur
        except (TypeError, ValueError):
            pass

    return max(1, math.ceil((valid_until - now).total_seconds() / 86400))


def compute_onetime_quote_for_org(
    db: Session,
    org: Organization,
    plan: Plan,
    *,
    duration_days: int | None = None,
    extra_requests: int = 0,
    extra_apps: int = 0,
    extra_members: int = 0,
    extra_history_days: int = 0,
) -> dict[str, Any]:
    """Compute an org-aware One-Time Pass quote with extension delta & double-pay prevention."""
    now = datetime.now(timezone.utc)
    active_duration = get_org_active_onetime_duration_days(db, org, now=now)
    same_active_pass = active_duration > 0 and org.plan_id == plan.id
    target_duration = int(
        duration_days
        if duration_days is not None
        else (active_duration if same_active_pass else (plan.one_time_duration_days or 30))
    )
    target_duration = max(1, min(365, target_duration))

    if not same_active_pass:
        return compute_onetime_quote(
            db,
            plan,
            org.currency,
            duration_days=target_duration,
            extra_requests=extra_requests,
            extra_apps=extra_apps,
            extra_members=extra_members,
            extra_history_days=extra_history_days,
        )

    billable_days = max(0, target_duration - active_duration)
    if billable_days <= 0:
        base_quote = compute_onetime_quote(
            db,
            plan,
            org.currency,
            duration_days=active_duration,
            extra_requests=extra_requests,
            extra_apps=extra_apps,
            extra_members=extra_members,
            extra_history_days=extra_history_days,
        )
        return {
            **base_quote,
            "duration_days": target_duration,
            "target_duration_days": target_duration,
            "billable_days": 0,
            "active_duration_days": active_duration,
            "is_active_pass_plan": True,
            "action_blocked": True,
            "block_reason": "same_duration" if target_duration == active_duration else "shorter_duration",
            "gross_usd": 0.0,
            "net_usd": 0.0,
            "savings_usd": 0.0,
            "gross_amount": 0.0,
            "net_amount": 0.0,
            "savings_amount": 0.0,
        }

    delta_quote = compute_onetime_quote(
        db,
        plan,
        org.currency,
        duration_days=billable_days,
        extra_requests=extra_requests,
        extra_apps=extra_apps,
        extra_members=extra_members,
        extra_history_days=extra_history_days,
    )
    return {
        **delta_quote,
        "duration_days": target_duration,
        "target_duration_days": target_duration,
        "billable_days": billable_days,
        "active_duration_days": active_duration,
        "is_active_pass_plan": True,
        "action_blocked": False,
        "block_reason": "",
    }


def apply_onetime_entitlement_to_org(
    db: Session,
    org: Organization,
    plan: Plan,
    allocation: dict[str, Any] | None = None,
    *,
    now: datetime | None = None,
) -> None:
    """Apply a confirmed One-Time Pass onto an organization without auto-renewal."""
    now = now or datetime.now(timezone.utc)
    alloc = allocation or {}
    limits = alloc.get("allocated_limits") if isinstance(alloc.get("allocated_limits"), dict) else alloc
    duration_days = max(1, int(alloc.get("target_duration_days") or alloc.get("duration_days") or plan.one_time_duration_days or 30))
    added_days = max(1, int(alloc.get("added_days") or alloc.get("billable_days") or duration_days))
    is_extension = bool(alloc.get("is_extension"))

    was_same_active_one_time = (org.billing_cycle == "one_time") and (org.plan_id == plan.id)
    org.plan_id = plan.id
    org.billing_cycle = "one_time"
    org.status = OrgStatus.active
    org.onboarding_completed = True
    org.onboarding_step = 5
    org.trial_ends_at = None
    org.expiry_warning_sent_at = None
    org.scheduled_plan_slug = None
    org.scheduled_cycle = None
    org.scheduled_at = None

    org.max_requests = int(limits.get("max_requests", plan.max_requests))
    org.max_requests_per_day = int(limits.get("max_requests_per_day", plan.max_requests_per_day))
    org.max_requests_per_week = int(limits.get("max_requests_per_week", plan.max_requests_per_week))
    org.max_apps = int(limits.get("max_apps", plan.max_apps))
    org.max_members = int(limits.get("max_members", plan.max_members))
    org.history_days = int(limits.get("history_days", plan.history_days))

    base_anchor = now
    days_to_add = duration_days
    if is_extension or was_same_active_one_time:
        if org.sub_valid_until:
            existing_end = org.sub_valid_until
            if existing_end.tzinfo is None:
                existing_end = existing_end.replace(tzinfo=timezone.utc)
            if existing_end > now:
                base_anchor = existing_end
                days_to_add = added_days if is_extension else duration_days
    org.sub_valid_until = base_anchor + timedelta(days=days_to_add)
