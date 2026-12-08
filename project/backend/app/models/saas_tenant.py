"""Tenant / Client Organization SaaS ORM models."""

from __future__ import annotations

import enum
import uuid
from datetime import datetime, timezone
from typing import TYPE_CHECKING

from sqlalchemy import (
    DateTime,
    Float,
    ForeignKey,
    Integer,
    Index,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy import Enum as SAEnum
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base

if TYPE_CHECKING:
    from app.models.saas_master import Plan


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class OrgStatus(str, enum.Enum):
    pending_verification = "pending_verification"
    onboarding = "onboarding"
    trial = "trial"
    active = "active"
    past_due = "past_due"
    expired = "expired"
    suspended = "suspended"
    cancelled = "cancelled"


class OrgMemberRole(str, enum.Enum):
    owner = "owner"
    admin = "admin"
    developer = "developer"
    viewer = "viewer"


class Organization(Base):
    """Organisation cliente (tenant isolé)."""

    __tablename__ = "organizations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    slug: Mapped[str] = mapped_column(String(120), unique=True, nullable=False, index=True)
    org_type: Mapped[str | None] = mapped_column(String(80), nullable=True)
    country: Mapped[str] = mapped_column(String(10), default="BJ", nullable=False)
    state_region: Mapped[str | None] = mapped_column(String(120), nullable=True)
    city: Mapped[str | None] = mapped_column(String(120), nullable=True)
    phone: Mapped[str | None] = mapped_column(String(50), nullable=True)
    currency: Mapped[str] = mapped_column(String(10), default="XOF", nullable=False)

    plan_id: Mapped[str] = mapped_column(ForeignKey("plans.id"), nullable=False)
    billing_cycle: Mapped[str] = mapped_column(String(15), default="monthly", nullable=False)
    intended_plan_slug: Mapped[str | None] = mapped_column(String(50), nullable=True)
    intended_billing_cycle: Mapped[str | None] = mapped_column(String(15), nullable=True)

    status: Mapped[OrgStatus] = mapped_column(
        SAEnum(OrgStatus, native_enum=False),
        default=OrgStatus.pending_verification,
        nullable=False,
    )
    trial_ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    sub_valid_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    has_used_trial: Mapped[bool] = mapped_column(default=False, nullable=False)
    created_via_admin: Mapped[bool] = mapped_column(default=False, nullable=False)
    is_suspended: Mapped[bool] = mapped_column(default=False, nullable=False)
    suspended_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_archived: Mapped[bool] = mapped_column(default=False, nullable=False)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    deletion_requested_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    scheduled_purge_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    onboarding_completed: Mapped[bool] = mapped_column(default=False, nullable=False)
    onboarding_step: Mapped[int] = mapped_column(Integer, default=3, nullable=False)  # 3=OTP, 4=Plan, 5=Payment

    # Effective quotas (plan + active add-ons, or custom overrides)
    max_requests: Mapped[int] = mapped_column(Integer, default=50, nullable=False)
    max_requests_per_day: Mapped[int] = mapped_column(Integer, default=-1, nullable=False)
    max_requests_per_week: Mapped[int] = mapped_column(Integer, default=-1, nullable=False)
    max_apps: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    max_members: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    history_days: Mapped[int] = mapped_column(Integer, default=7, nullable=False)

    # Compteurs : 1 analyse lancée = 1 requête (période / jour / semaine)
    requests_this_month: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    billing_month: Mapped[str | None] = mapped_column(String(7), nullable=True)
    requests_today: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    quota_day: Mapped[str | None] = mapped_column(String(10), nullable=True)
    requests_this_week: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    quota_week: Mapped[str | None] = mapped_column(String(10), nullable=True)
    expiry_warning_sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    scheduled_plan_slug: Mapped[str | None] = mapped_column(String(50), nullable=True)
    scheduled_cycle: Mapped[str | None] = mapped_column(String(15), nullable=True)
    scheduled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)

    plan: Mapped["Plan"] = relationship(back_populates="organizations")
    members: Mapped[list["OrgMember"]] = relationship(back_populates="organization", cascade="all, delete-orphan")
    usage_history: Mapped[list["OrgUsage"]] = relationship(back_populates="organization", cascade="all, delete-orphan")
    invitations: Mapped[list["OrgInvitation"]] = relationship(back_populates="organization", cascade="all, delete-orphan")
    role_permissions: Mapped[list["OrgRolePermission"]] = relationship(back_populates="organization", cascade="all, delete-orphan")
    addons: Mapped[list["OrgAddon"]] = relationship(back_populates="organization", cascade="all, delete-orphan")
    payments: Mapped[list["Payment"]] = relationship(back_populates="organization", cascade="all, delete-orphan")


class OrgMember(Base):
    """Membre d'une organisation (authentifié par email + password)."""

    __tablename__ = "org_members"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    first_name: Mapped[str] = mapped_column(String(100), nullable=False)
    last_name: Mapped[str] = mapped_column(String(100), nullable=False)
    full_name: Mapped[str] = mapped_column(String(200), nullable=False)
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    password_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    role: Mapped[OrgMemberRole] = mapped_column(
        SAEnum(OrgMemberRole, native_enum=False),
        default=OrgMemberRole.developer,
        nullable=False,
    )
    email_verified: Mapped[bool] = mapped_column(default=False, nullable=False)
    email_verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    is_active: Mapped[bool] = mapped_column(default=True, nullable=False)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    account_deletion_requested_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    account_purge_after: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Activation account setup (owner created by Master without a password):
    # a hashed bearer token (7-day expiry) lets the owner pick a password once.
    setup_token_hash: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    setup_token_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    all_apps_access: Mapped[bool] = mapped_column(default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    organization: Mapped["Organization"] = relationship(back_populates="members")
    app_accesses: Mapped[list["OrgMemberAppAccess"]] = relationship(
        back_populates="member", cascade="all, delete-orphan"
    )


class OrgSession(Base):
    """Revocable client session metadata; bearer tokens themselves are never stored."""

    __tablename__ = "org_sessions"

    session_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    member_id: Mapped[str] = mapped_column(ForeignKey("org_members.id", ondelete="CASCADE"), nullable=False, index=True)
    user_agent: Mapped[str | None] = mapped_column(Text, nullable=True)
    ip_address: Mapped[str | None] = mapped_column(String(64), nullable=True)
    is_impersonated: Mapped[bool] = mapped_column(default=False, nullable=False)
    impersonator_username: Mapped[str | None] = mapped_column(String(100), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class OrgAuditLog(Base):
    """Organization audit events; never store passwords, OTPs, or API tokens here."""

    __tablename__ = "org_audit_logs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    actor_member_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    actor_name: Mapped[str] = mapped_column(String(200), nullable=False)
    actor_email: Mapped[str] = mapped_column(String(255), nullable=False)
    action: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    resource_type: Mapped[str] = mapped_column(String(80), nullable=False)
    resource_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    summary: Mapped[str] = mapped_column(String(500), nullable=False)
    details_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    ip_address: Mapped[str | None] = mapped_column(String(64), nullable=True)
    user_agent: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, index=True)


class AppNotification(Base):
    """Localized in-app notification for a client member or Master user."""

    __tablename__ = "app_notifications"
    __table_args__ = (
        Index("ix_app_notifications_target_created", "target_type", "target_id", "created_at"),
        Index("ix_app_notifications_target_read", "target_type", "target_id", "read_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    target_type: Mapped[str] = mapped_column(String(20), nullable=False)  # client | master
    target_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    org_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    category: Mapped[str] = mapped_column(String(50), default="general", nullable=False)
    title_fr: Mapped[str] = mapped_column(String(200), nullable=False)
    title_en: Mapped[str] = mapped_column(String(200), nullable=False)
    body_fr: Mapped[str] = mapped_column(Text, nullable=False)
    body_en: Mapped[str] = mapped_column(Text, nullable=False)
    action_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, index=True)


class PushSubscription(Base):
    """Browser Web Push subscription owned by one authenticated portal account."""

    __tablename__ = "push_subscriptions"
    __table_args__ = (
        UniqueConstraint("endpoint", name="uq_push_subscription_endpoint"),
        Index("ix_push_subscriptions_target", "target_type", "target_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    target_type: Mapped[str] = mapped_column(String(20), nullable=False)  # client | master
    target_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    endpoint: Mapped[str] = mapped_column(String(2048), nullable=False)
    p256dh: Mapped[str] = mapped_column(String(256), nullable=False)
    auth: Mapped[str] = mapped_column(String(128), nullable=False)
    user_agent: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class EmailOtp(Base):
    """Code OTP à 6 chiffres pour vérification email lors de l'inscription."""

    __tablename__ = "email_otps"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    member_id: Mapped[str] = mapped_column(ForeignKey("org_members.id", ondelete="CASCADE"), nullable=False, index=True)
    email: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    code_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    purpose: Mapped[str] = mapped_column(String(40), default="register_verify", nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class OrgRolePermission(Base):
    """Matrice RBAC personnalisable par l'Owner de chaque organisation."""

    __tablename__ = "org_role_permissions"
    __table_args__ = (
        UniqueConstraint("org_id", "role", "permission_key", name="uq_org_role_perm"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    role: Mapped[str] = mapped_column(String(30), nullable=False)
    permission_key: Mapped[str] = mapped_column(String(100), nullable=False)
    granted: Mapped[bool] = mapped_column(default=True, nullable=False)

    organization: Mapped["Organization"] = relationship(back_populates="role_permissions")


class OrgUsage(Base):
    """Historique mensuel des requêtes par organisation."""

    __tablename__ = "org_usage"
    __table_args__ = (UniqueConstraint("org_id", "year_month", name="uq_org_usage_month"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    year_month: Mapped[str] = mapped_column(String(7), nullable=False)
    request_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)

    organization: Mapped["Organization"] = relationship(back_populates="usage_history")


class OrgInvitation(Base):
    """Invitations collaborateurs dans une organisation."""

    __tablename__ = "org_invitations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    email: Mapped[str] = mapped_column(String(255), nullable=False)
    role: Mapped[OrgMemberRole] = mapped_column(
        SAEnum(OrgMemberRole, native_enum=False),
        default=OrgMemberRole.developer,
        nullable=False,
    )
    token: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    invited_by: Mapped[str] = mapped_column(String(36), nullable=False)
    all_apps_access: Mapped[bool] = mapped_column(default=True, nullable=False)
    allowed_app_ids_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    organization: Mapped["Organization"] = relationship(back_populates="invitations")


class OrgMemberAppAccess(Base):
    """Association scopant les applications accessibles par un membre non-owner."""

    __tablename__ = "org_member_app_access"
    __table_args__ = (
        UniqueConstraint("member_id", "application_id", name="uq_member_app_access"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    member_id: Mapped[str] = mapped_column(ForeignKey("org_members.id", ondelete="CASCADE"), nullable=False, index=True)
    application_id: Mapped[str] = mapped_column(ForeignKey("applications.id", ondelete="CASCADE"), nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    member: Mapped["OrgMember"] = relationship(back_populates="app_accesses")


class OrgAddon(Base):
    """Add-ons actifs achetés par une organisation."""

    __tablename__ = "org_addons"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    feature: Mapped[str] = mapped_column(String(60), nullable=False)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    used_quantity: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    unit_price_usd: Mapped[float] = mapped_column(Float, nullable=False)
    currency: Mapped[str] = mapped_column(String(10), default="USD", nullable=False)
    valid_until: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    organization: Mapped["Organization"] = relationship(back_populates="addons")


class Payment(Base):
    """Transactions de paiement (PayPal, PawaPay, Sandbox, Manuel)."""

    __tablename__ = "payments"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    provider: Mapped[str] = mapped_column(String(30), nullable=False)
    provider_ref: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    amount: Mapped[float] = mapped_column(Float, nullable=False)
    currency: Mapped[str] = mapped_column(String(10), nullable=False)
    amount_usd: Mapped[float] = mapped_column(Float, nullable=False)
    billing_cycle: Mapped[str | None] = mapped_column(String(15), nullable=True)
    plan_slug: Mapped[str | None] = mapped_column(String(50), nullable=True)
    payment_type: Mapped[str] = mapped_column(String(30), default="subscription", nullable=False)
    metadata_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(30), default="pending", nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    organization: Mapped["Organization"] = relationship(back_populates="payments")
