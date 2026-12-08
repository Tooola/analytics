"""Master Admin API routes (ITTIQ Back-Office).

All endpoints require a valid Master Dashboard JWT (`require_dashboard_user`,
token type `dashboard`). Client organization JWTs are strictly rejected.
"""

from __future__ import annotations

import json
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.dependencies import require_dashboard_user
from app.api.routes.client_auth import hash_invitation_token
from app.core.config import settings
from app.core.database import get_db
from app.core.logging import get_logger
from app.core.security import hash_password
from app.core.urls import resolve_frontend_base_url
from app.models import AnalysisRun, Application, Insight, User, UserRole
from app.models.saas_master import (
    AddonCatalog,
    CmsContent,
    ContactLead,
    CurrencyRate,
    Plan,
    PlanTier,
)
from app.models.saas_tenant import (
    Organization,
    OrgAddon,
    OrgMember,
    OrgMemberRole,
    OrgStatus,
    Payment,
)
from app.services.currency_country import (
    convert_usd_amount,
    detect_country_from_timezone,
    resolve_currency_for_country,
    validate_country_code,
)
from app.services.currency_market import refresh_market_rates
from app.services.onetime_pricing import _parse_addon_prices
from app.services.client_sessions import issue_client_session
from app.services.email_service import send_email
from app.services.email_templates import (
    DEFAULT_TEMPLATES,
    get_email_template_admin,
    render_email,
    reset_email_template,
    upsert_email_template,
)
from app.services.platform_config import get_bool, get_int, get_setting, set_setting
from app.services.quota_service import get_effective_limits, seed_default_role_permissions
from app.services.retention_service import apply_due_retention
from app.services.notifications_service import notify_payment_transition

router = APIRouter(prefix="/master", tags=["master-admin"])
logger = get_logger(__name__)


def _require_admin_role(user: User) -> None:
    if user.role not in (UserRole.superadmin, UserRole.admin):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Accès réservé aux administrateurs ITTIQ.",
        )


def _slugify(value: str) -> str:
    import re
    slug = re.sub(r"[^\w\s-]", "", value.lower())
    slug = re.sub(r"[\s_-]+", "-", slug).strip("-")
    return slug[:80] or "org"


def _unique_org_slug(db: Session, base: str) -> str:
    slug = base
    i = 1
    while db.query(Organization).filter(Organization.slug == slug).first():
        slug = f"{base}-{i}"
        i += 1
    return slug


# ---------------------------------------------------------------------------
# 1. Global SaaS + Engine Overview
# ---------------------------------------------------------------------------

@router.get("/overview")
def get_master_overview(
    request: Request,
    country: str | None = Query(default=None, min_length=2, max_length=2),
    tz: str | None = Query(default=None, alias="timezone", max_length=100),
    locale: str | None = Query(default=None, max_length=20),
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    apply_due_retention(db)
    header_country = request.headers.get("CF-IPCountry") or request.headers.get("X-Country-Code")
    try:
        display_country = validate_country_code(
            header_country or country or detect_country_from_timezone(
                tz or request.headers.get("X-Timezone"),
                locale or request.headers.get("Accept-Language"),
            )
        )
    except ValueError:
        display_country = "US"
    display_currency = resolve_currency_for_country(db, display_country)

    orgs = db.query(Organization).all()
    total_orgs = len(orgs)
    active_orgs = sum(1 for o in orgs if o.status == OrgStatus.active and not o.is_suspended)
    trial_orgs = sum(1 for o in orgs if o.status == OrgStatus.trial and not o.is_suspended)
    suspended_orgs = sum(1 for o in orgs if o.is_suspended or o.status == OrgStatus.suspended)

    total_members = db.query(func.count(OrgMember.id)).scalar() or 0
    total_apps = db.query(func.count(Application.id)).scalar() or 0
    total_runs = db.query(func.count(AnalysisRun.id)).scalar() or 0
    total_insights = db.query(func.count(Insight.id)).scalar() or 0
    new_leads_count = (
        db.query(func.count(ContactLead.id))
        .filter(ContactLead.status == "new")
        .scalar()
        or 0
    )

    mrr_usd = 0.0
    plan_counts: dict[str, int] = {}
    for o in orgs:
        pslug = o.plan.slug if o.plan else "free"
        plan_counts[pslug] = plan_counts.get(pslug, 0) + 1
        if (
            o.status == OrgStatus.active
            and not o.is_suspended
            and not o.is_archived
            and o.plan
            and not o.plan.is_free
        ):
            if o.billing_cycle == "yearly":
                # yearly_price_usd is stored as the monthly-equivalent annual price.
                mrr_usd += float(o.plan.yearly_price_usd or 0.0)
            else:
                mrr_usd += float(o.plan.monthly_price_usd or 0.0)

    revenue_total_usd = (
        db.query(func.coalesce(func.sum(Payment.amount_usd), 0.0))
        .filter(
            Payment.status.in_(("succeeded", "completed")),
            Payment.provider != "sandbox",
        )
        .scalar()
        or 0.0
    )
    mrr_local = convert_usd_amount(db, mrr_usd, display_currency)
    revenue_local = convert_usd_amount(db, float(revenue_total_usd), display_currency)

    recent_orgs = (
        db.query(Organization)
        .order_by(Organization.created_at.desc())
        .limit(5)
        .all()
    )
    recent_payments = (
        db.query(Payment)
        .order_by(Payment.created_at.desc())
        .limit(5)
        .all()
    )

    return {
        "kpis": {
            "total_orgs": total_orgs,
            "active_orgs": active_orgs,
            "trial_orgs": trial_orgs,
            "suspended_orgs": suspended_orgs,
            "total_members": total_members,
            "total_apps": total_apps,
            "total_runs": total_runs,
            "total_insights": total_insights,
            "new_leads_count": new_leads_count,
            "mrr_usd": round(mrr_usd, 2),
            "revenue_total_usd": round(float(revenue_total_usd), 2),
            "display_country": display_country,
            "display_currency": display_currency,
            "display_currency_symbol": mrr_local["symbol"],
            "display_currency_decimals": mrr_local["decimals"],
            "mrr_local": mrr_local["amount"],
            "revenue_total_local": revenue_local["amount"],
            "ai_provider": get_setting(db, "ai", "provider", settings.ai_provider),
        },
        "plan_distribution": [
            {"plan": k, "count": v} for k, v in sorted(plan_counts.items())
        ],
        "recent_orgs": [
            {
                "id": o.id,
                "name": o.name,
                "country": o.country,
                "currency": o.currency,
                "plan_slug": o.plan.slug if o.plan else "free",
                "status": o.status.value if hasattr(o.status, "value") else str(o.status),
                "requests_this_month": o.requests_this_month,
                "max_requests": o.max_requests,
                "created_at": o.created_at.isoformat() if o.created_at else None,
            }
            for o in recent_orgs
        ],
        "recent_payments": [
            {
                "id": p.id,
                "org_id": p.org_id,
                "org_name": p.organization.name if p.organization else "—",
                "provider": p.provider,
                "amount": p.amount,
                "currency": p.currency,
                "amount_usd": p.amount_usd,
                "display_amount": convert_usd_amount(
                    db,
                    float(p.amount_usd or 0.0),
                    display_currency,
                )["amount"],
                "display_currency": display_currency,
                "plan_slug": p.plan_slug,
                "status": p.status,
                "created_at": p.created_at.isoformat() if p.created_at else None,
            }
            for p in recent_payments
        ],
    }


# ---------------------------------------------------------------------------
# 2. Organizations Management (CRUD, VIP creation, quotas, impersonate)
# ---------------------------------------------------------------------------

def _serialize_org(db: Session, org: Organization) -> dict[str, Any]:
    owner = (
        db.query(OrgMember)
        .filter(OrgMember.org_id == org.id, OrgMember.role == OrgMemberRole.owner)
        .first()
    )
    members_count = db.query(func.count(OrgMember.id)).filter(OrgMember.org_id == org.id).scalar() or 0
    apps_count = db.query(func.count(Application.id)).filter(Application.organization_id == org.id).scalar() or 0
    limits = get_effective_limits(db, org)
    return {
        "id": org.id,
        "name": org.name,
        "slug": org.slug,
        "org_type": org.org_type,
        "country": org.country,
        "state_region": org.state_region,
        "city": org.city,
        "phone": org.phone,
        "currency": org.currency,
        "plan_id": org.plan_id,
        "plan_slug": org.plan.slug if org.plan else "free",
        "plan_name": org.plan.name_fr if org.plan else "Gratuit",
        "billing_cycle": org.billing_cycle,
        "status": org.status.value if hasattr(org.status, "value") else str(org.status),
        "is_suspended": org.is_suspended,
        "suspended_reason": org.suspended_reason,
        "is_archived": org.is_archived,
        "archived_at": org.archived_at.isoformat() if org.archived_at else None,
        "deletion_requested_at": org.deletion_requested_at.isoformat() if org.deletion_requested_at else None,
        "scheduled_purge_at": org.scheduled_purge_at.isoformat() if org.scheduled_purge_at else None,
        "onboarding_completed": org.onboarding_completed,
        "created_via_admin": org.created_via_admin,
        "requests_this_month": org.requests_this_month,
        "requests_today": org.requests_today,
        "requests_this_week": org.requests_this_week,
        "max_requests": limits["max_requests"],
        "max_requests_per_day": limits["max_requests_per_day"],
        "max_requests_per_week": limits["max_requests_per_week"],
        "max_apps": limits["max_apps"],
        "max_members": limits["max_members"],
        "history_days": limits["history_days"],
        "base_max_requests": org.max_requests,
        "base_max_requests_per_day": org.max_requests_per_day,
        "base_max_requests_per_week": org.max_requests_per_week,
        "base_max_apps": org.max_apps,
        "base_max_members": org.max_members,
        "base_history_days": org.history_days,
        "members_count": members_count,
        "apps_count": apps_count,
        "owner": {
            "id": owner.id,
            "full_name": owner.full_name,
            "email": owner.email,
            "email_verified": owner.email_verified,
        }
        if owner
        else None,
        "sub_valid_until": org.sub_valid_until.isoformat() if org.sub_valid_until else None,
        "created_at": org.created_at.isoformat() if org.created_at else None,
    }


class AdminCreateOrgRequest(BaseModel):
    org_name: str = Field(..., min_length=2, max_length=200)
    org_type: str = Field(default="enterprise", max_length=80)
    country: str = Field(default="BJ", min_length=2, max_length=10)
    currency: str | None = Field(default=None, max_length=10)
    phone: str | None = Field(default=None, max_length=50)
    plan_slug: str = Field(default="enterprise", max_length=50)
    billing_cycle: str = Field(default="monthly", max_length=15)
    status: str = Field(default="active", max_length=30)

    owner_first_name: str = Field(..., min_length=1, max_length=100)
    owner_last_name: str = Field(..., min_length=1, max_length=100)
    owner_email: EmailStr
    # Optional: when empty, an activation e-mail with a 7-day setup link is
    # sent to the owner instead (they pick their own password).
    owner_password: str | None = Field(default=None, min_length=8, max_length=128)

    @field_validator("owner_password", mode="before")
    @classmethod
    def empty_password_becomes_none(cls, value: Any) -> Any:
        # The Master UI sends "" when the admin leaves the field blank.
        if isinstance(value, str) and not value.strip():
            return None
        return value

    custom_max_requests: int | None = None
    custom_max_requests_per_day: int | None = None
    custom_max_requests_per_week: int | None = None
    custom_max_apps: int | None = None
    custom_max_members: int | None = None
    custom_history_days: int | None = None
    custom_duration_days: int | None = Field(default=None, ge=1, le=1095)
    custom_trial_days: int | None = Field(default=None, ge=0, le=365)
    language: str | None = Field(default=None, max_length=5)


class AdminUpdateOrgRequest(BaseModel):
    name: str | None = Field(default=None, max_length=200)
    plan_slug: str | None = Field(default=None, max_length=50)
    billing_cycle: str | None = Field(default=None, max_length=15)
    status: str | None = Field(default=None, max_length=30)
    is_suspended: bool | None = None
    suspended_reason: str | None = None
    max_requests: int | None = None
    max_requests_per_day: int | None = None
    max_requests_per_week: int | None = None
    max_apps: int | None = None
    max_members: int | None = None
    history_days: int | None = None
    currency: str | None = Field(default=None, max_length=10)


@router.get("/organizations")
def list_organizations(
    search: str = Query(default=""),
    plan_slug: str = Query(default=""),
    org_status: str = Query(default=""),
    include_archived: bool = Query(default=False),
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    apply_due_retention(db)
    q = db.query(Organization).order_by(Organization.created_at.desc())
    orgs = q.all()
    out = []
    s = search.strip().lower()
    for o in orgs:
        if org_status == "archived":
            if not o.is_archived:
                continue
        elif o.is_archived and not include_archived:
            continue
        if plan_slug and (o.plan.slug if o.plan else "") != plan_slug:
            continue
        st = o.status.value if hasattr(o.status, "value") else str(o.status)
        if org_status and org_status != "archived" and st != org_status:
            continue
        item = _serialize_org(db, o)
        if s:
            owner_email = (item["owner"] or {}).get("email", "").lower()
            if s not in item["name"].lower() and s not in item["slug"].lower() and s not in owner_email:
                continue
        out.append(item)
    return out


@router.post("/organizations", status_code=status.HTTP_201_CREATED)
def create_organization_manual(
    body: AdminCreateOrgRequest,
    request: Request,
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _require_admin_role(current_user)
    email = body.owner_email.strip().lower()
    if db.query(OrgMember).filter(OrgMember.email == email).first():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Un compte membre utilise déjà cette adresse email.",
        )

    plan = db.query(Plan).filter(Plan.slug == body.plan_slug).first()
    if not plan:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Plan introuvable.")

    country_code = validate_country_code(body.country)
    currency = (body.currency or "").strip().upper() or resolve_currency_for_country(db, country_code)

    try:
        st_enum = OrgStatus(body.status)
    except ValueError:
        st_enum = OrgStatus.active

    now = datetime.now(timezone.utc)
    effective_trial_days = (
        body.custom_trial_days
        if body.custom_trial_days is not None
        else int(plan.trial_days or 14)
    )
    raw_cycle = (body.billing_cycle or "monthly").strip().lower()
    normalized_cycle = raw_cycle if raw_cycle in ("monthly", "yearly", "one_time") else "monthly"
    valid_days = (
        body.custom_duration_days
        if body.custom_duration_days is not None
        else (365 if normalized_cycle == "yearly" else (int(plan.one_time_duration_days or 30) if normalized_cycle == "one_time" else 30))
    )
    org = Organization(
        name=body.org_name.strip(),
        slug=_unique_org_slug(db, _slugify(body.org_name)),
        org_type=body.org_type.strip(),
        country=country_code,
        phone=(body.phone or "").strip() or None,
        currency=currency,
        plan_id=plan.id,
        billing_cycle=normalized_cycle,
        status=st_enum,
        trial_ends_at=(now + timedelta(days=effective_trial_days)) if st_enum == OrgStatus.trial else None,
        sub_valid_until=(
            now + timedelta(days=effective_trial_days)
            if st_enum == OrgStatus.trial
            else now + timedelta(days=valid_days)
        ),
        created_via_admin=True,
        onboarding_completed=True,
        onboarding_step=5,
        max_requests=body.custom_max_requests if body.custom_max_requests is not None else plan.max_requests,
        max_requests_per_day=(
            body.custom_max_requests_per_day
            if body.custom_max_requests_per_day is not None
            else plan.max_requests_per_day
        ),
        max_requests_per_week=(
            body.custom_max_requests_per_week
            if body.custom_max_requests_per_week is not None
            else plan.max_requests_per_week
        ),
        max_apps=body.custom_max_apps if body.custom_max_apps is not None else plan.max_apps,
        max_members=body.custom_max_members if body.custom_max_members is not None else plan.max_members,
        history_days=body.custom_history_days if body.custom_history_days is not None else plan.history_days,
        requests_this_month=0,
        billing_month=now.strftime("%Y-%m"),
    )
    db.add(org)
    db.flush()

    full_name = f"{body.owner_first_name.strip()} {body.owner_last_name.strip()}".strip()
    password = (body.owner_password or "").strip()
    setup_token: str | None = None
    if password:
        password_hash = hash_password(password)
    else:
        # No password given: create the owner with an unusable hash and send
        # an activation link (hashed token, 7-day expiry) instead.
        setup_token = secrets.token_urlsafe(32)
        # Unusable sentinel hash (stays under bcrypt's 72-byte limit).
        password_hash = hash_password(f"setup:{secrets.token_hex(12)}")
    owner = OrgMember(
        org_id=org.id,
        first_name=body.owner_first_name.strip(),
        last_name=body.owner_last_name.strip(),
        full_name=full_name,
        email=email,
        password_hash=password_hash,
        role=OrgMemberRole.owner,
        email_verified=True,
        email_verified_at=now,
        is_active=True,
        setup_token_hash=hash_invitation_token(setup_token) if setup_token else None,
        setup_token_expires_at=(now + timedelta(days=7)) if setup_token else None,
    )
    db.add(owner)
    seed_default_role_permissions(db, org.id)
    db.commit()
    db.refresh(org)

    if setup_token:
        setup_base = resolve_frontend_base_url(request, db=db).rstrip("/")
        setup_url = f"{setup_base}/app/setup-password?token={setup_token}"
        raw_lang = (body.language or request.headers.get("accept-language") or "fr").strip().lower()
        email_lang = "en" if raw_lang.startswith("en") else "fr"
        try:
            message = render_email(
                db,
                "org_owner_setup",
                email_lang,
                {
                    "full_name": full_name,
                    "org_name": org.name,
                    "setup_url": setup_url,
                    "expire_days": 7,
                },
            )
            send_email(
                db,
                to_email=email,
                subject=message["subject"],
                text_body=message["text_body"],
                html_body=message["html_body"] or None,
                dev_note=f"ORG SETUP LINK for {email} (org {org.id})",
            )
        except Exception:  # pragma: no cover - e-mail failure must not block creation
            logger.exception("Failed to send owner setup e-mail for %s", email)

    return _serialize_org(db, org)


@router.patch("/organizations/{org_id}")
def update_organization_admin(
    org_id: str,
    body: AdminUpdateOrgRequest,
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _require_admin_role(current_user)
    org = db.get(Organization, org_id)
    if not org:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organisation introuvable.")

    if body.name is not None:
        org.name = body.name.strip()
    if body.plan_slug is not None:
        plan = db.query(Plan).filter(Plan.slug == body.plan_slug).first()
        if not plan:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Plan introuvable.")
        org.plan_id = plan.id
        if body.max_requests is None:
            org.max_requests = plan.max_requests
        if body.max_requests_per_day is None:
            org.max_requests_per_day = plan.max_requests_per_day
        if body.max_requests_per_week is None:
            org.max_requests_per_week = plan.max_requests_per_week
        if body.max_apps is None:
            org.max_apps = plan.max_apps
        if body.max_members is None:
            org.max_members = plan.max_members
        if body.history_days is None:
            org.history_days = plan.history_days
    if body.billing_cycle in ("monthly", "yearly", "one_time"):
        org.billing_cycle = body.billing_cycle
    if body.status is not None:
        try:
            org.status = OrgStatus(body.status)
        except ValueError:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Statut invalide.")
    if body.is_suspended is not None:
        org.is_suspended = body.is_suspended
        if body.is_suspended:
            org.status = OrgStatus.suspended
        elif org.status == OrgStatus.suspended:
            org.status = OrgStatus.active
    if body.suspended_reason is not None:
        org.suspended_reason = body.suspended_reason.strip() or None
    if body.max_requests is not None:
        org.max_requests = body.max_requests
    if body.max_requests_per_day is not None:
        org.max_requests_per_day = body.max_requests_per_day
    if body.max_requests_per_week is not None:
        org.max_requests_per_week = body.max_requests_per_week
    if body.max_apps is not None:
        org.max_apps = body.max_apps
    if body.max_members is not None:
        org.max_members = body.max_members
    if body.history_days is not None:
        org.history_days = body.history_days
    if body.currency is not None:
        org.currency = body.currency.strip().upper()

    db.commit()
    db.refresh(org)
    return _serialize_org(db, org)


@router.post("/organizations/{org_id}/reset-quota")
def reset_org_quota(
    org_id: str,
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _require_admin_role(current_user)
    org = db.get(Organization, org_id)
    if not org:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organisation introuvable.")
    now = datetime.now(timezone.utc)
    org.requests_this_month = 0
    org.requests_today = 0
    org.requests_this_week = 0
    org.billing_month = now.strftime("%Y-%m")
    org.quota_day = now.strftime("%Y-%m-%d")
    org.quota_week = now.strftime("%G-W%V")
    db.commit()
    db.refresh(org)
    return _serialize_org(db, org)


@router.post("/organizations/{org_id}/impersonate")
def impersonate_organization(
    org_id: str,
    request: Request,
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _require_admin_role(current_user)
    org = db.get(Organization, org_id)
    if not org:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organisation introuvable.")
    target_member = (
        db.query(OrgMember)
        .filter(OrgMember.org_id == org.id, OrgMember.is_active == True)  # noqa: E712
        .order_by(OrgMember.created_at.asc())
        .first()
    )
    if not target_member:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Aucun membre actif dans cette organisation.",
        )

    token, ttl = issue_client_session(
        db,
        target_member,
        org,
        request,
        impersonated=True,
        impersonator_username=current_user.username,
        ttl_override_seconds=3600,
    )
    return {
        "access_token": token,
        "expires_in": ttl,
        "org_id": org.id,
        "org_name": org.name,
        "member_email": target_member.email,
    }


@router.post("/organizations/{org_id}/delete")
@router.delete("/organizations/{org_id}")
def delete_organization(
    org_id: str,
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _require_admin_role(current_user)
    org = db.get(Organization, org_id)
    if not org:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organisation introuvable.")
    if org.is_archived and org.deletion_requested_at:
        return {
            "deleted": False,
            "deletion_scheduled": True,
            "purge_after": org.scheduled_purge_at.isoformat() if org.scheduled_purge_at else None,
        }
    now = datetime.now(timezone.utc)
    grace_days = max(1, get_int(db, "retention", "account_deletion_grace_days", 30))
    org.is_archived = True
    org.archived_at = now
    org.deletion_requested_at = now
    org.scheduled_purge_at = now + timedelta(days=grace_days)
    db.commit()
    return {
        "deleted": False,
        "deletion_scheduled": True,
        "purge_after": org.scheduled_purge_at.isoformat(),
    }


@router.post("/organizations/{org_id}/archive")
def archive_organization(
    org_id: str,
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _require_admin_role(current_user)
    org = db.get(Organization, org_id)
    if not org:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organisation introuvable.")
    org.is_archived = True
    org.archived_at = org.archived_at or datetime.now(timezone.utc)
    db.commit()
    return {"archived": True, **_serialize_org(db, org)}


@router.post("/organizations/{org_id}/restore")
def restore_organization(
    org_id: str,
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _require_admin_role(current_user)
    org = db.get(Organization, org_id)
    if not org:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organisation introuvable.")
    if org.is_suspended or org.status == OrgStatus.suspended:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Réactivez la suspension avant de restaurer l'organisation.")
    org.is_archived = False
    org.archived_at = None
    org.deletion_requested_at = None
    org.scheduled_purge_at = None
    db.commit()
    return {"restored": True, **_serialize_org(db, org)}


@router.post("/organizations/{org_id}/purge")
def purge_organization(
    org_id: str,
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    if current_user.role != UserRole.superadmin:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Seul un superadmin peut purger une organisation.")
    org = db.get(Organization, org_id)
    if not org:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organisation introuvable.")
    if not org.deletion_requested_at or not org.scheduled_purge_at:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="La période de conservation n'a pas été programmée.")
    purge_after = org.scheduled_purge_at
    if purge_after.tzinfo is None:
        purge_after = purge_after.replace(tzinfo=timezone.utc)
    if purge_after > datetime.now(timezone.utc):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="La période de récupération n'est pas encore terminée.")
    if db.query(Payment).filter(Payment.org_id == org.id).first():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Cette organisation possède des paiements à conserver. Elle reste archivée pour préserver les documents comptables.",
        )

    for app_row in db.query(Application).filter(Application.organization_id == org.id).all():
        db.delete(app_row)
    db.delete(org)
    db.commit()
    return {"purged": True}


# ---------------------------------------------------------------------------
# 3. Plans Management
# ---------------------------------------------------------------------------

def _serialize_plan_admin(p: Plan) -> dict[str, Any]:
    try:
        features = json.loads(p.features_json) if p.features_json else {}
    except Exception:
        features = {}
    return {
        "id": p.id,
        "slug": p.slug,
        "name_fr": p.name_fr,
        "name_en": p.name_en,
        "description_fr": p.description_fr,
        "description_en": p.description_en,
        "tier": p.tier.value if hasattr(p.tier, "value") else str(p.tier),
        "monthly_price_usd": p.monthly_price_usd,
        "yearly_price_usd": p.yearly_price_usd,
        "max_requests": p.max_requests,
        "max_requests_per_day": p.max_requests_per_day,
        "max_requests_per_week": p.max_requests_per_week,
        "max_apps": p.max_apps,
        "max_members": p.max_members,
        "history_days": p.history_days,
        "trial_days": p.trial_days,
        "one_time_enabled": bool(p.one_time_enabled),
        "one_time_discount_percent": float(p.one_time_discount_percent or 0.0),
        "one_time_duration_days": int(p.one_time_duration_days or 30),
        "addon_prices": _parse_addon_prices(p),
        "ai_enabled": p.ai_enabled,
        "ai_priority": p.ai_priority,
        "support_level": p.support_level,
        "features": features,
        "is_free": p.is_free,
        "is_custom": p.is_custom,
        "is_public": p.is_public,
        "is_featured": p.is_featured,
        "is_active": p.is_active,
        "display_order": p.display_order,
    }


class PlanUpsertRequest(BaseModel):
    slug: str | None = Field(default=None, max_length=50)
    name_fr: str = Field(..., min_length=1, max_length=120)
    name_en: str = Field(..., min_length=1, max_length=120)
    description_fr: str | None = None
    description_en: str | None = None
    tier: str = Field(default="starter")
    monthly_price_usd: float = 0.0
    yearly_price_usd: float = 0.0
    max_requests: int = 500
    max_requests_per_day: int = -1
    max_requests_per_week: int = -1
    max_apps: int = 3
    max_members: int = 5
    history_days: int = 90
    trial_days: int = 14
    one_time_enabled: bool = True
    one_time_discount_percent: float = 25.0
    one_time_duration_days: int = 30
    ai_enabled: bool = True
    ai_priority: bool = False
    support_level: str = "email"
    features: dict[str, Any] | None = None
    addon_prices: dict[str, float] | None = None
    is_free: bool = False
    is_custom: bool = False
    is_public: bool = True
    is_featured: bool = False
    is_active: bool = True
    display_order: int = 10


@router.get("/plans")
def list_plans_admin(
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    plans = db.query(Plan).order_by(Plan.display_order.asc()).all()
    return [_serialize_plan_admin(p) for p in plans]


@router.post("/plans", status_code=status.HTTP_201_CREATED)
def create_plan_admin(
    body: PlanUpsertRequest,
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _require_admin_role(current_user)
    slug = (body.slug or _slugify(body.name_en)).strip().lower()
    if db.query(Plan).filter(Plan.slug == slug).first():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Ce slug de plan existe déjà.")
    try:
        tier_enum = PlanTier(body.tier)
    except ValueError:
        tier_enum = PlanTier.starter

    plan = Plan(
        slug=slug,
        name_fr=body.name_fr.strip(),
        name_en=body.name_en.strip(),
        description_fr=body.description_fr,
        description_en=body.description_en,
        tier=tier_enum,
        monthly_price_usd=body.monthly_price_usd,
        yearly_price_usd=body.yearly_price_usd,
        max_requests=body.max_requests,
        max_requests_per_day=body.max_requests_per_day,
        max_requests_per_week=body.max_requests_per_week,
        max_apps=body.max_apps,
        max_members=body.max_members,
        history_days=body.history_days,
        trial_days=body.trial_days,
        one_time_enabled=body.one_time_enabled,
        one_time_discount_percent=max(0.0, min(90.0, body.one_time_discount_percent)),
        one_time_duration_days=max(1, body.one_time_duration_days),
        ai_enabled=body.ai_enabled,
        ai_priority=body.ai_priority,
        support_level=body.support_level,
        features_json=json.dumps(body.features or {"fr": [], "en": []}),
        addon_prices_json=json.dumps(body.addon_prices) if body.addon_prices is not None else json.dumps({}),
        is_free=body.is_free,
        is_custom=body.is_custom,
        is_public=body.is_public,
        is_featured=body.is_featured,
        is_active=body.is_active,
        display_order=body.display_order,
    )
    db.add(plan)
    db.commit()
    db.refresh(plan)
    return _serialize_plan_admin(plan)


@router.patch("/plans/{plan_id}")
def update_plan_admin(
    plan_id: str,
    body: PlanUpsertRequest,
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _require_admin_role(current_user)
    plan = db.get(Plan, plan_id)
    if not plan:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Plan introuvable.")

    previous_limits = {
        "max_requests": plan.max_requests,
        "max_requests_per_day": plan.max_requests_per_day,
        "max_requests_per_week": plan.max_requests_per_week,
        "max_apps": plan.max_apps,
        "max_members": plan.max_members,
        "history_days": plan.history_days,
    }
    plan.name_fr = body.name_fr.strip()
    plan.name_en = body.name_en.strip()
    plan.description_fr = body.description_fr
    plan.description_en = body.description_en
    try:
        plan.tier = PlanTier(body.tier)
    except ValueError:
        pass
    plan.monthly_price_usd = body.monthly_price_usd
    plan.yearly_price_usd = body.yearly_price_usd
    plan.max_requests = body.max_requests
    plan.max_requests_per_day = body.max_requests_per_day
    plan.max_requests_per_week = body.max_requests_per_week
    plan.max_apps = body.max_apps
    plan.max_members = body.max_members
    plan.history_days = body.history_days
    plan.trial_days = body.trial_days
    plan.one_time_enabled = body.one_time_enabled
    plan.one_time_discount_percent = max(0.0, min(90.0, body.one_time_discount_percent))
    plan.one_time_duration_days = max(1, body.one_time_duration_days)
    plan.ai_enabled = body.ai_enabled
    plan.ai_priority = body.ai_priority
    plan.support_level = body.support_level
    if body.features is not None:
        plan.features_json = json.dumps(body.features)
    if body.addon_prices is not None:
        plan.addon_prices_json = json.dumps(body.addon_prices)
    plan.is_free = body.is_free
    plan.is_custom = body.is_custom
    plan.is_public = body.is_public
    plan.is_featured = body.is_featured
    plan.is_active = body.is_active
    plan.display_order = body.display_order

    # Keep ordinary self-service tenants aligned with their plan defaults while
    # preserving Master-created VIP/custom organizations and explicit overrides.
    for org in (
        db.query(Organization)
        .filter(
            Organization.plan_id == plan.id,
            Organization.created_via_admin.is_(False),
        )
        .all()
    ):
        for field, previous_value in previous_limits.items():
            if getattr(org, field) == previous_value:
                setattr(org, field, getattr(plan, field))
    db.commit()
    db.refresh(plan)
    return _serialize_plan_admin(plan)


@router.post("/plans/{plan_id}/archive")
def archive_plan_admin(
    plan_id: str,
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _require_admin_role(current_user)
    plan = db.get(Plan, plan_id)
    if not plan:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Plan introuvable.")
    if plan.is_free:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Le plan gratuit ne peut pas être archivé.")
    plan.is_active = False
    db.commit()
    return {"archived": True, **_serialize_plan_admin(plan)}


@router.post("/plans/{plan_id}/restore")
def restore_plan_admin(
    plan_id: str,
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _require_admin_role(current_user)
    plan = db.get(Plan, plan_id)
    if not plan:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Plan introuvable.")
    plan.is_active = True
    db.commit()
    return {"restored": True, **_serialize_plan_admin(plan)}


@router.delete("/plans/{plan_id}")
def delete_plan_admin(
    plan_id: str,
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    _require_admin_role(current_user)
    plan = db.get(Plan, plan_id)
    if not plan:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Plan introuvable.")
    org_usage = db.query(Organization.id).filter(Organization.plan_id == plan.id).first()
    payment_usage = db.query(Payment.id).filter(Payment.plan_slug == plan.slug).first()
    if org_usage or payment_usage or plan.is_free:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Ce plan est référencé par des organisations ou paiements. Archivez-le plutôt que de le supprimer.",
        )
    db.delete(plan)
    db.commit()
    return {"deleted": True}


# ---------------------------------------------------------------------------
# 4. Currencies & Exchange Rates
# ---------------------------------------------------------------------------

class CurrencyUpsertRequest(BaseModel):
    code: str = Field(..., min_length=3, max_length=10)
    symbol: str = Field(..., min_length=1, max_length=15)
    name_fr: str = Field(..., min_length=1, max_length=80)
    name_en: str = Field(..., min_length=1, max_length=80)
    rate_from_usd: float = Field(..., gt=0)
    decimals: int = Field(default=2, ge=0, le=4)
    is_active: bool = True
    is_manual_override: bool = True


@router.get("/currencies")
def list_currencies_admin(
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    rows = db.query(CurrencyRate).order_by(CurrencyRate.code.asc()).all()
    return [
        {
            "id": r.id,
            "code": r.code,
            "symbol": r.symbol,
            "name_fr": r.name_fr,
            "name_en": r.name_en,
            "rate_from_usd": r.rate_from_usd,
            "decimals": r.decimals,
            "is_active": r.is_active,
            "rate_source": r.rate_source,
            "rate_as_of": r.rate_as_of.isoformat() if r.rate_as_of else None,
            "is_manual_override": r.is_manual_override,
        }
        for r in rows
    ]


@router.post("/currencies", status_code=status.HTTP_201_CREATED)
def upsert_currency_admin(
    body: CurrencyUpsertRequest,
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _require_admin_role(current_user)
    code = body.code.strip().upper()
    row = db.query(CurrencyRate).filter(CurrencyRate.code == code).first()
    if row:
        row.symbol = body.symbol.strip()
        row.name_fr = body.name_fr.strip()
        row.name_en = body.name_en.strip()
        row.rate_from_usd = body.rate_from_usd
        row.decimals = body.decimals
        row.is_active = body.is_active
        row.is_manual_override = body.is_manual_override
        if body.is_manual_override:
            row.rate_source = "manual"
            row.rate_as_of = datetime.now(timezone.utc)
    else:
        row = CurrencyRate(
            code=code,
            symbol=body.symbol.strip(),
            name_fr=body.name_fr.strip(),
            name_en=body.name_en.strip(),
            rate_from_usd=body.rate_from_usd,
            decimals=body.decimals,
            is_active=body.is_active,
            rate_source="manual" if body.is_manual_override else "seed",
            rate_as_of=datetime.now(timezone.utc) if body.is_manual_override else None,
            is_manual_override=body.is_manual_override,
        )
        db.add(row)
    db.commit()
    db.refresh(row)
    return {
        "id": row.id,
        "code": row.code,
        "symbol": row.symbol,
        "name_fr": row.name_fr,
        "name_en": row.name_en,
        "rate_from_usd": row.rate_from_usd,
        "decimals": row.decimals,
        "is_active": row.is_active,
        "rate_source": row.rate_source,
        "rate_as_of": row.rate_as_of.isoformat() if row.rate_as_of else None,
        "is_manual_override": row.is_manual_override,
    }


@router.post("/currencies/refresh")
def refresh_currencies_admin(
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _require_admin_role(current_user)
    try:
        return refresh_market_rates(db, force=True)
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc


@router.post("/currencies/{code}/use-market-rate")
def use_market_currency_rate(
    code: str,
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _require_admin_role(current_user)
    normalized_code = code.strip().upper()
    row = db.query(CurrencyRate).filter(CurrencyRate.code == normalized_code).first()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Devise introuvable.")
    row.is_manual_override = False
    db.commit()
    try:
        result = refresh_market_rates(db, force=True)
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    db.refresh(row)
    if normalized_code in result.get("missing_currencies", []):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Le fournisseur ne fournit pas cette devise.")
    return {
        "code": row.code,
        "rate_from_usd": row.rate_from_usd,
        "rate_source": row.rate_source,
        "rate_as_of": row.rate_as_of.isoformat() if row.rate_as_of else None,
        "is_manual_override": row.is_manual_override,
    }


# ---------------------------------------------------------------------------
# 5. Add-on Catalog
# ---------------------------------------------------------------------------

class AddonUpsertRequest(BaseModel):
    feature: str = Field(..., min_length=2, max_length=60)
    label_fr: str = Field(..., min_length=2, max_length=255)
    label_en: str = Field(..., min_length=2, max_length=255)
    unit_fr: str | None = None
    unit_en: str | None = None
    unit_quantity: int = Field(default=1, ge=1)
    default_price_usd: float = Field(..., ge=0)
    available_plans: list[str] = Field(default_factory=lambda: ["starter", "enterprise"])
    is_active: bool = True


@router.get("/addons")
def list_addons_admin(
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    rows = db.query(AddonCatalog).order_by(AddonCatalog.feature.asc()).all()
    out = []
    for a in rows:
        try:
            plans = json.loads(a.available_plans_json) if a.available_plans_json else []
        except Exception:
            plans = []
        out.append(
            {
                "id": a.id,
                "feature": a.feature,
                "label_fr": a.label_fr,
                "label_en": a.label_en,
                "unit_fr": a.unit_fr,
                "unit_en": a.unit_en,
                "unit_quantity": a.unit_quantity,
                "default_price_usd": a.default_price_usd,
                "available_plans": plans,
                "is_active": a.is_active,
            }
        )
    return out


@router.post("/addons", status_code=status.HTTP_201_CREATED)
def upsert_addon_admin(
    body: AddonUpsertRequest,
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _require_admin_role(current_user)
    row = db.query(AddonCatalog).filter(AddonCatalog.feature == body.feature.strip()).first()
    if row:
        row.label_fr = body.label_fr.strip()
        row.label_en = body.label_en.strip()
        row.unit_fr = body.unit_fr
        row.unit_en = body.unit_en
        row.unit_quantity = body.unit_quantity
        row.default_price_usd = body.default_price_usd
        row.available_plans_json = json.dumps(body.available_plans)
        row.is_active = body.is_active
    else:
        row = AddonCatalog(
            feature=body.feature.strip(),
            label_fr=body.label_fr.strip(),
            label_en=body.label_en.strip(),
            unit_fr=body.unit_fr,
            unit_en=body.unit_en,
            unit_quantity=body.unit_quantity,
            default_price_usd=body.default_price_usd,
            available_plans_json=json.dumps(body.available_plans),
            is_active=body.is_active,
        )
        db.add(row)
    db.commit()
    db.refresh(row)
    return {
        "id": row.id,
        "feature": row.feature,
        "label_fr": row.label_fr,
        "label_en": row.label_en,
        "unit_fr": row.unit_fr,
        "unit_en": row.unit_en,
        "unit_quantity": row.unit_quantity,
        "default_price_usd": row.default_price_usd,
        "available_plans": body.available_plans,
        "is_active": row.is_active,
    }


@router.post("/addons/{feature}/archive")
def archive_addon_admin(
    feature: str,
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    _require_admin_role(current_user)
    row = db.query(AddonCatalog).filter(AddonCatalog.feature == feature).first()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Add-on introuvable.")
    row.is_active = False
    db.commit()
    return {"archived": True}


@router.post("/addons/{feature}/restore")
def restore_addon_admin(
    feature: str,
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    _require_admin_role(current_user)
    row = db.query(AddonCatalog).filter(AddonCatalog.feature == feature).first()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Add-on introuvable.")
    row.is_active = True
    db.commit()
    return {"restored": True}


@router.delete("/addons/{feature}")
def delete_addon_admin(
    feature: str,
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    _require_admin_role(current_user)
    row = db.query(AddonCatalog).filter(AddonCatalog.feature == feature).first()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Add-on introuvable.")
    if db.query(OrgAddon.id).filter(OrgAddon.feature == feature).first():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Des organisations ont déjà cet add-on. Archivez-le plutôt que de le supprimer.")
    db.delete(row)
    db.commit()
    return {"deleted": True}


# ---------------------------------------------------------------------------
# 6. Payments (incl. Manual Recording) & Contact Leads
# ---------------------------------------------------------------------------

class ManualPaymentRequest(BaseModel):
    org_id: str
    plan_slug: str
    billing_cycle: str = "monthly"
    amount: float = Field(..., ge=0)
    currency: str = "XOF"
    amount_usd: float = Field(..., ge=0)
    notes: str | None = None


@router.get("/payments")
def list_payments_admin(
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    rows = db.query(Payment).order_by(Payment.created_at.desc()).limit(200).all()
    return [
        {
            "id": p.id,
            "org_id": p.org_id,
            "org_name": p.organization.name if p.organization else "—",
            "provider": p.provider,
            "provider_ref": p.provider_ref,
            "amount": p.amount,
            "currency": p.currency,
            "amount_usd": p.amount_usd,
            "billing_cycle": p.billing_cycle,
            "plan_slug": p.plan_slug,
            "payment_type": p.payment_type,
            "status": p.status,
            "notes": p.notes,
            "created_at": p.created_at.isoformat() if p.created_at else None,
            "completed_at": p.completed_at.isoformat() if p.completed_at else None,
        }
        for p in rows
    ]


@router.post("/payments/manual", status_code=status.HTTP_201_CREATED)
def record_manual_payment(
    body: ManualPaymentRequest,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _require_admin_role(current_user)
    org = db.get(Organization, body.org_id)
    if not org:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organisation introuvable.")
    plan = db.query(Plan).filter(Plan.slug == body.plan_slug).first()
    if not plan:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Plan introuvable.")

    now = datetime.now(timezone.utc)
    payment = Payment(
        org_id=org.id,
        provider="manual",
        provider_ref=f"MANUAL-{uuid.uuid4().hex[:10].upper()}",
        amount=body.amount,
        currency=body.currency.strip().upper(),
        amount_usd=body.amount_usd,
        billing_cycle=body.billing_cycle,
        plan_slug=plan.slug,
        payment_type="subscription",
        status="completed",
        notes=body.notes or f"Enregistré manuellement par {current_user.username}",
        completed_at=now,
    )
    db.add(payment)
    db.flush()

    org.plan_id = plan.id
    org.billing_cycle = body.billing_cycle
    org.status = OrgStatus.active
    org.is_suspended = False
    org.onboarding_completed = True
    org.onboarding_step = 5
    org.max_requests = plan.max_requests
    org.max_apps = plan.max_apps
    org.max_members = plan.max_members
    org.history_days = plan.history_days
    org.sub_valid_until = now + timedelta(days=365 if body.billing_cycle == "yearly" else 30)
    seed_default_role_permissions(db, org.id)
    notify_payment_transition(db, payment, org, "succeeded", background_tasks)

    db.commit()
    db.refresh(payment)
    return {
        "id": payment.id,
        "provider_ref": payment.provider_ref,
        "status": payment.status,
        "org_id": org.id,
        "plan_slug": plan.slug,
    }


class UpdateLeadRequest(BaseModel):
    status: str = Field(..., pattern="^(new|contacted|converted|archived)$")
    notes: str | None = None


@router.get("/leads")
def list_contact_leads(
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    rows = db.query(ContactLead).order_by(ContactLead.created_at.desc()).all()
    return [
        {
            "id": l.id,
            "name": l.name,
            "email": l.email,
            "company": l.company,
            "volume_estimate": l.volume_estimate,
            "message": l.message,
            "status": l.status,
            "notes": l.notes,
            "created_at": l.created_at.isoformat() if l.created_at else None,
        }
        for l in rows
    ]


class LeadReplyRequest(BaseModel):
    subject: str | None = Field(default=None, max_length=255)
    message: str = Field(..., min_length=2, max_length=8000)
    language: str = Field(default="fr", pattern="^(fr|en)$")
    mark_contacted: bool = True


@router.post("/leads/{lead_id}/reply")
def reply_to_contact_lead(
    lead_id: str,
    body: LeadReplyRequest,
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Answer a landing-page lead directly from the Master Admin."""
    _require_admin_role(current_user)
    lead = db.get(ContactLead, lead_id)
    if not lead:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lead introuvable.")

    message = render_email(
        db,
        "lead_reply",
        body.language,
        {"name": lead.name, "company": lead.company or "", "message": body.message},
    )
    result = send_email(
        db,
        to_email=lead.email,
        subject=(body.subject or message["subject"])[:255],
        text_body=message["text_body"],
        html_body=message["html_body"] or None,
        dev_note=f"LEAD REPLY to {lead.email} by {current_user.username}",
    )
    if body.mark_contacted:
        lead.status = "contacted"
        note = (
            f"[{datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')}] "
            f"Réponse envoyée par {current_user.username}: {body.message[:280]}"
        )
        lead.notes = f"{lead.notes}\n{note}".strip() if lead.notes else note
    db.commit()
    return {"sent": True, "status": lead.status, **result}


@router.patch("/leads/{lead_id}")
def update_contact_lead(
    lead_id: str,
    body: UpdateLeadRequest,
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _require_admin_role(current_user)
    lead = db.get(ContactLead, lead_id)
    if not lead:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lead introuvable.")
    lead.status = body.status
    if body.notes is not None:
        lead.notes = body.notes
    db.commit()
    db.refresh(lead)
    return {"id": lead.id, "status": lead.status, "notes": lead.notes}


# ---------------------------------------------------------------------------
# 6b. Configurable e-mail templates
# ---------------------------------------------------------------------------

class EmailTemplateUpdateRequest(BaseModel):
    subject: str = Field(..., min_length=1, max_length=255)
    text_body: str = Field(..., min_length=1, max_length=20000)
    html_body: str | None = Field(default=None, max_length=60000)


@router.get("/email-templates")
def list_email_templates_admin(
    language: str = Query(default="fr", pattern="^(fr|en)$"),
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    _require_admin_role(current_user)
    return get_email_template_admin(db, language)


@router.put("/email-templates/{template_key}/{language}")
def update_email_template_admin(
    template_key: str,
    language: str,
    body: EmailTemplateUpdateRequest,
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _require_admin_role(current_user)
    if template_key not in DEFAULT_TEMPLATES:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Modèle d'email introuvable.")
    if language not in ("fr", "en"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Langue non supportée.")
    upsert_email_template(
        db,
        template_key,
        language,
        subject=body.subject.strip(),
        text_body=body.text_body,
        html_body=(body.html_body or "").strip() or None,
        updated_by=current_user.id,
    )
    return {"updated": True, "template_key": template_key, "language": language}


@router.post("/email-templates/{template_key}/{language}/reset")
def reset_email_template_admin(
    template_key: str,
    language: str,
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _require_admin_role(current_user)
    if template_key not in DEFAULT_TEMPLATES:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Modèle d'email introuvable.")
    reset_email_template(db, template_key, language)
    return {"reset": True, "template_key": template_key, "language": language}


# ---------------------------------------------------------------------------
# 7. Landing Page CMS
# ---------------------------------------------------------------------------

class CmsEntryInput(BaseModel):
    section: str
    key: str
    value_fr: str | None = ""
    value_en: str | None = ""


@router.get("/cms")
def get_cms_admin(
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    rows = db.query(CmsContent).order_by(CmsContent.section.asc(), CmsContent.key.asc()).all()
    return [
        {
            "id": r.id,
            "section": r.section,
            "key": r.key,
            "value_fr": r.value_fr or "",
            "value_en": r.value_en or "",
        }
        for r in rows
    ]


@router.put("/cms")
def update_cms_admin(
    entries: list[CmsEntryInput],
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, int]:
    _require_admin_role(current_user)
    updated = 0
    for item in entries:
        row = (
            db.query(CmsContent)
            .filter(CmsContent.section == item.section, CmsContent.key == item.key)
            .first()
        )
        if row:
            row.value_fr = item.value_fr
            row.value_en = item.value_en
            row.updated_by = current_user.id
        else:
            db.add(
                CmsContent(
                    section=item.section,
                    key=item.key,
                    value_fr=item.value_fr,
                    value_en=item.value_en,
                    updated_by=current_user.id,
                )
            )
        updated += 1
    db.commit()
    return {"updated": updated}


# ---------------------------------------------------------------------------
# 8. Dynamic Platform Settings (SMTP, PayPal, PawaPay, AI, OTP, Trial, Identity)
# ---------------------------------------------------------------------------

_SETTINGS_SCHEMA: list[tuple[str, str, bool]] = [
    ("smtp", "host", False),
    ("smtp", "port", False),
    ("smtp", "user", False),
    ("smtp", "password", True),
    ("smtp", "from_email", False),
    ("smtp", "from_name", False),
    ("smtp", "use_tls", False),
    ("smtp", "console_fallback", False),
    ("payment", "paypal_enabled", False),
    ("payment", "paypal_client_id", False),
    ("payment", "paypal_secret", True),
    ("payment", "paypal_mode", False),
    ("payment", "paypal_url", False),
    ("payment", "paypal_webhook_id", False),
    ("payment", "pawapay_enabled", False),
    ("payment", "pawapay_api_url", False),
    ("payment", "pawapay_api_key", True),
    ("payment", "pawapay_webhook_secret", True),
    ("payment", "sandbox_checkout_enabled", False),
    ("payment", "fx_buffer_percent", False),
    ("one_time", "enabled", False),
    ("one_time", "default_discount_percent", False),
    ("one_time", "duration_presets", False),
    ("one_time", "badge_text_fr", False),
    ("one_time", "badge_text_en", False),
    ("ai", "provider", False),
    ("ai", "groq_api_key", True),
    ("otp", "expire_minutes", False),
    ("otp", "resend_cooldown_seconds", False),
    ("otp", "max_attempts", False),
    ("otp", "required_on_login", False),
    ("trial", "default_days", False),
    ("retention", "account_deletion_grace_days", False),
    ("retention", "session_history_days", False),
    ("retention", "audit_log_days", False),
    ("identity", "platform_name", False),
]


class SettingUpdateItem(BaseModel):
    group_name: str
    key: str
    value: str
    is_secret: bool = False


class TestEmailRequest(BaseModel):
    to_email: EmailStr
    language: str = "fr"


@router.get("/settings")
def get_platform_settings_admin(
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _require_admin_role(current_user)
    grouped: dict[str, dict[str, Any]] = {}
    for grp, k, is_sec in _SETTINGS_SCHEMA:
        val = get_setting(db, grp, k, "")
        grouped.setdefault(grp, {})[k] = {
            "value": "••••••••" if (is_sec and val) else val,
            "has_value": bool(val),
            "is_secret": is_sec,
        }
    return grouped


@router.put("/settings")
def update_platform_settings_admin(
    items: list[SettingUpdateItem],
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, int]:
    _require_admin_role(current_user)
    secret_map = {(g, k): s for g, k, s in _SETTINGS_SCHEMA}
    count = 0
    for item in items:
        is_sec = secret_map.get((item.group_name, item.key), item.is_secret)
        # Skip unchanged masked placeholder
        if is_sec and item.value in ("", "••••••••"):
            continue
        set_setting(db, item.group_name, item.key, item.value, is_secret=is_sec)
        count += 1
    return {"updated": count}


@router.post("/settings/test-email")
def send_test_email_admin(
    body: TestEmailRequest,
    current_user: User = Depends(require_dashboard_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _require_admin_role(current_user)
    platform_name = get_setting(db, "identity", "platform_name", "Open Analytics AI")
    message = render_email(
        db,
        "master_test_email",
        body.language,
        {"platform_name": platform_name},
    )
    result = send_email(
        db,
        to_email=body.to_email.strip().lower(),
        subject=message["subject"],
        text_body=message["text_body"],
        html_body=message["html_body"] or None,
        dev_note="MASTER ADMIN TEST EMAIL",
    )
    return {"success": True, **result, "console_fallback": get_bool(db, "smtp", "console_fallback", False)}
