"""Apply entitlements after a provider has confirmed a payment."""

from __future__ import annotations

import json
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from app.models.saas_tenant import OrgAddon, Organization, Payment


def activate_paid_addon(
    db: Session,
    payment: Payment,
    org: Organization,
    now: datetime,
) -> bool:
    """Grant one or more add-ons once, using only server-created payment metadata."""
    if payment.payment_type != "addon":
        return False
    try:
        metadata = json.loads(payment.metadata_json or "{}")
    except (TypeError, ValueError):
        metadata = {}
    if not isinstance(metadata, dict) or metadata.get("entitlement_applied"):
        return False

    try:
        validity_days = max(1, int(metadata.get("validity_days") or 30))
    except (TypeError, ValueError):
        validity_days = 30

    raw_items = metadata.get("items")
    added = 0
    if isinstance(raw_items, list) and raw_items:
        for entry in raw_items:
            if not isinstance(entry, dict):
                continue
            feature = str(entry.get("feature") or "").strip()
            try:
                quantity = int(entry.get("quantity") or 0)
                unit_price_usd = float(entry.get("unit_price_usd") or 0)
            except (TypeError, ValueError):
                continue
            if not feature or quantity <= 0 or unit_price_usd < 0:
                continue
            db.add(
                OrgAddon(
                    org_id=org.id,
                    feature=feature,
                    quantity=quantity,
                    used_quantity=0,
                    unit_price_usd=unit_price_usd,
                    currency=payment.currency,
                    valid_until=now + timedelta(days=validity_days),
                )
            )
            added += 1
    else:
        feature = str(metadata.get("feature") or "").strip()
        try:
            quantity = int(metadata.get("quantity") or 0)
            unit_price_usd = float(metadata.get("unit_price_usd") or 0)
        except (TypeError, ValueError):
            return False
        if not feature or quantity <= 0 or unit_price_usd < 0:
            return False
        db.add(
            OrgAddon(
                org_id=org.id,
                feature=feature,
                quantity=quantity,
                used_quantity=0,
                unit_price_usd=unit_price_usd,
                currency=payment.currency,
                valid_until=now + timedelta(days=validity_days),
            )
        )
        added = 1

    if not added:
        return False
    metadata["entitlement_applied"] = True
    payment.metadata_json = json.dumps(metadata)
    return True
