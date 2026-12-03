"""Provider webhook signature verification unit tests."""

from __future__ import annotations

import base64
import hashlib
import json
import time

import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, padding, rsa
from fastapi import HTTPException
from starlette.requests import Request

from app.api.routes.payment_webhooks import _verify_pawapay_auth
from app.services import payments_service


def _request(headers: dict[str, str]) -> Request:
    return Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/api/v1/payments/webhooks/pawapay",
            "headers": [
                (key.lower().encode("ascii"), value.encode("ascii"))
                for key, value in headers.items()
            ],
        }
    )


def _http_request(headers: dict[str, str]) -> Request:
    return Request(
        {
            "type": "http",
            "method": "POST",
            "scheme": "https",
            "server": ("example.com", 443),
            "path": "/api/v1/payments/webhooks/pawapay",
            "raw_path": b"/api/v1/payments/webhooks/pawapay",
            "query_string": b"",
            "headers": [
                (key.lower().encode("ascii"), value.encode("ascii"))
                for key, value in headers.items()
            ],
        }
    )


def _pawapay_rfc9421_headers(private_key, body: bytes, *, key_id: str = "TEST_KEY") -> dict[str, str]:
    created = int(time.time())
    content_digest = "sha-512=:" + base64.b64encode(hashlib.sha512(body).digest()).decode() + ":"
    signature_date = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(created))
    params = (
        '("@method" "@authority" "@path" "signature-date" "content-digest" "content-type")'
        f';alg="ecdsa-p256-sha256";keyid="{key_id}";created={created};expires={created + 60}'
    )
    signature_base = "\n".join(
        [
            '"@method": POST',
            '"@authority": example.com',
            '"@path": /api/v1/payments/webhooks/pawapay',
            f'"signature-date": {signature_date}',
            f'"content-digest": {content_digest}',
            '"content-type": application/json',
            f'"@signature-params": {params}',
        ]
    )
    signature = private_key.sign(signature_base.encode(), ec.ECDSA(hashes.SHA256()))
    return {
        "Content-Digest": content_digest,
        "Content-Type": "application/json",
        "Signature-Date": signature_date,
        "Signature": "sig-pp=:" + base64.b64encode(signature).decode() + ":",
        "Signature-Input": "sig-pp=" + params,
    }


def test_pawapay_rfc9421_signature_is_verified():
    private_key = ec.generate_private_key(ec.SECP256R1())
    public_key = private_key.public_key().public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    body = b'{"depositId":"deposit-123","status":"COMPLETED"}'
    headers = _pawapay_rfc9421_headers(private_key, body)

    _verify_pawapay_auth(public_key.decode("ascii"), body, _http_request(headers))


def test_pawapay_rfc9421_rejects_tampered_body():
    private_key = ec.generate_private_key(ec.SECP256R1())
    public_key = private_key.public_key().public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    headers = _pawapay_rfc9421_headers(private_key, b'{"depositId":"deposit-123","status":"COMPLETED"}')

    with pytest.raises(HTTPException) as exc_info:
        _verify_pawapay_auth(
            public_key.decode("ascii"),
            b'{"depositId":"deposit-123","status":"FAILED"}',
            _http_request(headers),
        )
    assert exc_info.value.status_code == 401


def test_pawapay_unsigned_callback_is_accepted_when_no_secret_is_configured():
    # The route still confirms every deposit with the PawaPay API before activating.
    _verify_pawapay_auth("", b'{"depositId":"deposit-123","status":"COMPLETED"}', _request({}))


def test_pawapay_initiation_surfaces_provider_rejection(monkeypatch):
    monkeypatch.setattr(payments_service, "get_bool", lambda *args, **kwargs: True)
    monkeypatch.setattr(
        payments_service,
        "get_setting",
        lambda db, group, key, default="": {
            "pawapay_api_key": "test-key",
            "pawapay_api_url": "https://api.sandbox.pawapay.io/v2/",
        }.get(key, default),
    )

    class Rate:
        decimals = 0

    monkeypatch.setattr(payments_service, "resolve_currency_rate", lambda db, currency: Rate())
    request_payload = {}

    def fake_http_json(*args, **kwargs):
        request_payload.update(json.loads(kwargs["body_bytes"]))
        return {
            "status": "REJECTED",
            "failureReason": {
                "failureCode": "INVALID_PHONE_NUMBER",
                "failureMessage": "The phone number is invalid.",
            },
        }

    monkeypatch.setattr(payments_service, "_http_json", fake_http_json)

    with pytest.raises(HTTPException) as exc_info:
        payments_service.initiate_pawapay_payment(
            None,
            amount=5000,
            currency="XOF",
            phone="22997000000",
            country_alpha3="BEN",
            return_url="http://localhost:5173/app/onboarding?payment=pawapay",
        )
    assert exc_info.value.status_code == 502
    assert "numéro Mobile Money" in exc_info.value.detail
    assert request_payload["returnUrl"] == "http://127.0.0.1:5173/app/onboarding?payment=pawapay"


def test_pawapay_rsa_sha256_signature_is_verified():
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    public_key = private_key.public_key().public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    body = b'{"depositId":"deposit-123","status":"COMPLETED"}'
    signature = private_key.sign(body, padding.PKCS1v15(), hashes.SHA256())

    _verify_pawapay_auth(
        public_key.decode("ascii"),
        body,
        _request({"X-PawaPay-Signature": base64.b64encode(signature).decode("ascii")}),
    )


def test_pawapay_rsa_signature_rejects_tampered_body():
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    public_key = private_key.public_key().public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    signature = private_key.sign(
        b'{"depositId":"deposit-123","status":"COMPLETED"}',
        padding.PKCS1v15(),
        hashes.SHA256(),
    )
    with pytest.raises(HTTPException) as exc_info:
        _verify_pawapay_auth(
            public_key.decode("ascii"),
            b'{"depositId":"deposit-123","status":"FAILED"}',
            _request({"X-Signature": base64.b64encode(signature).decode("ascii")}),
        )
    assert exc_info.value.status_code == 401


def test_paypal_webhook_verification_uses_configured_webhook_id(monkeypatch):
    monkeypatch.setattr(
        payments_service,
        "get_setting",
        lambda db, group, key, default="": "paypal-webhook-id"
        if (group, key) == ("payment", "paypal_webhook_id")
        else default,
    )
    monkeypatch.setattr(
        payments_service,
        "_paypal_access_token",
        lambda db: ("https://api-m.sandbox.paypal.com", "access-token"),
    )
    request_payload = {}

    def fake_http_json(url, *, method, headers, body_bytes):
        request_payload["url"] = url
        request_payload["method"] = method
        request_payload["headers"] = headers
        request_payload["body"] = json.loads(body_bytes)
        return {"verification_status": "SUCCESS"}

    monkeypatch.setattr(payments_service, "_http_json", fake_http_json)
    event = {"id": "event-123", "event_type": "PAYMENT.CAPTURE.COMPLETED"}
    headers = {
        "paypal-auth-algo": "SHA256withRSA",
        "paypal-cert-url": "https://api.paypal.com/certs/cert.pem",
        "paypal-transmission-id": "transmission-123",
        "paypal-transmission-sig": "signature",
        "paypal-transmission-time": "2026-12-01T10:00:00Z",
    }

    assert payments_service.verify_paypal_webhook(None, headers=headers, event=event) is True
    assert request_payload["url"].endswith("/v1/notifications/verify-webhook-signature")
    assert request_payload["headers"]["Authorization"] == "Bearer access-token"
    assert request_payload["body"]["webhook_id"] == "paypal-webhook-id"
    assert request_payload["body"]["webhook_event"] == event


def test_paypal_webhook_rejects_missing_transmission_headers(monkeypatch):
    monkeypatch.setattr(
        payments_service,
        "get_setting",
        lambda db, group, key, default="": "paypal-webhook-id"
        if (group, key) == ("payment", "paypal_webhook_id")
        else default,
    )
    monkeypatch.setattr(
        payments_service,
        "_paypal_access_token",
        lambda db: pytest.fail("PayPal should not be called for incomplete headers"),
    )
    assert payments_service.verify_paypal_webhook(None, headers={}, event={}) is False
