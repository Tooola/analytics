"""Daily market-reference currency feed with static buffer, TTL cache, and circuit breaker."""

from __future__ import annotations

import json
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy.orm import Session

from app.core.logging import get_logger
from app.models.saas_master import CurrencyRate

logger = get_logger("currency_market")

RATE_URL = "https://open.er-api.com/v6/latest/USD"
RATE_SOURCE = "ExchangeRate-API Open Access"
BUFFER_RATE_SOURCE = "Buffer local"
RATE_TTL = timedelta(hours=24)

# In-memory guard & resilience controls
MEMORY_CACHE_TTL_SECONDS = 600  # 10 minutes
CIRCUIT_COOLDOWN_SECONDS = 600  # 10 minutes backoff after provider failure

_STATE_LOCK = threading.Lock()
_REFRESH_IN_PROGRESS = False
_MEMORY_CACHE_UNTIL = 0.0
_CIRCUIT_OPEN_UNTIL = 0.0
_LAST_RATE_AS_OF: str | None = None

# Static baseline buffer (used ONLY when DB has zero active currency rows, e.g. offline first boot)
STATIC_USD_BUFFER_RATES: dict[str, dict[str, Any]] = {
    "USD": {"symbol": "$", "name_fr": "Dollar US", "name_en": "US Dollar", "rate_from_usd": 1.0, "decimals": 2},
    "EUR": {"symbol": "€", "name_fr": "Euro", "name_en": "Euro", "rate_from_usd": 0.92, "decimals": 2},
    "XOF": {"symbol": "FCFA", "name_fr": "Franc CFA (UEMOA)", "name_en": "CFA Franc (BCEAO)", "rate_from_usd": 605.0, "decimals": 0},
    "XAF": {"symbol": "FCFA", "name_fr": "Franc CFA (CEMAC)", "name_en": "CFA Franc (BEAC)", "rate_from_usd": 605.0, "decimals": 0},
    "GBP": {"symbol": "£", "name_fr": "Livre Sterling", "name_en": "British Pound", "rate_from_usd": 0.79, "decimals": 2},
    "CAD": {"symbol": "CA$", "name_fr": "Dollar Canadien", "name_en": "Canadian Dollar", "rate_from_usd": 1.38, "decimals": 2},
    "CHF": {"symbol": "CHF", "name_fr": "Franc Suisse", "name_en": "Swiss Franc", "rate_from_usd": 0.88, "decimals": 2},
    "NGN": {"symbol": "₦", "name_fr": "Naira Nigérian", "name_en": "Nigerian Naira", "rate_from_usd": 1600.0, "decimals": 0},
    "GHS": {"symbol": "GH₵", "name_fr": "Cedi Ghanéen", "name_en": "Ghanaian Cedi", "rate_from_usd": 15.5, "decimals": 2},
    "KES": {"symbol": "KSh", "name_fr": "Shilling Kényan", "name_en": "Kenyan Shilling", "rate_from_usd": 129.0, "decimals": 2},
    "ZAR": {"symbol": "R", "name_fr": "Rand Sud-Africain", "name_en": "South African Rand", "rate_from_usd": 18.2, "decimals": 2},
    "MAD": {"symbol": "MAD", "name_fr": "Dirham Marocain", "name_en": "Moroccan Dirham", "rate_from_usd": 10.0, "decimals": 2},
}


def reset_market_cache_for_tests() -> None:
    """Reset in-memory TTL cache and circuit breaker state (for unit tests)."""
    global _REFRESH_IN_PROGRESS, _MEMORY_CACHE_UNTIL, _CIRCUIT_OPEN_UNTIL, _LAST_RATE_AS_OF
    with _STATE_LOCK:
        _REFRESH_IN_PROGRESS = False
        _MEMORY_CACHE_UNTIL = 0.0
        _CIRCUIT_OPEN_UNTIL = 0.0
        _LAST_RATE_AS_OF = None


def ensure_currency_buffer(db: Session) -> int:
    """Seed static fallback buffer currencies only if no active currency exists in DB."""
    existing_count = db.query(CurrencyRate).filter(CurrencyRate.is_active.is_(True)).count()
    if existing_count > 0:
        return 0
    now = datetime.now(timezone.utc)
    inserted = 0
    for code, meta in STATIC_USD_BUFFER_RATES.items():
        if db.query(CurrencyRate).filter(CurrencyRate.code == code).first():
            continue
        db.add(
            CurrencyRate(
                code=code,
                symbol=meta["symbol"],
                name_fr=meta["name_fr"],
                name_en=meta["name_en"],
                rate_from_usd=meta["rate_from_usd"],
                decimals=meta["decimals"],
                rate_source=BUFFER_RATE_SOURCE,
                rate_as_of=now,
                is_manual_override=False,
                is_active=True,
            )
        )
        inserted += 1
    if inserted:
        db.commit()
    return inserted


def _fetch_and_apply_market_rates(db: Session) -> dict[str, Any]:
    global _MEMORY_CACHE_UNTIL, _CIRCUIT_OPEN_UNTIL, _LAST_RATE_AS_OF
    rows = db.query(CurrencyRate).filter(CurrencyRate.is_active.is_(True)).all()
    automatic_rows = [row for row in rows if not row.is_manual_override]

    request = urllib.request.Request(
        RATE_URL,
        headers={"Accept": "application/json", "User-Agent": "OpenAnalyticsAI/1.0"},
    )
    try:
        with urllib.request.urlopen(request, timeout=8) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError) as exc:
        with _STATE_LOCK:
            _CIRCUIT_OPEN_UNTIL = time.monotonic() + CIRCUIT_COOLDOWN_SECONDS
            _MEMORY_CACHE_UNTIL = time.monotonic() + MEMORY_CACHE_TTL_SECONDS
        raise RuntimeError(f"Impossible de récupérer les taux de change: {exc}") from exc

    if payload.get("result") != "success" or payload.get("base_code") != "USD":
        with _STATE_LOCK:
            _CIRCUIT_OPEN_UNTIL = time.monotonic() + CIRCUIT_COOLDOWN_SECONDS
        raise RuntimeError("Réponse invalide du fournisseur de taux de change.")
    raw_rates = payload.get("rates")
    if not isinstance(raw_rates, dict):
        with _STATE_LOCK:
            _CIRCUIT_OPEN_UNTIL = time.monotonic() + CIRCUIT_COOLDOWN_SECONDS
        raise RuntimeError("La réponse du fournisseur ne contient pas de taux exploitables.")

    timestamp = payload.get("time_last_update_unix")
    try:
        as_of = datetime.fromtimestamp(int(timestamp), tz=timezone.utc)
    except (TypeError, ValueError, OSError):
        raise RuntimeError("Horodatage invalide dans la réponse du fournisseur.")

    updated = 0
    missing: list[str] = []
    for row in automatic_rows:
        raw_rate = raw_rates.get(row.code.upper())
        if raw_rate is None:
            missing.append(row.code)
            continue
        try:
            rate = float(raw_rate)
        except (TypeError, ValueError):
            missing.append(row.code)
            continue
        if rate <= 0:
            missing.append(row.code)
            continue
        row.rate_from_usd = rate
        row.rate_source = RATE_SOURCE
        row.rate_as_of = as_of
        updated += 1

    db.commit()
    with _STATE_LOCK:
        _CIRCUIT_OPEN_UNTIL = 0.0
        _MEMORY_CACHE_UNTIL = time.monotonic() + MEMORY_CACHE_TTL_SECONDS
        _LAST_RATE_AS_OF = as_of.isoformat()
    return {
        "updated": updated,
        "skipped": False,
        "source": RATE_SOURCE,
        "rate_as_of": as_of.isoformat(),
        "missing_currencies": missing,
    }


def _background_refresh_worker() -> None:
    global _REFRESH_IN_PROGRESS
    from app.core.database import SessionLocal

    try:
        with SessionLocal() as bg_db:
            _fetch_and_apply_market_rates(bg_db)
    except Exception as exc:
        logger.warning("Background currency refresh failed; circuit breaker armed: %s", exc)
    finally:
        with _STATE_LOCK:
            _REFRESH_IN_PROGRESS = False


def refresh_market_rates(
    db: Session,
    *,
    force: bool = False,
    allow_background: bool = False,
) -> dict[str, Any]:
    """Refresh active, non-overridden currencies with TTL cache, static buffer & circuit breaker.

    - Ensures a static fallback buffer if the database has zero currencies.
    - When `force=False`: respects a 10-minute in-memory TTL cache and circuit breaker.
    - When `allow_background=True` and DB rates are stale: refreshes asynchronously
      (stale-while-revalidate) so public endpoints never block for 8 seconds.
    - When `force=True` (Master Admin Refresh button): refreshes synchronously.
    """
    global _REFRESH_IN_PROGRESS, _MEMORY_CACHE_UNTIL, _LAST_RATE_AS_OF
    ensure_currency_buffer(db)

    now_mono = time.monotonic()
    if not force:
        with _STATE_LOCK:
            if now_mono < _CIRCUIT_OPEN_UNTIL:
                return {
                    "updated": 0,
                    "skipped": True,
                    "circuit_open": True,
                    "source": BUFFER_RATE_SOURCE,
                    "rate_as_of": _LAST_RATE_AS_OF,
                }
            if now_mono < _MEMORY_CACHE_UNTIL:
                return {
                    "updated": 0,
                    "skipped": True,
                    "cached": True,
                    "source": RATE_SOURCE,
                    "rate_as_of": _LAST_RATE_AS_OF,
                }

    rows = db.query(CurrencyRate).filter(CurrencyRate.is_active.is_(True)).all()
    now = datetime.now(timezone.utc)
    automatic_rows = [row for row in rows if not row.is_manual_override]
    stale_rows = [
        row
        for row in automatic_rows
        if row.rate_as_of is None
        or (
            (row.rate_as_of.replace(tzinfo=timezone.utc) if row.rate_as_of.tzinfo is None else row.rate_as_of)
            < now - RATE_TTL
        )
    ]

    latest = min(
        (
            row.rate_as_of.replace(tzinfo=timezone.utc)
            if row.rate_as_of and row.rate_as_of.tzinfo is None
            else row.rate_as_of
            for row in automatic_rows
            if row.rate_as_of
        ),
        default=None,
    )
    latest_iso = latest.isoformat() if latest else None

    if not force and not stale_rows:
        with _STATE_LOCK:
            _MEMORY_CACHE_UNTIL = time.monotonic() + MEMORY_CACHE_TTL_SECONDS
            _LAST_RATE_AS_OF = latest_iso
        return {
            "updated": 0,
            "skipped": True,
            "source": RATE_SOURCE,
            "rate_as_of": latest_iso,
        }

    if not force and allow_background:
        with _STATE_LOCK:
            _MEMORY_CACHE_UNTIL = time.monotonic() + MEMORY_CACHE_TTL_SECONDS
            _LAST_RATE_AS_OF = latest_iso
            if not _REFRESH_IN_PROGRESS:
                _REFRESH_IN_PROGRESS = True
                threading.Thread(target=_background_refresh_worker, daemon=True).start()
        return {
            "updated": 0,
            "skipped": True,
            "refreshing_in_background": True,
            "source": RATE_SOURCE,
            "rate_as_of": latest_iso,
        }

    return _fetch_and_apply_market_rates(db)
