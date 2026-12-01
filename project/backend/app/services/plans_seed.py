"""Compatibility wrapper delegating to `seed_service.seed_all`."""

from __future__ import annotations

from sqlalchemy.orm import Session

from app.services.seed_service import seed_all


def seed_plans(db: Session) -> None:
    seed_all(db)
