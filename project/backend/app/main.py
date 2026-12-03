"""FastAPI application entry point."""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.router import api_router
from app.core.config import settings
from app.core.database import Base, SessionLocal, engine
from app.core.logging import get_logger, setup_logging


@asynccontextmanager
async def lifespan(app: FastAPI):
    setup_logging()
    logger = get_logger("app")
    logger.info("Starting %s in %s mode", settings.app_name, settings.app_env)
    # Create / migrate tables idempotently
    try:
        from app.core.schema_bootstrap import bootstrap_schema
        from app.core.migrations import ensure_saas_schema

        bootstrap_schema(engine)
        ensure_saas_schema(engine)
        logger.info("Database tables initialized successfully.")
    except Exception as exc:
        logger.error("Failed to initialize database tables: %s", exc)
        # Fail closed outside development: starting without a usable schema
        # would turn every request into a 500 while looking "up".
        if settings.app_env.lower() not in (
            "development",
            "dev",
            "testing",
            "test",
            "local",
        ):
            raise
    # Seed dashboard operator accounts (no-op when DASHBOARD_ADMIN_* unset)
    try:
        if settings.dashboard_admin_username and settings.dashboard_admin_password:
            with SessionLocal() as db:
                from app.services.dashboard_auth import ensure_dashboard_users

                ensure_dashboard_users(db)
        elif settings.app_env.lower() not in ("development", "dev", "testing", "test", "local"):
            logger.warning(
                "DASHBOARD_ADMIN_USERNAME/PASSWORD not set — dashboard login is disabled."
            )
    except Exception as exc:
        logger.error("Failed to seed dashboard users: %s", exc)
    # Seed public plans & SaaS catalogue
    try:
        with SessionLocal() as db:
            from app.services.seed_service import seed_all

            seed_all(db)
    except Exception as exc:
        logger.error("Failed to seed SaaS catalogue: %s", exc)
    # Apply due account closures and member purges on every restart. Dashboard
    # views also re-run this idempotent check so a long-running server catches
    # deadlines even without an external job scheduler.
    try:
        with SessionLocal() as db:
            from app.services.retention_service import apply_due_retention

            apply_due_retention(db)
    except Exception as exc:
        logger.error("Failed to apply retention policy: %s", exc)
    yield
    logger.info("Shutting down %s", settings.app_name)


from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded

from app.core.ratelimit import limiter

# Interactive API documentation (Swagger/ReDoc) is a development aid —
# it must not advertise the full API surface in production.
_DOCS_ENABLED = settings.app_env.lower() in (
    "development",
    "dev",
    "testing",
    "test",
    "local",
)

app = FastAPI(
    title=settings.app_name,
    description=(
        "Analytics and AI interpretation platform. "
        "Register applications, declare datasets, submit data, "
        "and receive structured insights."
    ),
    version="1.0.0",
    lifespan=lifespan,
    docs_url="/docs" if _DOCS_ENABLED else None,
    redoc_url="/redoc" if _DOCS_ENABLED else None,
)
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)


# CORS — origins are configured per-environment via CORS_ORIGINS env var.
# API calls from client backends (server-to-server) are not browser requests
# and are therefore not constrained by CORS. This middleware protects the
# React dashboard and any browser-based tooling only.
# NOTE: never use allow_credentials=True with allow_origins=["*"].
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "X-API-Key", "Authorization"],
)

# Register the v1 API router
app.include_router(api_router, prefix=settings.api_v1_prefix)


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    logger = get_logger("app")
    logger.error("Unhandled exception: %s", exc, exc_info=True)
    return JSONResponse(
        status_code=500,
        content={"success": False, "error": "Internal server error"},
    )


@app.get("/")
def root() -> dict:
    return {
        "name": settings.app_name,
        "version": "1.0.0",
        "docs": "/docs",
        "api_prefix": settings.api_v1_prefix,
    }
