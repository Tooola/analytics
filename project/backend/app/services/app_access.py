"""Per-member application access scoping helpers."""

from __future__ import annotations

import json
from typing import Iterable

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.models import Application
from app.models.saas_tenant import (
    Organization,
    OrgMember,
    OrgMemberAppAccess,
    OrgMemberRole,
)


def parse_app_ids_json(raw: str | None) -> list[str]:
    if not raw:
        return []
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):
        return []
    if not isinstance(data, list):
        return []
    return [str(item).strip() for item in data if str(item).strip()]


def validate_org_app_ids(db: Session, org: Organization, app_ids: Iterable[str] | None) -> list[str]:
    """Return deduplicated app IDs belonging strictly to `org`, or raise 400."""
    cleaned: list[str] = []
    seen: set[str] = set()
    for raw in app_ids or []:
        val = str(raw or "").strip()
        if val and val not in seen:
            seen.add(val)
            cleaned.append(val)
    if not cleaned:
        return []
    valid_rows = (
        db.query(Application.id)
        .filter(Application.organization_id == org.id, Application.id.in_(cleaned))
        .all()
    )
    valid_set = {row[0] for row in valid_rows}
    if len(valid_set) != len(cleaned):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Une ou plusieurs applications sélectionnées n'appartiennent pas à cette organisation.",
        )
    return cleaned


def get_member_accessible_app_ids(
    db: Session,
    member: OrgMember,
    org: Organization,
) -> set[str] | None:
    """Return `None` for unrestricted org-wide access, or the exact set of allowed `application.id`s."""
    role_val = member.role.value if hasattr(member.role, "value") else str(member.role)
    if role_val == OrgMemberRole.owner.value or getattr(member, "all_apps_access", True):
        return None
    rows = (
        db.query(OrgMemberAppAccess.application_id)
        .filter(
            OrgMemberAppAccess.org_id == org.id,
            OrgMemberAppAccess.member_id == member.id,
        )
        .all()
    )
    return {row[0] for row in rows}


def member_can_access_app(
    db: Session,
    member: OrgMember,
    org: Organization,
    application_id: str | None,
) -> bool:
    allowed = get_member_accessible_app_ids(db, member, org)
    if allowed is None:
        return True
    if not application_id:
        return False
    return application_id in allowed


def set_member_app_access(
    db: Session,
    member: OrgMember,
    org: Organization,
    *,
    all_apps_access: bool,
    app_ids: Iterable[str] | None,
) -> list[str]:
    """Update a member's app scoping and return the assigned app ID list (empty if unrestricted)."""
    role_val = member.role.value if hasattr(member.role, "value") else str(member.role)
    if role_val == OrgMemberRole.owner.value or all_apps_access:
        member.all_apps_access = True
        db.query(OrgMemberAppAccess).filter(OrgMemberAppAccess.member_id == member.id).delete(
            synchronize_session=False
        )
        return []

    validated = validate_org_app_ids(db, org, app_ids)
    member.all_apps_access = False
    db.query(OrgMemberAppAccess).filter(OrgMemberAppAccess.member_id == member.id).delete(
        synchronize_session=False
    )
    for app_id in validated:
        db.add(
            OrgMemberAppAccess(
                org_id=org.id,
                member_id=member.id,
                application_id=app_id,
            )
        )
    return validated


def grant_member_app_access(
    db: Session,
    member: OrgMember,
    org: Organization,
    application_id: str,
) -> None:
    """Grant access to a newly created application if the member is app-scoped."""
    role_val = member.role.value if hasattr(member.role, "value") else str(member.role)
    if role_val == OrgMemberRole.owner.value or getattr(member, "all_apps_access", True):
        return
    exists = (
        db.query(OrgMemberAppAccess.id)
        .filter(
            OrgMemberAppAccess.member_id == member.id,
            OrgMemberAppAccess.application_id == application_id,
        )
        .first()
    )
    if not exists:
        db.add(
            OrgMemberAppAccess(
                org_id=org.id,
                member_id=member.id,
                application_id=application_id,
            )
        )
