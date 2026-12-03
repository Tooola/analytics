"""Client session creation and audit-safe device metadata."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import Request
from sqlalchemy.orm import Session

from app.core.security import create_client_token
from app.models.saas_tenant import Organization, OrgMember, OrgSession
from app.services.audit_service import record_org_audit


def issue_client_session(
    db: Session,
    member: OrgMember,
    org: Organization,
    request: Request,
    *,
    impersonated: bool = False,
    impersonator_username: str | None = None,
    ttl_override_seconds: int | None = None,
) -> tuple[str, int]:
    session_id = str(uuid.uuid4())
    token, ttl = create_client_token(
        member.id,
        org.id,
        member.email,
        member.role.value if hasattr(member.role, "value") else str(member.role),
        email_verified=bool(member.email_verified),
        onboarding_completed=bool(org.onboarding_completed),
        impersonated=impersonated,
        ttl_override_seconds=ttl_override_seconds,
        session_id=session_id,
    )
    now = datetime.now(timezone.utc)
    db.add(
        OrgSession(
            session_id=session_id,
            org_id=org.id,
            member_id=member.id,
            user_agent=(request.headers.get("user-agent") or "")[:1000] or None,
            ip_address=request.client.host if request.client else None,
            is_impersonated=impersonated,
            impersonator_username=impersonator_username,
            created_at=now,
            last_seen_at=now,
            expires_at=now + timedelta(seconds=ttl),
        )
    )
    record_org_audit(
        db,
        org=org,
        actor=member,
        request=request,
        action="session.created",
        resource_type="session",
        resource_id=session_id,
        summary="Session d'assistance Master ouverte." if impersonated else "Session d'organisation ouverte.",
        details={"impersonated": impersonated, "impersonator_username": impersonator_username},
    )
    db.commit()
    return token, ttl


def session_to_dict(session: OrgSession, current_session_id: str | None) -> dict[str, Any]:
    return {
        "id": session.session_id,
        "user_agent": session.user_agent,
        "ip_address": session.ip_address,
        "is_current": session.session_id == current_session_id,
        "is_impersonated": session.is_impersonated,
        "impersonator_username": session.impersonator_username,
        "created_at": session.created_at.isoformat() if session.created_at else None,
        "last_seen_at": session.last_seen_at.isoformat() if session.last_seen_at else None,
        "expires_at": session.expires_at.isoformat() if session.expires_at else None,
        "revoked_at": session.revoked_at.isoformat() if session.revoked_at else None,
    }
