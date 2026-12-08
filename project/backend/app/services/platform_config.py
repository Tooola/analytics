"""Dynamic Platform Configuration Service.

Reads settings from the `platform_settings` database table (with encrypted
secrets) and falls back cleanly to environment settings (`app.core.config`).
Changes made via the Master Admin take effect immediately without restart.
"""

from __future__ import annotations

from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.security import decrypt_secret, encrypt_secret
from app.models.saas_master import PlatformSetting


_ENV_FALLBACKS: dict[tuple[str, str], str] = {
    ("smtp", "host"): settings.smtp_host,
    ("smtp", "port"): str(settings.smtp_port),
    ("smtp", "user"): settings.smtp_user,
    ("smtp", "password"): settings.smtp_password,
    ("smtp", "from_email"): settings.smtp_from,
    ("smtp", "from_name"): settings.smtp_from_name,
    ("smtp", "use_tls"): "true" if settings.smtp_use_tls else "false",
    ("smtp", "console_fallback"): "true" if settings.smtp_console_fallback else "false",
    ("payment", "paypal_enabled"): "true" if settings.paypal_enabled else "false",
    ("payment", "paypal_client_id"): settings.paypal_client_id,
    ("payment", "paypal_secret"): settings.paypal_secret,
    ("payment", "paypal_mode"): settings.paypal_mode,
    ("payment", "paypal_url"): settings.paypal_url,
    ("payment", "paypal_webhook_id"): settings.paypal_webhook_id,
    ("payment", "pawapay_enabled"): "true" if settings.pawapay_enabled else "false",
    ("payment", "pawapay_api_url"): settings.pawapay_api_url,
    ("payment", "pawapay_api_key"): settings.pawapay_api_key,
    ("payment", "pawapay_webhook_secret"): settings.pawapay_webhook_secret,
    ("payment", "sandbox_checkout_enabled"): "true" if settings.sandbox_checkout_enabled else "false",
    ("payment", "fx_buffer_percent"): "2.0",
    ("one_time", "enabled"): "true",
    ("one_time", "default_discount_percent"): "25",
    ("one_time", "duration_presets"): "7,14,30,60,90",
    ("one_time", "badge_text_fr"): "",
    ("one_time", "badge_text_en"): "",
    ("otp", "expire_minutes"): "10",
    ("otp", "resend_cooldown_seconds"): "60",
    ("otp", "max_attempts"): "5",
    ("otp", "required_on_login"): "true",
    ("trial", "default_days"): "14",
    ("retention", "account_deletion_grace_days"): "30",
    ("retention", "session_history_days"): "180",
    ("retention", "audit_log_days"): "365",
    ("ai", "provider"): settings.ai_provider,
    ("ai", "groq_api_key"): settings.groq_api_key or "",
    ("identity", "platform_name"): settings.app_name,
}


def get_setting(db: Session, group_name: str, key: str, default: str = "") -> str:
    """Resolve a single platform setting: DB overrides .env fallback."""
    row = (
        db.query(PlatformSetting)
        .filter(PlatformSetting.group_name == group_name, PlatformSetting.key == key)
        .first()
    )
    if row and row.value not in (None, ""):
        return decrypt_secret(row.value) if row.is_secret else row.value
    return _ENV_FALLBACKS.get((group_name, key), default)


def get_bool(db: Session, group_name: str, key: str, default: bool = False) -> bool:
    raw = get_setting(db, group_name, key, "true" if default else "false").strip().lower()
    return raw in ("1", "true", "yes", "on")


def get_int(db: Session, group_name: str, key: str, default: int = 0) -> int:
    try:
        return int(get_setting(db, group_name, key, str(default)))
    except (TypeError, ValueError):
        return default


def get_float(db: Session, group_name: str, key: str, default: float = 0.0) -> float:
    try:
        return float(get_setting(db, group_name, key, str(default)))
    except (TypeError, ValueError):
        return default


def set_setting(
    db: Session,
    group_name: str,
    key: str,
    value: str,
    *,
    is_secret: bool = False,
) -> PlatformSetting:
    """Create or update a platform setting (encrypting secrets at rest)."""
    stored = encrypt_secret(value) if is_secret else value
    row = (
        db.query(PlatformSetting)
        .filter(PlatformSetting.group_name == group_name, PlatformSetting.key == key)
        .first()
    )
    if row:
        row.value = stored
        row.is_secret = is_secret
    else:
        row = PlatformSetting(
            group_name=group_name,
            key=key,
            value=stored,
            is_secret=is_secret,
        )
        db.add(row)
    db.commit()
    db.refresh(row)
    return row
