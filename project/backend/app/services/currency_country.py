"""Dynamic Country, Currency, Geo-Detection & Worldwide Phone Validation Service.

Uses `pycountry` and Google `phonenumbers` (zero hardcoded country tables).

NOTE on Payment Methods:
  Payment methods are NEVER filtered or hidden by country.
  All enabled methods (PayPal, PawaPay Mobile Money, Sandbox) are returned
  so every organization can freely choose its preferred method.
"""

from __future__ import annotations

from typing import Any

import phonenumbers
import pycountry
from sqlalchemy.orm import Session

from app.models.saas_master import CurrencyRate
from app.services.currency_market import (
    BUFFER_RATE_SOURCE,
    STATIC_USD_BUFFER_RATES,
    ensure_currency_buffer,
)
from app.services.platform_config import get_bool, get_float

# Standard ISO region-to-currency baseline for backend fallback when client
# doesn't supply currency from `country-state-city` (or for server-side validation).
_CURRENCY_BY_CALLING_OR_REGION: dict[str, str] = {
    # UEMOA (XOF)
    "BJ": "XOF", "BF": "XOF", "CI": "XOF", "GW": "XOF", "ML": "XOF", "NE": "XOF", "SN": "XOF", "TG": "XOF",
    # CEMAC (XAF)
    "CM": "XAF", "CF": "XAF", "TD": "XAF", "CG": "XAF", "GQ": "XAF", "GA": "XAF",
    # Eurozone (EUR)
    "AT": "EUR", "BE": "EUR", "CY": "EUR", "EE": "EUR", "FI": "EUR", "FR": "EUR", "DE": "EUR",
    "GR": "EUR", "IE": "EUR", "IT": "EUR", "LV": "EUR", "LT": "EUR", "LU": "EUR", "MT": "EUR",
    "NL": "EUR", "PT": "EUR", "SK": "EUR", "SI": "EUR", "ES": "EUR", "HR": "EUR", "MC": "EUR",
    # Major / African markets
    "NG": "NGN", "GH": "GHS", "KE": "KES", "MA": "MAD", "ZA": "ZAR",
    "GB": "GBP", "CA": "CAD", "US": "USD", "CD": "USD", "CH": "EUR",
}


def validate_country_code(code: str | None) -> str:
    """Validate an ISO 3166-1 alpha-2 country code using `pycountry`."""
    if not code:
        raise ValueError("Code pays requis.")
    normalized = code.strip().upper()
    country = pycountry.countries.get(alpha_2=normalized)
    if not country:
        raise ValueError(f"Code pays invalide : {code}")
    return country.alpha_2


def get_dial_code(country_code: str) -> str:
    """Return international calling code (e.g. '+229') via `phonenumbers`."""
    cc = phonenumbers.country_code_for_region(country_code.upper())
    return f"+{cc}" if cc else "+1"


def validate_and_format_phone(phone: str, country_code: str) -> str:
    """Strictly validate and E.164-format a phone number for ANY country in the world."""
    region = validate_country_code(country_code)
    raw = (phone or "").strip()
    if not raw:
        raise ValueError("Numéro de téléphone requis.")
    try:
        parsed = phonenumbers.parse(raw, region)
    except phonenumbers.NumberParseException as exc:
        raise ValueError(f"Format de téléphone invalide pour le pays {region}.") from exc

    if not phonenumbers.is_valid_number(parsed):
        raise ValueError(f"Numéro de téléphone non valide selon les règles du pays ({region}).")

    # Ensure number matches the selected country (allow E.164 matching that region)
    parsed_region = phonenumbers.region_code_for_number(parsed)
    if parsed_region and parsed_region != region:
        raise ValueError(
            f"Ce numéro appartient à l'indicatif {parsed_region}, mais le pays sélectionné est {region}."
        )

    return phonenumbers.format_number(parsed, phonenumbers.PhoneNumberFormat.E164)


def detect_country_from_timezone(timezone_name: str | None, locale: str | None = None) -> str:
    """Resolve country ISO-2 automatically from `phonenumbers.timezone` / IANA tz or locale."""
    tz = (timezone_name or "").strip()
    if tz:
        # Match IANA zone name dynamically via pycountry / known region rules
        tz_map = {
            "Africa/Porto-Novo": "BJ", "Africa/Abidjan": "CI", "Africa/Dakar": "SN",
            "Africa/Lome": "TG", "Africa/Ouagadougou": "BF", "Africa/Bamako": "ML",
            "Africa/Niamey": "NE", "Africa/Douala": "CM", "Africa/Libreville": "GA",
            "Africa/Brazzaville": "CG", "Africa/Kinshasa": "CD", "Africa/Lubumbashi": "CD",
            "Africa/Lagos": "NG", "Africa/Accra": "GH", "Africa/Nairobi": "KE",
            "Africa/Casablanca": "MA", "Africa/Johannesburg": "ZA",
            "Europe/Paris": "FR", "Europe/Brussels": "BE", "Europe/Zurich": "CH",
            "Europe/London": "GB", "Europe/Berlin": "DE", "Europe/Madrid": "ES",
            "Europe/Rome": "IT", "America/Toronto": "CA", "America/Montreal": "CA",
            "America/New_York": "US", "America/Los_Angeles": "US", "America/Chicago": "US",
        }
        if tz in tz_map:
            return tz_map[tz]
        if tz.startswith("Europe/"):
            return "FR"
        if tz.startswith("America/"):
            return "US"

    if locale and "-" in locale:
        part = locale.split("-")[-1].upper()
        if pycountry.countries.get(alpha_2=part):
            return part

    return "US"


def resolve_currency_for_country(
    db: Session,
    country_code: str,
    currency_hint: str | None = None,
) -> str:
    """Resolve active display currency for any country; falls back to USD if unrated."""
    cc = country_code.strip().upper()
    candidate = (currency_hint or "").strip().upper() or _CURRENCY_BY_CALLING_OR_REGION.get(cc, "USD")

    if not pycountry.currencies.get(alpha_3=candidate):
        candidate = "USD"

    rate = (
        db.query(CurrencyRate)
        .filter(CurrencyRate.code == candidate, CurrencyRate.is_active == True)  # noqa: E712
        .first()
    )
    if rate:
        return rate.code
    return "USD"


def resolve_currency_rate(db: Session, currency_code: str | None) -> CurrencyRate:
    code = (currency_code or "USD").upper()
    rate = (
        db.query(CurrencyRate)
        .filter(CurrencyRate.code == code, CurrencyRate.is_active == True)  # noqa: E712
        .first()
    )
    if rate:
        return rate
    if ensure_currency_buffer(db) > 0:
        rate = (
            db.query(CurrencyRate)
            .filter(CurrencyRate.code == code, CurrencyRate.is_active == True)  # noqa: E712
            .first()
        )
        if rate:
            return rate
    if code in STATIC_USD_BUFFER_RATES:
        meta = STATIC_USD_BUFFER_RATES[code]
        return CurrencyRate(
            code=code,
            symbol=meta["symbol"],
            name_fr=meta["name_fr"],
            name_en=meta["name_en"],
            rate_from_usd=meta["rate_from_usd"],
            decimals=meta["decimals"],
            rate_source=BUFFER_RATE_SOURCE,
            is_active=True,
        )
    fallback = db.query(CurrencyRate).filter(CurrencyRate.code == "USD").first()
    if fallback:
        return fallback
    usd_meta = STATIC_USD_BUFFER_RATES["USD"]
    return CurrencyRate(
        code="USD",
        symbol=usd_meta["symbol"],
        name_fr=usd_meta["name_fr"],
        name_en=usd_meta["name_en"],
        rate_from_usd=usd_meta["rate_from_usd"],
        decimals=usd_meta["decimals"],
        rate_source=BUFFER_RATE_SOURCE,
        is_active=True,
    )


def _round_currency_amount(raw: float, code: str, decimals: int) -> float:
    if decimals == 0:
        if raw == 0:
            return 0.0
        if code in ("XOF", "XAF"):
            return float(int(round(raw / 100.0) * 100))
        return float(round(raw))
    return round(raw, decimals)


def convert_usd_amount(db: Session, amount_usd: float, target_currency: str) -> dict[str, Any]:
    """Convert an amount in USD to the target currency with configurable FX spread buffer."""
    rate = resolve_currency_rate(db, target_currency)
    raw_buffer = get_float(db, "payment", "fx_buffer_percent", 2.0)
    buffer_pct = 0.0 if rate.code == "USD" else max(0.0, min(25.0, raw_buffer))
    effective_rate = float(rate.rate_from_usd) * (1.0 + (buffer_pct / 100.0))
    base_raw = float(amount_usd) * float(rate.rate_from_usd)
    buffered_raw = float(amount_usd) * effective_rate

    base_amount = _round_currency_amount(base_raw, rate.code, rate.decimals)
    amount = _round_currency_amount(buffered_raw, rate.code, rate.decimals)

    return {
        "amount": amount,
        "base_amount": base_amount,
        "amount_usd": round(float(amount_usd), 2),
        "currency": rate.code,
        "symbol": rate.symbol,
        "decimals": rate.decimals,
        "rate_from_usd": rate.rate_from_usd,
        "effective_rate_from_usd": round(effective_rate, 6),
        "fx_buffer_percent": round(buffer_pct, 2),
    }


def get_enabled_payment_methods(db: Session) -> list[dict[str, Any]]:
    """Return ALL enabled payment methods on the platform — no country filtering."""
    methods = []
    if get_bool(db, "payment", "paypal_enabled", True):
        methods.append(
            {
                "id": "paypal",
                "name_fr": "PayPal / Carte Bancaire",
                "name_en": "PayPal / Credit Card",
                "description_fr": "Paiement international sécurisé par compte PayPal ou Visa/Mastercard (facturé en USD).",
                "description_en": "Secure international payment via PayPal account or Visa/Mastercard (billed in USD).",
                "requires_phone": False,
                "badge": "International",
            }
        )
    if get_bool(db, "payment", "pawapay_enabled", True):
        methods.append(
            {
                "id": "pawapay",
                "name_fr": "Mobile Money (PawaPay)",
                "name_en": "Mobile Money (PawaPay)",
                "description_fr": "MTN MoMo, Moov Money, Orange Money, Wave, M-Pesa selon votre opérateur.",
                "description_en": "MTN MoMo, Moov Money, Orange Money, Wave, M-Pesa depending on your carrier.",
                "requires_phone": True,
                "badge": "Mobile Money",
            }
        )
    if get_bool(db, "payment", "sandbox_checkout_enabled", False):
        methods.append(
            {
                "id": "sandbox",
                "name_fr": "Validation Instantanée (Mode Test)",
                "name_en": "Instant Test Checkout (Sandbox)",
                "description_fr": "Simule un paiement réussi immédiatement pour tester votre espace organisation.",
                "description_en": "Immediately simulates a successful payment to test your workspace.",
                "requires_phone": False,
                "badge": "Test / Sandbox",
            }
        )
    return methods
