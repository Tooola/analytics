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

    onboarding_completed: Mapped[bool] = mapped_column(default=False, nullable=False)
    onboarding_step: Mapped[int] = mapped_column(Integer, default=3, nullable=False)  # 3=OTP, 4=Plan, 5=Payment

    # Effective quotas (plan + active add-ons, or custom overrides)
    max_requests: Mapped[int] = mapped_column(Integer, default=50, nullable=False)
    max_apps: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    max_members: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    history_days: Mapped[int] = mapped_column(Integer, default=7, nullable=False)

    # Compteur mensuel : 1 analyse lancée = 1 requête
    requests_this_month: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    billing_month: Mapped[str | None] = mapped_column(String(7), nullable=True)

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
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    organization: Mapped["Organization"] = relationship(back_populates="members")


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
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    organization: Mapped["Organization"] = relationship(back_populates="invitations")


class OrgAddon(Base):
    """Add-ons actifs achetés par une organisation."""

    __tablename__ = "org_addons"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    feature: Mapped[str] = mapped_column(String(60), nullable=False)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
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
