"""Client authentication endpoints — 3-step registration with Brevo OTP verification & login.

Routes:
  POST /api/v1/client/auth/register    — Step 1+2 submit -> create pending org/owner + send 6-digit OTP
  POST /api/v1/client/auth/verify-otp  — Step 3 OTP verify -> email_verified=True + issue client JWT
  POST /api/v1/client/auth/resend-otp  — Resend 6-digit OTP (with cooldown)
  POST /api/v1/client/auth/login       — Login (handles requires_otp / onboarding resume / /app)
  GET  /api/v1/client/auth/me          — Current member profile + org + quota + onboarding status
"""

from __future__ import annotations

import hashlib
import math
import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy import func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.dependencies import require_client_member
from app.core.config import settings
from app.core.database import get_db
from app.core.security import hash_password, verify_password
from app.models import AnalysisRun, Application, Dataset, Insight
from app.models.saas_master import Plan
from app.models.saas_tenant import (
    EmailOtp,
    Organization,
    OrgInvitation,
    OrgMember,
    OrgMemberRole,
    OrgSession,
    OrgStatus,
)
from app.services.currency_country import (
    resolve_currency_for_country,
    validate_and_format_phone,
    validate_country_code,
)
from app.services.app_access import get_member_accessible_app_ids, parse_app_ids_json, set_member_app_access
from app.services.email_service import send_email, send_otp_email
from app.services.email_templates import render_email
from app.services.client_sessions import issue_client_session
from app.services.audit_service import record_org_audit
from app.services.platform_config import get_bool, get_int
from app.services.onetime_pricing import get_org_active_onetime_duration_days, normalize_billing_cycle
from app.services.quota_service import (
    DEFAULT_ROLE_PERMISSIONS,
    _sync_quota_windows,
    get_effective_limits,
    has_org_permission,
    is_org_read_only,
)
from app.services.notifications_service import create_notification, notify_master_admins, notify_org_managers

router = APIRouter(prefix="/client/auth", tags=["client-auth"])

_SPECIAL_RE = re.compile(r"[!@#$%^&*()_+\-=\[\]{};':\"\\|,.<>/?`~]")


class RegisterRequest(BaseModel):
    org_name: str = Field(..., min_length=2, max_length=200)
    org_type: str = Field(default="startup", max_length=80)
    country: str = Field(..., min_length=2, max_length=10)
    state_region: str | None = Field(default=None, max_length=120)
    city: str | None = Field(default=None, max_length=120)
    phone: str = Field(..., min_length=4, max_length=50)
    currency: str | None = Field(default=None, max_length=10)

    first_name: str = Field(..., min_length=1, max_length=100)
    last_name: str = Field(..., min_length=1, max_length=100)
    email: EmailStr
    password: str = Field(..., min_length=8, max_length=128)
    accept_terms: bool = Field(default=False)

    intended_plan: str | None = Field(default=None, max_length=50)
    intended_cycle: str = Field(default="monthly", max_length=15)
    language: str = Field(default="fr", max_length=5)

    @field_validator("password")
    @classmethod
    def check_password_strength(cls, v: str) -> str:
        if (
            len(v) < 8
            or not re.search(r"[a-z]", v)
            or not re.search(r"[A-Z]", v)
            or not re.search(r"[0-9]", v)
            or not _SPECIAL_RE.search(v)
        ):
            raise ValueError(
                "Le mot de passe doit contenir au moins 8 caractères, une minuscule, "
                "une majuscule, un chiffre et un caractère spécial."
            )
        return v


class VerifyOtpRequest(BaseModel):
    email: EmailStr
    code: str = Field(..., min_length=6, max_length=6)


class ResendOtpRequest(BaseModel):
    email: EmailStr
    language: str = Field(default="fr", max_length=5)
    purpose: str = Field(default="register_verify", max_length=32)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(..., min_length=1)
    language: str = Field(default="fr", max_length=5)


class AcceptInvitationRequest(BaseModel):
    token: str = Field(..., min_length=20, max_length=256)
    first_name: str = Field(..., min_length=1, max_length=100)
    last_name: str = Field(..., min_length=1, max_length=100)
    password: str = Field(..., min_length=8, max_length=128)
    accept_terms: bool = False

    @field_validator("password")
    @classmethod
    def check_password_strength(cls, value: str) -> str:
        if (
            len(value) < 8
            or not re.search(r"[a-z]", value)
            or not re.search(r"[A-Z]", value)
            or not re.search(r"[0-9]", value)
            or not _SPECIAL_RE.search(value)
        ):
            raise ValueError(
                "Le mot de passe doit contenir au moins 8 caractères, une minuscule, "
                "une majuscule, un chiffre et un caractère spécial."
            )
        return value


class SetupAccountRequest(BaseModel):
    token: str = Field(..., min_length=20, max_length=256)
    password: str = Field(..., min_length=8, max_length=128)
    phone: str | None = Field(default=None, max_length=50)

    @field_validator("password")
    @classmethod
    def check_password_strength(cls, value: str) -> str:
        return _validate_password_complexity(value)


def _validate_password_complexity(value: str) -> str:
    if (
        len(value) < 8
        or not re.search(r"[a-z]", value)
        or not re.search(r"[A-Z]", value)
        or not re.search(r"[0-9]", value)
        or not _SPECIAL_RE.search(value)
    ):
        raise ValueError(
            "Le mot de passe doit contenir au moins 8 caractères, une minuscule, "
            "une majuscule, un chiffre et un caractère spécial."
        )
    return value


class ForgotPasswordRequest(BaseModel):
    email: EmailStr
    language: str | None = Field(default=None, max_length=5)


class ResetPasswordRequest(BaseModel):
    email: EmailStr
    code: str = Field(..., min_length=6, max_length=6, pattern=r"^\d{6}$")
    new_password: str = Field(..., min_length=8, max_length=128)

    @field_validator("new_password")
    @classmethod
    def check_password_strength(cls, value: str) -> str:
        return _validate_password_complexity(value)


def _slugify(name: str) -> str:
    slug = re.sub(r"[^\w\s-]", "", name.lower())
    slug = re.sub(r"[\s_-]+", "-", slug).strip("-")
    return slug[:80] or "org"


def _make_unique_slug(db: Session, base_slug: str, ignore_org_id: str | None = None) -> str:
    slug = base_slug
    counter = 1
    while True:
        q = db.query(Organization).filter(Organization.slug == slug)
        if ignore_org_id:
            q = q.filter(Organization.id != ignore_org_id)
        if not q.first():
            return slug
        slug = f"{base_slug}-{counter}"
        counter += 1


def _hash_otp(email: str, code: str) -> str:
    payload = f"{settings.api_key_hash_secret}:{email.lower()}:{code}"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def hash_invitation_token(token: str) -> str:
    """Hash invitation bearer tokens before storing them in the database."""
    payload = f"{settings.api_key_hash_secret}:org-invitation:{token}"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def _resolve_client_lang(explicit: str | None, request: Request | None = None) -> str:
    raw = (explicit or (request.headers.get("accept-language") if request else None) or "fr").strip().lower()
    return "en" if raw.startswith("en") else "fr"


def _create_and_send_otp(
    db: Session,
    member: OrgMember,
    *,
    lang: str = "fr",
    purpose: str = "register_verify",
) -> tuple[int, int]:
    now = datetime.now(timezone.utc)
    expire_min = get_int(db, "otp", "expire_minutes", 10)
    cooldown_sec = get_int(db, "otp", "resend_cooldown_seconds", 60)

    db.query(EmailOtp).filter(
        EmailOtp.member_id == member.id,
        EmailOtp.consumed_at.is_(None),
        or_(EmailOtp.purpose.is_(None), EmailOtp.purpose != "password_reset"),
    ).update({"consumed_at": now}, synchronize_session=False)

    code = f"{secrets.randbelow(900000) + 100000}"
    otp = EmailOtp(
        member_id=member.id,
        email=member.email,
        code_hash=_hash_otp(member.email, code),
        purpose=purpose,
        expires_at=now + timedelta(minutes=expire_min),
    )
    db.add(otp)
    db.commit()

    send_otp_email(
        db,
        to_email=member.email,
        full_name=member.full_name,
        code=code,
        expire_minutes=expire_min,
        lang=lang,
    )
    return expire_min * 60, cooldown_sec


def serialize_client_session(db: Session, member: OrgMember, org: Organization) -> dict[str, Any]:
    _sync_quota_windows(org)
    limits = get_effective_limits(db, org)
    days_remaining: int | None = None
    if org.sub_valid_until:
        valid_until = org.sub_valid_until
        if valid_until.tzinfo is None:
            valid_until = valid_until.replace(tzinfo=timezone.utc)
        delta_seconds = (valid_until - datetime.now(timezone.utc)).total_seconds()
        days_remaining = max(0, math.ceil(delta_seconds / 86400)) if delta_seconds > 0 else 0
    role_val = member.role.value if hasattr(member.role, "value") else str(member.role)
    perms = {
        k: has_org_permission(db, org.id, role_val, k)
        for k in DEFAULT_ROLE_PERMISSIONS["owner"].keys()
    }
    allowed_set = get_member_accessible_app_ids(db, member, org)
    return {
        "member": {
            "id": member.id,
            "first_name": member.first_name,
            "last_name": member.last_name,
            "full_name": member.full_name,
            "email": member.email,
            "role": role_val,
            "permissions": perms,
            "all_apps_access": allowed_set is None,
            "allowed_app_ids": sorted(allowed_set) if allowed_set is not None else None,
            "email_verified": member.email_verified,
            "account_deletion_requested_at": member.account_deletion_requested_at.isoformat() if member.account_deletion_requested_at else None,
            "account_purge_after": member.account_purge_after.isoformat() if member.account_purge_after else None,
            "created_at": member.created_at.isoformat() if member.created_at else None,
        },
        "org": {
            "id": org.id,
            "name": org.name,
            "slug": org.slug,
            "org_type": org.org_type,
            "country": org.country,
            "state_region": org.state_region,
            "city": org.city,
            "phone": org.phone,
            "currency": org.currency,
            "plan_slug": org.plan.slug if org.plan else "free",
            "plan_name": (org.plan.name_fr or org.plan.slug) if org.plan else "Gratuit",
            "billing_cycle": org.billing_cycle,
            "intended_plan_slug": org.intended_plan_slug,
            "intended_billing_cycle": org.intended_billing_cycle,
            "status": org.status.value if hasattr(org.status, "value") else str(org.status),
            "onboarding_completed": org.onboarding_completed,
            "onboarding_step": org.onboarding_step,
            "max_requests": limits["max_requests"],
            "max_requests_per_day": limits["max_requests_per_day"],
            "max_requests_per_week": limits["max_requests_per_week"],
            "max_apps": limits["max_apps"],
            "max_members": limits["max_members"],
            "history_days": limits["history_days"],
            "extra_export_credits": limits.get("extra_export_credits", 0),
            "requests_this_month": org.requests_this_month,
            "requests_today": org.requests_today,
            "requests_this_week": org.requests_this_week,
            "is_read_only": is_org_read_only(org),
            "days_remaining": days_remaining,
            "active_one_time_duration_days": get_org_active_onetime_duration_days(db, org),
            "trial_ends_at": org.trial_ends_at.isoformat() if org.trial_ends_at else None,
            "sub_valid_until": org.sub_valid_until.isoformat() if org.sub_valid_until else None,
            "scheduled_plan_slug": org.scheduled_plan_slug,
            "scheduled_billing_cycle": org.scheduled_cycle,
            "scheduled_effective_at": org.scheduled_at.isoformat() if org.scheduled_at else None,
            "is_archived": org.is_archived,
            "deletion_requested_at": org.deletion_requested_at.isoformat() if org.deletion_requested_at else None,
            "scheduled_purge_at": org.scheduled_purge_at.isoformat() if org.scheduled_purge_at else None,
            "created_at": org.created_at.isoformat() if org.created_at else None,
        },
    }


@router.post("/register", status_code=status.HTTP_201_CREATED)
def register(body: RegisterRequest, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Create draft Organization + Owner account (unverified) and dispatch 6-digit OTP."""
    if not body.accept_terms:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Vous devez accepter les Conditions d'Utilisation et la Politique de Confidentialité.",
        )

    email = body.email.strip().lower()
    existing_member = db.query(OrgMember).filter(OrgMember.email == email).first()
    if existing_member and existing_member.email_verified:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Cet email est déjà utilisé.")

    free_plan = db.query(Plan).filter(Plan.slug == "free").first()
    if not free_plan:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Catalogue des plans indisponible. Contactez ITTIQ.",
        )

    intended_slug = None
    if body.intended_plan:
        p = db.query(Plan).filter(
            Plan.slug == body.intended_plan.strip().lower(),
            Plan.is_active == True,  # noqa: E712
            Plan.is_public == True,  # noqa: E712
            Plan.is_custom == False,  # noqa: E712
        ).first()
        if p:
            intended_slug = p.slug

    intended_cycle = normalize_billing_cycle(body.intended_cycle)

    try:
        country_code = validate_country_code(body.country)
        formatted_phone = validate_and_format_phone(body.phone, country_code)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    resolved_currency = resolve_currency_for_country(db, country_code, body.currency)
    full_name = f"{body.first_name.strip()} {body.last_name.strip()}".strip()

    if existing_member and not existing_member.email_verified:
        org = db.get(Organization, existing_member.org_id)
        if org is None:
            slug = _make_unique_slug(db, _slugify(body.org_name))
            org = Organization(
                name=body.org_name.strip(),
                slug=slug,
                org_type=body.org_type.strip(),
                country=country_code,
                state_region=(body.state_region or "").strip() or None,
                city=(body.city or "").strip() or None,
                phone=formatted_phone,
                currency=resolved_currency,
                plan_id=free_plan.id,
                billing_cycle="monthly",
                intended_plan_slug=intended_slug,
                intended_billing_cycle=intended_cycle,
                status=OrgStatus.pending_verification,
                onboarding_completed=False,
                onboarding_step=3,
                max_requests=free_plan.max_requests,
                max_requests_per_day=free_plan.max_requests_per_day,
                max_requests_per_week=free_plan.max_requests_per_week,
                max_apps=free_plan.max_apps,
                max_members=free_plan.max_members,
                history_days=free_plan.history_days,
                requests_this_month=0,
                billing_month=datetime.now(timezone.utc).strftime("%Y-%m"),
            )
            db.add(org)
            db.flush()
            existing_member.org_id = org.id
        else:
            org.name = body.org_name.strip()
            org.slug = _make_unique_slug(db, _slugify(body.org_name), ignore_org_id=org.id)
            org.org_type = body.org_type.strip()
            org.country = country_code
            org.state_region = (body.state_region or "").strip() or None
            org.city = (body.city or "").strip() or None
            org.phone = formatted_phone
            org.currency = resolved_currency
            org.intended_plan_slug = intended_slug
            org.intended_billing_cycle = intended_cycle
            org.onboarding_step = 3
        existing_member.first_name = body.first_name.strip()
        existing_member.last_name = body.last_name.strip()
        existing_member.full_name = full_name
        existing_member.password_hash = hash_password(body.password)
        db.commit()
        db.refresh(org)
        member = existing_member
    else:
        slug = _make_unique_slug(db, _slugify(body.org_name))
        org = Organization(
            name=body.org_name.strip(),
            slug=slug,
            org_type=body.org_type.strip(),
            country=country_code,
            state_region=(body.state_region or "").strip() or None,
            city=(body.city or "").strip() or None,
            phone=formatted_phone,
            currency=resolved_currency,
            plan_id=free_plan.id,
            billing_cycle="monthly",
            intended_plan_slug=intended_slug,
            intended_billing_cycle=intended_cycle,
            status=OrgStatus.pending_verification,
            onboarding_completed=False,
            onboarding_step=3,
            max_requests=free_plan.max_requests,
            max_requests_per_day=free_plan.max_requests_per_day,
            max_requests_per_week=free_plan.max_requests_per_week,
            max_apps=free_plan.max_apps,
            max_members=free_plan.max_members,
            history_days=free_plan.history_days,
            requests_this_month=0,
            billing_month=datetime.now(timezone.utc).strftime("%Y-%m"),
        )
        db.add(org)
        db.flush()

        member = OrgMember(
            org_id=org.id,
            first_name=body.first_name.strip(),
            last_name=body.last_name.strip(),
            full_name=full_name,
            email=email,
            password_hash=hash_password(body.password),
            role=OrgMemberRole.owner,
            email_verified=False,
            is_active=True,
        )
        db.add(member)
        db.commit()
        db.refresh(member)
        db.refresh(org)

    expires_in, cooldown = _create_and_send_otp(db, member, lang=body.language)
    return {
        "success": True,
        "email": member.email,
        "org_id": org.id,
        "country": org.country,
        "currency": org.currency,
        "intended_plan": org.intended_plan_slug,
        "intended_cycle": org.intended_billing_cycle,
        "otp_expires_in": expires_in,
        "resend_cooldown": cooldown,
    }


@router.post("/verify-otp")
def verify_otp(
    body: VerifyOtpRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Verify the 6-digit OTP code, unlock account, and issue a client JWT."""
    email = body.email.strip().lower()
    code = body.code.strip()
    now = datetime.now(timezone.utc)

    member = db.query(OrgMember).filter(OrgMember.email == email).first()
    if not member:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Compte introuvable.")

    otp = (
        db.query(EmailOtp)
        .filter(
            EmailOtp.member_id == member.id,
            EmailOtp.consumed_at.is_(None),
            or_(EmailOtp.purpose.is_(None), EmailOtp.purpose != "password_reset"),
        )
        .order_by(EmailOtp.created_at.desc())
        .first()
    )
    if not otp:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Aucun code actif. Veuillez en demander un nouveau.")

    expires_at = otp.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)

    if expires_at < now:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Code expiré. Veuillez renvoyer un nouveau code.")

    max_attempts = get_int(db, "otp", "max_attempts", 5)
    if otp.attempts >= max_attempts:
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Trop de tentatives erronées. Demandez un nouveau code.")

    expected_hash = _hash_otp(email, code)
    if not secrets.compare_digest(expected_hash, otp.code_hash):
        otp.attempts += 1
        db.commit()
        remaining = max(0, max_attempts - otp.attempts)
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Code invalide ({remaining} tentative(s) restante(s)).",
        )

    purpose = otp.purpose or "register_verify"
    otp.consumed_at = now
    member.email_verified = True
    member.email_verified_at = member.email_verified_at or now
    member.last_login_at = now

    org = db.get(Organization, member.org_id)
    if not org:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organisation introuvable.")

    if org.status == OrgStatus.pending_verification:
        org.status = OrgStatus.onboarding
    if not org.onboarding_completed and org.onboarding_step < 4:
        org.onboarding_step = 4

    db.commit()
    db.refresh(member)
    db.refresh(org)
    # Login OTPs (purpose="login") are a second factor on an existing account:
    # they must not trigger the "new organization verified" onboarding flow.
    if purpose != "login":
        notify_master_admins(
            db,
            title_fr="Nouvelle organisation vérifiée",
            title_en="New organization verified",
            body_fr=f"{org.name} a vérifié son adresse e-mail et peut terminer son inscription.",
            body_en=f"{org.name} verified its email address and can complete onboarding.",
            category="organization",
            action_url="tab:organizations",
            background_tasks=background_tasks,
        )
        create_notification(
            db,
            target_type="client",
            target_id=member.id,
            org_id=org.id,
            title_fr="Adresse e-mail vérifiée",
            title_en="Email address verified",
            body_fr="Votre espace est prêt. Choisissez un forfait pour terminer la configuration.",
            body_en="Your workspace is ready. Choose a plan to finish setup.",
            category="account",
            action_url="/app/onboarding",
            background_tasks=background_tasks,
        )
        db.commit()

    token, ttl = issue_client_session(db, member, org, request)
    session_data = serialize_client_session(db, member, org)
    return {
        "access_token": token,
        "token_type": "bearer",
        "expires_in": ttl,
        **session_data,
    }


@router.post("/resend-otp")
def resend_otp(body: ResendOtpRequest, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Resend a fresh 6-digit OTP after cooldown check."""
    email = body.email.strip().lower()
    member = db.query(OrgMember).filter(OrgMember.email == email).first()
    if not member:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Compte introuvable.")
    purpose = body.purpose if body.purpose in {"register_verify", "login"} else "register_verify"
    # A verified account may still need a login OTP (second factor), but a
    # verification resend makes no sense once the address is confirmed.
    if member.email_verified and purpose != "login":
        return {"success": True, "already_verified": True}

    cooldown_sec = get_int(db, "otp", "resend_cooldown_seconds", 60)
    last_otp = (
        db.query(EmailOtp)
        .filter(EmailOtp.member_id == member.id)
        .order_by(EmailOtp.created_at.desc())
        .first()
    )
    if last_otp:
        created = last_otp.created_at
        if created.tzinfo is None:
            created = created.replace(tzinfo=timezone.utc)
        elapsed = (datetime.now(timezone.utc) - created).total_seconds()
        if elapsed < cooldown_sec:
            wait_s = int(cooldown_sec - elapsed)
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"Veuillez patienter {wait_s}s avant de renvoyer un code.",
            )

    expires_in, cooldown = _create_and_send_otp(db, member, lang=body.language, purpose=purpose)
    return {
        "success": True,
        "email": member.email,
        "otp_expires_in": expires_in,
        "resend_cooldown": cooldown,
    }


@router.post("/login")
def login(
    body: LoginRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Authenticate an organization member; resumes at OTP or Onboarding if incomplete."""
    email = body.email.strip().lower()
    member = db.query(OrgMember).filter(OrgMember.email == email).first()
    if not member or not verify_password(body.password, member.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Email ou mot de passe incorrect.")
    if not member.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Compte désactivé.")
    now = datetime.now(timezone.utc)
    if member.account_purge_after:
        member_purge_after = member.account_purge_after
        if member_purge_after.tzinfo is None:
            member_purge_after = member_purge_after.replace(tzinfo=timezone.utc)
        if member_purge_after <= now:
            db.query(EmailOtp).filter(EmailOtp.member_id == member.id).delete(synchronize_session=False)
            db.query(OrgSession).filter(OrgSession.member_id == member.id).delete(synchronize_session=False)
            db.delete(member)
            db.commit()
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Le compte membre a été fermé.")

    org = db.get(Organization, member.org_id)
    if not org:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organisation introuvable.")
    if org.deletion_requested_at and org.scheduled_purge_at:
        org_purge_after = org.scheduled_purge_at
        if org_purge_after.tzinfo is None:
            org_purge_after = org_purge_after.replace(tzinfo=timezone.utc)
        if org_purge_after <= now:
            org.is_archived = True
            org.archived_at = org.archived_at or now
            db.commit()
    if org.is_archived:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Organisation archivée. Contactez ITTIQ pour une restauration.")
    if org.is_suspended or org.status == OrgStatus.suspended:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Organisation suspendue. Contactez ITTIQ.")

    if not member.email_verified:
        expires_in, cooldown = _create_and_send_otp(db, member, lang=body.language)
        return {
            "requires_otp": True,
            "email": member.email,
            "otp_expires_in": expires_in,
            "resend_cooldown": cooldown,
            "access_token": None,
        }

    # Second factor on every login when enabled (Master Settings → OTP).
    if get_bool(db, "otp", "required_on_login", True):
        expires_in, cooldown = _create_and_send_otp(
            db, member, lang=body.language, purpose="login"
        )
        return {
            "requires_otp": True,
            "email": member.email,
            "otp_expires_in": expires_in,
            "resend_cooldown": cooldown,
            "access_token": None,
        }

    member.last_login_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(org)

    token, ttl = issue_client_session(db, member, org, request)
    session_data = serialize_client_session(db, member, org)
    return {
        "requires_otp": False,
        "access_token": token,
        "token_type": "bearer",
        "expires_in": ttl,
        **session_data,
    }


@router.post("/accept-invitation")
def accept_invitation(
    body: AcceptInvitationRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Accept an email invitation and create a verified organization member."""
    if not body.accept_terms:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Vous devez accepter les Conditions d'Utilisation et la Politique de Confidentialité.",
        )

    raw_token = body.token.strip()
    hashed_token = hash_invitation_token(raw_token)
    invitation = (
        db.query(OrgInvitation)
        .filter(OrgInvitation.token.in_([hashed_token, raw_token]))
        .first()
    )
    if not invitation:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invitation invalide ou introuvable.")
    if invitation.accepted_at is not None:
        raise HTTPException(status_code=status.HTTP_410_GONE, detail="Cette invitation a déjà été utilisée.")

    now = datetime.now(timezone.utc)
    expires_at = invitation.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at <= now:
        raise HTTPException(status_code=status.HTTP_410_GONE, detail="Cette invitation a expiré.")

    org = db.get(Organization, invitation.org_id)
    if not org or org.is_suspended or org.status == OrgStatus.suspended:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Cette organisation n'est pas disponible.")
    if not org.onboarding_completed:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="L'organisation n'a pas terminé son onboarding.")

    email = invitation.email.strip().lower()
    if db.query(OrgMember).filter(OrgMember.email == email).first():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Cet e-mail possède déjà un compte.")

    limits = get_effective_limits(db, org)
    active_members = (
        db.query(func.count(OrgMember.id))
        .filter(OrgMember.org_id == org.id, OrgMember.is_active == True)  # noqa: E712
        .scalar()
        or 0
    )
    if limits["max_members"] > 0 and active_members >= limits["max_members"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="La limite de membres de l'organisation est atteinte.")

    first_name = body.first_name.strip()
    last_name = body.last_name.strip()
    if not first_name or not last_name:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Prénom et nom requis.")
    member = OrgMember(
        org_id=org.id,
        first_name=first_name,
        last_name=last_name,
        full_name=f"{first_name} {last_name}".strip(),
        email=email,
        password_hash=hash_password(body.password),
        role=invitation.role,
        email_verified=True,
        email_verified_at=now,
        is_active=True,
        last_login_at=now,
        all_apps_access=bool(getattr(invitation, "all_apps_access", True)),
    )
    # Migrate invitations created before tokens were hashed at rest.
    invitation.token = hashed_token
    invitation.accepted_at = now
    db.add(member)
    db.flush()
    if not member.all_apps_access:
        set_member_app_access(
            db,
            member,
            org,
            all_apps_access=False,
            app_ids=parse_app_ids_json(getattr(invitation, "allowed_app_ids_json", None)),
        )
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Cette invitation a déjà été utilisée.") from exc

    db.refresh(member)
    db.refresh(org)
    notify_org_managers(
        db,
        org.id,
        title_fr="Un membre a rejoint l’équipe",
        title_en="A team member joined",
        body_fr=f"{member.full_name} a accepté l’invitation et rejoint votre organisation.",
        body_en=f"{member.full_name} accepted the invitation and joined your organization.",
        category="team",
        action_url="tab:team",
        background_tasks=background_tasks,
    )
    db.commit()
    token, ttl = issue_client_session(db, member, org, request)
    return {
        "access_token": token,
        "token_type": "bearer",
        "expires_in": ttl,
        **serialize_client_session(db, member, org),
    }


@router.post("/setup-account")
def setup_account(
    body: SetupAccountRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Activate an owner account created by the Master admin (setup link)."""
    raw_token = body.token.strip()
    hashed_token = hash_invitation_token(raw_token)
    member = (
        db.query(OrgMember)
        .filter(OrgMember.setup_token_hash.isnot(None))
        .filter(OrgMember.setup_token_hash.in_([hashed_token, raw_token]))
        .first()
    )
    if not member:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Lien d'activation invalide ou introuvable.",
        )

    now = datetime.now(timezone.utc)
    expires_at = member.setup_token_expires_at
    if expires_at is None:
        raise HTTPException(
            status_code=status.HTTP_410_GONE,
            detail="Ce lien d'activation a expiré. Contactez l'administrateur.",
        )
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at <= now:
        raise HTTPException(
            status_code=status.HTTP_410_GONE,
            detail="Ce lien d'activation a expiré. Contactez l'administrateur.",
        )

    org = db.get(Organization, member.org_id)
    if not org:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organisation introuvable.")

    phone = (body.phone or "").strip()
    member.password_hash = hash_password(body.password)
    member.email_verified = True
    member.email_verified_at = member.email_verified_at or now
    member.is_active = True
    # Single-use: burn the token so the link cannot be replayed.
    member.setup_token_hash = None
    member.setup_token_expires_at = None
    if phone:
        org.phone = phone
    db.commit()
    db.refresh(member)

    token, ttl = issue_client_session(db, member, org, request)
    return {
        "access_token": token,
        "token_type": "bearer",
        "expires_in": ttl,
        **serialize_client_session(db, member, org),
    }


@router.get("/me")
def get_me(
    deps: tuple[OrgMember, Organization] = Depends(require_client_member),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member, org = deps
    return serialize_client_session(db, member, org)


class UpdateProfileRequest(BaseModel):
    first_name: str = Field(..., min_length=1, max_length=100)
    last_name: str = Field(..., min_length=1, max_length=100)
    country: str | None = Field(default=None, min_length=2, max_length=10)
    state_region: str | None = Field(default=None, max_length=120)
    city: str | None = Field(default=None, max_length=120)
    phone: str | None = Field(default=None, max_length=50)


@router.patch("/profile")
def update_profile(
    body: UpdateProfileRequest,
    request: Request,
    deps: tuple[OrgMember, Organization] = Depends(require_client_member),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Update owner/member profile and organization location/phone."""
    member, org = deps
    first = body.first_name.strip()
    last = body.last_name.strip()
    member.first_name = first
    member.last_name = last
    member.full_name = f"{first} {last}".strip()

    org_update_requested = any(
        value is not None
        for value in (body.country, body.state_region, body.city, body.phone)
    )
    role_val = member.role.value if hasattr(member.role, "value") else str(member.role)
    if org_update_requested and not has_org_permission(db, org.id, role_val, "edit_org_settings"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Permission 'edit_org_settings' requise pour modifier les coordonnées de l'organisation.",
        )

    try:
        country = validate_country_code(body.country) if body.country else org.country
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    org.country = country
    if body.country:
        org.currency = resolve_currency_for_country(db, country)
    if body.state_region is not None:
        org.state_region = body.state_region.strip() or None
    if body.city is not None:
        org.city = body.city.strip() or None
    if body.phone:
        try:
            org.phone = validate_and_format_phone(body.phone, country)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    changed_fields = ["first_name", "last_name"]
    if org_update_requested:
        changed_fields.extend(["organization_location", "organization_phone"])
    record_org_audit(
        db,
        org=org,
        actor=member,
        request=request,
        action="profile.updated",
        resource_type="profile",
        resource_id=member.id,
        summary="Profil membre ou coordonnées de l'organisation mis à jour.",
        details={"fields": changed_fields},
    )
    db.commit()
    db.refresh(member)
    db.refresh(org)
    return serialize_client_session(db, member, org)


@router.get("/overview")
def get_client_overview(
    deps: tuple[OrgMember, Organization] = Depends(require_client_member),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Return real organization-scoped overview telemetry for the Client Dashboard."""
    member, org = deps
    role_val = member.role.value if hasattr(member.role, "value") else str(member.role)
    if not has_org_permission(db, org.id, role_val, "view_dashboard"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Permission 'view_dashboard' requise pour consulter le tableau de bord.",
        )
    limits = get_effective_limits(db, org)
    allowed_ids = get_member_accessible_app_ids(db, member, org)

    apps_q = db.query(func.count(Application.id)).filter(Application.organization_id == org.id)
    if allowed_ids is not None:
        apps_q = apps_q.filter(Application.id.in_(allowed_ids)) if allowed_ids else apps_q.filter(False)
    apps_count = apps_q.scalar() or 0

    ds_q = (
        db.query(func.count(Dataset.id))
        .join(Application, Dataset.application_id == Application.id)
        .filter(Application.organization_id == org.id)
    )
    if allowed_ids is not None:
        ds_q = ds_q.filter(Application.id.in_(allowed_ids)) if allowed_ids else ds_q.filter(False)
    datasets_count = ds_q.scalar() or 0

    runs_q = db.query(AnalysisRun).filter(AnalysisRun.organization_id == org.id)
    if allowed_ids is not None:
        runs_q = runs_q.filter(AnalysisRun.application_id.in_(allowed_ids)) if allowed_ids else runs_q.filter(False)
    runs_count = runs_q.count()

    ins_q = (
        db.query(func.count(Insight.id))
        .join(AnalysisRun, Insight.analysis_run_id == AnalysisRun.id)
        .filter(AnalysisRun.organization_id == org.id)
    )
    if allowed_ids is not None:
        ins_q = ins_q.filter(AnalysisRun.application_id.in_(allowed_ids)) if allowed_ids else ins_q.filter(False)
    insights_count = ins_q.scalar() or 0
    members_count = (
        db.query(func.count(OrgMember.id))
        .filter(OrgMember.org_id == org.id, OrgMember.is_active == True)  # noqa: E712
        .scalar()
        or 1
    )

    now = datetime.now(timezone.utc)
    cutoff_30 = now - timedelta(days=29)
    runs_30_q = db.query(AnalysisRun).filter(
        AnalysisRun.organization_id == org.id,
        AnalysisRun.created_at >= cutoff_30,
    )
    if allowed_ids is not None:
        runs_30_q = runs_30_q.filter(AnalysisRun.application_id.in_(allowed_ids)) if allowed_ids else runs_30_q.filter(False)
    runs_30 = runs_30_q.order_by(AnalysisRun.created_at.asc()).all()

    day_buckets: dict[str, dict[str, int]] = {}
    for offset in range(29, -1, -1):
        d = (now - timedelta(days=offset)).date().isoformat()
        day_buckets[d] = {"runs": 0, "insights": 0}

    type_counts: dict[str, int] = {}
    for run in runs_30:
        r_date = run.created_at
        if r_date.tzinfo is None:
            r_date = r_date.replace(tzinfo=timezone.utc)
        d_key = r_date.date().isoformat()
        if d_key in day_buckets:
            day_buckets[d_key]["runs"] += 1
            day_buckets[d_key]["insights"] += len(run.insights)
        for t_raw in (run.analysis_types or "").split(","):
            t_clean = t_raw.strip().lower()
            if t_clean:
                type_counts[t_clean] = type_counts.get(t_clean, 0) + 1

    activity_series = [
        {
            "date": date_str,
            "label": date_str[5:],  # MM-DD
            "runs": counts["runs"],
            "insights": counts["insights"],
        }
        for date_str, counts in day_buckets.items()
    ]

    recent_q = db.query(AnalysisRun).filter(AnalysisRun.organization_id == org.id)
    if allowed_ids is not None:
        recent_q = recent_q.filter(AnalysisRun.application_id.in_(allowed_ids)) if allowed_ids else recent_q.filter(False)
    recent = recent_q.order_by(AnalysisRun.created_at.desc()).limit(5).all()
    recent_runs = [
        {
            "id": r.id,
            "dataset_name": r.dataset.name if r.dataset else "quick-test",
            "analysis_types": [t.strip() for t in (r.analysis_types or "").split(",") if t.strip()],
            "row_count": r.row_count or 0,
            "status": r.status.value if hasattr(r.status, "value") else str(r.status),
            "insights_count": len(r.insights),
            "created_at": r.created_at.isoformat() if r.created_at else None,
        }
        for r in recent
    ]

    return {
        "stats": {
            "requests_this_month": org.requests_this_month,
            "max_requests": limits["max_requests"],
            "apps_count": apps_count,
            "max_apps": limits["max_apps"],
            "datasets_count": datasets_count,
            "runs_count": runs_count,
            "insights_count": insights_count,
            "members_count": members_count,
            "max_members": limits["max_members"],
        },
        "engine": {
            "status": "operational",
            "ai_provider": settings.ai_provider,
            "version": "1.0.0",
        },
        "checklist": {
            "email_verified": bool(member.email_verified),
            "onboarding_completed": bool(org.onboarding_completed),
            "has_first_run": runs_count > 0 or org.requests_this_month > 0,
            "has_connected_app": apps_count > 0,
            "password_configured": True,
        },
        "activity_series": activity_series,
        "analysis_type_breakdown": [
            {"type": k, "count": v}
            for k, v in sorted(type_counts.items(), key=lambda x: -x[1])
        ],
        "recent_runs": recent_runs,
    }


@router.post("/forgot-password")
def forgot_password(
    body: ForgotPasswordRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Send a 6-digit password reset OTP to a client member (always neutral response)."""
    expire_min = get_int(db, "otp", "expire_minutes", 10)
    cooldown_sec = get_int(db, "otp", "resend_cooldown_seconds", 60)
    email = body.email.strip().lower()
    email_lang = _resolve_client_lang(body.language, request)

    member = db.query(OrgMember).filter(func.lower(OrgMember.email) == email).first()
    if not member or not member.is_active:
        return {
            "success": True,
            "otp_expires_in": expire_min * 60,
            "resend_cooldown": cooldown_sec,
        }

    org = db.get(Organization, member.org_id)
    if not org or org.is_archived or org.is_suspended or org.status == OrgStatus.suspended:
        return {
            "success": True,
            "otp_expires_in": expire_min * 60,
            "resend_cooldown": cooldown_sec,
        }

    now = datetime.now(timezone.utc)
    latest = (
        db.query(EmailOtp)
        .filter(EmailOtp.member_id == member.id, EmailOtp.purpose == "password_reset")
        .order_by(EmailOtp.created_at.desc())
        .first()
    )
    if latest:
        created = latest.created_at
        if created.tzinfo is None:
            created = created.replace(tzinfo=timezone.utc)
        if (now - created).total_seconds() < cooldown_sec:
            return {
                "success": True,
                "otp_expires_in": expire_min * 60,
                "resend_cooldown": cooldown_sec,
            }

    db.query(EmailOtp).filter(
        EmailOtp.member_id == member.id,
        EmailOtp.purpose == "password_reset",
        EmailOtp.consumed_at.is_(None),
    ).update({"consumed_at": now}, synchronize_session=False)

    code = f"{secrets.randbelow(900000) + 100000:06d}"
    db.add(
        EmailOtp(
            member_id=member.id,
            email=member.email,
            code_hash=_hash_otp(member.email, code),
            purpose="password_reset",
            expires_at=now + timedelta(minutes=expire_min),
        )
    )
    db.commit()

    subject = (
        f"{code} — Reset your Open Analytics AI password"
        if email_lang == "en"
        else f"{code} — Réinitialisation de votre mot de passe Open Analytics AI"
    )
    text_body = (
        f"Hello {member.full_name},\n\nYour password reset code is: {code}\n"
        f"It expires in {expire_min} minutes.\n"
        if email_lang == "en"
        else f"Bonjour {member.full_name},\n\nVotre code de réinitialisation est : {code}\n"
        f"Il expire dans {expire_min} minutes.\n"
    )
    html_body = None
    try:
        rendered = render_email(
            db,
            "password_reset_otp",
            email_lang,
            {
                "full_name": member.full_name or member.email,
                "code": code,
                "expire_minutes": expire_min,
            },
        )
        subject = rendered["subject"]
        text_body = rendered["text_body"]
        html_body = rendered["html_body"] or None
    except Exception:  # pragma: no cover - template fallback must never block reset
        pass

    send_email(
        db,
        to_email=member.email,
        subject=subject,
        text_body=text_body,
        html_body=html_body,
        dev_note=f"CLIENT RESET OTP CODE for {member.email}: {code} (expires in {expire_min} min)",
    )
    return {
        "success": True,
        "otp_expires_in": expire_min * 60,
        "resend_cooldown": cooldown_sec,
    }


@router.post("/reset-password")
def reset_password(
    body: ResetPasswordRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Verify a 6-digit password reset OTP, update password, and revoke active sessions."""
    email = body.email.strip().lower()
    code = body.code.strip()
    now = datetime.now(timezone.utc)

    member = db.query(OrgMember).filter(func.lower(OrgMember.email) == email).first()
    if not member or not member.is_active:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Code invalide ou expiré.",
        )

    org = db.get(Organization, member.org_id)
    if not org or org.is_archived or org.is_suspended or org.status == OrgStatus.suspended:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Code invalide ou expiré.",
        )

    otp = (
        db.query(EmailOtp)
        .filter(
            EmailOtp.member_id == member.id,
            EmailOtp.purpose == "password_reset",
            EmailOtp.consumed_at.is_(None),
        )
        .order_by(EmailOtp.created_at.desc())
        .first()
    )
    if not otp:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Code invalide ou expiré.",
        )

    expires_at = otp.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at <= now:
        otp.consumed_at = now
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Code expiré. Demandez-en un nouveau.",
        )

    max_attempts = get_int(db, "otp", "max_attempts", 5)
    if otp.attempts >= max_attempts:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Trop de tentatives. Demandez un nouveau code.",
        )

    expected_hash = _hash_otp(member.email, code)
    if not secrets.compare_digest(expected_hash, otp.code_hash):
        otp.attempts += 1
        db.commit()
        if otp.attempts >= max_attempts:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Trop de tentatives. Demandez un nouveau code.",
            )
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Code invalide.",
        )

    member.password_hash = hash_password(body.new_password)
    member.email_verified = True
    member.email_verified_at = member.email_verified_at or now
    otp.consumed_at = now

    db.query(EmailOtp).filter(
        EmailOtp.member_id == member.id,
        EmailOtp.purpose == "password_reset",
        EmailOtp.consumed_at.is_(None),
    ).update({"consumed_at": now}, synchronize_session=False)

    # Revoke active sessions on password reset so compromised tokens expire immediately.
    db.query(OrgSession).filter(
        OrgSession.member_id == member.id,
        OrgSession.revoked_at.is_(None),
    ).update({"revoked_at": now}, synchronize_session=False)

    record_org_audit(
        db,
        org=org,
        actor=member,
        request=request,
        action="auth.password_reset",
        resource_type="member",
        resource_id=member.id,
        summary=f"Password reset via OTP for {member.email}",
        details={"via": "otp"},
    )
    db.commit()
    return {"success": True}
