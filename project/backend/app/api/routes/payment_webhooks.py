"""Provider webhooks for payment status changes.

Callbacks are authenticated using the configured PawaPay bearer token or the
provider's RSA-SHA256 signature. A signed callback is additionally confirmed
against PawaPay's deposit API before a pending payment can activate a plan.
"""

from __future__ import annotations

import base64
import hashlib
import json
import re
import secrets
import time
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from typing import Any

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, padding
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.saas_master import Plan
from app.models.saas_tenant import Organization, OrgStatus, Payment
from app.services.payments_service import (
    _http_json,
    verify_pawapay_deposit,
    verify_paypal_webhook,
)
from app.services.payment_entitlements import activate_paid_addon
from app.services.notifications_service import notify_payment_transition
from app.services.platform_config import get_setting
from app.services.onetime_pricing import apply_onetime_entitlement_to_org
from app.services.quota_service import seed_default_role_permissions

router = APIRouter(prefix="/payments/webhooks", tags=["payment-webhooks"])
MAX_WEBHOOK_BODY_BYTES = 1_000_000

# PawaPay rotates its callback signing keys; cache them for a day and refresh on
# an unknown key id. Keys are environment-specific (sandbox vs production).
_PAWAPAY_KEYS_CACHE: dict[str, Any] = {"fetched_at": 0.0, "keys": {}}
_PAWAPAY_KEYS_TTL_SECONDS = 24 * 60 * 60


def _load_pawapay_public_keys(api_url: str) -> dict[str, str]:
    now = time.time()
    cached: dict[str, str] = _PAWAPAY_KEYS_CACHE["keys"]
    if cached and now - _PAWAPAY_KEYS_CACHE["fetched_at"] < _PAWAPAY_KEYS_TTL_SECONDS:
        return cached
    if not api_url:
        return cached
    try:
        payload = _http_json(f"{api_url.rstrip('/')}/public-key/http", timeout=10)
    except Exception:  # noqa: BLE001 - a key fetch failure must not 500 the callback
        return cached
    fetched: dict[str, str] = {}
    if isinstance(payload, list):
        for item in payload:
            if isinstance(item, dict) and item.get("id") and item.get("key"):
                fetched[str(item["id"])] = str(item["key"])
    if fetched:
        _PAWAPAY_KEYS_CACHE["keys"] = fetched
        _PAWAPAY_KEYS_CACHE["fetched_at"] = now
    return _PAWAPAY_KEYS_CACHE["keys"]


def _content_digest_matches(raw_body: bytes, header: str) -> bool:
    for algorithm, hasher in (("sha-512", hashlib.sha512), ("sha-256", hashlib.sha256)):
        match = re.search(rf"{algorithm}=:([^:]+):", header or "")
        if not match:
            continue
        expected = base64.b64encode(hasher(raw_body).digest()).decode("ascii")
        return secrets.compare_digest(match.group(1), expected)
    return False


def _verify_pawapay_rfc9421(secret: str, raw_body: bytes, request: Request, api_url: str) -> None:
    """Verify a PawaPay v2 signed callback (RFC-9421, ECDSA P-256 / SHA-256)."""
    headers = request.headers
    if not _content_digest_matches(raw_body, headers.get("content-digest", "")):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Empreinte du webhook PawaPay invalide.",
        )

    input_match = re.match(r"^sig-pp=\(([^)]*)\)(.*)$", headers.get("signature-input", ""))
    signature_match = re.search(r"sig-pp=:([^:]+):", headers.get("signature", ""))
    if not input_match or not signature_match:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Signature PawaPay manquante.",
        )

    component_list, metadata = input_match.group(1), input_match.group(2)
    components = re.findall(r'"([^"]+)"', component_list)
    alg_match = re.search(r';alg="([^"]+)"', metadata)
    key_id_match = re.search(r';keyid="([^"]+)"', metadata)
    expires_match = re.search(r";expires=(\d+)", metadata)
    if not alg_match or not key_id_match:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Paramètres de signature PawaPay invalides.",
        )
    if expires_match and int(expires_match.group(1)) <= time.time():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Signature PawaPay expirée.",
        )

    url = request.url
    query = f"?{url.query}" if url.query else None
    required = {"@method", "@authority", "@path", "content-digest"}
    if query is not None:
        required.add("@query")
    if not required.issubset(set(components)):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="La signature PawaPay ne couvre pas les composants obligatoires.",
        )

    derived = {
        "@method": request.method,
        "@authority": url.netloc,
        "@path": url.path or "/",
        "@query": query,
    }
    lines: list[str] = []
    for name in components:
        value = derived.get(name) if name.startswith("@") else headers.get(name.lower())
        if value is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail=f"Composant de signature PawaPay manquant: {name}.",
            )
        lines.append(f'"{name}": {value}')
    lines.append(f'"@signature-params": ({component_list}){metadata}')
    signature_base = "\n".join(lines).encode("utf-8")

    key_pem = secret if "BEGIN PUBLIC KEY" in secret else None
    if key_pem is None:
        key_pem = _load_pawapay_public_keys(api_url).get(key_id_match.group(1))
    if not key_pem:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Clé publique PawaPay introuvable pour cette signature.",
        )

    algorithm = alg_match.group(1)
    try:
        public_key = serialization.load_pem_public_key(key_pem.encode("utf-8"))
        signature = base64.b64decode(signature_match.group(1), validate=True)
        if algorithm == "ecdsa-p256-sha256":
            public_key.verify(signature, signature_base, ec.ECDSA(hashes.SHA256()))
        elif algorithm == "rsa-v1_5-sha256":
            public_key.verify(signature, signature_base, padding.PKCS1v15(), hashes.SHA256())
        elif algorithm == "rsa-pss-sha512":
            public_key.verify(
                signature,
                signature_base,
                padding.PSS(mgf=padding.MGF1(hashes.SHA512()), salt_length=hashes.SHA512().digest_size),
                hashes.SHA512(),
            )
        else:
            raise ValueError(f"unsupported algorithm {algorithm}")
    except (ValueError, TypeError, InvalidSignature) as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Signature PawaPay invalide.",
        ) from exc


def _verify_pawapay_auth(secret: str, raw_body: bytes, request: Request, api_url: str = "") -> None:
    # PawaPay v2 signed callbacks (RFC-9421) are authenticated with the
    # provider public key, not with the legacy RSA X-Signature header.
    if request.headers.get("signature-input") and request.headers.get("signature"):
        _verify_pawapay_rfc9421(secret, raw_body, request, api_url)
        return

    if not secret:
        # PawaPay callbacks are unsigned unless signed callbacks are enabled in
        # the dashboard. The route always confirms the deposit with the PawaPay
        # API before changing a payment, so an unsigned callback cannot activate
        # a plan on its own.
        return

    if "BEGIN PUBLIC KEY" in secret:
        signature = (
            request.headers.get("x-signature")
            or request.headers.get("x-kora-signature")
            or request.headers.get("x-pawapay-signature")
        )
        if not signature:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Signature PawaPay manquante.")
        try:
            public_key = serialization.load_pem_public_key(secret.encode("utf-8"))
            public_key.verify(
                base64.b64decode(signature, validate=True),
                raw_body,
                padding.PKCS1v15(),
                hashes.SHA256(),
            )
        except (ValueError, TypeError, InvalidSignature) as exc:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Signature PawaPay invalide.") from exc
        return

    authorization = request.headers.get("authorization", "")
    incoming_token = authorization[7:].strip() if authorization.lower().startswith("bearer ") else authorization.strip()
    if not incoming_token or not secrets.compare_digest(incoming_token, secret):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Jeton webhook PawaPay invalide.")


def _deposit_event(payload: Any) -> dict[str, Any]:
    event = payload[0] if isinstance(payload, list) and payload else payload
    if isinstance(event, dict) and isinstance(event.get("data"), (dict, list)):
        nested = event["data"]
        event = nested[0] if isinstance(nested, list) and nested else nested
    if not isinstance(event, dict):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Format de webhook PawaPay invalide.")
    return event


def _amount_matches(actual: Any, expected: float) -> bool:
    try:
        return Decimal(str(actual)) == Decimal(str(expected))
    except (InvalidOperation, TypeError, ValueError):
        return False


def _check_callback_details(event: dict[str, Any], payment: Payment) -> None:
    amount = event.get("amount")
    currency = event.get("currency")
    amount_details = event.get("amountDetails")
    if isinstance(amount_details, dict):
        amount = amount if amount is not None else amount_details.get("amount")
        currency = currency or amount_details.get("currency")

    if amount is not None and not _amount_matches(amount, payment.amount):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Montant du webhook différent du paiement attendu.")
    if currency and str(currency).upper() != payment.currency.upper():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Devise du webhook différente du paiement attendu.")


def _activate_subscription(db: Session, payment: Payment, org: Organization, now: datetime) -> None:
    if payment.payment_type != "subscription" or not payment.plan_slug:
        return

    metadata: dict[str, Any]
    try:
        metadata = json.loads(payment.metadata_json or "{}")
    except (TypeError, ValueError):
        metadata = {}

    # A webhook for an onboarding order must not override a workspace that was
    # already activated through another completed flow.
    is_onboarding = bool(metadata.get("onboarding"))
    if is_onboarding and org.onboarding_completed:
        return
    if org.is_suspended or org.status == OrgStatus.suspended:
        return

    plan = db.query(Plan).filter(Plan.slug == payment.plan_slug).first()
    if not plan:
        return

    if payment.billing_cycle == "one_time":
        apply_onetime_entitlement_to_org(
            db,
            org,
            plan,
            metadata.get("one_time_allocation") if isinstance(metadata, dict) else None,
            now=now,
        )
        if is_onboarding:
            seed_default_role_permissions(db, org.id)
        return

    org.plan_id = plan.id
    org.billing_cycle = payment.billing_cycle or "monthly"
    org.max_requests = plan.max_requests
    org.max_requests_per_day = plan.max_requests_per_day
    org.max_requests_per_week = plan.max_requests_per_week
    org.max_apps = plan.max_apps
    org.max_members = plan.max_members
    org.history_days = plan.history_days
    org.status = OrgStatus.active
    org.trial_ends_at = None
    org.expiry_warning_sent_at = None
    org.sub_valid_until = now + timedelta(
        days=365 if org.billing_cycle == "yearly" else 30
    )
    if is_onboarding:
        org.onboarding_completed = True
        org.onboarding_step = 5
        seed_default_role_permissions(db, org.id)


@router.post("/paypal")
def paypal_webhook(
    request: Request,
    payload: dict[str, Any],
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
) -> JSONResponse:
    if not verify_paypal_webhook(
        db,
        headers=dict(request.headers),
        event=payload,
    ):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Signature du webhook PayPal invalide.")

    event_type = str(payload.get("event_type") or "").upper()
    resource = payload.get("resource")
    if not isinstance(resource, dict):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Ressource PayPal manquante.")

    if event_type == "CHECKOUT.ORDER.APPROVED":
        # Approval is not settlement. Wait for a capture-completed event.
        return JSONResponse(status_code=200, content={"received": True, "status": "awaiting_capture"})

    if event_type == "PAYMENT.CAPTURE.COMPLETED":
        related_ids = (resource.get("supplementary_data") or {}).get("related_ids") or {}
        provider_ref = str(related_ids.get("order_id") or "").strip()
        final_status = "succeeded"
    elif event_type in {"PAYMENT.CAPTURE.DENIED", "CHECKOUT.ORDER.VOIDED"}:
        related_ids = (resource.get("supplementary_data") or {}).get("related_ids") or {}
        provider_ref = str(related_ids.get("order_id") or resource.get("id") or "").strip()
        final_status = "failed"
    else:
        return JSONResponse(status_code=200, content={"received": True, "status": "ignored"})

    if not provider_ref:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Référence de commande PayPal manquante.")

    payment = (
        db.query(Payment)
        .filter(Payment.provider == "paypal", Payment.provider_ref == provider_ref)
        .with_for_update()
        .first()
    )
    if not payment:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Paiement PayPal introuvable.")
    if payment.status in {"succeeded", "failed"}:
        return JSONResponse(
            status_code=200,
            content={"received": True, "duplicate": True, "status": payment.status},
        )
    if payment.status != "pending":
        return JSONResponse(status_code=200, content={"received": True, "status": payment.status})

    if final_status == "succeeded":
        amount = resource.get("amount") or {}
        if str(amount.get("currency_code") or "").upper() != "USD":
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Devise de capture PayPal inattendue.")
        if amount.get("value") is None or not _amount_matches(amount["value"], payment.amount_usd):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Montant de capture PayPal différent du montant attendu.")

    now = datetime.now(timezone.utc)
    payment.status = final_status
    payment.completed_at = now
    org = db.get(Organization, payment.org_id)
    if org:
        if final_status == "succeeded":
            if payment.payment_type == "subscription":
                _activate_subscription(db, payment, org, now)
            elif payment.payment_type == "addon":
                activate_paid_addon(db, payment, org, now)
        notify_payment_transition(db, payment, org, final_status, background_tasks)
    db.commit()
    return JSONResponse(status_code=200, content={"received": True, "status": final_status})


@router.post("/pawapay")
async def pawapay_webhook(
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
) -> JSONResponse:
    content_length = request.headers.get("content-length")
    if content_length:
        try:
            if int(content_length) > MAX_WEBHOOK_BODY_BYTES:
                raise HTTPException(
                    status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                    detail="Webhook trop volumineux.",
                )
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Content-Length invalide.") from exc
    body_buffer = bytearray()
    async for chunk in request.stream():
        body_buffer.extend(chunk)
        if len(body_buffer) > MAX_WEBHOOK_BODY_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail="Webhook trop volumineux.",
            )
    raw_body = bytes(body_buffer)

    secret = get_setting(db, "payment", "pawapay_webhook_secret", "").strip()
    api_url = get_setting(db, "payment", "pawapay_api_url", "https://api.sandbox.pawapay.io/v2/").strip()
    _verify_pawapay_auth(secret, raw_body, request, api_url=api_url)

    try:
        payload = json.loads(raw_body)
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="JSON du webhook PawaPay invalide.") from exc
    event = _deposit_event(payload)
    provider_ref = str(event.get("depositId") or "").strip()
    provider_status = str(event.get("status") or "").upper()
    if not provider_ref:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="depositId manquant.")

    if provider_status not in {"COMPLETED", "FAILED"}:
        return JSONResponse(status_code=200, content={"received": True, "status": "ignored"})

    payment = (
        db.query(Payment)
        .filter(Payment.provider == "pawapay", Payment.provider_ref == provider_ref)
        .with_for_update()
        .first()
    )
    if not payment:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Paiement PawaPay introuvable.")
    if payment.status in {"succeeded", "failed"}:
        return JSONResponse(
            status_code=200,
            content={"received": True, "duplicate": True, "status": payment.status},
        )
    if payment.status != "pending":
        return JSONResponse(status_code=200, content={"received": True, "status": payment.status})

    _check_callback_details(event, payment)
    confirmed = verify_pawapay_deposit(db, provider_ref)
    expected_status = "succeeded" if provider_status == "COMPLETED" else "failed"
    if confirmed.get("status") != expected_status:
        return JSONResponse(
            status_code=202,
            content={"received": True, "status": "verification_pending"},
        )
    if confirmed.get("amount") is not None and not _amount_matches(confirmed["amount"], payment.amount):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Montant confirmé différent du paiement attendu.")
    if confirmed.get("currency") and str(confirmed["currency"]).upper() != payment.currency.upper():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Devise confirmée différente du paiement attendu.")

    # Re-check under a row lock before applying the final transition to protect
    # against simultaneous webhook and client-polling callbacks.
    payment = (
        db.query(Payment)
        .filter(Payment.id == payment.id)
        .with_for_update()
        .first()
    )
    if payment.status in {"succeeded", "failed"}:
        return JSONResponse(
            status_code=200,
            content={"received": True, "duplicate": True, "status": payment.status},
        )

    now = datetime.now(timezone.utc)
    payment.status = expected_status
    payment.completed_at = now
    org = db.get(Organization, payment.org_id)
    if org:
        if expected_status == "succeeded":
            if payment.payment_type == "subscription":
                _activate_subscription(db, payment, org, now)
            elif payment.payment_type == "addon":
                activate_paid_addon(db, payment, org, now)
        notify_payment_transition(db, payment, org, expected_status, background_tasks)
    db.commit()
    return JSONResponse(status_code=200, content={"received": True, "status": expected_status})
