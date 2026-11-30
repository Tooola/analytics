"""Seed the public plan catalogue at startup.

Creates the 3 public plans (free, starter, enterprise) if they don't exist.
The 'custom' (VIP/Sur-Mesure) plan is NOT created here — it's added from the
Master Admin back-office only.
"""

from __future__ import annotations

from sqlalchemy.orm import Session

from app.core.logging import get_logger
from app.models import Plan, PlanTier

logger = get_logger("plans_seed")

PUBLIC_PLANS = [
    {
        "slug": "free",
        "name": "Gratuit",
        "tier": PlanTier.free,
        "price_monthly": 0.0,
        "price_yearly": 0.0,
        "max_requests": 500,
        "max_apps": 1,
        "max_members": 1,
        "history_days": 7,
        "ai_enabled": True,
        "is_public": True,
    },
    {
        "slug": "starter",
        "name": "Starter PME",
        "tier": PlanTier.starter,
        "price_monthly": 29.0,
        "price_yearly": 24.0,
        "max_requests": 3000,
        "max_apps": 3,
        "max_members": 5,
        "history_days": 90,
        "ai_enabled": True,
        "is_public": True,
    },
    {
        "slug": "enterprise",
        "name": "Entreprise",
        "tier": PlanTier.enterprise,
        "price_monthly": 99.0,
        "price_yearly": 82.0,
        "max_requests": 25000,
        "max_apps": 10,
        "max_members": 20,
        "history_days": 365,
        "ai_enabled": True,
        "is_public": True,
    },
]


def seed_plans(db: Session) -> None:
    """Create public plans if they don't exist. Safe to call on every startup."""
    created = 0
    for data in PUBLIC_PLANS:
        existing = db.query(Plan).filter(Plan.slug == data["slug"]).first()
        if not existing:
            plan = Plan(**data)
            db.add(plan)
            created += 1
    if created:
        db.commit()
        logger.info("Seeded %d public plan(s).", created)
    else:
        logger.debug("Plans already seeded — skipping.")
