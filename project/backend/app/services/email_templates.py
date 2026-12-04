"""Localized, Master-editable e-mail templates.

Templates are stored in the ``email_templates`` table (one row per template
key + language). When no database override exists, the defaults below are
used. Placeholders use ``{{ name }}`` syntax and missing values render as an
empty string, so a partially filled context never breaks delivery.
"""

from __future__ import annotations

import html
import re
from typing import Any

from sqlalchemy.orm import Session

from app.models.saas_master import EmailTemplate

_PLACEHOLDER_RE = re.compile(r"\{\{\s*([a-zA-Z0-9_]+)\s*\}\}")


def _html_wrap(title: str, body: str) -> str:
    return (
        "<div style=\"font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;"
        "padding:28px;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;\">"
        f"<h2 style=\"margin:0 0 12px;color:#0f172a;\">{html.escape(title)}</h2>"
        f"<div style=\"color:#475569;font-size:14px;line-height:1.6;\">{body}</div>"
        "<p style=\"margin-top:24px;color:#94a3b8;font-size:11px;\">Open Analytics AI — ITTIQ</p>"
        "</div>"
    )


DEFAULT_TEMPLATES: dict[str, dict[str, Any]] = {
    "org_owner_setup": {
        "label_fr": "Activation du compte propriétaire",
        "label_en": "Owner account activation",
        "placeholders": ("full_name", "org_name", "setup_url", "expire_days"),
        "fr": {
            "subject": "Activez votre compte {{ org_name }} — Open Analytics AI",
            "text_body": (
                "Bonjour {{ full_name }},\n\n"
                "Votre espace {{ org_name }} a été créé par notre équipe. "
                "Choisissez votre mot de passe pour activer votre compte :\n\n"
                "{{ setup_url }}\n\n"
                "Ce lien expire dans {{ expire_days }} jours. "
                "Si vous n'êtes pas à l'origine de cette demande, ignorez cet email.\n\n"
                "Open Analytics AI — ITTIQ"
            ),
            "html_body": _html_wrap(
                "Activez votre compte",
                "<p>Bonjour <strong>{{ full_name }}</strong>, votre espace "
                "<strong>{{ org_name }}</strong> a été créé par notre équipe. "
                "Choisissez votre mot de passe pour activer votre compte :</p>"
                "<p style=\"margin:24px 0;text-align:center;\">"
                "<a href=\"{{ setup_url }}\" style=\"display:inline-block;padding:12px 24px;"
                "background:#4f46e5;color:#ffffff;text-decoration:none;border-radius:10px;"
                "font-weight:700;\">Choisir mon mot de passe</a></p>"
                "<p style=\"font-size:12px;color:#94a3b8;\">Ce lien expire dans "
                "<strong>{{ expire_days }} jours</strong>. Si vous n'êtes pas à l'origine "
                "de cette demande, ignorez cet email.</p>",
            ),
        },
        "en": {
            "subject": "Activate your {{ org_name }} account — Open Analytics AI",
            "text_body": (
                "Hello {{ full_name }},\n\n"
                "Your {{ org_name }} workspace was created by our team. "
                "Choose a password to activate your account:\n\n"
                "{{ setup_url }}\n\n"
                "This link expires in {{ expire_days }} days. "
                "If you did not request this, ignore this email.\n\n"
                "Open Analytics AI — ITTIQ"
            ),
            "html_body": _html_wrap(
                "Activate your account",
                "<p>Hello <strong>{{ full_name }}</strong>, your "
                "<strong>{{ org_name }}</strong> workspace was created by our team. "
                "Choose a password to activate your account:</p>"
                "<p style=\"margin:24px 0;text-align:center;\">"
                "<a href=\"{{ setup_url }}\" style=\"display:inline-block;padding:12px 24px;"
                "background:#4f46e5;color:#ffffff;text-decoration:none;border-radius:10px;"
                "font-weight:700;\">Choose my password</a></p>"
                "<p style=\"font-size:12px;color:#94a3b8;\">This link expires in "
                "<strong>{{ expire_days }} days</strong>. If you did not request this, "
                "ignore this email.</p>",
            ),
        },
    },
    "otp_verification": {
        "label_fr": "Code de vérification (OTP)",
        "label_en": "Verification code (OTP)",
        "placeholders": ("full_name", "code", "expire_minutes"),
        "fr": {
            "subject": "{{ code }} — Code de vérification Open Analytics AI",
            "text_body": (
                "Bonjour {{ full_name }},\n\n"
                "Votre code de vérification est : {{ code }}\n"
                "Ce code expire dans {{ expire_minutes }} minutes.\n\n"
                "Open Analytics AI — ITTIQ"
            ),
            "html_body": _html_wrap(
                "Vérifiez votre adresse email",
                "<p>Bonjour <strong>{{ full_name }}</strong>, utilisez le code ci-dessous :</p>"
                "<div style=\"margin:24px 0;padding:18px;background:#f8fafc;border:1px dashed #6366f1;"
                "border-radius:12px;text-align:center;font-size:32px;font-weight:800;"
                "letter-spacing:8px;color:#4f46e5;\">{{ code }}</div>"
                "<p>Ce code expire dans <strong>{{ expire_minutes }} minutes</strong>. "
                "Ne le partagez avec personne.</p>",
            ),
        },
        "en": {
            "subject": "{{ code }} — Verify your Open Analytics AI account",
            "text_body": (
                "Hello {{ full_name }},\n\n"
                "Your verification code is: {{ code }}\n"
                "This code expires in {{ expire_minutes }} minutes.\n\n"
                "Open Analytics AI — ITTIQ"
            ),
            "html_body": _html_wrap(
                "Verify your email address",
                "<p>Hello <strong>{{ full_name }}</strong>, use the code below:</p>"
                "<div style=\"margin:24px 0;padding:18px;background:#f8fafc;border:1px dashed #6366f1;"
                "border-radius:12px;text-align:center;font-size:32px;font-weight:800;"
                "letter-spacing:8px;color:#4f46e5;\">{{ code }}</div>"
                "<p>This code expires in <strong>{{ expire_minutes }} minutes</strong>. "
                "Never share it with anyone.</p>",
            ),
        },
    },
    "master_otp": {
        "label_fr": "Code de connexion Master (OTP)",
        "label_en": "Master login code (OTP)",
        "placeholders": ("full_name", "code", "expire_minutes"),
        "fr": {
            "subject": "{{ code }} — Code de connexion Master Open Analytics AI",
            "text_body": (
                "Bonjour {{ full_name }},\n\n"
                "Votre code de connexion Master est : {{ code }}\n"
                "Il expire dans {{ expire_minutes }} minutes. Ne le partagez avec personne.\n\n"
                "Open Analytics AI — ITTIQ"
            ),
            "html_body": _html_wrap(
                "Connexion Master",
                "<p>Bonjour <strong>{{ full_name }}</strong>, utilisez le code ci-dessous "
                "pour vous connecter à la console Master :</p>"
                "<div style=\"margin:24px 0;padding:18px;background:#f8fafc;border:1px dashed #6366f1;"
                "border-radius:12px;text-align:center;font-size:32px;font-weight:800;"
                "letter-spacing:8px;color:#4f46e5;\">{{ code }}</div>"
                "<p>Ce code expire dans <strong>{{ expire_minutes }} minutes</strong>. "
                "Ne le partagez avec personne.</p>",
            ),
        },
        "en": {
            "subject": "{{ code }} — Open Analytics AI Master login code",
            "text_body": (
                "Hello {{ full_name }},\n\n"
                "Your Master login code is: {{ code }}\n"
                "It expires in {{ expire_minutes }} minutes. Never share it.\n\n"
                "Open Analytics AI — ITTIQ"
            ),
            "html_body": _html_wrap(
                "Master sign-in",
                "<p>Hello <strong>{{ full_name }}</strong>, use the code below to sign in "
                "to the Master console:</p>"
                "<div style=\"margin:24px 0;padding:18px;background:#f8fafc;border:1px dashed #6366f1;"
                "border-radius:12px;text-align:center;font-size:32px;font-weight:800;"
                "letter-spacing:8px;color:#4f46e5;\">{{ code }}</div>"
                "<p>This code expires in <strong>{{ expire_minutes }} minutes</strong>. "
                "Never share it with anyone.</p>",
            ),
        },
    },
    "password_reset_otp": {
        "label_fr": "Réinitialisation mot de passe (OTP)",
        "label_en": "Password reset code (OTP)",
        "placeholders": ("full_name", "code", "expire_minutes"),
        "fr": {
            "subject": "{{ code }} — Réinitialisation de votre mot de passe Open Analytics AI",
            "text_body": (
                "Bonjour {{ full_name }},\n\n"
                "Vous avez demandé la réinitialisation de votre mot de passe.\n"
                "Votre code de vérification est : {{ code }}\n"
                "Ce code expire dans {{ expire_minutes }} minutes.\n\n"
                "Si vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail.\n\n"
                "Open Analytics AI — ITTIQ"
            ),
            "html_body": _html_wrap(
                "Réinitialisation du mot de passe",
                "<p>Bonjour <strong>{{ full_name }}</strong>, utilisez le code ci-dessous "
                "pour réinitialiser votre mot de passe :</p>"
                "<div style=\"margin:24px 0;padding:18px;background:#f8fafc;border:1px dashed #6366f1;"
                "border-radius:12px;text-align:center;font-size:32px;font-weight:800;"
                "letter-spacing:8px;color:#4f46e5;\">{{ code }}</div>"
                "<p>Ce code expire dans <strong>{{ expire_minutes }} minutes</strong>. "
                "Si vous n'êtes pas à l'origine de cette demande, ignorez simplement cet e-mail.</p>",
            ),
        },
        "en": {
            "subject": "{{ code }} — Reset your Open Analytics AI password",
            "text_body": (
                "Hello {{ full_name }},\n\n"
                "You requested a password reset.\n"
                "Your verification code is: {{ code }}\n"
                "It expires in {{ expire_minutes }} minutes.\n\n"
                "If you did not request this, you can safely ignore this email.\n\n"
                "Open Analytics AI — ITTIQ"
            ),
            "html_body": _html_wrap(
                "Password reset",
                "<p>Hello <strong>{{ full_name }}</strong>, use the code below "
                "to reset your password:</p>"
                "<div style=\"margin:24px 0;padding:18px;background:#f8fafc;border:1px dashed #6366f1;"
                "border-radius:12px;text-align:center;font-size:32px;font-weight:800;"
                "letter-spacing:8px;color:#4f46e5;\">{{ code }}</div>"
                "<p>This code expires in <strong>{{ expire_minutes }} minutes</strong>. "
                "If you did not request this, simply ignore this email.</p>",
            ),
        },
    },
    "app_integration_guide": {
        "label_fr": "Guide d'intégration application",
        "label_en": "Application integration guide",
        "placeholders": (
            "recipient_name",
            "organization",
            "role",
            "apps_summary",
            "api_base_url",
            "guide_html",
            "guide_text",
        ),
        "fr": {
            "subject": "Guide d'intégration — {{ organization }} ({{ apps_summary }})",
            "text_body": (
                "Bonjour {{ recipient_name }},\n\n"
                "Voici votre guide d'intégration pour {{ organization }} (rôle : {{ role }}).\n\n"
                "{{ guide_text }}\n"
            ),
            "html_body": _html_wrap(
                "Guide d'intégration — {{ organization }}",
                "<p>Bonjour <strong>{{ recipient_name }}</strong>,</p>"
                "<p>Votre accès à <strong>{{ organization }}</strong> (rôle « {{ role }} ») couvre : "
                "<strong>{{ apps_summary }}</strong>.</p>"
                "{{ guide_html }}",
            ),
        },
        "en": {
            "subject": "Integration guide — {{ organization }} ({{ apps_summary }})",
            "text_body": (
                "Hello {{ recipient_name }},\n\n"
                "Here is your integration guide for {{ organization }} (role: {{ role }}).\n\n"
                "{{ guide_text }}\n"
            ),
            "html_body": _html_wrap(
                "Integration guide — {{ organization }}",
                "<p>Hello <strong>{{ recipient_name }}</strong>,</p>"
                "<p>Your access on <strong>{{ organization }}</strong> (role “{{ role }}”) covers: "
                "<strong>{{ apps_summary }}</strong>.</p>"
                "{{ guide_html }}",
            ),
        },
    },
    "team_invitation": {
        "label_fr": "Invitation d'un membre",
        "label_en": "Team member invitation",
        "placeholders": ("inviter", "organization", "role", "invite_url"),
        "fr": {
            "subject": "Invitation à rejoindre {{ organization }} — Open Analytics AI",
            "text_body": (
                "Bonjour,\n\n{{ inviter }} vous invite à rejoindre {{ organization }} "
                "avec le rôle « {{ role }} ».\nAccepter l'invitation : {{ invite_url }}\n"
            ),
            "html_body": _html_wrap(
                "Invitation à rejoindre {{ organization }}",
                "<p><strong>{{ inviter }}</strong> vous invite à rejoindre "
                "<strong>{{ organization }}</strong> avec le rôle « {{ role }} ».</p>"
                "<p style=\"margin:22px 0;\"><a href=\"{{ invite_url }}\" "
                "style=\"display:inline-block;padding:12px 20px;border-radius:10px;"
                "background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:700;\">"
                "Accepter l'invitation</a></p>"
                "<p style=\"font-size:12px;color:#64748b;\">Si le bouton ne fonctionne pas, "
                "copiez ce lien : {{ invite_url }}</p>",
            ),
        },
        "en": {
            "subject": "Invitation to join {{ organization }} — Open Analytics AI",
            "text_body": (
                "Hello,\n\n{{ inviter }} invited you to join {{ organization }} "
                "as a {{ role }}.\nAccept the invitation: {{ invite_url }}\n"
            ),
            "html_body": _html_wrap(
                "Invitation to join {{ organization }}",
                "<p><strong>{{ inviter }}</strong> invited you to join "
                "<strong>{{ organization }}</strong> as a {{ role }}.</p>"
                "<p style=\"margin:22px 0;\"><a href=\"{{ invite_url }}\" "
                "style=\"display:inline-block;padding:12px 20px;border-radius:10px;"
                "background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:700;\">"
                "Accept invitation</a></p>"
                "<p style=\"font-size:12px;color:#64748b;\">If the button does not work, "
                "copy this link: {{ invite_url }}</p>",
            ),
        },
    },
    "account_deletion_scheduled": {
        "label_fr": "Suppression programmée",
        "label_en": "Deletion scheduled",
        "placeholders": ("full_name", "scope", "purge_after"),
        "fr": {
            "subject": "Demande de suppression programmée — Open Analytics AI",
            "text_body": (
                "Bonjour {{ full_name }},\n\n"
                "La fermeture de votre compte {{ scope }} est programmée pour le {{ purge_after }}. "
                "Connectez-vous avant cette date pour annuler la demande.\n"
                "Les paiements et documents soumis à une obligation légale de conservation "
                "seront préservés.\n"
            ),
            "html_body": _html_wrap(
                "Suppression programmée",
                "<p>Bonjour <strong>{{ full_name }}</strong>,</p>"
                "<p>La fermeture de votre compte <strong>{{ scope }}</strong> est programmée "
                "pour le <strong>{{ purge_after }}</strong>.</p>"
                "<p>Connectez-vous avant cette date pour annuler la demande. Les paiements et "
                "documents soumis à une obligation légale de conservation seront préservés.</p>",
            ),
        },
        "en": {
            "subject": "Scheduled deletion request — Open Analytics AI",
            "text_body": (
                "Hello {{ full_name }},\n\n"
                "Closure of your {{ scope }} account is scheduled for {{ purge_after }}. "
                "Sign in before then to cancel the request.\n"
                "Payment and accounting records subject to legal retention will be preserved.\n"
            ),
            "html_body": _html_wrap(
                "Deletion scheduled",
                "<p>Hello <strong>{{ full_name }}</strong>,</p>"
                "<p>Closure of your <strong>{{ scope }}</strong> account is scheduled for "
                "<strong>{{ purge_after }}</strong>.</p>"
                "<p>Sign in before then to cancel the request. Payment and accounting records "
                "subject to legal retention will be preserved.</p>",
            ),
        },
    },
    "account_deletion_cancelled": {
        "label_fr": "Suppression annulée",
        "label_en": "Deletion cancelled",
        "placeholders": ("full_name",),
        "fr": {
            "subject": "Demande de suppression annulée — Open Analytics AI",
            "text_body": "Bonjour {{ full_name }},\n\nVotre demande de suppression a été annulée.\n",
            "html_body": _html_wrap(
                "Demande annulée",
                "<p>Bonjour <strong>{{ full_name }}</strong>,</p>"
                "<p>Votre demande de suppression a bien été annulée.</p>",
            ),
        },
        "en": {
            "subject": "Deletion request cancelled — Open Analytics AI",
            "text_body": "Hello {{ full_name }},\n\nYour deletion request has been cancelled.\n",
            "html_body": _html_wrap(
                "Request cancelled",
                "<p>Hello <strong>{{ full_name }}</strong>,</p>"
                "<p>Your deletion request has been cancelled.</p>",
            ),
        },
    },
    "lead_reply": {
        "label_fr": "Réponse à un lead",
        "label_en": "Lead reply",
        "placeholders": ("name", "company", "message"),
        "fr": {
            "subject": "Votre demande — Open Analytics AI",
            "text_body": (
                "Bonjour {{ name }},\n\n{{ message }}\n\n"
                "L'équipe Open Analytics AI — ITTIQ"
            ),
            "html_body": _html_wrap(
                "Votre demande",
                "<p>Bonjour <strong>{{ name }}</strong>,</p><p>{{ message }}</p>"
                "<p>L'équipe Open Analytics AI — ITTIQ</p>",
            ),
        },
        "en": {
            "subject": "Your request — Open Analytics AI",
            "text_body": (
                "Hello {{ name }},\n\n{{ message }}\n\n"
                "The Open Analytics AI team — ITTIQ"
            ),
            "html_body": _html_wrap(
                "Your request",
                "<p>Hello <strong>{{ name }}</strong>,</p><p>{{ message }}</p>"
                "<p>The Open Analytics AI team — ITTIQ</p>",
            ),
        },
    },
    "contact_lead_notification": {
        "label_fr": "Notification interne d'un lead",
        "label_en": "Internal lead notification",
        "placeholders": ("name", "email", "company", "volume", "message"),
        "fr": {
            "subject": "[Open Analytics AI] Demande Sur-Mesure — {{ company }}",
            "text_body": (
                "Nom: {{ name }}\nEmail: {{ email }}\nStructure: {{ company }}\n"
                "Volume: {{ volume }}\n\nMessage:\n{{ message }}"
            ),
            "html_body": _html_wrap(
                "Nouvelle demande Sur-Mesure",
                "<p><strong>{{ name }}</strong> — {{ company }}</p>"
                "<p>{{ email }} · Volume : {{ volume }}</p>"
                "<p style=\"white-space:pre-wrap;\">{{ message }}</p>",
            ),
        },
        "en": {
            "subject": "[Open Analytics AI] Enterprise request — {{ company }}",
            "text_body": (
                "Name: {{ name }}\nEmail: {{ email }}\nCompany: {{ company }}\n"
                "Volume: {{ volume }}\n\nMessage:\n{{ message }}"
            ),
            "html_body": _html_wrap(
                "New enterprise request",
                "<p><strong>{{ name }}</strong> — {{ company }}</p>"
                "<p>{{ email }} · Volume: {{ volume }}</p>"
                "<p style=\"white-space:pre-wrap;\">{{ message }}</p>",
            ),
        },
    },
    "master_test_email": {
        "label_fr": "Email de test SMTP",
        "label_en": "SMTP test email",
        "placeholders": ("platform_name",),
        "fr": {
            "subject": "Test SMTP — {{ platform_name }} Master Admin",
            "text_body": (
                "Ceci est un email de test envoyé depuis la console Master Admin "
                "de {{ platform_name }} via la configuration SMTP active."
            ),
            "html_body": _html_wrap(
                "Test SMTP réussi",
                "<p>Votre configuration SMTP est opérationnelle depuis le Master Admin "
                "de <strong>{{ platform_name }}</strong>.</p>",
            ),
        },
        "en": {
            "subject": "SMTP test — {{ platform_name }} Master Admin",
            "text_body": (
                "This is a test email sent from the {{ platform_name }} Master Admin "
                "console using the active SMTP configuration."
            ),
            "html_body": _html_wrap(
                "SMTP test successful",
                "<p>Your SMTP configuration works from the <strong>{{ platform_name }}</strong> "
                "Master Admin.</p>",
            ),
        },
    },
}


def _normalize_language(language: str | None) -> str:
    return "en" if str(language or "").lower().startswith("en") else "fr"


def _render_value(value: str, context: dict[str, Any]) -> str:
    def replacer(match: re.Match[str]) -> str:
        raw = context.get(match.group(1), "")
        return "" if raw is None else str(raw)

    return _PLACEHOLDER_RE.sub(replacer, value or "")


def get_email_template_admin(db: Session, language: str | None = None) -> list[dict[str, Any]]:
    """Return defaults merged with database overrides for the Master UI."""
    language = _normalize_language(language)
    rows = {
        (row.template_key, row.language): row
        for row in db.query(EmailTemplate).all()
    }
    result: list[dict[str, Any]] = []
    for key, definition in DEFAULT_TEMPLATES.items():
        row = rows.get((key, language))
        fallback = definition[language]
        result.append(
            {
                "template_key": key,
                "language": language,
                "label": definition[f"label_{language}"],
                "placeholders": list(definition["placeholders"]),
                "subject": row.subject if row else fallback["subject"],
                "text_body": row.text_body if row else fallback["text_body"],
                "html_body": (row.html_body if row else fallback.get("html_body")) or "",
                "default_subject": fallback["subject"],
                "default_text_body": fallback["text_body"],
                "default_html_body": fallback.get("html_body") or "",
                "is_customized": row is not None,
                "updated_at": row.updated_at.isoformat() if row and row.updated_at else None,
            }
        )
    return result


def upsert_email_template(
    db: Session,
    template_key: str,
    language: str,
    *,
    subject: str,
    text_body: str,
    html_body: str | None,
    updated_by: str | None = None,
) -> EmailTemplate:
    if template_key not in DEFAULT_TEMPLATES:
        raise KeyError(template_key)
    language = _normalize_language(language)
    row = (
        db.query(EmailTemplate)
        .filter(
            EmailTemplate.template_key == template_key,
            EmailTemplate.language == language,
        )
        .first()
    )
    if row is None:
        row = EmailTemplate(
            template_key=template_key,
            language=language,
            subject=subject,
            text_body=text_body,
            html_body=html_body,
            updated_by=updated_by,
        )
        db.add(row)
    else:
        row.subject = subject
        row.text_body = text_body
        row.html_body = html_body
        row.updated_by = updated_by
    db.commit()
    db.refresh(row)
    return row


def reset_email_template(db: Session, template_key: str, language: str) -> None:
    db.query(EmailTemplate).filter(
        EmailTemplate.template_key == template_key,
        EmailTemplate.language == _normalize_language(language),
    ).delete(synchronize_session=False)
    db.commit()


def render_email(
    db: Session,
    template_key: str,
    language: str | None,
    context: dict[str, Any],
) -> dict[str, str]:
    """Render a stored/default template into subject, text and html strings."""
    language = _normalize_language(language)
    definition = DEFAULT_TEMPLATES.get(template_key)
    if definition is None:
        raise KeyError(template_key)
    try:
        row = (
            db.query(EmailTemplate)
            .filter(
                EmailTemplate.template_key == template_key,
                EmailTemplate.language == language,
            )
            .first()
        )
    except Exception:  # schema not migrated yet — defaults are always safe
        row = None
    source = row or type("_T", (), {})
    fallback = definition[language]
    subject = getattr(source, "subject", None) or fallback["subject"]
    text_body = getattr(source, "text_body", None) or fallback["text_body"]
    html_body = getattr(source, "html_body", None) or fallback.get("html_body") or ""
    return {
        "subject": _render_value(subject, context),
        "text_body": _render_value(text_body, context),
        "html_body": _render_value(html_body, context),
    }
