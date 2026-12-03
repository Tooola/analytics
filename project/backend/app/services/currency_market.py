"""Daily market-reference currency feed with manual Master overrides."""

from __future__ import annotations

import json
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy.orm import Session

from app.models.saas_master import CurrencyRate

RATE_URL = "https://open.er-api.com/v6/latest/USD"
RATE_SOURCE = "ExchangeRate-API Open Access"
RATE_TTL = timedelta(hours=24)


def refresh_market_rates(db: Session, *, force: bool = False) -> dict[str, Any]:
    """Refresh active, non-overridden currencies from the daily USD market feed.

    The feed includes XOF/XAF and returns one USD-base rates response. Its
    update timestamp is persisted so UI prices can disclose rate freshness.
    Manual Master overrides are never overwritten by the automatic refresh.
    """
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
    if not force and not stale_rows:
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
        return {
            "updated": 0,
            "skipped": True,
            "source": RATE_SOURCE,
            "rate_as_of": latest.isoformat() if latest else None,
        }

    request = urllib.request.Request(
        RATE_URL,
        headers={"Accept": "application/json", "User-Agent": "OpenAnalyticsAI/1.0"},
    )
    try:
        with urllib.request.urlopen(request, timeout=8) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
        raise RuntimeError(f"Impossible de récupérer les taux de change: {exc}") from exc

    if payload.get("result") != "success" or payload.get("base_code") != "USD":
        raise RuntimeError("Réponse invalide du fournisseur de taux de change.")
    raw_rates = payload.get("rates")
    if not isinstance(raw_rates, dict):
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
    return {
        "updated": updated,
        "skipped": False,
        "source": RATE_SOURCE,
        "rate_as_of": as_of.isoformat(),
        "missing_currencies": missing,
    }
