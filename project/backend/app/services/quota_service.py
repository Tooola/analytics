"""Quota Enforcement, Consumption Tracking & Default Org RBAC Service.

Business rules:
  - 1 analysis call = 1 request consumed (whether include_ai is True or False).
  - Monthly counter resets cleanly when billing_month != current YYYY-MM.
  - Effective limits include active non-expired org_addons.
"""

from __future__ import annotations

import math
from datetime import datetime, timezone

from fastapi import BackgroundTasks, HTTPException, status
from sqlalchemy.orm import Session

from app.models.saas_master import Plan
from app.models.saas_tenant import (
    Organization,
    OrgAddon,
    OrgRolePermission,
    OrgStatus,
    OrgUsage,
    AppNotification,
)
from app.services.notifications_service import notify_org_managers

# Configurable permissions per role (owner always has all permissions)
DEFAULT_ROLE_PERMISSIONS: dict[str, dict[str, bool]] = {
    "owner": {
        "view_dashboard": True,
        "use_quick_test": True,
        "view_history": True,
        "create_apps": True,
        "view_api_keys": True,
        "regenerate_api_keys": True,
        "invite_members": True,
        "edit_member_roles": True,
        "view_billing": True,
        "buy_addons": True,
        "change_plan": True,
        "edit_org_settings": True,
        "manage_rbac": True,
        "view_audit_logs": True,
    },
    "admin": {
        "view_dashboard": True,
        "use_quick_test": True,
        "view_history": True,
        "create_apps": True,
        "view_api_keys": True,
        "regenerate_api_keys": True,
        "invite_members": True,
        "edit_member_roles": False,
        "view_billing": True,
        "buy_addons": False,
        "change_plan": False,
        "edit_org_settings": True,
        "manage_rbac": False,
        "view_audit_logs": False,
    },
    "developer": {
        "view_dashboard": True,
        "use_quick_test": True,
        "view_history": True,
        "create_apps": False,
        "view_api_keys": True,
        "regenerate_api_keys": False,
        "invite_members": False,
        "edit_member_roles": False,
        "view_billing": False,
        "buy_addons": False,
        "change_plan": False,
        "edit_org_settings": False,
        "manage_rbac": False,
        "view_audit_logs": False,
    },
    "viewer": {
        "view_dashboard": True,
        "use_quick_test": False,
        "view_history": True,
        "create_apps": False,
        "view_api_keys": False,
        "regenerate_api_keys": False,
        "invite_members": False,
        "edit_member_roles": False,
        "view_billing": False,
        "buy_addons": False,
        "change_plan": False,
        "edit_org_settings": False,
        "manage_rbac": False,
        "view_audit_logs": False,
    },
}


def seed_default_role_permissions(db: Session, org_id: str) -> None:
    """Ensure the org has its default RBAC matrix initialized."""
    existing = (
        db.query(OrgRolePermission)
        .filter(OrgRolePermission.org_id == org_id)
        .first()
    )
    if existing:
        return
    for role, perms in DEFAULT_ROLE_PERMISSIONS.items():
        for perm_key, granted in perms.items():
            db.add(
                OrgRolePermission(
                    org_id=org_id,
                    role=role,
                    permission_key=perm_key,
                    granted=granted,
                )
            )
    db.flush()


def has_org_permission(db: Session, org_id: str, role: str, permission_key: str) -> bool:
    if role == "owner":
        return True
    row = (
        db.query(OrgRolePermission)
        .filter(
            OrgRolePermission.org_id == org_id,
            OrgRolePermission.role == role,
            OrgRolePermission.permission_key == permission_key,
        )
        .first()
    )
    if row is not None:
        return bool(row.granted)
    return bool(DEFAULT_ROLE_PERMISSIONS.get(role, {}).get(permission_key, False))


def get_effective_limits(db: Session, org: Organization) -> dict[str, int]:
    """Compute effective plan + active addon limits (-1 = unlimited)."""
    now = datetime.now(timezone.utc)
    max_requests = org.max_requests
    max_apps = org.max_apps
    max_members = org.max_members
    history_days = org.history_days

    active_addons = (
        db.query(OrgAddon)
        .filter(OrgAddon.org_id == org.id, OrgAddon.valid_until > now)
        .all()
    )
    for addon in active_addons:
        if addon.feature == "extraRequests" and max_requests > 0:
            max_requests += addon.quantity
        elif addon.feature == "extraApps" and max_apps > 0:
            max_apps += addon.quantity
        elif addon.feature == "extraMembers" and max_members > 0:
            max_members += addon.quantity
        elif addon.feature == "extendedHistory" and history_days > 0:
            history_days += addon.quantity

    return {
        "max_requests": max_requests,
        "max_apps": max_apps,
        "max_members": max_members,
        "history_days": history_days,
    }


def process_due_scheduled_plan_change(db: Session, org: Organization) -> bool:
    """Apply a scheduled downgrade once the already-paid period has ended.

    Free-plan changes apply immediately at the scheduled date. A paid target is
    placed in past_due until the owner completes checkout; no saved payment
    method is charged silently.
    """
    if not org.scheduled_plan_slug or not org.scheduled_at:
        return False
    if org.is_archived or org.deletion_requested_at or org.is_suspended:
        return False

    effective_at = org.scheduled_at
    if effective_at.tzinfo is None:
        effective_at = effective_at.replace(tzinfo=timezone.utc)
    if effective_at > datetime.now(timezone.utc):
        return False

    plan = db.query(Plan).filter(Plan.slug == org.scheduled_plan_slug).first()
    if not plan:
        org.scheduled_plan_slug = None
        org.scheduled_cycle = None
        org.scheduled_at = None
        db.commit()
        return False

    org.plan_id = plan.id
    org.billing_cycle = org.scheduled_cycle or "monthly"
    org.max_requests = plan.max_requests
    org.max_apps = plan.max_apps
    org.max_members = plan.max_members
    org.history_days = plan.history_days
    org.trial_ends_at = None
    org.status = OrgStatus.active if plan.is_free else OrgStatus.past_due
    org.sub_valid_until = None
    org.scheduled_plan_slug = None
    org.scheduled_cycle = None
    org.scheduled_at = None
    db.commit()
    return True


def _sync_billing_month(org: Organization) -> str:
    current_month = datetime.now(timezone.utc).strftime("%Y-%m")
    if org.billing_month != current_month:
        org.billing_month = current_month
        org.requests_this_month = 0
    return current_month


def check_and_consume_quota(
    db: Session,
    org_id: str,
    background_tasks: BackgroundTasks | None = None,
) -> dict[str, int]:
    """Verify org status and monthly request quota, then increment usage by 1."""
    org = db.query(Organization).filter(Organization.id == org_id).first()
    if not org:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organisation introuvable.")
    if org.deletion_requested_at and org.scheduled_purge_at:
        purge_after = org.scheduled_purge_at
        if purge_after.tzinfo is None:
            purge_after = purge_after.replace(tzinfo=timezone.utc)
        if purge_after <= datetime.now(timezone.utc):
            org.is_archived = True
            org.archived_at = org.archived_at or datetime.now(timezone.utc)
            db.commit()
    if org.is_archived or org.is_suspended or org.status == OrgStatus.suspended:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Organisation suspendue ou en cours de fermeture. Veuillez contacter ITTIQ.",
        )
    process_due_scheduled_plan_change(db, org)
    if org.status == OrgStatus.past_due:
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail="Votre période payée est terminée. Finalisez le renouvellement de votre abonnement pour reprendre les analyses.",
        )

    current_month = _sync_billing_month(org)
    limits = get_effective_limits(db, org)
    max_req = limits["max_requests"]

    if max_req > 0 and org.requests_this_month >= max_req:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=(
                f"Quota mensuel atteint ({org.requests_this_month}/{max_req} analyses). "
                "Passez au plan supérieur ou ajoutez un pack de requêtes."
            ),
        )

    used_before = org.requests_this_month
    org.requests_this_month += 1
    if max_req > 0:
        warning_threshold = max(1, math.ceil(max_req * 0.8))
        category = (
            "quota_limit"
            if org.requests_this_month >= max_req
            else ("quota_warning" if used_before < warning_threshold <= org.requests_this_month else None)
        )
        if category:
            now = datetime.now(timezone.utc)
            month_start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
            already_notified = (
                db.query(AppNotification.id)
                .filter(
                    AppNotification.org_id == org.id,
                    AppNotification.category == category,
                    AppNotification.created_at >= month_start,
                )
                .first()
            )
            if not already_notified:
                is_limit = category == "quota_limit"
                notify_org_managers(
                    db,
                    org.id,
                    title_fr="Limite mensuelle atteinte" if is_limit else "Vous approchez de votre limite",
                    title_en="Monthly quota reached" if is_limit else "You are approaching your quota",
                    body_fr=(
                        f"Votre organisation a utilisé {org.requests_this_month}/{max_req} analyses ce mois-ci."
                        if is_limit
                        else f"Votre organisation a utilisé {org.requests_this_month}/{max_req} analyses (80 % du forfait)."
                    ),
                    body_en=(
                        f"Your organization used {org.requests_this_month}/{max_req} analyses this month."
                        if is_limit
                        else f"Your organization used {org.requests_this_month}/{max_req} analyses (80% of the plan quota)."
                    ),
                    category=category,
                    action_url="tab:subscription",
                    background_tasks=background_tasks,
                )

    usage = (
        db.query(OrgUsage)
        .filter(OrgUsage.org_id == org.id, OrgUsage.year_month == current_month)
        .first()
    )
    if usage:
        usage.request_count += 1
    else:
        db.add(OrgUsage(org_id=org.id, year_month=current_month, request_count=1))

    db.commit()
    return {
        "used": org.requests_this_month,
        "limit": max_req,
    }
