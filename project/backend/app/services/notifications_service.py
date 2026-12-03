"""Persisted in-app notifications and standards-based Web Push delivery."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import secrets
import time
from datetime import datetime, timezone
from urllib.parse import urlsplit

import requests
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import BackgroundTasks
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import SessionLocal
from app.models import User, UserRole
from app.models.saas_tenant import AppNotification, OrgMember, OrgMemberRole, Organization, Payment, PushSubscription
from app.services.platform_config import get_setting, set_setting

logger = logging.getLogger(__name__)
_ALLOWED_PUSH_HOSTS = {
    "fcm.googleapis.com",
    "android.googleapis.com",
    "updates.push.services.mozilla.com",
    "web.push.apple.com",
}


def validate_push_endpoint(endpoint: str) -> str:
    parsed = urlsplit(endpoint.strip())
    hostname = (parsed.hostname or "").lower()
    allowed_host = (
        hostname in _ALLOWED_PUSH_HOSTS
        or hostname.endswith(".notify.windows.net")
        or hostname.endswith(".push.services.mozilla.com")
    )
    if (
        parsed.scheme != "https"
        or not hostname
        or not allowed_host
        or parsed.username
        or parsed.password
        or parsed.port not in (None, 443)
        or parsed.fragment
    ):
        raise ValueError("Unsupported or unsafe browser push endpoint")
    return endpoint.strip()


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def _b64url_decode(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def ensure_vapid_keys(db: Session) -> tuple[str, str, str]:
    """Return (public key, private key, contact subject), generating keys once."""
    public_key = get_setting(db, "notifications", "vapid_public_key", "").strip()
    private_key = get_setting(db, "notifications", "vapid_private_key", "").strip()
    if not public_key or not private_key:
        private = ec.generate_private_key(ec.SECP256R1())
        private_bytes = private.private_numbers().private_value.to_bytes(32, "big")
        public_bytes = private.public_key().public_bytes(
            serialization.Encoding.X962,
            serialization.PublicFormat.UncompressedPoint,
        )
        private_key = _b64url(private_bytes)
        public_key = _b64url(public_bytes)
        set_setting(db, "notifications", "vapid_private_key", private_key, is_secret=True)
        set_setting(db, "notifications", "vapid_public_key", public_key, is_secret=False)
    subject = (
        get_setting(db, "notifications", "vapid_subject", "").strip()
        or get_setting(db, "smtp", "from_email", "").strip()
        or settings.smtp_from
        or "admin@example.com"
    )
    if "://" not in subject and not subject.startswith("mailto:"):
        subject = f"mailto:{subject}"
    return public_key, private_key, subject


def create_notification(
    db: Session,
    *,
    target_type: str,
    target_id: str,
    title_fr: str,
    title_en: str,
    body_fr: str,
    body_en: str,
    category: str = "general",
    org_id: str | None = None,
    action_url: str | None = None,
    background_tasks: BackgroundTasks | None = None,
) -> AppNotification:
    notification = AppNotification(
        target_type=target_type,
        target_id=target_id,
        org_id=org_id,
        category=category,
        title_fr=title_fr[:200],
        title_en=title_en[:200],
        body_fr=body_fr,
        body_en=body_en,
        action_url=action_url,
    )
    db.add(notification)
    db.flush()
    if background_tasks:
        background_tasks.add_task(
            dispatch_push_to_target,
            target_type,
            target_id,
            {
                "title_fr": notification.title_fr,
                "title_en": notification.title_en,
                "body_fr": notification.body_fr,
                "body_en": notification.body_en,
                "action_url": notification.action_url,
                "category": notification.category,
            },
        )
    return notification


def notify_org_managers(
    db: Session,
    org_id: str,
    *,
    title_fr: str,
    title_en: str,
    body_fr: str,
    body_en: str,
    category: str,
    action_url: str | None = None,
    background_tasks: BackgroundTasks | None = None,
) -> None:
    members = (
        db.query(OrgMember)
        .filter(
            OrgMember.org_id == org_id,
            OrgMember.is_active.is_(True),
            OrgMember.role.in_((OrgMemberRole.owner, OrgMemberRole.admin)),
        )
        .all()
    )
    for member in members:
        create_notification(
            db,
            target_type="client",
            target_id=member.id,
            org_id=org_id,
            title_fr=title_fr,
            title_en=title_en,
            body_fr=body_fr,
            body_en=body_en,
            category=category,
            action_url=action_url,
            background_tasks=background_tasks,
        )


def notify_master_admins(
    db: Session,
    *,
    title_fr: str,
    title_en: str,
    body_fr: str,
    body_en: str,
    category: str,
    action_url: str | None = None,
    background_tasks: BackgroundTasks | None = None,
) -> None:
    users = (
        db.query(User)
        .filter(User.is_active.is_(True), User.role.in_((UserRole.admin, UserRole.superadmin)))
        .all()
    )
    for user in users:
        create_notification(
            db,
            target_type="master",
            target_id=user.id,
            title_fr=title_fr,
            title_en=title_en,
            body_fr=body_fr,
            body_en=body_en,
            category=category,
            action_url=action_url,
            background_tasks=background_tasks,
        )


def notify_payment_transition(
    db: Session,
    payment: Payment,
    org: Organization,
    final_status: str,
    background_tasks: BackgroundTasks | None = None,
) -> None:
    if final_status not in {"succeeded", "failed"} or payment.provider == "sandbox":
        return
    amount = f"{payment.amount:,.0f} {payment.currency}"
    if payment.payment_type == "addon":
        label_fr, label_en = "votre add-on", "your add-on"
    else:
        plan = (payment.plan_slug or "forfait").replace("_", " ")
        label_fr = f"le forfait {plan}"
        label_en = f"the {plan} plan"
    if final_status == "succeeded":
        title_fr, title_en = "Paiement confirmé", "Payment confirmed"
        body_fr = f"Le paiement de {amount} a été confirmé pour {label_fr}."
        body_en = f"Your payment of {amount} was confirmed for {label_en}."
    else:
        title_fr, title_en = "Paiement non abouti", "Payment not completed"
        body_fr = f"Le paiement de {amount} n’a pas abouti. Vous pouvez réessayer depuis la facturation."
        body_en = f"Your payment of {amount} did not complete. You can try again from Billing."
    notify_org_managers(
        db,
        org.id,
        title_fr=title_fr,
        title_en=title_en,
        body_fr=body_fr,
        body_en=body_en,
        category="payment",
        action_url="tab:billing",
        background_tasks=background_tasks,
    )
    notify_master_admins(
        db,
        title_fr=title_fr,
        title_en=title_en,
        body_fr=f"{org.name} : {body_fr}",
        body_en=f"{org.name}: {body_en}",
        category="payment",
        action_url="tab:payments",
        background_tasks=background_tasks,
    )


def _hkdf_expand(prk: bytes, info: bytes, length: int) -> bytes:
    output = b""
    previous = b""
    counter = 1
    while len(output) < length:
        previous = hmac.new(prk, previous + info + bytes((counter,)), hashlib.sha256).digest()
        output += previous
        counter += 1
    return output[:length]


def _encrypt_push_payload(subscription: PushSubscription, payload: dict) -> bytes:
    user_public_bytes = _b64url_decode(subscription.p256dh)
    auth_secret = _b64url_decode(subscription.auth)
    if len(user_public_bytes) != 65 or len(auth_secret) < 16:
        raise ValueError("Invalid browser push keys")

    user_public_key = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), user_public_bytes)
    ephemeral_private = ec.generate_private_key(ec.SECP256R1())
    ephemeral_public_bytes = ephemeral_private.public_key().public_bytes(
        serialization.Encoding.X962,
        serialization.PublicFormat.UncompressedPoint,
    )
    shared_secret = ephemeral_private.exchange(ec.ECDH(), user_public_key)
    key_info = b"WebPush: info\x00" + user_public_bytes + ephemeral_public_bytes
    auth_prk = hmac.new(auth_secret, shared_secret, hashlib.sha256).digest()
    input_key_material = _hkdf_expand(auth_prk, key_info, 32)

    salt = secrets.token_bytes(16)
    content_prk = hmac.new(salt, input_key_material, hashlib.sha256).digest()
    content_key = _hkdf_expand(content_prk, b"Content-Encoding: aes128gcm\x00", 16)
    nonce = _hkdf_expand(content_prk, b"Content-Encoding: nonce\x00", 12)
    plaintext = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8") + b"\x02"
    ciphertext = AESGCM(content_key).encrypt(nonce, plaintext, None)
    return salt + (4096).to_bytes(4, "big") + bytes((len(ephemeral_public_bytes),)) + ephemeral_public_bytes + ciphertext


def _vapid_authorization(endpoint: str, public_key: str, private_key: str, subject: str) -> str:
    parsed = urlsplit(endpoint)
    audience = f"{parsed.scheme}://{parsed.netloc}"
    header = _b64url(json.dumps({"typ": "JWT", "alg": "ES256"}, separators=(",", ":")).encode())
    claims = _b64url(json.dumps(
        {"aud": audience, "exp": int(time.time()) + 12 * 60 * 60, "sub": subject},
        separators=(",", ":"),
    ).encode())
    signing_input = f"{header}.{claims}".encode("ascii")
    private_scalar = int.from_bytes(_b64url_decode(private_key), "big")
    signing_key = ec.derive_private_key(private_scalar, ec.SECP256R1())
    der_signature = signing_key.sign(signing_input, ec.ECDSA(hashes.SHA256()))
    r, s = decode_dss_signature(der_signature)
    signature = r.to_bytes(32, "big") + s.to_bytes(32, "big")
    token = f"{header}.{claims}.{_b64url(signature)}"
    return f"vapid t={token}, k={public_key}"


def dispatch_push_to_target(target_type: str, target_id: str, payload: dict) -> None:
    """Deliver queued Web Push messages after the notification transaction commits."""
    db = SessionLocal()
    try:
        public_key, private_key, subject = ensure_vapid_keys(db)
        subscriptions = (
            db.query(PushSubscription)
            .filter(
                PushSubscription.target_type == target_type,
                PushSubscription.target_id == target_id,
            )
            .all()
        )
        for subscription in subscriptions:
            try:
                body = _encrypt_push_payload(subscription, {**payload, "portal": target_type})
                response = requests.post(
                    subscription.endpoint,
                    data=body,
                    headers={
                        "Authorization": _vapid_authorization(
                            subscription.endpoint, public_key, private_key, subject
                        ),
                        "TTL": "120",
                        "Urgency": "normal",
                        "Content-Type": "application/octet-stream",
                        "Content-Encoding": "aes128gcm",
                    },
                    timeout=8,
                    allow_redirects=False,
                )
                subscription.last_used_at = datetime.now(timezone.utc)
                if response.status_code in (404, 410):
                    db.delete(subscription)
                elif response.status_code >= 400:
                    logger.info("Web Push provider returned HTTP %s", response.status_code)
            except Exception:
                logger.exception("Could not deliver a browser push notification")
        db.commit()
    except Exception:
        db.rollback()
        logger.exception("Web Push dispatch failed")
    finally:
        db.close()
