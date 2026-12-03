"""Organization audit logging helpers with secret-safe metadata."""

from __future__ import annotations

import json
from typing import Any

from fastapi import Request
from sqlalchemy.orm import Session

from app.models.saas_tenant import Organization, OrgAuditLog, OrgMember


def record_org_audit(
    db: Session,
    *,
    org: Organization,
    actor: OrgMember,
    request: Request,
    action: str,
    resource_type: str,
    resource_id: str | None,
    summary: str,
    details: dict[str, Any] | None = None,
) -> None:
    """Append one event; callers commit it with their business transaction."""
    db.add(
        OrgAuditLog(
            org_id=org.id,
            actor_member_id=actor.id,
            actor_name=actor.full_name,
            actor_email=actor.email,
            action=action[:80],
            resource_type=resource_type[:80],
            resource_id=resource_id,
            summary=summary[:500],
            details_json=json.dumps(details or {}, ensure_ascii=False, default=str),
            ip_address=request.client.host if request.client else None,
            user_agent=(request.headers.get("user-agent") or "")[:1000] or None,
        )
    )
