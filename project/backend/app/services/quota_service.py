"""Quota Enforcement, Consumption Tracking & Default Org RBAC Service.

Business rules:
  - 1 analysis call = 1 request consumed (whether include_ai is True or False).
  - Monthly counter resets cleanly when billing_month != current YYYY-MM.
  - Effective limits include active non-expired org_addons.
"""

from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone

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
        "upload_analyze_files": True,
        "export_presentation": True,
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
        "upload_analyze_files": True,
        "export_presentation": True,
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
        "upload_analyze_files": False,
        "export_presentation": False,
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
        "upload_analyze_files": False,
        "export_presentation": False,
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

    extra_export_credits = 0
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
        elif addon.feature == "extraExports":
            extra_export_credits += max(0, int(addon.quantity or 0) - int(addon.used_quantity or 0))

    return {
        "max_requests": max_requests,
        "max_requests_per_day": org.max_requests_per_day,
        "max_requests_per_week": org.max_requests_per_week,
        "max_apps": max_apps,
        "max_members": max_members,
        "history_days": history_days,
        "extra_export_credits": extra_export_credits,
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
    org.max_requests_per_day = plan.max_requests_per_day
    org.max_requests_per_week = plan.max_requests_per_week
    org.max_apps = plan.max_apps
    org.max_members = plan.max_members
    org.history_days = plan.history_days
    org.trial_ends_at = None
    org.expiry_warning_sent_at = None
    org.status = OrgStatus.active if plan.is_free else OrgStatus.past_due
    org.sub_valid_until = None
    org.scheduled_plan_slug = None
    org.scheduled_cycle = None
    org.scheduled_at = None
    db.commit()
    return True


def is_org_read_only(org: Organization) -> bool:
    """Return True when the organization has reached end-of-period and is locked in read-only mode."""
    return org.status in (OrgStatus.expired, OrgStatus.past_due)


def sync_organization_expiration(
    db: Session,
    org: Organization,
    background_tasks: BackgroundTasks | None = None,
) -> bool:
    """Synchronize scheduled downgrades, pre-expiry warnings, and strict expiration lockouts."""
    process_due_scheduled_plan_change(db, org)
    if (
        org.is_archived
        or org.deletion_requested_at
        or org.is_suspended
        or not org.onboarding_completed
        or org.sub_valid_until is None
    ):
        return False

    valid_until = org.sub_valid_until
    if valid_until.tzinfo is None:
        valid_until = valid_until.replace(tzinfo=timezone.utc)
    now = datetime.now(timezone.utc)

    if valid_until <= now:
        if org.status in (
            OrgStatus.expired,
            OrgStatus.past_due,
            OrgStatus.suspended,
            OrgStatus.cancelled,
        ):
            return False
        is_one_time_or_trial = (
            org.billing_cycle == "one_time"
            or org.status == OrgStatus.trial
            or bool(org.plan and org.plan.is_free)
        )
        org.status = OrgStatus.expired if is_one_time_or_trial else OrgStatus.past_due
        already_notified = (
            db.query(AppNotification.id)
            .filter(
                AppNotification.org_id == org.id,
                AppNotification.category == "subscription_expired",
                AppNotification.created_at >= valid_until - timedelta(minutes=5),
            )
            .first()
        )
        if not already_notified:
            notify_org_managers(
                db,
                org.id,
                title_fr="Période expirée — Mode lecture seule activé",
                title_en="Period expired — Read-only mode enabled",
                body_fr=(
                    "Votre période allouée est arrivée à expiration. Vos historiques et documents restent "
                    "consultables en lecture seule ; prolongez ou activez un plan pour relancer vos analyses."
                ),
                body_en=(
                    "Your allocated period has expired. History and exported decks remain readable in "
                    "read-only mode; renew or activate a plan to resume analyses."
                ),
                category="subscription_expired",
                action_url="tab:subscription",
                background_tasks=background_tasks,
            )
        db.commit()
        return True

    seconds_left = (valid_until - now).total_seconds()
    if (
        0 < seconds_left <= 7 * 86400
        and org.status in (OrgStatus.active, OrgStatus.trial)
        and not org.expiry_warning_sent_at
    ):
        days_left = max(1, math.ceil(seconds_left / 86400))
        org.expiry_warning_sent_at = now
        notify_org_managers(
            db,
            org.id,
            title_fr=f"Votre période expire dans {days_left} jour(s)",
            title_en=f"Your period expires in {days_left} day(s)",
            body_fr=(
                f"Il reste {days_left} jour(s) avant la fin de votre période. Passé ce délai, vos ressources "
                "seront bloquées et votre espace passera en lecture seule."
            ),
            body_en=(
                f"{days_left} day(s) remain before your period ends. Afterward, active resources are locked "
                "and your workspace becomes read-only."
            ),
            category="subscription_expiring_soon",
            action_url="tab:subscription",
            background_tasks=background_tasks,
        )
        db.commit()
    return False


def require_writable_org(
    db: Session,
    org: Organization,
    background_tasks: BackgroundTasks | None = None,
) -> None:
    """Reject mutations with HTTP 402 once the paid or trial period has expired."""
    sync_organization_expiration(db, org, background_tasks)
    if is_org_read_only(org):
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail=(
                "Votre période est expirée : toutes les ressources sont en lecture seule. "
                "Prolongez ou choisissez un plan pour réactiver votre espace."
            ),
        )


def _sync_quota_windows(org: Organization, now: datetime | None = None) -> tuple[str, str, str]:
    now = now or datetime.now(timezone.utc)
    current_month = now.strftime("%Y-%m")
    current_day = now.strftime("%Y-%m-%d")
    current_week = now.strftime("%G-W%V")
    if org.billing_month != current_month:
        org.billing_month = current_month
        org.requests_this_month = 0
    if org.quota_day != current_day:
        org.quota_day = current_day
        org.requests_today = 0
    if org.quota_week != current_week:
        org.quota_week = current_week
        org.requests_this_week = 0
    return current_day, current_week, current_month


def check_and_consume_quota(
    db: Session,
    org_id: str,
    background_tasks: BackgroundTasks | None = None,
) -> dict[str, int]:
    """Verify org status, expiry, daily/weekly anti-pump caps, and period quota, then increment usage."""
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
    sync_organization_expiration(db, org, background_tasks)
    if is_org_read_only(org):
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail=(
                "Votre période payée ou d'essai est terminée : toutes les ressources sont en lecture seule. "
                "Prolongez ou activez un plan pour reprendre les analyses."
            ),
        )

    _, _, current_month = _sync_quota_windows(org)
    limits = get_effective_limits(db, org)
    max_day = limits["max_requests_per_day"]
    max_week = limits["max_requests_per_week"]
    max_req = limits["max_requests"]

    if max_day > 0 and org.requests_today >= max_day:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=(
                f"Quota journalier atteint ({org.requests_today}/{max_day} analyses aujourd'hui). "
                "Revenez demain ou passez à un forfait supérieur."
            ),
        )

    if max_week > 0 and org.requests_this_week >= max_week:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=(
                f"Quota hebdomadaire atteint ({org.requests_this_week}/{max_week} analyses cette semaine). "
                "Revenez la semaine prochaine ou passez à un forfait supérieur."
            ),
        )

    if max_req > 0 and org.requests_this_month >= max_req:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=(
                f"Quota de la période atteint ({org.requests_this_month}/{max_req} analyses). "
                "Passez au plan supérieur ou ajoutez un pack de requêtes."
            ),
        )

    used_before = org.requests_this_month
    org.requests_today += 1
    org.requests_this_week += 1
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
        "used_today": org.requests_today,
        "limit_day": max_day,
        "used_week": org.requests_this_week,
        "limit_week": max_week,
    }
