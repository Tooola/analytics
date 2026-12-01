"""API router aggregation."""

from __future__ import annotations

from fastapi import APIRouter

from app.api.routes import analytics, applications, auth, datasets, health, insights
from app.api.routes import client_auth, client_onboarding, public

api_router = APIRouter()
api_router.include_router(health.router, tags=["health"])
api_router.include_router(auth.router)
api_router.include_router(applications.router)
api_router.include_router(datasets.router)
api_router.include_router(analytics.router)
api_router.include_router(insights.router)

# Public landing / plans / currency / CMS / contact endpoints
api_router.include_router(public.router)

# Client (org member) auth & onboarding — isolated from master dashboard auth
api_router.include_router(client_auth.router)
api_router.include_router(client_onboarding.router)
