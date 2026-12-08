"""Idempotent additive schema migrations for existing SQLite/PostgreSQL databases.

Preserves all legacy tables (`applications`, `datasets`, `dataset_fields`,
`analysis_runs`, `insights`, `users`) and safely upgrades empty stub SaaS
tables or adds missing nullable columns.
"""

from __future__ import annotations

from sqlalchemy import Engine, inspect, text

from app.core.database import Base
from app.core.logging import get_logger

logger = get_logger("migrations")


def _get_columns(engine: Engine, table_name: str) -> set[str]:
    inspector = inspect(engine)
    if not inspector.has_table(table_name):
        return set()
    return {col["name"] for col in inspector.get_columns(table_name)}


def _table_row_count(engine: Engine, table_name: str) -> int:
    inspector = inspect(engine)
    if not inspector.has_table(table_name):
        return 0
    with engine.connect() as conn:
        res = conn.execute(text(f"SELECT COUNT(*) FROM {table_name}"))  # noqa: S608
        return int(res.scalar() or 0)


def ensure_saas_schema(engine: Engine) -> None:
    """Ensure legacy tables have multi-tenant link columns and v4 SaaS schema is active."""
    # 1. Additive link columns on existing tables (zero data loss)
    for table in ("applications", "analysis_runs"):
        cols = _get_columns(engine, table)
        if cols and "organization_id" not in cols:
            with engine.begin() as conn:
                conn.execute(text(f"ALTER TABLE {table} ADD COLUMN organization_id VARCHAR(36)"))
            logger.info("Added column organization_id to %s", table)

    # Master operator e-mails are nullable for existing accounts. The admin
    # can be assigned an address later without rebuilding the users table.
    user_cols = _get_columns(engine, "users")
    if user_cols and "email" not in user_cols:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE users ADD COLUMN email VARCHAR(255)"))
        logger.info("Added nullable email column to users")
    if _get_columns(engine, "users"):
        with engine.begin() as conn:
            conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_users_email ON users (email)"))

    currency_cols = _get_columns(engine, "currency_rates")
    if currency_cols:
        currency_additions = {
            "rate_source": "VARCHAR(80) NOT NULL DEFAULT 'seed'",
            "rate_as_of": "TIMESTAMP NULL",
            "is_manual_override": "BOOLEAN NOT NULL DEFAULT FALSE",
        }
        for column, sql_type in currency_additions.items():
            if column not in currency_cols:
                with engine.begin() as conn:
                    conn.execute(text(f"ALTER TABLE currency_rates ADD COLUMN {column} {sql_type}"))

    plan_cols_now = _get_columns(engine, "plans")
    if plan_cols_now:
        plan_additions = {
            "max_requests_per_day": "INTEGER NOT NULL DEFAULT -1",
            "max_requests_per_week": "INTEGER NOT NULL DEFAULT -1",
            "one_time_enabled": "BOOLEAN NOT NULL DEFAULT TRUE",
            "one_time_discount_percent": "FLOAT NOT NULL DEFAULT 25.0",
            "one_time_duration_days": "INTEGER NOT NULL DEFAULT 30",
        }
        for column, sql_type in plan_additions.items():
            if column not in plan_cols_now:
                with engine.begin() as conn:
                    conn.execute(text(f"ALTER TABLE plans ADD COLUMN {column} {sql_type}"))

    org_columns = _get_columns(engine, "organizations")
    if org_columns:
        org_additions = {
            "is_archived": "BOOLEAN NOT NULL DEFAULT FALSE",
            "archived_at": "TIMESTAMP NULL",
            "deletion_requested_at": "TIMESTAMP NULL",
            "scheduled_purge_at": "TIMESTAMP NULL",
            "max_requests_per_day": "INTEGER NOT NULL DEFAULT -1",
            "max_requests_per_week": "INTEGER NOT NULL DEFAULT -1",
            "requests_today": "INTEGER NOT NULL DEFAULT 0",
            "quota_day": "VARCHAR(10) NULL",
            "requests_this_week": "INTEGER NOT NULL DEFAULT 0",
            "quota_week": "VARCHAR(10) NULL",
            "expiry_warning_sent_at": "TIMESTAMP NULL",
        }
        for column, sql_type in org_additions.items():
            if column not in org_columns:
                with engine.begin() as conn:
                    conn.execute(text(f"ALTER TABLE organizations ADD COLUMN {column} {sql_type}"))

    member_columns = _get_columns(engine, "org_members")
    if member_columns:
        member_additions = {
            "account_deletion_requested_at": "TIMESTAMP NULL",
            "account_purge_after": "TIMESTAMP NULL",
            "setup_token_hash": "VARCHAR(64) NULL",
            "setup_token_expires_at": "TIMESTAMP NULL",
            "all_apps_access": "BOOLEAN NOT NULL DEFAULT TRUE",
        }
        for column, sql_type in member_additions.items():
            if column not in member_columns:
                with engine.begin() as conn:
                    conn.execute(text(f"ALTER TABLE org_members ADD COLUMN {column} {sql_type}"))
                if column == "setup_token_hash":
                    with engine.begin() as conn:
                        conn.execute(
                            text(
                                "CREATE INDEX IF NOT EXISTS ix_org_members_setup_token_hash "
                                "ON org_members (setup_token_hash)"
                            )
                        )

    inv_columns = _get_columns(engine, "org_invitations")
    if inv_columns:
        inv_additions = {
            "all_apps_access": "BOOLEAN NOT NULL DEFAULT TRUE",
            "allowed_app_ids_json": "TEXT NULL",
        }
        for column, sql_type in inv_additions.items():
            if column not in inv_columns:
                with engine.begin() as conn:
                    conn.execute(text(f"ALTER TABLE org_invitations ADD COLUMN {column} {sql_type}"))

    if not inspect(engine).has_table("org_member_app_access") and _get_columns(engine, "org_members"):
        from app.models.saas_tenant import OrgMemberAppAccess

        OrgMemberAppAccess.__table__.create(bind=engine, checkfirst=True)

    run_cols = _get_columns(engine, "analysis_runs")
    if run_cols and "export_usage_json" not in run_cols:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE analysis_runs ADD COLUMN export_usage_json TEXT NULL"))

    addon_cols = _get_columns(engine, "org_addons")
    if addon_cols and "used_quantity" not in addon_cols:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE org_addons ADD COLUMN used_quantity INTEGER NOT NULL DEFAULT 0"))

    session_columns = _get_columns(engine, "org_sessions")
    if session_columns and "impersonator_username" not in session_columns:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE org_sessions ADD COLUMN impersonator_username VARCHAR(100)"))

    # 2. Upgrade v1 stub SaaS tables if they lack v4 columns AND have no tenant data yet
    plan_cols = _get_columns(engine, "plans")
    org_cols = _get_columns(engine, "organizations")
    member_cols = _get_columns(engine, "org_members")

    needs_v4_rebuild = (
        (plan_cols and "monthly_price_usd" not in plan_cols)
        or (org_cols and "onboarding_completed" not in org_cols)
        or (member_cols and "email_verified" not in member_cols)
    )

    if needs_v4_rebuild:
        org_count = _table_row_count(engine, "organizations")
        if org_count == 0:
            logger.info("Rebuilding empty v1 SaaS stub tables to v4 schema...")
            with engine.begin() as conn:
                for tbl in (
                    "org_invitations",
                    "org_usage",
                    "org_members",
                    "organizations",
                    "plans",
                ):
                    if inspect(engine).has_table(tbl):
                        conn.execute(text(f"DROP TABLE {tbl}"))
        else:
            logger.warning(
                "SaaS tables contain %d organizations; skipping automatic drop/rebuild.",
                org_count,
            )

    # 3. Create any missing tables cleanly
    Base.metadata.create_all(bind=engine)
