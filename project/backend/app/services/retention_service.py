"""Retention and closure enforcement.

There is no external scheduler in the default deployment, so the policy is
applied at startup and whenever the Master opens a dashboard view. All
operations are idempotent and safe to run repeatedly.
"""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy.orm import Session

from app.models.saas_tenant import (
    EmailOtp,
    Organization,
    OrgMember,
    OrgMemberRole,
    OrgSession,
)


def apply_due_retention(db: Session) -> dict[str, int]:
    """Purge member accounts past their grace period and archive closed orgs.

    Organizations are never hard-deleted here: payment/accounting records must
    follow their own statutory retention period and a superadmin performs the
    explicit purge once that period has elapsed.
    """
    now = datetime.now(timezone.utc)
    members_deleted = 0
    orgs_archived = 0

    due_members = (
        db.query(OrgMember)
        .filter(
            OrgMember.account_purge_after.is_not(None),
            OrgMember.account_purge_after <= now,
            OrgMember.role != OrgMemberRole.owner,
        )
        .all()
    )
    for member in due_members:
        db.query(EmailOtp).filter(EmailOtp.member_id == member.id).delete(synchronize_session=False)
        db.query(OrgSession).filter(OrgSession.member_id == member.id).delete(synchronize_session=False)
        db.delete(member)
        members_deleted += 1

    due_orgs = (
        db.query(Organization)
        .filter(
            Organization.deletion_requested_at.is_not(None),
            Organization.scheduled_purge_at.is_not(None),
            Organization.scheduled_purge_at <= now,
            Organization.is_archived.is_(False),
        )
        .all()
    )
    for org in due_orgs:
        org.is_archived = True
        org.archived_at = org.archived_at or now
        orgs_archived += 1

    if members_deleted or orgs_archived:
        db.commit()

    return {"members_deleted": members_deleted, "organizations_archived": orgs_archived}
