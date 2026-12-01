"""Quota Enforcement, Consumption Tracking & Default Org RBAC Service.

Business rules:
  - 1 analysis call = 1 request consumed (whether include_ai is True or False).
  - Monthly counter resets cleanly when billing_month != current YYYY-MM.
  - Effective limits include active non-expired org_addons.
"""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.models.saas_tenant import (
    Organization,
    OrgAddon,
    OrgRolePermission,
    OrgStatus,
    OrgUsage,
)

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


def _sync_billing_month(org: Organization) -> str:
    current_month = datetime.now(timezone.utc).strftime("%Y-%m")
    if org.billing_month != current_month:
        org.billing_month = current_month
        org.requests_this_month = 0
    return current_month


def check_and_consume_quota(db: Session, org_id: str) -> dict[str, int]:
    """Verify org status and monthly request quota, then increment usage by 1."""
    org = db.query(Organization).filter(Organization.id == org_id).first()
    if not org:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organisation introuvable.")
    if org.is_suspended or org.status == OrgStatus.suspended:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Organisation suspendue. Veuillez contacter ITTIQ.",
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

    org.requests_this_month += 1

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
