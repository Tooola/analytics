"""Per-run & add-on download quota tracking for Studio and History presentation exports.

Rules:
  - Immediately after analysis (source="studio"): 1 single free download total per run.
  - From History (source="history"): 1 free download per format ("pdf_slides", "pdf_report", "pptx") per run.
  - Beyond those free downloads, active `extraExports` add-on credits are consumed (1 credit = 1 download).
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.models import AnalysisRun
from app.models.saas_tenant import OrgAddon

EXPORT_FORMATS = ("pdf_slides", "pdf_report", "pptx")


def _parse_usage(run: AnalysisRun) -> dict[str, Any]:
    raw: dict[str, Any] = {}
    if run.export_usage_json:
        try:
            loaded = json.loads(run.export_usage_json)
            if isinstance(loaded, dict):
                raw = loaded
        except (TypeError, ValueError):
            raw = {}
    history = raw.get("history") if isinstance(raw.get("history"), dict) else {}
    return {
        "studio_count": int(raw.get("studio_count") or 0),
        "history": {fmt: int(history.get(fmt) or 0) for fmt in EXPORT_FORMATS},
    }


def get_remaining_export_credits(db: Session, org_id: str, now: datetime | None = None) -> int:
    now = now or datetime.now(timezone.utc)
    rows = (
        db.query(OrgAddon)
        .filter(
            OrgAddon.org_id == org_id,
            OrgAddon.feature == "extraExports",
            OrgAddon.valid_until > now,
        )
        .all()
    )
    return sum(max(0, int(r.quantity or 0) - int(r.used_quantity or 0)) for r in rows)


def get_run_export_state(db: Session, org_id: str, run: AnalysisRun) -> dict[str, Any]:
    usage = _parse_usage(run)
    credits = get_remaining_export_credits(db, org_id)
    studio_used = usage["studio_count"]
    history_used = usage["history"]
    return {
        "studio_used": studio_used,
        "studio_remaining_free": max(0, 1 - studio_used),
        "history_used": history_used,
        "extra_export_credits": credits,
        "can_export_studio": (studio_used < 1) or (credits > 0),
        "can_export_history": {
            fmt: (history_used.get(fmt, 0) < 1) or (credits > 0)
            for fmt in EXPORT_FORMATS
        },
    }


def consume_export_quota(
    db: Session,
    org_id: str,
    run: AnalysisRun,
    *,
    format_name: str,
    source: str,
) -> dict[str, Any]:
    """Check and atomically record 1 presentation export download for Studio or History."""
    fmt = format_name if format_name in EXPORT_FORMATS else "pdf_slides"
    src = "history" if source == "history" else "studio"
    now = datetime.now(timezone.utc)
    usage = _parse_usage(run)

    needs_addon_credit = False
    if src == "studio":
        if usage["studio_count"] < 1:
            usage["studio_count"] += 1
        else:
            needs_addon_credit = True
    else:
        if usage["history"].get(fmt, 0) < 1:
            usage["history"][fmt] = usage["history"].get(fmt, 0) + 1
        else:
            needs_addon_credit = True

    if needs_addon_credit:
        addon = (
            db.query(OrgAddon)
            .filter(
                OrgAddon.org_id == org_id,
                OrgAddon.feature == "extraExports",
                OrgAddon.valid_until > now,
                OrgAddon.used_quantity < OrgAddon.quantity,
            )
            .order_by(OrgAddon.valid_until.asc(), OrgAddon.created_at.asc())
            .first()
        )
        if not addon:
            detail = (
                "Téléchargement unique déjà utilisé après l'analyse. "
                "Rendez-vous dans Historique (1 export par format) ou achetez un pack Exports dans Add-ons."
                if src == "studio"
                else "Vous avez déjà utilisé votre téléchargement gratuit pour ce format dans Historique. "
                "Achetez un pack d'exports supplémentaires dans Add-ons pour télécharger à nouveau."
            )
            raise HTTPException(status_code=status.HTTP_402_PAYMENT_REQUIRED, detail=detail)
        addon.used_quantity = int(addon.used_quantity or 0) + 1
        if src == "studio":
            usage["studio_count"] += 1
        else:
            usage["history"][fmt] = usage["history"].get(fmt, 0) + 1

    run.export_usage_json = json.dumps(usage)
    db.commit()
    db.refresh(run)
    return get_run_export_state(db, org_id, run)
