"""Master Admin SaaS ORM models — plans, currencies, add-ons, settings, CMS, contact leads."""

from __future__ import annotations

import enum
import uuid
from datetime import datetime, timezone
from typing import TYPE_CHECKING

from sqlalchemy import (
    DateTime,
    Float,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy import Enum as SAEnum
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base

if TYPE_CHECKING:
    from app.models.saas_tenant import Organization


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class PlanTier(str, enum.Enum):
    free = "free"
    starter = "starter"
    enterprise = "enterprise"
    custom = "custom"  # VIP / Sur-Mesure — back-office only


class Plan(Base):
    """Catalogue des plans tarifaires (base USD, converti dynamiquement par pays)."""

    __tablename__ = "plans"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    slug: Mapped[str] = mapped_column(String(50), unique=True, nullable=False, index=True)
    name_fr: Mapped[str] = mapped_column(String(120), nullable=False)
    name_en: Mapped[str] = mapped_column(String(120), nullable=False)
    description_fr: Mapped[str | None] = mapped_column(Text, nullable=True)
    description_en: Mapped[str | None] = mapped_column(Text, nullable=True)
    tier: Mapped[PlanTier] = mapped_column(SAEnum(PlanTier, native_enum=False), nullable=False)

    # Base pricing in USD (converted dynamically to target currency via currency_rates)
    monthly_price_usd: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    yearly_price_usd: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    base_currency: Mapped[str] = mapped_column(String(10), default="USD", nullable=False)

    # Quotas (-1 = unlimited)
    max_requests: Mapped[int] = mapped_column(Integer, default=50, nullable=False)
    max_requests_per_day: Mapped[int] = mapped_column(Integer, default=-1, nullable=False)
    max_requests_per_week: Mapped[int] = mapped_column(Integer, default=-1, nullable=False)
    max_apps: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    max_members: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    history_days: Mapped[int] = mapped_column(Integer, default=7, nullable=False)
    trial_days: Mapped[int] = mapped_column(Integer, default=14, nullable=False)

    # One-Time Pass options (non-recurring allocation using the plan's exact resources)
    one_time_enabled: Mapped[bool] = mapped_column(default=True, nullable=False)
    one_time_discount_percent: Mapped[float] = mapped_column(Float, default=25.0, nullable=False)
    one_time_duration_days: Mapped[int] = mapped_column(Integer, default=30, nullable=False)

    ai_enabled: Mapped[bool] = mapped_column(default=True, nullable=False)
    ai_priority: Mapped[bool] = mapped_column(default=False, nullable=False)
    support_level: Mapped[str] = mapped_column(String(40), default="community", nullable=False)
    features_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    addon_prices_json: Mapped[str | None] = mapped_column(Text, nullable=True)

    is_free: Mapped[bool] = mapped_column(default=False, nullable=False)
    is_custom: Mapped[bool] = mapped_column(default=False, nullable=False)  # True = VIP back-office only
    is_public: Mapped[bool] = mapped_column(default=True, nullable=False)
    is_featured: Mapped[bool] = mapped_column(default=False, nullable=False)
    is_active: Mapped[bool] = mapped_column(default=True, nullable=False)
    display_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)

    organizations: Mapped[list["Organization"]] = relationship(back_populates="plan")


class CurrencyRate(Base):
    """Taux de change configurables par le Master Admin (base = 1 USD)."""

    __tablename__ = "currency_rates"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    code: Mapped[str] = mapped_column(String(10), unique=True, nullable=False, index=True)  # USD, EUR, XOF, XAF, NGN, GHS, KES
    symbol: Mapped[str] = mapped_column(String(15), nullable=False)
    name_fr: Mapped[str] = mapped_column(String(80), nullable=False)
    name_en: Mapped[str] = mapped_column(String(80), nullable=False)
    rate_from_usd: Mapped[float] = mapped_column(Float, nullable=False)
    decimals: Mapped[int] = mapped_column(Integer, default=2, nullable=False)
    is_active: Mapped[bool] = mapped_column(default=True, nullable=False)
    rate_source: Mapped[str] = mapped_column(String(80), default="seed", nullable=False)
    rate_as_of: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    is_manual_override: Mapped[bool] = mapped_column(default=False, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)


class AddonCatalog(Base):
    """Catalogue d'add-ons géré depuis le Master Admin."""

    __tablename__ = "addon_catalog"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    feature: Mapped[str] = mapped_column(String(60), unique=True, nullable=False, index=True)
    label_fr: Mapped[str] = mapped_column(String(255), nullable=False)
    label_en: Mapped[str] = mapped_column(String(255), nullable=False)
    unit_fr: Mapped[str | None] = mapped_column(String(100), nullable=True)
    unit_en: Mapped[str | None] = mapped_column(String(100), nullable=True)
    unit_quantity: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    default_price_usd: Mapped[float] = mapped_column(Float, nullable=False)
    icon_lucide: Mapped[str] = mapped_column(String(50), default="Package", nullable=False)
    available_plans_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_active: Mapped[bool] = mapped_column(default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)


class PlatformSetting(Base):
    """Paramètres dynamiques plateforme (SMTP, PayPal, PawaPay, Groq, OTP, Trial, Identité)."""

    __tablename__ = "platform_settings"
    __table_args__ = (UniqueConstraint("group_name", "key", name="uq_setting_group_key"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    group_name: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    key: Mapped[str] = mapped_column(String(100), nullable=False)
    value: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_secret: Mapped[bool] = mapped_column(default=False, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)


class EmailTemplate(Base):
    """Localized, Master-editable e-mail templates with named placeholders."""

    __tablename__ = "email_templates"
    __table_args__ = (UniqueConstraint("template_key", "language", name="uq_email_template_language"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    template_key: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    language: Mapped[str] = mapped_column(String(5), nullable=False, default="fr")
    subject: Mapped[str] = mapped_column(String(255), nullable=False)
    text_body: Mapped[str] = mapped_column(Text, nullable=False)
    html_body: Mapped[str | None] = mapped_column(Text, nullable=True)
    updated_by: Mapped[str | None] = mapped_column(String(36), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)


class CmsContent(Base):
    """Contenu éditable de la Landing Page (FR / EN)."""

    __tablename__ = "cms_content"
    __table_args__ = (UniqueConstraint("section", "key", name="uq_cms_section_key"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    section: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    key: Mapped[str] = mapped_column(String(100), nullable=False)
    value_fr: Mapped[str | None] = mapped_column(Text, nullable=True)
    value_en: Mapped[str | None] = mapped_column(Text, nullable=True)
    updated_by: Mapped[str | None] = mapped_column(String(36), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)


class ContactLead(Base):
    """Demandes Sur-Mesure envoyées depuis le formulaire Contact de la Landing."""

    __tablename__ = "contact_leads"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    email: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    company: Mapped[str | None] = mapped_column(String(200), nullable=True)
    volume_estimate: Mapped[str | None] = mapped_column(String(80), nullable=True)
    message: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(30), default="new", nullable=False)  # new | contacted | converted | archived
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
