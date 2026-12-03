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
    """Grant an add-on once, using only the server-created payment metadata."""
    if payment.payment_type != "addon":
        return False
    try:
        metadata = json.loads(payment.metadata_json or "{}")
    except (TypeError, ValueError):
        metadata = {}
    if not isinstance(metadata, dict) or metadata.get("entitlement_applied"):
        return False

    feature = str(metadata.get("feature") or "").strip()
    try:
        quantity = int(metadata.get("quantity") or 0)
        unit_price_usd = float(metadata.get("unit_price_usd") or 0)
        validity_days = max(1, int(metadata.get("validity_days") or 30))
    except (TypeError, ValueError):
        return False
    if not feature or quantity <= 0 or unit_price_usd < 0:
        return False

    db.add(
        OrgAddon(
            org_id=org.id,
            feature=feature,
            quantity=quantity,
            unit_price_usd=unit_price_usd,
            currency=payment.currency,
            valid_until=now + timedelta(days=validity_days),
        )
    )
    metadata["entitlement_applied"] = True
    payment.metadata_json = json.dumps(metadata)
    return True
