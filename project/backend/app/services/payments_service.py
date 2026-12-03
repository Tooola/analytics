"""Unified Payment Service (PayPal REST v2, PawaPay PaymentPage, Sandbox).

Ports the core logic from `project/payments/services/{paypal,pawapay}.service.ts`
into Python, reading all credentials dynamically from `PlatformConfigService`
(`platform_settings` DB overrides with `.env` fallback).
"""

from __future__ import annotations

import base64
import json
import urllib.error
import urllib.request
import uuid
from urllib.parse import urlsplit, urlunsplit
from typing import Any
from urllib.parse import urlsplit

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.services.currency_country import resolve_currency_rate
from app.services.platform_config import get_bool, get_setting


def _localized_message(language: str, french: str, english: str) -> str:
    return english if (language or "fr").lower().startswith("en") else french


def _http_json(
    url: str,
    *,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    body_bytes: bytes | None = None,
    timeout: int = 20,
    error_language: str = "fr",
) -> dict[str, Any]:
    req = urllib.request.Request(url, data=body_bytes, headers=headers or {}, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as exc:
        err_text = exc.read().decode("utf-8", errors="ignore")
        try:
            provider_error = json.loads(err_text)
        except json.JSONDecodeError:
            provider_error = {}
        if not isinstance(provider_error, dict):
            provider_error = {}
        failure = provider_error.get("failureReason")
        if isinstance(failure, dict):
            failure_code = str(failure.get("failureCode") or "").upper()
            failure_message = str(failure.get("failureMessage") or "")
            friendly_messages = {
                "INVALID_PHONE_NUMBER": {
                    "fr": "Le numéro Mobile Money semble invalide. Vérifiez le code pays et le nombre de chiffres, puis réessayez.",
                    "en": "This Mobile Money number appears invalid. Check the country code and number of digits, then try again.",
                },
                "INVALID_AMOUNT": {
                    "fr": "Le montant ne respecte pas le format accepté par l’opérateur.",
                    "en": "The amount format is not accepted by this mobile operator.",
                },
                "AMOUNT_OUT_OF_BOUNDS": {
                    "fr": "Le montant est en dehors des limites autorisées par l’opérateur.",
                    "en": "The amount is outside this mobile operator’s allowed limits.",
                },
                "INVALID_CURRENCY": {
                    "fr": "La devise sélectionnée n’est pas prise en charge par cet opérateur.",
                    "en": "The selected currency is not supported by this mobile operator.",
                },
                "INVALID_PARAMETER": {
                    "fr": "PawaPay a refusé un paramètre de paiement. Vérifiez l’URL de retour configurée et les paramètres de la transaction.",
                    "en": "PawaPay rejected a payment parameter. Check the configured return URL and transaction details.",
                },
                "DEPOSITS_NOT_ALLOWED": {
                    "fr": "Les paiements entrants ne sont pas activés sur ce compte PawaPay.",
                    "en": "Incoming payments are not enabled for this PawaPay account.",
                },
                "PROVIDER_TEMPORARILY_UNAVAILABLE": {
                    "fr": "L’opérateur Mobile Money est momentanément indisponible. Réessayez dans quelques minutes.",
                    "en": "The mobile operator is temporarily unavailable. Please try again in a few minutes.",
                },
                "AUTHENTICATION_ERROR": {
                    "fr": "La clé API PawaPay est invalide ou a été révoquée.",
                    "en": "The PawaPay API key is invalid or has been revoked.",
                },
                "AUTHORISATION_ERROR": {
                    "fr": "Cette clé API PawaPay n’est pas autorisée à initier des paiements.",
                    "en": "This PawaPay API key is not authorised to initiate payments.",
                },
            }
            if failure_code in friendly_messages:
                raise HTTPException(
                    status_code=status.HTTP_502_BAD_GATEWAY,
                    detail=friendly_messages[failure_code]["en" if error_language.lower().startswith("en") else "fr"],
                ) from exc
            if failure_message:
                raise HTTPException(
                    status_code=status.HTTP_502_BAD_GATEWAY,
                    detail=_localized_message(
                        error_language,
                        f"Le paiement a été refusé par PawaPay ({failure_code or 'erreur inconnue'}). Réessayez ou contactez le support.",
                        f"PawaPay declined the payment ({failure_code or 'unknown error'}). Try again or contact support.",
                    ),
                ) from exc
        if "paypal.com" in url and exc.code == 401:
            if provider_error.get("error") == "invalid_client":
                raise HTTPException(
                    status_code=status.HTTP_502_BAD_GATEWAY,
                    detail=(
                        "PayPal a refusé les identifiants. Vérifiez que le Client ID et le Secret "
                        "proviennent de la même application REST Sandbox et renouvelez le secret "
                        "dans Master Admin → Paramètres → Paiements."
                    ),
                ) from exc
        provider_message = (
            provider_error.get("message")
            or provider_error.get("error_description")
            or provider_error.get("detail")
        )
        if not provider_message and isinstance(provider_error.get("failureReason"), dict):
            provider_message = provider_error["failureReason"].get("failureMessage")
        detail = (
            f"Le prestataire a refusé la demande : {str(provider_message)[:200]}"
            if provider_message and not error_language.lower().startswith("en")
            else (
                f"The payment provider rejected the request: {str(provider_message)[:200]}"
                if provider_message
                else _localized_message(
                    error_language,
                    f"Erreur de passerelle de paiement ({exc.code}). Vérifiez la configuration ou réessayez plus tard.",
                    f"Payment gateway error ({exc.code}). Check the configuration or try again later.",
                )
            )
        )
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=detail,
        )
    except urllib.error.URLError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Passerelle paiement injoignable: {exc.reason}",
        )


def _paypal_base_url(db: Session) -> str:
    configured_url = get_setting(db, "payment", "paypal_url", "").strip()
    if configured_url:
        parsed = urlsplit(configured_url)
        allowed_hosts = {
            "api-m.sandbox.paypal.com",
            "api.sandbox.paypal.com",
            "api-m.paypal.com",
            "api.paypal.com",
        }
        if parsed.scheme != "https" or parsed.hostname not in allowed_hosts or parsed.path not in ("", "/"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="URL PayPal invalide. Utilisez un endpoint HTTPS officiel PayPal.",
            )
        return configured_url.rstrip("/")

    mode = get_setting(db, "payment", "paypal_mode", "sandbox").strip().lower()
    return "https://api-m.paypal.com" if mode == "live" else "https://api-m.sandbox.paypal.com"


def _paypal_access_token(db: Session) -> tuple[str, str]:
    client_id = get_setting(db, "payment", "paypal_client_id", "").strip()
    secret = get_setting(db, "payment", "paypal_secret", "").strip()
    if not client_id or not secret:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "Identifiants PayPal non configurés dans le Master Admin. "
                "Configurez-les dans Master Admin → Paramètres ou utilisez le mode Sandbox."
            ),
        )
    base_url = _paypal_base_url(db)
    basic = base64.b64encode(f"{client_id}:{secret}".encode("utf-8")).decode("ascii")
    res = _http_json(
        f"{base_url}/v1/oauth2/token",
        method="POST",
        headers={
            "Authorization": f"Basic {basic}",
            "Content-Type": "application/x-www-form-urlencoded",
        },
        body_bytes=b"grant_type=client_credentials",
    )
    token = res.get("access_token")
    if not token:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="Impossible d'obtenir le token PayPal.")
    return base_url, token


def initiate_paypal_order(
    db: Session,
    *,
    amount_usd: float,
    return_url: str,
    cancel_url: str,
    brand_name: str = "Open Analytics AI",
) -> dict[str, Any]:
    if not get_bool(db, "payment", "paypal_enabled", True):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="PayPal est désactivé.")

    base_url, access_token = _paypal_access_token(db)
    payload = {
        "intent": "CAPTURE",
        "purchase_units": [
            {
                "amount": {
                    "currency_code": "USD",
                    "value": f"{max(0.5, float(amount_usd)):.2f}",
                }
            }
        ],
        "application_context": {
            "brand_name": brand_name,
            "landing_page": "LOGIN",
            "user_action": "PAY_NOW",
            "shipping_preference": "NO_SHIPPING",
            "return_url": return_url,
            "cancel_url": cancel_url,
        },
    }
    order = _http_json(
        f"{base_url}/v2/checkout/orders",
        method="POST",
        headers={
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "application/json",
        },
        body_bytes=json.dumps(payload).encode("utf-8"),
    )
    approve_url = next(
        (lnk.get("href") for lnk in (order.get("links") or []) if lnk.get("rel") == "approve"),
        None,
    )
    return {
        "provider": "paypal",
        "provider_ref": order.get("id") or f"PAYPAL-{uuid.uuid4().hex[:10].upper()}",
        "checkout_url": approve_url,
        "status": "pending",
        "raw": order,
    }


def capture_paypal_order(db: Session, order_id: str) -> dict[str, Any]:
    base_url, access_token = _paypal_access_token(db)
    res = _http_json(
        f"{base_url}/v2/checkout/orders/{order_id}/capture",
        method="POST",
        headers={
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "application/json",
        },
        body_bytes=b"{}",
    )
    ok = res.get("status") == "COMPLETED"
    return {
        "provider": "paypal",
        "provider_ref": order_id,
        "status": "succeeded" if ok else "failed",
        "raw": res,
    }


def verify_paypal_webhook(
    db: Session,
    *,
    headers: dict[str, str],
    event: dict[str, Any],
) -> bool:
    """Ask PayPal's REST API to verify the notification signature."""
    webhook_id = get_setting(db, "payment", "paypal_webhook_id", "").strip()
    if not webhook_id:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Identifiant de webhook PayPal non configuré dans le Master Admin.",
        )

    required_headers = {
        "auth_algo": headers.get("paypal-auth-algo"),
        "cert_url": headers.get("paypal-cert-url"),
        "transmission_id": headers.get("paypal-transmission-id"),
        "transmission_sig": headers.get("paypal-transmission-sig"),
        "transmission_time": headers.get("paypal-transmission-time"),
    }
    if any(not value for value in required_headers.values()):
        return False

    base_url, access_token = _paypal_access_token(db)
    result = _http_json(
        f"{base_url}/v1/notifications/verify-webhook-signature",
        method="POST",
        headers={
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "application/json",
        },
        body_bytes=json.dumps(
            {
                **required_headers,
                "webhook_id": webhook_id,
                "webhook_event": event,
            }
        ).encode("utf-8"),
    )
    return str(result.get("verification_status", "")).upper() == "SUCCESS"


def initiate_pawapay_payment(
    db: Session,
    *,
    amount: float,
    currency: str,
    phone: str,
    country_alpha3: str,
    return_url: str,
    language: str = "FR",
    description: str = "Open Analytics AI",
) -> dict[str, Any]:
    if not get_bool(db, "payment", "pawapay_enabled", True):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=_localized_message(language, "PawaPay est désactivé.", "PawaPay is disabled."),
        )

    api_key = get_setting(db, "payment", "pawapay_api_key", "").strip()
    api_url = get_setting(db, "payment", "pawapay_api_url", "https://api.sandbox.pawapay.io/v2/").strip()
    if not api_key:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=_localized_message(
                language,
                "Clé API PawaPay non configurée. Contactez l’administrateur de la plateforme.",
                "PawaPay API key is not configured. Contact the platform administrator.",
            ),
        )
    if not api_url.endswith("/"):
        api_url += "/"

    parsed_return_url = urlsplit(return_url.strip())
    if parsed_return_url.hostname == "localhost":
        # PawaPay rejects localhost as a callback host. The loopback IP remains
        # reachable by the customer's browser during local development.
        netloc = parsed_return_url.netloc.replace("localhost", "127.0.0.1", 1)
        return_url = urlunsplit(
            (parsed_return_url.scheme, netloc, parsed_return_url.path, parsed_return_url.query, parsed_return_url.fragment)
        )
    if urlsplit(return_url).scheme not in {"http", "https"} or not urlsplit(return_url).netloc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=_localized_message(
                language,
                "Adresse de retour invalide. Vérifiez la configuration du site puis réessayez.",
                "Invalid return address. Check the site configuration and try again.",
            ),
        )

    deposit_id = str(uuid.uuid4())
    msisdn = "".join(ch for ch in (phone or "") if ch.isdigit())
    if msisdn.startswith("00"):
        msisdn = msisdn[2:]
    if len(msisdn) < 8:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=_localized_message(
                language,
                "Numéro Mobile Money invalide. Saisissez l’indicatif pays et un numéro valide.",
                "Invalid Mobile Money number. Enter the country code and a valid phone number.",
            ),
        )
    currency_rate = resolve_currency_rate(db, currency)
    if currency_rate.decimals == 0:
        payment_amount = str(int(round(amount)))
    else:
        payment_amount = f"{amount:.{currency_rate.decimals}f}"
    payload = {
        "depositId": deposit_id,
        "returnUrl": return_url,
        "amountDetails": {
            "amount": payment_amount,
            "currency": currency.upper(),
        },
        "phoneNumber": msisdn,
        "country": country_alpha3,
        "language": "FR" if language.lower() == "fr" else "EN",
        "reason": description[:50],
        "customerMessage": "Open Analytics AI",
        "metadata": [{"applicationId": "OPEN_ANALYTICS_AI"}],
    }
    res = _http_json(
        f"{api_url}paymentpage",
        method="POST",
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        body_bytes=json.dumps(payload).encode("utf-8"),
        error_language=language.lower(),
    )
    checkout_url = res.get("redirectUrl")
    if not checkout_url and isinstance(res.get("data"), dict):
        checkout_url = res["data"].get("redirectUrl")
    provider_status = str(res.get("status") or "").upper()
    if provider_status == "REJECTED" or not checkout_url:
        failure = res.get("failureReason")
        failure = failure if isinstance(failure, dict) else {}
        code = str(failure.get("failureCode") or provider_status or "UNKNOWN_ERROR").upper()
        language_key = "en" if language.lower().startswith("en") else "fr"
        localized_failures = {
            "INVALID_PHONE_NUMBER": {
                "fr": "Le numéro Mobile Money semble invalide. Vérifiez le code pays et le nombre de chiffres, puis réessayez.",
                "en": "This Mobile Money number appears invalid. Check the country code and number of digits, then try again.",
            },
            "INVALID_AMOUNT": {
                "fr": "Le montant ne respecte pas le format accepté par l’opérateur.",
                "en": "The amount format is not accepted by this mobile operator.",
            },
            "AMOUNT_OUT_OF_BOUNDS": {
                "fr": "Le montant est en dehors des limites autorisées par l’opérateur.",
                "en": "The amount is outside this mobile operator’s allowed limits.",
            },
            "INVALID_CURRENCY": {
                "fr": "La devise sélectionnée n’est pas prise en charge par cet opérateur.",
                "en": "The selected currency is not supported by this mobile operator.",
            },
            "INVALID_PARAMETER": {
                "fr": "PawaPay a refusé un paramètre de paiement. Vérifiez l’URL de retour configurée et les paramètres de la transaction.",
                "en": "PawaPay rejected a payment parameter. Check the configured return URL and transaction details.",
            },
            "PROVIDER_TEMPORARILY_UNAVAILABLE": {
                "fr": "L’opérateur Mobile Money est momentanément indisponible. Réessayez dans quelques minutes.",
                "en": "The mobile operator is temporarily unavailable. Please try again in a few minutes.",
            },
        }
        message = localized_failures.get(code, {}).get(language_key) or _localized_message(
            language,
            f"Le paiement a été refusé par PawaPay ({code}). Réessayez ou contactez le support.",
            f"PawaPay declined the payment ({code}). Try again or contact support.",
        )
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=message,
        )
    return {
        "provider": "pawapay",
        "provider_ref": deposit_id,
        "checkout_url": checkout_url,
        "status": "pending",
        "raw": res,
    }


def verify_pawapay_deposit(db: Session, deposit_id: str) -> dict[str, Any]:
    api_key = get_setting(db, "payment", "pawapay_api_key", "").strip()
    api_url = get_setting(db, "payment", "pawapay_api_url", "https://api.sandbox.pawapay.io/v2/").strip()
    if not api_url.endswith("/"):
        api_url += "/"
    if not api_key:
        return {"provider": "pawapay", "provider_ref": deposit_id, "status": "pending"}
    res = _http_json(
        f"{api_url}deposits/{deposit_id}",
        method="GET",
        headers={"Authorization": f"Bearer {api_key}"},
    )
    outer_status = str(res.get("status", "")).upper()
    data = res.get("data", res)
    if isinstance(data, list):
        data = data[0] if data else {}
    if not isinstance(data, dict):
        data = {}
    raw_st = str(data.get("status", "")).upper()
    mapped = (
        "succeeded"
        if raw_st == "COMPLETED"
        else ("failed" if raw_st in {"FAILED", "NOT_FOUND", "CANCELLED", "EXPIRED", "REJECTED"} else "pending")
    )
    amount = data.get("amount")
    try:
        amount_value = float(amount) if amount is not None else None
    except (TypeError, ValueError):
        amount_value = None
    return {
        "provider": "pawapay",
        "provider_ref": deposit_id,
        "status": mapped,
        "raw_status": raw_st or outer_status,
        "found": outer_status != "NOT_FOUND",
        "amount": amount_value,
        "currency": data.get("currency"),
        "raw": res,
    }
