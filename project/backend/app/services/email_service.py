"""Email Service — Real SMTP (Brevo / Custom via PlatformConfig) + Console Dev Fallback."""

from __future__ import annotations

import smtplib
import ssl
import threading
from email.message import EmailMessage

from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.logging import get_logger
from app.services.platform_config import get_bool, get_int, get_setting

logger = get_logger("email_service")


def _build_otp_html(code: str, full_name: str, expire_minutes: int, lang: str = "fr") -> tuple[str, str, str]:
    if lang == "en":
        subject = f"{code} — Verify your Open Analytics AI account"
        text = (
            f"Hello {full_name},\n\n"
            f"Your verification code is: {code}\n"
            f"This code expires in {expire_minutes} minutes.\n\n"
            f"Open Analytics AI — ITTIQ"
        )
        html = f"""
        <div style="font-family:Inter,Arial,sans-serif;max-width:520px;margin:0 auto;padding:28px;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;">
          <h2 style="margin:0 0 8px;color:#0f172a;">Verify your email address</h2>
          <p style="color:#475569;font-size:14px;">Hello <strong>{full_name}</strong>, use the 6-digit code below to activate your Open Analytics AI workspace:</p>
          <div style="margin:24px 0;padding:18px;background:#f8fafc;border:1px dashed #6366f1;border-radius:12px;text-align:center;font-size:32px;font-weight:800;letter-spacing:8px;color:#4f46e5;">{code}</div>
          <p style="color:#64748b;font-size:12px;">This code expires in <strong>{expire_minutes} minutes</strong>. Never share it with anyone.</p>
        </div>
        """
        return subject, text, html

    subject = f"{code} — Code de vérification Open Analytics AI"
    text = (
        f"Bonjour {full_name},\n\n"
        f"Votre code de vérification est : {code}\n"
        f"Ce code expire dans {expire_minutes} minutes.\n\n"
        f"Open Analytics AI — ITTIQ"
    )
    html = f"""
    <div style="font-family:Inter,Arial,sans-serif;max-width:520px;margin:0 auto;padding:28px;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;">
      <h2 style="margin:0 0 8px;color:#0f172a;">Vérifiez votre adresse email</h2>
      <p style="color:#475569;font-size:14px;">Bonjour <strong>{full_name}</strong>, saisissez le code à 6 chiffres ci-dessous pour valider votre compte Open Analytics AI :</p>
      <div style="margin:24px 0;padding:18px;background:#f8fafc;border:1px dashed #6366f1;border-radius:12px;text-align:center;font-size:32px;font-weight:800;letter-spacing:8px;color:#4f46e5;">{code}</div>
      <p style="color:#64748b;font-size:12px;">Ce code expire dans <strong>{expire_minutes} minutes</strong>. Ne le partagez avec personne.</p>
    </div>
    """
    return subject, text, html


def send_email(
    db: Session,
    *,
    to_email: str,
    subject: str,
    text_body: str,
    html_body: str | None = None,
    dev_note: str | None = None,
) -> dict[str, str | bool]:
    """Send an email using dynamic SMTP settings (Brevo) with fast console fallback in dev."""
    host = get_setting(db, "smtp", "host", settings.smtp_host).strip()
    port = get_int(db, "smtp", "port", settings.smtp_port)
    user = get_setting(db, "smtp", "user", settings.smtp_user).strip()
    password = get_setting(db, "smtp", "password", settings.smtp_password)
    from_email = get_setting(db, "smtp", "from_email", settings.smtp_from).strip() or "support@civictinz.com"
    from_name = get_setting(db, "smtp", "from_name", settings.smtp_from_name).strip() or "Open Analytics AI"
    use_tls = get_bool(db, "smtp", "use_tls", settings.smtp_use_tls)
    console_fallback = get_bool(db, "smtp", "console_fallback", settings.smtp_console_fallback)

    is_dev = settings.app_env.lower() in ("development", "dev", "local", "testing", "test")
    if console_fallback or is_dev:
        banner = (
            "\n" + "=" * 62 + "\n"
            f"[EMAIL CONSOLE FALLBACK] To: {to_email}\n"
            f"Subject: {subject}\n"
            + (f"{dev_note}\n" if dev_note else "")
            + "=" * 62
        )
        print(banner, flush=True)
        logger.info("Console email preview for %s | %s", to_email, dev_note or subject)

    if not host or settings.app_env.lower() in ("testing", "test"):
        return {"sent_smtp": False, "console_logged": True}

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = f"{from_name} <{from_email}>"
    msg["To"] = to_email
    msg.set_content(text_body)
    if html_body:
        msg.add_alternative(html_body, subtype="html")

    def _deliver_smtp() -> None:
        try:
            if port == 465:
                context = ssl.create_default_context()
                with smtplib.SMTP_SSL(host, port, timeout=10, context=context) as server:
                    if user and password:
                        server.login(user, password)
                    server.send_message(msg)
            else:
                with smtplib.SMTP(host, port, timeout=10) as server:
                    if use_tls:
                        server.starttls(context=ssl.create_default_context())
                    if user and password:
                        server.login(user, password)
                    server.send_message(msg)
            logger.info("SMTP email sent to %s via %s:%d", to_email, host, port)
        except Exception as exc:
            logger.warning(
                "SMTP send failed for %s (%s). Console fallback active=%s",
                to_email,
                exc,
                console_fallback or is_dev,
            )

    threading.Thread(target=_deliver_smtp, daemon=True).start()
    return {"sent_smtp": "queued", "console_logged": bool(console_fallback or is_dev)}


def send_otp_email(
    db: Session,
    *,
    to_email: str,
    full_name: str,
    code: str,
    expire_minutes: int = 10,
    lang: str = "fr",
) -> dict[str, str | bool]:
    from app.services.email_templates import render_email

    try:
        message = render_email(
            db,
            "otp_verification",
            lang,
            {"full_name": full_name, "code": code, "expire_minutes": expire_minutes},
        )
        subject, text, html = message["subject"], message["text_body"], message["html_body"]
    except Exception:  # pragma: no cover - template fallback must never block auth
        subject, text, html = _build_otp_html(code, full_name, expire_minutes, lang=lang)
    return send_email(
        db,
        to_email=to_email,
        subject=subject,
        text_body=text,
        html_body=html,
        dev_note=f"OTP CODE: {code}  (expires in {expire_minutes} min)",
    )
