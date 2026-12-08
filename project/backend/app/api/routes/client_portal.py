"""Isolated Client Organization Portal endpoints (Lot 4).

Routes under `/api/v1/client/portal/*`, strictly scoped to the caller's
`org_id` and guarded by `require_active_client` + per-org RBAC permissions.
"""

from __future__ import annotations

import json
import re
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from typing import Any
from urllib.parse import quote

import pycountry
from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Query, Request, status
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.dependencies import require_active_client, require_writable_client
from app.api.routes.client_auth import hash_invitation_token, serialize_client_session
from app.api.routes.public import serialize_plan
from app.core.config import settings
from app.core.database import get_db
from app.core.security import decode_client_token, generate_api_key, hash_api_key, verify_password
from app.core.urls import resolve_frontend_base_url, resolve_redirect_url
from app.models import AnalysisRun, Application, ApplicationStatus, Dataset
from app.models.saas_master import AddonCatalog, Plan
from app.models.saas_tenant import (
    Organization,
    OrgAuditLog,
    OrgAddon,
    OrgInvitation,
    OrgMember,
    OrgMemberAppAccess,
    OrgMemberRole,
    OrgRolePermission,
    OrgSession,
    OrgStatus,
    Payment,
)
from app.services.currency_country import convert_usd_amount, get_enabled_payment_methods
from app.services.email_service import send_email
from app.services.email_templates import render_email
from app.services.payments_service import (
    capture_paypal_order,
    initiate_pawapay_payment,
    initiate_paypal_order,
    verify_pawapay_deposit,
)
from app.services.payment_entitlements import activate_paid_addon
from app.services.notifications_service import notify_payment_transition
from app.services.platform_config import get_bool, get_int
from app.services.onetime_pricing import (
    apply_onetime_entitlement_to_org,
    compute_onetime_quote_for_org,
    get_onetime_settings,
    normalize_billing_cycle,
)
from app.services.client_sessions import session_to_dict
from app.services.audit_service import record_org_audit
from app.services.app_access import (
    get_member_accessible_app_ids,
    grant_member_app_access,
    member_can_access_app,
    parse_app_ids_json,
    set_member_app_access,
    validate_org_app_ids,
)
from app.services.export.export_quota import get_run_export_state
from app.services.integration_guide_service import (
    build_application_integration_guide,
    resolve_api_base_url,
)
from app.services.quota_service import (
    DEFAULT_ROLE_PERMISSIONS,
    get_effective_limits,
    has_org_permission,
    is_org_read_only,
    seed_default_role_permissions,
)

router = APIRouter(prefix="/client/portal", tags=["client-portal"])


def _require_perm(db: Session, member: OrgMember, org: Organization, perm_key: str) -> None:
    role_val = member.role.value if hasattr(member.role, "value") else str(member.role)
    if not has_org_permission(db, org.id, role_val, perm_key):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Permission '{perm_key}' requise pour cette action.",
        )


def _slugify(value: str) -> str:
    slug = re.sub(r"[^\w\s-]", "", value.lower())
    slug = re.sub(r"[\s_-]+", "-", slug).strip("-")
    return slug[:60] or "app"


def _country_alpha3(alpha2: str) -> str:
    c = pycountry.countries.get(alpha_2=(alpha2 or "BJ").upper())
    return c.alpha_3 if c else "BEN"


def _payment_amount_matches(actual: Any, expected: Any) -> bool:
    try:
        return Decimal(str(actual)) == Decimal(str(expected))
    except (InvalidOperation, TypeError, ValueError):
        return False


# ---------------------------------------------------------------------------
# 1. Applications & Isolated API Keys
# ---------------------------------------------------------------------------

class CreateAppRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    description: str | None = Field(default=None, max_length=500)


@router.get("/apps")
def list_org_apps(
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member, org = deps
    _require_perm(db, member, org, "view_api_keys")
    limits = get_effective_limits(db, org)
    allowed_ids = get_member_accessible_app_ids(db, member, org)
    apps_q = db.query(Application).filter(Application.organization_id == org.id)
    if allowed_ids is not None:
        apps_q = apps_q.filter(Application.id.in_(allowed_ids)) if allowed_ids else apps_q.filter(False)
    apps = apps_q.order_by(Application.created_at.desc()).all()
    items = []
    for a in apps:
        ds_count = db.query(func.count(Dataset.id)).filter(Dataset.application_id == a.id).scalar() or 0
        runs_count = db.query(func.count(AnalysisRun.id)).filter(AnalysisRun.application_id == a.id).scalar() or 0
        items.append(
            {
                "id": a.id,
                "name": a.name,
                "slug": a.slug,
                "description": a.description,
                "status": a.status.value if hasattr(a.status, "value") else str(a.status),
                "has_key": bool(a.api_key_hash),
                "datasets_count": ds_count,
                "runs_count": runs_count,
                "created_at": a.created_at.isoformat() if a.created_at else None,
            }
        )
    return {
        "apps": items,
        "count": len(items),
        "max_apps": limits["max_apps"],
        "scoped": allowed_ids is not None,
    }


@router.post("/apps", status_code=status.HTTP_201_CREATED)
def create_org_app(
    body: CreateAppRequest,
    request: Request,
    deps: tuple[OrgMember, Organization] = Depends(require_writable_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member, org = deps
    _require_perm(db, member, org, "create_apps")
    limits = get_effective_limits(db, org)
    current_count = (
        db.query(func.count(Application.id))
        .filter(Application.organization_id == org.id)
        .scalar()
        or 0
    )
    if limits["max_apps"] > 0 and current_count >= limits["max_apps"]:
        is_english = request.headers.get("accept-language", "fr").lower().startswith("en")
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                f"Application limit reached ({current_count}/{limits['max_apps']}). Upgrade your plan or add an app pack."
                if is_english
                else f"Limite d’applications atteinte ({current_count}/{limits['max_apps']}). Passez au forfait supérieur ou ajoutez un pack d’applications."
            ),
        )

    base_slug = f"{org.slug[:24]}-{_slugify(body.name)}"
    slug = base_slug
    idx = 1
    while db.query(Application).filter(Application.slug == slug).first():
        slug = f"{base_slug}-{idx}"
        idx += 1

    name_clean = body.name.strip()
    if db.query(Application).filter(Application.name == name_clean).first():
        name_clean = f"{name_clean} ({org.slug[:12]})"

    raw_key = generate_api_key()
    app = Application(
        name=name_clean,
        slug=slug,
        description=(body.description or "").strip() or None,
        api_key_hash=hash_api_key(raw_key),
        organization_id=org.id,
    )
    db.add(app)
    db.flush()
    grant_member_app_access(db, member, org, app.id)
    record_org_audit(
        db, org=org, actor=member, request=request,
        action="app.created", resource_type="application", resource_id=app.id,
        summary=f"Application « {app.name} » créée.",
        details={"slug": app.slug},
    )
    db.commit()
    db.refresh(app)
    lang = "en" if request.headers.get("accept-language", "fr").lower().startswith("en") else "fr"
    role_val = member.role.value if hasattr(member.role, "value") else str(member.role)
    guide = build_application_integration_guide(
        org,
        [app],
        api_base_url=resolve_api_base_url(request),
        language=lang,
        role=role_val,
        raw_api_key=raw_key,
    )
    return {
        "id": app.id,
        "name": app.name,
        "slug": app.slug,
        "description": app.description,
        "api_key": raw_key,  # Returned ONCE at creation
        "integration_guide": guide,
        "created_at": app.created_at.isoformat() if app.created_at else None,
    }


@router.post("/apps/{app_id}/rotate-key")
def rotate_org_app_key(
    app_id: str,
    request: Request,
    deps: tuple[OrgMember, Organization] = Depends(require_writable_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member, org = deps
    _require_perm(db, member, org, "regenerate_api_keys")
    app = (
        db.query(Application)
        .filter(Application.id == app_id, Application.organization_id == org.id)
        .first()
    )
    if not app:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application introuvable.")
    if not member_can_access_app(db, member, org, app.id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Vous n'avez pas accès à cette application.")
    raw_key = generate_api_key()
    app.api_key_hash = hash_api_key(raw_key)
    record_org_audit(
        db, org=org, actor=member, request=request,
        action="app.key_rotated", resource_type="application", resource_id=app.id,
        summary=f"Clé API régénérée pour « {app.name} ».",
    )
    db.commit()
    lang = "en" if request.headers.get("accept-language", "fr").lower().startswith("en") else "fr"
    role_val = member.role.value if hasattr(member.role, "value") else str(member.role)
    guide = build_application_integration_guide(
        org,
        [app],
        api_base_url=resolve_api_base_url(request),
        language=lang,
        role=role_val,
        raw_api_key=raw_key,
    )
    return {"id": app.id, "slug": app.slug, "api_key": raw_key, "integration_guide": guide}


@router.get("/apps/{app_id}/integration-guide")
def get_org_app_integration_guide(
    app_id: str,
    request: Request,
    language: str | None = Query(default=None, max_length=5),
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member, org = deps
    _require_perm(db, member, org, "view_dashboard")
    app = (
        db.query(Application)
        .filter(Application.id == app_id, Application.organization_id == org.id)
        .first()
    )
    if not app:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application introuvable.")
    if not member_can_access_app(db, member, org, app.id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Vous n'avez pas accès à cette application.")
    raw_lang = (language or request.headers.get("accept-language") or "fr").strip().lower()
    lang = "en" if raw_lang.startswith("en") else "fr"
    role_val = member.role.value if hasattr(member.role, "value") else str(member.role)
    return build_application_integration_guide(
        org,
        [app],
        api_base_url=resolve_api_base_url(request),
        language=lang,
        role=role_val,
    )


@router.delete("/apps/{app_id}")
def delete_org_app(
    app_id: str,
    request: Request,
    deps: tuple[OrgMember, Organization] = Depends(require_writable_client),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    member, org = deps
    _require_perm(db, member, org, "create_apps")
    app = (
        db.query(Application)
        .filter(Application.id == app_id, Application.organization_id == org.id)
        .first()
    )
    if not app:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application introuvable.")
    if not member_can_access_app(db, member, org, app.id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Vous n'avez pas accès à cette application.")
    if app.status == ApplicationStatus.archived:
        return {"deleted": False, "archived": True}
    app.status = ApplicationStatus.archived
    record_org_audit(
        db, org=org, actor=member, request=request,
        action="app.archived", resource_type="application", resource_id=app.id,
        summary=f"Application « {app.name} » archivée.",
    )
    db.commit()
    return {"deleted": False, "archived": True}


@router.post("/apps/{app_id}/restore")
def restore_org_app(
    app_id: str,
    request: Request,
    deps: tuple[OrgMember, Organization] = Depends(require_writable_client),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    member, org = deps
    _require_perm(db, member, org, "create_apps")
    app = (
        db.query(Application)
        .filter(Application.id == app_id, Application.organization_id == org.id)
        .first()
    )
    if not app:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application introuvable.")
    if not member_can_access_app(db, member, org, app.id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Vous n'avez pas accès à cette application.")
    if app.status != ApplicationStatus.archived:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Cette application n’est pas archivée.")
    app.status = ApplicationStatus.active
    record_org_audit(
        db, org=org, actor=member, request=request,
        action="app.restored", resource_type="application", resource_id=app.id,
        summary=f"Application « {app.name} » restaurée.",
    )
    db.commit()
    return {"restored": True}


# ---------------------------------------------------------------------------
# 2. Organization History
# ---------------------------------------------------------------------------

@router.get("/history")
def list_org_history(
    limit: int = Query(50, ge=1, le=200),
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member, org = deps
    _require_perm(db, member, org, "view_history")
    limits = get_effective_limits(db, org)
    allowed_ids = get_member_accessible_app_ids(db, member, org)

    q = db.query(AnalysisRun).filter(AnalysisRun.organization_id == org.id)
    if allowed_ids is not None:
        q = q.filter(AnalysisRun.application_id.in_(allowed_ids)) if allowed_ids else q.filter(False)
    if limits["history_days"] > 0:
        cutoff = datetime.now(timezone.utc) - timedelta(days=limits["history_days"])
        q = q.filter(AnalysisRun.created_at >= cutoff)

    runs = q.order_by(AnalysisRun.created_at.desc()).limit(limit).all()
    return {
        "history_days": limits["history_days"],
        "runs": [
            {
                "id": r.id,
                "application_name": r.application.name if r.application else "Quick Test",
                "dataset_name": r.dataset.name if r.dataset else "quick-test",
                "analysis_types": [t.strip() for t in (r.analysis_types or "").split(",") if t.strip()],
                "row_count": r.row_count or 0,
                "status": r.status.value if hasattr(r.status, "value") else str(r.status),
                "operator": r.operator_username,
                "insights_count": len(r.insights),
                "has_ai": bool(r.ai_interpretation),
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in runs
        ],
    }


@router.get("/history/{run_id}")
def get_org_history_detail(
    run_id: str,
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member, org = deps
    _require_perm(db, member, org, "view_history")
    run = (
        db.query(AnalysisRun)
        .filter(AnalysisRun.id == run_id, AnalysisRun.organization_id == org.id)
        .first()
    )
    if not run:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Analyse introuvable.")
    if not member_can_access_app(db, member, org, run.application_id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Vous n'avez pas accès à cette application.")
    return {
        "id": run.id,
        "dataset_name": run.dataset.name if run.dataset else "quick-test",
        "analysis_types": [t.strip() for t in (run.analysis_types or "").split(",") if t.strip()],
        "row_count": run.row_count or 0,
        "status": run.status.value if hasattr(run.status, "value") else str(run.status),
        "results": json.loads(run.result) if run.result else None,
        "ai_interpretation": run.ai_interpretation,
        "export_state": get_run_export_state(db, org.id, run),
        "insights": [
            {
                "id": i.id,
                "type": i.type.value if hasattr(i.type, "value") else str(i.type),
                "severity": i.severity.value if hasattr(i.severity, "value") else str(i.severity),
                "title": i.title,
                "description": i.description,
                "metric": i.metric,
                "value": i.value,
                "confidence": i.confidence,
            }
            for i in run.insights
        ],
        "created_at": run.created_at.isoformat() if run.created_at else None,
    }


@router.get("/audit-logs")
def list_org_audit_logs(
    limit: int = Query(default=100, ge=1, le=200),
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member, org = deps
    _require_perm(db, member, org, "view_audit_logs")
    now = datetime.now(timezone.utc)
    retention_days = max(1, get_int(db, "retention", "audit_log_days", 365))
    db.query(OrgAuditLog).filter(
        OrgAuditLog.org_id == org.id,
        OrgAuditLog.created_at < now - timedelta(days=retention_days),
    ).delete(synchronize_session=False)
    db.commit()
    rows = (
        db.query(OrgAuditLog)
        .filter(OrgAuditLog.org_id == org.id)
        .order_by(OrgAuditLog.created_at.desc())
        .limit(limit)
        .all()
    )
    return {
        "events": [
            {
                "id": item.id,
                "actor_name": item.actor_name,
                "actor_email": item.actor_email,
                "action": item.action,
                "resource_type": item.resource_type,
                "resource_id": item.resource_id,
                "summary": item.summary,
                "details": json.loads(item.details_json) if item.details_json else {},
                "ip_address": item.ip_address,
                "created_at": item.created_at.isoformat() if item.created_at else None,
            }
            for item in rows
        ]
    }


# ---------------------------------------------------------------------------
# 3. Team Members & Invitations
# ---------------------------------------------------------------------------

class InviteMemberRequest(BaseModel):
    email: EmailStr
    role: str = Field(default="developer", pattern="^(admin|developer|viewer)$")
    language: str = Field(default="fr", max_length=5)
    all_apps_access: bool = True
    app_ids: list[str] = Field(default_factory=list)
    send_integration_guide: bool = False


class UpdateMemberRequest(BaseModel):
    role: str | None = Field(default=None, pattern="^(admin|developer|viewer)$")
    is_active: bool | None = None
    all_apps_access: bool | None = None
    app_ids: list[str] | None = None


class SendIntegrationGuideRequest(BaseModel):
    language: str = Field(default="fr", max_length=5)


def _send_member_integration_guide_email(
    db: Session,
    *,
    org: Organization,
    request: Request,
    to_email: str,
    recipient_name: str,
    role: str,
    all_apps_access: bool,
    app_ids: list[str],
    language: str,
) -> dict[str, Any]:
    lang = "en" if (language or "fr").strip().lower().startswith("en") else "fr"
    apps_q = db.query(Application).filter(
        Application.organization_id == org.id,
        Application.status != ApplicationStatus.archived,
    )
    if not all_apps_access:
        apps_q = apps_q.filter(Application.id.in_(app_ids)) if app_ids else apps_q.filter(False)
    apps = apps_q.order_by(Application.created_at.asc()).all()
    guide = build_application_integration_guide(
        org,
        apps,
        api_base_url=resolve_api_base_url(request),
        language=lang,
        role=role,
    )
    rendered = render_email(
        db,
        "app_integration_guide",
        lang,
        {
            "recipient_name": recipient_name or to_email,
            "organization": org.name,
            "role": role,
            "apps_summary": guide["apps_summary"],
            "api_base_url": guide["api_base_url"],
            "guide_html": guide["guide_html"],
            "guide_text": guide["guide_text"],
        },
    )
    send_email(
        db,
        to_email=to_email,
        subject=rendered["subject"],
        text_body=rendered["text_body"],
        html_body=rendered["html_body"] or None,
        dev_note=f"INTEGRATION GUIDE ({org.name} / {role}) for {to_email}: {guide['apps_summary']}",
    )
    return guide


@router.get("/team")
def get_org_team(
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member, org = deps
    _require_perm(db, member, org, "view_dashboard")
    limits = get_effective_limits(db, org)
    members = (
        db.query(OrgMember)
        .filter(OrgMember.org_id == org.id)
        .order_by(OrgMember.created_at.asc())
        .all()
    )
    access_rows = (
        db.query(OrgMemberAppAccess)
        .filter(OrgMemberAppAccess.org_id == org.id)
        .all()
    )
    access_by_member: dict[str, list[str]] = {}
    for row in access_rows:
        access_by_member.setdefault(row.member_id, []).append(row.application_id)

    caller_allowed = get_member_accessible_app_ids(db, member, org)
    org_apps_q = db.query(Application).filter(
        Application.organization_id == org.id,
        Application.status != ApplicationStatus.archived,
    )
    if caller_allowed is not None:
        org_apps_q = org_apps_q.filter(Application.id.in_(caller_allowed)) if caller_allowed else org_apps_q.filter(False)
    org_apps = org_apps_q.order_by(Application.name.asc()).all()

    now = datetime.now(timezone.utc)
    invitations = (
        db.query(OrgInvitation)
        .filter(
            OrgInvitation.org_id == org.id,
            OrgInvitation.accepted_at.is_(None),
            OrgInvitation.expires_at > now,
        )
        .order_by(OrgInvitation.created_at.desc())
        .all()
    )
    return {
        "members": [
            {
                "id": m.id,
                "full_name": m.full_name,
                "email": m.email,
                "role": m.role.value if hasattr(m.role, "value") else str(m.role),
                "email_verified": m.email_verified,
                "is_active": m.is_active,
                "all_apps_access": (
                    True
                    if (m.role == OrgMemberRole.owner or getattr(m, "all_apps_access", True))
                    else False
                ),
                "app_ids": (
                    []
                    if (m.role == OrgMemberRole.owner or getattr(m, "all_apps_access", True))
                    else access_by_member.get(m.id, [])
                ),
                "last_login_at": m.last_login_at.isoformat() if m.last_login_at else None,
            }
            for m in members
        ],
        "invitations": [
            {
                "id": inv.id,
                "email": inv.email,
                "role": inv.role.value if hasattr(inv.role, "value") else str(inv.role),
                "all_apps_access": bool(getattr(inv, "all_apps_access", True)),
                "app_ids": (
                    []
                    if getattr(inv, "all_apps_access", True)
                    else parse_app_ids_json(getattr(inv, "allowed_app_ids_json", None))
                ),
                "expires_at": inv.expires_at.isoformat() if inv.expires_at else None,
            }
            for inv in invitations
        ],
        "apps": [
            {
                "id": a.id,
                "name": a.name,
                "slug": a.slug,
                "status": a.status.value if hasattr(a.status, "value") else str(a.status),
            }
            for a in org_apps
        ],
        "max_members": limits["max_members"],
        "active_count": sum(1 for m in members if m.is_active),
    }


@router.post("/team/invite", status_code=status.HTTP_201_CREATED)
def invite_team_member(
    body: InviteMemberRequest,
    request: Request,
    deps: tuple[OrgMember, Organization] = Depends(require_writable_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member, org = deps
    _require_perm(db, member, org, "invite_members")
    limits = get_effective_limits(db, org)

    current_active = (
        db.query(func.count(OrgMember.id))
        .filter(OrgMember.org_id == org.id, OrgMember.is_active == True)  # noqa: E712
        .scalar()
        or 0
    )
    now = datetime.now(timezone.utc)
    pending_invites = (
        db.query(func.count(OrgInvitation.id))
        .filter(
            OrgInvitation.org_id == org.id,
            OrgInvitation.accepted_at.is_(None),
            OrgInvitation.expires_at > now,
        )
        .scalar()
        or 0
    )
    if limits["max_members"] > 0 and (current_active + pending_invites) >= limits["max_members"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Limite de membres atteinte ({current_active}/{limits['max_members']}).",
        )

    email = body.email.strip().lower()
    if db.query(OrgMember).filter(OrgMember.email == email).first():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Cet utilisateur possède déjà un compte.")
    existing_invitation = (
        db.query(OrgInvitation)
        .filter(
            OrgInvitation.org_id == org.id,
            OrgInvitation.email == email,
            OrgInvitation.accepted_at.is_(None),
            OrgInvitation.expires_at > now,
        )
        .first()
    )
    if existing_invitation:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Une invitation valide existe déjà pour cet e-mail.")

    caller_allowed = get_member_accessible_app_ids(db, member, org)
    scoped_all = bool(body.all_apps_access)
    if caller_allowed is not None and scoped_all:
        # Scoped inviters cannot grant broader access than they hold.
        scoped_all = False
        assigned_app_ids = sorted(caller_allowed)
    elif not scoped_all:
        assigned_app_ids = validate_org_app_ids(db, org, body.app_ids)
        if caller_allowed is not None and not all(aid in caller_allowed for aid in assigned_app_ids):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Vous ne pouvez assigner que vos propres applications autorisées.",
            )
    else:
        assigned_app_ids = []

    token = secrets.token_urlsafe(24)
    inv = OrgInvitation(
        org_id=org.id,
        email=email,
        role=OrgMemberRole(body.role),
        token=hash_invitation_token(token),
        invited_by=member.id,
        all_apps_access=scoped_all,
        allowed_app_ids_json=json.dumps(assigned_app_ids) if not scoped_all else None,
        expires_at=datetime.now(timezone.utc) + timedelta(days=7),
    )
    db.add(inv)
    db.flush()
    record_org_audit(
        db, org=org, actor=member, request=request,
        action="team.invitation_sent", resource_type="invitation", resource_id=inv.id,
        summary=f"Invitation envoyée à {email} avec le rôle {body.role}.",
        details={
            "role": body.role,
            "email": email,
            "all_apps_access": scoped_all,
            "app_ids": assigned_app_ids,
            "send_integration_guide": bool(body.send_integration_guide),
        },
    )
    db.commit()
    db.refresh(inv)

    language = "en" if body.language.lower().startswith("en") else "fr"
    frontend_base = resolve_frontend_base_url(request, db=db)
    invite_url = (
        f"{frontend_base}/app/accept-invitation"
        f"?token={quote(token, safe='')}"
    )
    invitation = render_email(
        db,
        "team_invitation",
        language,
        {
            "inviter": member.full_name,
            "organization": org.name,
            "role": body.role,
            "invite_url": invite_url,
        },
    )
    send_email(
        db,
        to_email=email,
        subject=invitation["subject"],
        text_body=invitation["text_body"],
        html_body=invitation["html_body"] or None,
        dev_note=f"INVITATION URL ({org.name} / {body.role}): {invite_url}",
    )
    guide_sent = False
    if body.send_integration_guide:
        _send_member_integration_guide_email(
            db,
            org=org,
            request=request,
            to_email=email,
            recipient_name=email,
            role=body.role,
            all_apps_access=scoped_all,
            app_ids=assigned_app_ids,
            language=language,
        )
        guide_sent = True
    return {
        "id": inv.id,
        "email": inv.email,
        "role": inv.role.value,
        "all_apps_access": scoped_all,
        "app_ids": assigned_app_ids,
        "guide_sent": guide_sent,
        "expires_at": inv.expires_at.isoformat(),
    }


@router.patch("/team/{target_member_id}")
def update_team_member(
    target_member_id: str,
    body: UpdateMemberRequest,
    request: Request,
    deps: tuple[OrgMember, Organization] = Depends(require_writable_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member, org = deps
    _require_perm(db, member, org, "edit_member_roles")
    target = (
        db.query(OrgMember)
        .filter(OrgMember.id == target_member_id, OrgMember.org_id == org.id)
        .first()
    )
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Membre introuvable.")
    if target.id == member.id and body.is_active is False:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Vous ne pouvez pas désactiver votre propre compte.")
    if target.role == OrgMemberRole.owner:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Impossible de modifier le propriétaire.")
    if body.role:
        target.role = OrgMemberRole(body.role)
    if body.is_active is not None:
        target.is_active = body.is_active

    assigned_ids: list[str] | None = None
    if body.all_apps_access is not None or body.app_ids is not None:
        next_all = (
            bool(body.all_apps_access)
            if body.all_apps_access is not None
            else (False if body.app_ids is not None else bool(getattr(target, "all_apps_access", True)))
        )
        caller_allowed = get_member_accessible_app_ids(db, member, org)
        if caller_allowed is not None:
            next_all = False
            desired = body.app_ids if body.app_ids is not None else []
            if not all(aid in caller_allowed for aid in desired):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Vous ne pouvez assigner que vos propres applications autorisées.",
                )
        assigned_ids = set_member_app_access(
            db,
            target,
            org,
            all_apps_access=next_all,
            app_ids=body.app_ids if body.app_ids is not None else [],
        )
    else:
        existing_allowed = get_member_accessible_app_ids(db, target, org)
        assigned_ids = sorted(existing_allowed) if existing_allowed is not None else []

    record_org_audit(
        db, org=org, actor=member, request=request,
        action="team.member_updated", resource_type="member", resource_id=target.id,
        summary=f"Rôle ou accès de {target.full_name} mis à jour.",
        details={
            "role": target.role.value,
            "is_active": target.is_active,
            "all_apps_access": bool(target.all_apps_access),
            "app_ids": assigned_ids,
        },
    )
    db.commit()
    db.refresh(target)
    return {
        "id": target.id,
        "role": target.role.value,
        "is_active": target.is_active,
        "all_apps_access": bool(target.all_apps_access),
        "app_ids": assigned_ids,
    }


@router.post("/team/{target_member_id}/send-integration-guide")
def send_integration_guide_to_member(
    target_member_id: str,
    body: SendIntegrationGuideRequest,
    request: Request,
    deps: tuple[OrgMember, Organization] = Depends(require_writable_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Email the integration guide for a member's assigned applications."""
    member, org = deps
    _require_perm(db, member, org, "invite_members")
    target = (
        db.query(OrgMember)
        .filter(OrgMember.id == target_member_id, OrgMember.org_id == org.id)
        .first()
    )
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Membre introuvable.")
    allowed_ids = get_member_accessible_app_ids(db, target, org)
    role_val = target.role.value if hasattr(target.role, "value") else str(target.role)
    guide = _send_member_integration_guide_email(
        db,
        org=org,
        request=request,
        to_email=target.email,
        recipient_name=target.full_name,
        role=role_val,
        all_apps_access=allowed_ids is None,
        app_ids=sorted(allowed_ids) if allowed_ids is not None else [],
        language=body.language,
    )
    record_org_audit(
        db, org=org, actor=member, request=request,
        action="team.integration_guide_sent", resource_type="member", resource_id=target.id,
        summary=f"Guide d'intégration envoyé à {target.email}.",
        details={"apps_summary": guide["apps_summary"], "role": role_val},
    )
    db.commit()
    return {"sent": True, "email": target.email, "apps_summary": guide["apps_summary"]}


@router.post("/team/invitations/{inv_id}/send-integration-guide")
def send_integration_guide_to_invitation(
    inv_id: str,
    body: SendIntegrationGuideRequest,
    request: Request,
    deps: tuple[OrgMember, Organization] = Depends(require_writable_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Email the integration guide for a pending invitation's assigned applications."""
    member, org = deps
    _require_perm(db, member, org, "invite_members")
    inv = (
        db.query(OrgInvitation)
        .filter(OrgInvitation.id == inv_id, OrgInvitation.org_id == org.id)
        .first()
    )
    if not inv:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invitation introuvable.")
    role_val = inv.role.value if hasattr(inv.role, "value") else str(inv.role)
    all_apps = bool(getattr(inv, "all_apps_access", True))
    app_ids = [] if all_apps else parse_app_ids_json(getattr(inv, "allowed_app_ids_json", None))
    guide = _send_member_integration_guide_email(
        db,
        org=org,
        request=request,
        to_email=inv.email,
        recipient_name=inv.email,
        role=role_val,
        all_apps_access=all_apps,
        app_ids=app_ids,
        language=body.language,
    )
    record_org_audit(
        db, org=org, actor=member, request=request,
        action="team.integration_guide_sent", resource_type="invitation", resource_id=inv.id,
        summary=f"Guide d'intégration envoyé à {inv.email}.",
        details={"apps_summary": guide["apps_summary"], "role": role_val},
    )
    db.commit()
    return {"sent": True, "email": inv.email, "apps_summary": guide["apps_summary"]}


@router.delete("/team/{target_member_id}")
def delete_team_member(
    target_member_id: str,
    request: Request,
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    member, org = deps
    _require_perm(db, member, org, "edit_member_roles")
    target = (
        db.query(OrgMember)
        .filter(OrgMember.id == target_member_id, OrgMember.org_id == org.id)
        .first()
    )
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Membre introuvable.")
    if target.id == member.id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Vous ne pouvez pas supprimer votre propre compte depuis la gestion d'équipe.")
    if target.role == OrgMemberRole.owner:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Le propriétaire ne peut pas être supprimé.")
    record_org_audit(
        db, org=org, actor=member, request=request,
        action="team.member_removed", resource_type="member", resource_id=target.id,
        summary=f"Membre {target.full_name} retiré de l'organisation.",
    )
    db.delete(target)
    db.commit()
    return {"deleted": True}


@router.delete("/team/invitations/{inv_id}")
def cancel_invitation(
    inv_id: str,
    request: Request,
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    member, org = deps
    _require_perm(db, member, org, "invite_members")
    inv = (
        db.query(OrgInvitation)
        .filter(OrgInvitation.id == inv_id, OrgInvitation.org_id == org.id)
        .first()
    )
    if not inv:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invitation introuvable.")
    record_org_audit(
        db, org=org, actor=member, request=request,
        action="team.invitation_cancelled", resource_type="invitation", resource_id=inv.id,
        summary=f"Invitation de {inv.email} annulée.",
    )
    db.delete(inv)
    db.commit()
    return {"deleted": True}


def _client_session_id_from_header(authorization: str | None) -> str | None:
    if not authorization or not authorization.lower().startswith("bearer "):
        return None
    try:
        payload = decode_client_token(authorization.split(" ", 1)[1].strip())
    except Exception:
        return None
    session_id = payload.get("jti")
    return str(session_id) if session_id else None


@router.get("/sessions")
def list_client_sessions(
    authorization: str | None = Header(default=None),
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member, org = deps
    current_session_id = _client_session_id_from_header(authorization)
    history_days = max(1, get_int(db, "retention", "session_history_days", 180))
    cutoff = datetime.now(timezone.utc) - timedelta(days=history_days)
    db.query(OrgSession).filter(
        OrgSession.org_id == org.id,
        OrgSession.created_at < cutoff,
        (OrgSession.revoked_at.is_not(None) | (OrgSession.expires_at < datetime.now(timezone.utc))),
    ).delete(synchronize_session=False)
    db.commit()
    sessions = (
        db.query(OrgSession)
        .filter(
            OrgSession.member_id == member.id,
            OrgSession.org_id == org.id,
            (OrgSession.created_at >= cutoff) | (OrgSession.revoked_at.is_(None)),
        )
        .order_by(OrgSession.last_seen_at.desc())
        .limit(100)
        .all()
    )
    return {
        "sessions": [session_to_dict(item, current_session_id) for item in sessions],
        "history_days": history_days,
    }


@router.delete("/sessions/others")
def revoke_other_client_sessions(
    request: Request,
    authorization: str | None = Header(default=None),
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, int]:
    member, org = deps
    current_session_id = _client_session_id_from_header(authorization)
    if not current_session_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session courante introuvable.")
    now = datetime.now(timezone.utc)
    count = (
        db.query(OrgSession)
        .filter(
            OrgSession.member_id == member.id,
            OrgSession.org_id == org.id,
            OrgSession.session_id != current_session_id,
            OrgSession.revoked_at.is_(None),
        )
        .update({"revoked_at": now}, synchronize_session=False)
    )
    record_org_audit(
        db, org=org, actor=member, request=request,
        action="session.other_sessions_revoked", resource_type="session", resource_id=None,
        summary=f"{count} autre(s) session(s) révoquée(s).",
        details={"revoked_count": count},
    )
    db.commit()
    return {"revoked": count}


@router.delete("/sessions/current")
def revoke_current_client_session(
    request: Request,
    authorization: str | None = Header(default=None),
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    member, org = deps
    current_session_id = _client_session_id_from_header(authorization)
    if not current_session_id:
        return {"revoked": False}
    session = (
        db.query(OrgSession)
        .filter(
            OrgSession.session_id == current_session_id,
            OrgSession.member_id == member.id,
            OrgSession.org_id == org.id,
            OrgSession.revoked_at.is_(None),
        )
        .first()
    )
    if session:
        session.revoked_at = datetime.now(timezone.utc)
        record_org_audit(
            db, org=org, actor=member, request=request,
            action="session.revoked", resource_type="session", resource_id=current_session_id,
            summary="Session actuelle fermée.",
        )
        db.commit()
        return {"revoked": True}
    return {"revoked": False}


@router.delete("/sessions/{session_id}")
def revoke_client_session(
    session_id: str,
    request: Request,
    authorization: str | None = Header(default=None),
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    member, org = deps
    current_session_id = _client_session_id_from_header(authorization)
    if session_id == current_session_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Utilisez Déconnexion pour fermer la session actuelle.")
    session = (
        db.query(OrgSession)
        .filter(
            OrgSession.session_id == session_id,
            OrgSession.member_id == member.id,
            OrgSession.org_id == org.id,
            OrgSession.revoked_at.is_(None),
        )
        .first()
    )
    if not session:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session introuvable ou déjà révoquée.")
    session.revoked_at = datetime.now(timezone.utc)
    record_org_audit(
        db, org=org, actor=member, request=request,
        action="session.revoked", resource_type="session", resource_id=session_id,
        summary="Session d'un autre appareil révoquée.",
    )
    db.commit()
    return {"revoked": True}


# ---------------------------------------------------------------------------
# 4. Owner-Only Customizable RBAC Matrix
# ---------------------------------------------------------------------------

_PERMISSION_CATALOG: list[dict[str, str]] = [
    {"key": "view_dashboard", "fr": "Voir le tableau de bord", "en": "View overview"},
    {"key": "use_quick_test", "fr": "Lancer des Tests Rapides", "en": "Run Quick Tests"},
    {"key": "upload_analyze_files", "fr": "Importer & analyser des fichiers bruts", "en": "Upload & analyze raw files"},
    {"key": "export_presentation", "fr": "Exporter les présentations (PDF / PPTX)", "en": "Export presentations (PDF / PPTX)"},
    {"key": "view_history", "fr": "Consulter l'historique", "en": "View history"},
    {"key": "create_apps", "fr": "Créer / supprimer des Apps", "en": "Create / delete Apps"},
    {"key": "view_api_keys", "fr": "Voir les clés API", "en": "View API keys"},
    {"key": "regenerate_api_keys", "fr": "Régénérer les clés API", "en": "Rotate API keys"},
    {"key": "invite_members", "fr": "Inviter des membres", "en": "Invite members"},
    {"key": "edit_member_roles", "fr": "Modifier les rôles équipe", "en": "Edit team roles"},
    {"key": "view_billing", "fr": "Voir facturation & forfait", "en": "View billing & plan"},
    {"key": "buy_addons", "fr": "Acheter des Add-ons", "en": "Purchase Add-ons"},
    {"key": "change_plan", "fr": "Changer de forfait", "en": "Change plan"},
    {"key": "edit_org_settings", "fr": "Éditer paramètres org", "en": "Edit org settings"},
    {"key": "view_audit_logs", "fr": "Consulter le journal d'activité", "en": "View organization audit log"},
]


class RoleMatrixUpdateRequest(BaseModel):
    matrix: dict[str, dict[str, bool]]  # { "admin": { perm: bool }, "developer": ..., "viewer": ... }


@router.get("/roles")
def get_org_rbac_matrix(
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member, org = deps
    _require_perm(db, member, org, "manage_rbac")
    seed_default_role_permissions(db, org.id)
    db.commit()

    matrix: dict[str, dict[str, bool]] = {}
    for role_name in ("admin", "developer", "viewer"):
        matrix[role_name] = {}
        for p in _PERMISSION_CATALOG:
            matrix[role_name][p["key"]] = has_org_permission(db, org.id, role_name, p["key"])

    return {
        "permissions_catalog": _PERMISSION_CATALOG,
        "matrix": matrix,
        "is_owner": member.role == OrgMemberRole.owner,
    }


@router.put("/roles")
def update_org_rbac_matrix(
    body: RoleMatrixUpdateRequest,
    request: Request,
    deps: tuple[OrgMember, Organization] = Depends(require_writable_client),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    member, org = deps
    if member.role != OrgMemberRole.owner:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Seul le propriétaire (Owner) peut modifier la matrice RBAC.",
        )

    for role_name in ("admin", "developer", "viewer"):
        role_perms = body.matrix.get(role_name)
        if not role_perms:
            continue
        for perm_key, granted in role_perms.items():
            if perm_key not in DEFAULT_ROLE_PERMISSIONS["owner"] or perm_key == "manage_rbac":
                continue
            row = (
                db.query(OrgRolePermission)
                .filter(
                    OrgRolePermission.org_id == org.id,
                    OrgRolePermission.role == role_name,
                    OrgRolePermission.permission_key == perm_key,
                )
                .first()
            )
            if row:
                row.granted = bool(granted)
            else:
                db.add(
                    OrgRolePermission(
                        org_id=org.id,
                        role=role_name,
                        permission_key=perm_key,
                        granted=bool(granted),
                    )
                )
    changed_permissions = sum(len(values) for values in body.matrix.values())
    record_org_audit(
        db, org=org, actor=member, request=request,
        action="rbac.matrix_updated", resource_type="role_matrix", resource_id=org.id,
        summary=f"Matrice RBAC modifiée ({changed_permissions} permission(s) envoyée(s)).",
        details={"roles": sorted(body.matrix.keys()), "permission_count": changed_permissions},
    )
    db.commit()
    return {"updated": True}


# ---------------------------------------------------------------------------
# 5. Subscription, Add-ons & Live Payments (PayPal / PawaPay / Sandbox)
# ---------------------------------------------------------------------------

def _apply_plan_change(
    db: Session,
    org: Organization,
    plan: Plan,
    cycle: str,
    payment: Payment | None = None,
) -> None:
    if cycle == "one_time":
        allocation: dict[str, Any] | None = None
        if payment and payment.metadata_json:
            try:
                parsed = json.loads(payment.metadata_json)
                if isinstance(parsed, dict) and isinstance(parsed.get("one_time_allocation"), dict):
                    allocation = parsed["one_time_allocation"]
            except (TypeError, ValueError):
                allocation = None
        apply_onetime_entitlement_to_org(db, org, plan, allocation)
        db.commit()
        db.refresh(org)
        return

    now = datetime.now(timezone.utc)
    org.plan_id = plan.id
    org.billing_cycle = cycle
    org.status = OrgStatus.trial if plan.is_free else OrgStatus.active
    org.max_requests = plan.max_requests
    org.max_requests_per_day = plan.max_requests_per_day
    org.max_requests_per_week = plan.max_requests_per_week
    org.max_apps = plan.max_apps
    org.max_members = plan.max_members
    org.history_days = plan.history_days
    org.expiry_warning_sent_at = None
    org.sub_valid_until = now + timedelta(days=365 if cycle == "yearly" else 30)
    org.scheduled_plan_slug = None
    org.scheduled_cycle = None
    org.scheduled_at = None
    db.commit()
    db.refresh(org)


def _plan_rank(plan: Plan | None) -> int:
    if plan is None:
        return -1
    if plan.is_free:
        return 0
    tier = plan.tier.value if hasattr(plan.tier, "value") else str(plan.tier)
    return {"free": 0, "starter": 1, "enterprise": 2, "custom": 3}.get(tier, 1)


@router.get("/subscription")
def get_org_subscription(
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member, org = deps
    _require_perm(db, member, org, "view_billing")
    plans = (
        db.query(Plan)
        .filter(Plan.is_active == True, Plan.is_public == True, Plan.is_custom == False)  # noqa: E712
        .order_by(Plan.display_order.asc())
        .all()
    )
    payments = (
        db.query(Payment)
        .filter(Payment.org_id == org.id)
        .order_by(Payment.created_at.desc())
        .limit(50)
        .all()
    )
    return {
        **serialize_client_session(db, member, org),
        "plans": [serialize_plan(db, p, org.currency) for p in plans],
        "payment_methods": get_enabled_payment_methods(db),
        "one_time_settings": get_onetime_settings(db),
        "payments": [
            {
                "id": p.id,
                "provider": p.provider,
                "provider_ref": p.provider_ref,
                "amount": p.amount,
                "currency": p.currency,
                "amount_usd": p.amount_usd,
                "plan_slug": p.plan_slug,
                "billing_cycle": p.billing_cycle,
                "payment_type": p.payment_type,
                "status": p.status,
                "created_at": p.created_at.isoformat() if p.created_at else None,
            }
            for p in payments
        ],
    }


class OneTimeQuoteRequest(BaseModel):
    plan_slug: str = Field(..., min_length=1, max_length=50)
    duration_days: int | None = Field(default=None, ge=1, le=365)
    extra_requests: int = Field(default=0, ge=0, le=500_000)
    extra_apps: int = Field(default=0, ge=0, le=500)
    extra_members: int = Field(default=0, ge=0, le=500)
    extra_history_days: int = Field(default=0, ge=0, le=3650)


@router.post("/subscription/onetime-quote")
def get_client_onetime_quote(
    body: OneTimeQuoteRequest,
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member, org = deps
    _require_perm(db, member, org, "view_billing")
    plan = (
        db.query(Plan)
        .filter(Plan.slug == body.plan_slug.strip().lower(), Plan.is_active == True, Plan.is_custom == False)  # noqa: E712
        .first()
    )
    if not plan:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Plan introuvable.")
    return compute_onetime_quote_for_org(
        db,
        org,
        plan,
        duration_days=body.duration_days,
        extra_requests=body.extra_requests,
        extra_apps=body.extra_apps,
        extra_members=body.extra_members,
        extra_history_days=body.extra_history_days,
    )


class ChangePlanRequest(BaseModel):
    plan_slug: str
    billing_cycle: str = "monthly"
    provider: str = "sandbox"
    phone: str | None = None
    return_url: str | None = Field(default=None, max_length=500)
    cancel_url: str | None = Field(default=None, max_length=500)
    duration_days: int | None = Field(default=None, ge=1, le=365)
    extra_requests: int = Field(default=0, ge=0, le=500_000)
    extra_apps: int = Field(default=0, ge=0, le=500)
    extra_members: int = Field(default=0, ge=0, le=500)
    extra_history_days: int = Field(default=0, ge=0, le=3650)


@router.post("/subscription/change")
def change_org_plan(
    body: ChangePlanRequest,
    request: Request,
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member, org = deps
    _require_perm(db, member, org, "change_plan")
    cycle = normalize_billing_cycle(body.billing_cycle)
    plan = (
        db.query(Plan)
        .filter(Plan.slug == body.plan_slug.strip().lower(), Plan.is_active == True, Plan.is_custom == False)  # noqa: E712
        .first()
    )
    if not plan:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Plan introuvable.")

    current_plan = org.plan
    is_downgrade = _plan_rank(plan) < _plan_rank(current_plan)
    valid_until = org.sub_valid_until
    if valid_until and valid_until.tzinfo is None:
        valid_until = valid_until.replace(tzinfo=timezone.utc)
    if is_downgrade and cycle != "one_time" and valid_until and valid_until > datetime.now(timezone.utc) and not is_org_read_only(org):
        org.scheduled_plan_slug = plan.slug
        org.scheduled_cycle = "monthly" if plan.is_free else cycle
        org.scheduled_at = valid_until
        record_org_audit(
            db, org=org, actor=member, request=request,
            action="subscription.downgrade_scheduled", resource_type="subscription", resource_id=org.id,
            summary=f"Downgrade programmé vers le plan {plan.slug}.",
            details={"plan_slug": plan.slug, "cycle": org.scheduled_cycle, "effective_at": valid_until.isoformat()},
        )
        db.commit()
        db.refresh(org)
        return {
            "completed": False,
            "scheduled": True,
            "scheduled_at": org.scheduled_at.isoformat(),
            **serialize_client_session(db, member, org),
        }

    if plan.is_free:
        _apply_plan_change(db, org, plan, "monthly")
        record_org_audit(
            db, org=org, actor=member, request=request,
            action="subscription.plan_changed", resource_type="subscription", resource_id=org.id,
            summary="Passage au plan gratuit.",
            details={"plan_slug": plan.slug, "cycle": "monthly"},
        )
        db.commit()
        return {"completed": True, "checkout_url": None, **serialize_client_session(db, member, org)}

    provider = body.provider.strip().lower()
    one_time_allocation: dict[str, Any] | None = None
    if cycle == "one_time":
        quote = compute_onetime_quote_for_org(
            db,
            org,
            plan,
            duration_days=body.duration_days,
            extra_requests=body.extra_requests,
            extra_apps=body.extra_apps,
            extra_members=body.extra_members,
            extra_history_days=body.extra_history_days,
        )
        if quote.get("action_blocked"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    "Votre Pass actuel couvre déjà cette durée. "
                    "Sélectionnez une durée supérieure pour prolonger votre Pass, ou choisissez un autre forfait."
                ),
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
            "duration_days": quote["target_duration_days"],
            "target_duration_days": quote["target_duration_days"],
            "added_days": quote["billable_days"],
            "is_extension": quote["is_active_pass_plan"],
            "allocated_limits": quote["allocated_limits"],
            "extras": quote["extras"],
            "discount_percent": quote["discount_percent"],
        }
    else:
        unit_usd = plan.yearly_price_usd * 12 if cycle == "yearly" else plan.monthly_price_usd
        converted = convert_usd_amount(db, unit_usd, org.currency)
    now = datetime.now(timezone.utc)

    if provider == "sandbox":
        if not get_bool(db, "payment", "sandbox_checkout_enabled", False):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Sandbox désactivé.")
        payment = Payment(
            org_id=org.id,
            provider="sandbox",
            provider_ref=f"SANDBOX-{uuid.uuid4().hex[:10].upper()}",
            amount=converted["amount"],
            currency=converted["currency"],
            amount_usd=converted["amount_usd"],
            billing_cycle=cycle,
            plan_slug=plan.slug,
            payment_type="subscription",
            metadata_json=json.dumps(
                {"one_time_allocation": one_time_allocation}
            ) if one_time_allocation else None,
            status="succeeded",
            completed_at=now,
        )
        db.add(payment)
        _apply_plan_change(db, org, plan, cycle, payment)
        record_org_audit(
            db, org=org, actor=member, request=request,
            action="subscription.plan_changed", resource_type="subscription", resource_id=payment.id,
            summary=f"Plan {plan.slug} activé via Sandbox.",
            details={"plan_slug": plan.slug, "cycle": cycle},
        )
        db.commit()
        return {"completed": True, "checkout_url": None, **serialize_client_session(db, member, org)}

    if provider == "paypal":
        resolved_return_url = resolve_redirect_url(
            request,
            explicit_url=body.return_url,
            default_path="/app?payment=paypal",
            db=db,
        )
        resolved_cancel_url = resolve_redirect_url(
            request,
            explicit_url=body.cancel_url,
            default_path="/app?payment=cancelled",
            db=db,
        )
        init = initiate_paypal_order(
            db,
            amount_usd=converted["amount_usd"],
            return_url=resolved_return_url,
            cancel_url=resolved_cancel_url,
        )
    elif provider == "pawapay":
        payment_language = "EN" if request.headers.get("accept-language", "fr").lower().startswith("en") else "FR"
        resolved_return_url = resolve_redirect_url(
            request,
            explicit_url=body.return_url,
            default_path="/app?payment=pawapay",
            db=db,
        )
        init = initiate_pawapay_payment(
            db,
            amount=converted["amount"],
            currency=converted["currency"],
            phone=body.phone or org.phone or "",
            country_alpha3=_country_alpha3(org.country),
            return_url=resolved_return_url,
            description=f"Plan {plan.name_en if payment_language == 'EN' else plan.name_fr}",
            language=payment_language,
        )
    else:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Provider invalide.")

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
                "rate_from_usd": converted.get("rate_from_usd"),
                "effective_rate_from_usd": converted.get("effective_rate_from_usd"),
                "fx_buffer_percent": converted.get("fx_buffer_percent"),
                **({"one_time_allocation": one_time_allocation} if one_time_allocation else {}),
            }
        ),
        status="pending",
    )
    db.add(payment)
    record_org_audit(
        db, org=org, actor=member, request=request,
        action="subscription.payment_started", resource_type="payment", resource_id=payment.id,
        summary=f"Paiement initié pour le plan {plan.slug} via {provider}.",
        details={"plan_slug": plan.slug, "provider": provider, "cycle": cycle},
    )
    db.commit()
    return {
        "completed": False,
        "provider": provider,
        "provider_ref": init["provider_ref"],
        "checkout_url": init.get("checkout_url"),
    }


@router.delete("/subscription/scheduled-change")
def cancel_scheduled_plan_change(
    request: Request,
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member, org = deps
    _require_perm(db, member, org, "change_plan")
    if not org.scheduled_plan_slug:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Aucun changement de forfait programmé.")
    org.scheduled_plan_slug = None
    org.scheduled_cycle = None
    org.scheduled_at = None
    record_org_audit(
        db, org=org, actor=member, request=request,
        action="subscription.downgrade_cancelled", resource_type="subscription", resource_id=org.id,
        summary="Changement de forfait programmé annulé.",
    )
    db.commit()
    db.refresh(org)
    return {"cancelled": True, **serialize_client_session(db, member, org)}


@router.get("/addons")
def get_org_addons(
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member, org = deps
    _require_perm(db, member, org, "view_billing")
    now = datetime.now(timezone.utc)
    catalog = db.query(AddonCatalog).filter(AddonCatalog.is_active == True).all()  # noqa: E712
    active_addons = (
        db.query(OrgAddon)
        .filter(OrgAddon.org_id == org.id, OrgAddon.valid_until > now)
        .order_by(OrgAddon.created_at.desc())
        .all()
    )
    active_features = {item.feature for item in active_addons}
    addon_labels = {
        row.feature: row
        for row in (
            db.query(AddonCatalog).filter(AddonCatalog.feature.in_(active_features)).all()
            if active_features
            else []
        )
    }
    out_catalog = []
    for a in catalog:
        conv = convert_usd_amount(db, a.default_price_usd, org.currency)
        out_catalog.append(
            {
                "id": a.id,
                "feature": a.feature,
                "label_fr": a.label_fr,
                "label_en": a.label_en,
                "unit_fr": a.unit_fr,
                "unit_en": a.unit_en,
                "unit_quantity": a.unit_quantity,
                "price": conv["amount"],
                "price_usd": conv["amount_usd"],
                "currency": conv["currency"],
                "symbol": conv["symbol"],
                "decimals": conv["decimals"],
            }
        )
    return {
        "catalog": out_catalog,
        "payment_methods": get_enabled_payment_methods(db),
        "active_addons": [
            {
                "id": act.id,
                "feature": act.feature,
                "quantity": act.quantity,
                "used_quantity": int(act.used_quantity or 0),
                "label_fr": addon_labels[act.feature].label_fr if act.feature in addon_labels else None,
                "label_en": addon_labels[act.feature].label_en if act.feature in addon_labels else None,
                "valid_until": act.valid_until.isoformat(),
            }
            for act in active_addons
        ],
        "limits": get_effective_limits(db, org),
    }


class AddonPurchaseItem(BaseModel):
    feature: str
    packs: int = Field(default=1, ge=1, le=50)


class PurchaseAddonRequest(BaseModel):
    feature: str | None = None
    packs: int = Field(default=1, ge=1, le=50)
    items: list[AddonPurchaseItem] | None = None
    validity_days: int = Field(default=30, ge=7, le=365)
    provider: str = "pawapay"
    phone: str | None = Field(default=None, max_length=40)
    return_url: str | None = Field(default=None, max_length=500)
    cancel_url: str | None = Field(default=None, max_length=500)


class AccountDeletionRequest(BaseModel):
    password: str = Field(..., min_length=1, max_length=128)
    confirmation_name: str | None = Field(default=None, max_length=200)
    language: str = Field(default="fr", pattern="^(fr|en)$")


@router.post("/addons/purchase")
def purchase_org_addon(
    body: PurchaseAddonRequest,
    request: Request,
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member, org = deps
    _require_perm(db, member, org, "buy_addons")

    requested_items: list[AddonPurchaseItem] = []
    if body.items:
        requested_items = [x for x in body.items if x.packs > 0]
    elif body.feature:
        requested_items = [AddonPurchaseItem(feature=body.feature, packs=body.packs)]
    if not requested_items:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Aucun add-on sélectionné.")

    current_plan = org.plan.slug if org.plan else "free"
    resolved_items: list[dict[str, Any]] = []
    total_usd = 0.0
    validity_factor = max(1, int(body.validity_days)) / 30.0

    for req_item in requested_items:
        item = (
            db.query(AddonCatalog)
            .filter(AddonCatalog.feature == req_item.feature, AddonCatalog.is_active == True)  # noqa: E712
            .first()
        )
        if not item:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Add-on introuvable ({req_item.feature}).")
        if item.available_plans_json:
            try:
                eligible_plans = json.loads(item.available_plans_json)
            except (TypeError, ValueError):
                eligible_plans = []
            if eligible_plans and current_plan not in eligible_plans:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Cet add-on n'est pas disponible avec votre forfait actuel.",
                )
        line_usd = float(item.default_price_usd) * req_item.packs * validity_factor
        total_usd += line_usd
        resolved_items.append(
            {
                "feature": item.feature,
                "label_fr": item.label_fr,
                "label_en": item.label_en,
                "packs": req_item.packs,
                "quantity": item.unit_quantity * req_item.packs,
                "unit_price_usd": float(item.default_price_usd),
            }
        )

    provider = body.provider.strip().lower()
    conv = convert_usd_amount(db, round(max(0.01, total_usd), 2), org.currency)
    now = datetime.now(timezone.utc)
    if provider == "sandbox":
        if not get_bool(db, "payment", "sandbox_checkout_enabled", False):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Sandbox désactivé.")
        init = {
            "provider_ref": f"ADDON-{uuid.uuid4().hex[:10].upper()}",
            "checkout_url": None,
        }
        payment_status = "succeeded"
    elif provider == "paypal":
        if not get_bool(db, "payment", "paypal_enabled", True):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="PayPal est désactivé.")
        resolved_return_url = resolve_redirect_url(
            request,
            explicit_url=body.return_url,
            default_path="/app?payment=paypal",
            db=db,
        )
        resolved_cancel_url = resolve_redirect_url(
            request,
            explicit_url=body.cancel_url,
            default_path="/app?payment=cancelled",
            db=db,
        )
        init = initiate_paypal_order(
            db,
            amount_usd=conv["amount_usd"],
            return_url=resolved_return_url,
            cancel_url=resolved_cancel_url,
        )
        payment_status = "pending"
    elif provider == "pawapay":
        if not get_bool(db, "payment", "pawapay_enabled", True):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="PawaPay is disabled." if request.headers.get("accept-language", "fr").lower().startswith("en") else "PawaPay est désactivé.",
            )
        phone = (body.phone or org.phone or "").strip()
        if not phone:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="A Mobile Money number is required." if request.headers.get("accept-language", "fr").lower().startswith("en") else "Un numéro Mobile Money est requis.",
            )
        payment_language = "EN" if request.headers.get("accept-language", "fr").lower().startswith("en") else "FR"
        resolved_return_url = resolve_redirect_url(
            request,
            explicit_url=body.return_url,
            default_path="/app?payment=pawapay",
            db=db,
        )
        desc = (
            f"Add-ons ({len(resolved_items)})"
            if len(resolved_items) > 1
            else f"Add-on {(resolved_items[0]['label_en'] if payment_language == 'EN' else resolved_items[0]['label_fr'])[:40]}"
        )
        init = initiate_pawapay_payment(
            db,
            amount=conv["amount"],
            currency=conv["currency"],
            phone=phone,
            country_alpha3=_country_alpha3(org.country),
            return_url=resolved_return_url,
            description=desc,
            language=payment_language,
        )
        payment_status = "pending"
    else:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Moyen de paiement non reconnu.")

    first_item = resolved_items[0]
    payment_metadata = {
        "feature": first_item["feature"],
        "packs": first_item["packs"],
        "quantity": first_item["quantity"],
        "unit_price_usd": first_item["unit_price_usd"],
        "items": resolved_items,
        "validity_days": int(body.validity_days),
        "rate_from_usd": conv.get("rate_from_usd"),
        "effective_rate_from_usd": conv.get("effective_rate_from_usd"),
        "fx_buffer_percent": conv.get("fx_buffer_percent"),
    }
    payment = Payment(
        org_id=org.id,
        provider=provider,
        provider_ref=init["provider_ref"],
        amount=conv["amount"],
        currency=conv["currency"],
        amount_usd=conv["amount_usd"],
        plan_slug=org.plan.slug if org.plan else "free",
        payment_type="addon",
        metadata_json=json.dumps(payment_metadata),
        status=payment_status,
        completed_at=now if payment_status == "succeeded" else None,
    )
    db.add(payment)
    db.flush()
    summary_features = ", ".join(f"{x['feature']} x{x['packs']}" for x in resolved_items)
    if payment_status == "succeeded":
        activate_paid_addon(db, payment, org, now)
        record_org_audit(
            db, org=org, actor=member, request=request,
            action="addon.purchased", resource_type="payment", resource_id=payment.id,
            summary=f"Add-ons achetés ({summary_features}).",
            details={"items": resolved_items, "validity_days": body.validity_days, "payment_id": payment.id},
        )
    else:
        record_org_audit(
            db, org=org, actor=member, request=request,
            action="addon.payment_started", resource_type="payment", resource_id=payment.id,
            summary=f"Paiement initié pour add-ons ({summary_features}) via {provider}.",
            details={"items": resolved_items, "validity_days": body.validity_days, "provider": provider},
        )
    db.commit()
    if payment_status == "pending":
        return {
            "purchased": False,
            "provider": provider,
            "provider_ref": payment.provider_ref,
            "checkout_url": init.get("checkout_url"),
            "payment_type": "addon",
        }
    return {
        "purchased": True,
        "limits": get_effective_limits(db, org),
        **serialize_client_session(db, member, org),
    }


@router.post("/account/deletion")
def schedule_account_deletion(
    body: AccountDeletionRequest,
    request: Request,
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member, org = deps
    if not verify_password(body.password, member.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Mot de passe invalide.")

    now = datetime.now(timezone.utc)
    grace_days = max(1, get_int(db, "retention", "account_deletion_grace_days", 30))
    purge_after = now + timedelta(days=grace_days)
    is_owner = member.role == OrgMemberRole.owner

    if is_owner:
        if body.confirmation_name != org.name:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Le nom de l'organisation saisi ne correspond pas.")
        if org.deletion_requested_at and org.scheduled_purge_at:
            return {
                "scheduled": True,
                "scope": "organization",
                "purge_after": org.scheduled_purge_at.isoformat(),
                **serialize_client_session(db, member, org),
            }
        org.deletion_requested_at = now
        org.scheduled_purge_at = purge_after
        scope = "organization"
        resource_id = org.id
        summary = f"Fermeture de l'organisation programmée après {grace_days} jours."
    else:
        if member.account_deletion_requested_at and member.account_purge_after:
            return {
                "scheduled": True,
                "scope": "member",
                "purge_after": member.account_purge_after.isoformat(),
                **serialize_client_session(db, member, org),
            }
        member.account_deletion_requested_at = now
        member.account_purge_after = purge_after
        scope = "member"
        resource_id = member.id
        summary = f"Fermeture du compte membre programmée après {grace_days} jours."

    record_org_audit(
        db, org=org, actor=member, request=request,
        action=f"{scope}.deletion_scheduled", resource_type=scope, resource_id=resource_id,
        summary=summary, details={"purge_after": purge_after.isoformat(), "grace_days": grace_days},
    )
    db.commit()
    message = render_email(
        db,
        "account_deletion_scheduled",
        body.language,
        {
            "full_name": member.full_name,
            "scope": scope,
            "purge_after": purge_after.strftime("%Y-%m-%d"),
        },
    )
    send_email(
        db,
        to_email=member.email,
        subject=message["subject"],
        text_body=message["text_body"],
        html_body=message["html_body"] or None,
        dev_note=f"ACCOUNT DELETION SCHEDULED ({scope}) for {member.email}: {purge_after.isoformat()}",
    )
    return {
        "scheduled": True,
        "scope": scope,
        "purge_after": purge_after.isoformat(),
        **serialize_client_session(db, member, org),
    }


@router.post("/account/deletion/cancel")
def cancel_account_deletion(
    body: AccountDeletionRequest,
    request: Request,
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member, org = deps
    if not verify_password(body.password, member.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Mot de passe invalide.")

    if member.role == OrgMemberRole.owner and org.deletion_requested_at:
        org.deletion_requested_at = None
        org.scheduled_purge_at = None
        org.is_archived = False
        org.archived_at = None
        scope = "organization"
        resource_id = org.id
        summary = "Demande de fermeture de l'organisation annulée."
    elif member.role != OrgMemberRole.owner and member.account_deletion_requested_at:
        member.account_deletion_requested_at = None
        member.account_purge_after = None
        scope = "member"
        resource_id = member.id
        summary = "Demande de fermeture du compte membre annulée."
    else:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Aucune demande de suppression active.")

    record_org_audit(
        db, org=org, actor=member, request=request,
        action=f"{scope}.deletion_cancelled", resource_type=scope, resource_id=resource_id,
        summary=summary,
    )
    db.commit()
    message = render_email(
        db,
        "account_deletion_cancelled",
        body.language,
        {"full_name": member.full_name},
    )
    send_email(
        db,
        to_email=member.email,
        subject=message["subject"],
        text_body=message["text_body"],
        html_body=message["html_body"] or None,
        dev_note=f"ACCOUNT DELETION CANCELLED ({scope}) for {member.email}",
    )
    return {"cancelled": True, **serialize_client_session(db, member, org)}


@router.post("/payments/paypal/capture")
def capture_client_paypal(
    background_tasks: BackgroundTasks,
    order_id: str = Query(...),
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member, org = deps
    payment = (
        db.query(Payment)
        .filter(Payment.org_id == org.id, Payment.provider_ref == order_id)
        .with_for_update()
        .first()
    )
    if not payment:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Paiement introuvable.")
    if payment.provider != "paypal" or payment.payment_type not in {"subscription", "addon"}:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Paiement PayPal introuvable.")
    if payment.status == "succeeded":
        return {"status": payment.status, "payment_type": payment.payment_type, **serialize_client_session(db, member, org)}
    if payment.status != "pending":
        return {"status": payment.status}
    res = capture_paypal_order(db, order_id)
    payment.status = res["status"]
    if res["status"] == "succeeded":
        payment.completed_at = datetime.now(timezone.utc)
        if payment.payment_type == "subscription" and payment.plan_slug:
            plan = db.query(Plan).filter(Plan.slug == payment.plan_slug).first()
            if plan:
                _apply_plan_change(db, org, plan, payment.billing_cycle or "monthly", payment)
        elif payment.payment_type == "addon":
            activate_paid_addon(db, payment, org, payment.completed_at)
    if res["status"] in {"succeeded", "failed"}:
        notify_payment_transition(db, payment, org, res["status"], background_tasks)
    db.commit()
    return {"status": payment.status, "payment_type": payment.payment_type, **serialize_client_session(db, member, org)}


@router.get("/payments/{provider_ref}/status")
def check_client_payment_status(
    provider_ref: str,
    background_tasks: BackgroundTasks,
    deps: tuple[OrgMember, Organization] = Depends(require_active_client),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    member, org = deps
    payment = (
        db.query(Payment)
        .filter(Payment.org_id == org.id, Payment.provider_ref == provider_ref)
        .with_for_update()
        .first()
    )
    if not payment:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Paiement introuvable.")
    if payment.provider == "pawapay" and payment.status == "pending":
        res = verify_pawapay_deposit(db, provider_ref)
        if res.get("status") == "succeeded":
            if res.get("amount") is not None and not _payment_amount_matches(res["amount"], payment.amount):
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Montant confirmé différent du paiement attendu.")
            if res.get("currency") and str(res["currency"]).upper() != payment.currency.upper():
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Devise confirmée différente du paiement attendu.")
        payment.status = res["status"]
        if res["status"] == "succeeded":
            payment.completed_at = datetime.now(timezone.utc)
            if payment.payment_type == "subscription" and payment.plan_slug:
                plan = db.query(Plan).filter(Plan.slug == payment.plan_slug).first()
                if plan:
                    _apply_plan_change(db, org, plan, payment.billing_cycle or "monthly", payment)
            elif payment.payment_type == "addon":
                activate_paid_addon(db, payment, org, payment.completed_at)
        if res["status"] in {"succeeded", "failed"}:
            notify_payment_transition(db, payment, org, res["status"], background_tasks)
        db.commit()
    return {
        "provider_ref": provider_ref,
        "status": payment.status,
        "payment_type": payment.payment_type,
        **(serialize_client_session(db, member, org) if payment.status == "succeeded" else {}),
    }
