"""Startup schema bootstrap — keeps Alembic in charge of the schema.

Runs before ``ensure_saas_schema`` so that a brand-new database is built by
the versioned migrations (and tracked in ``alembic_version``), while legacy
databases created by ``Base.metadata.create_all()`` are stamped at head
instead of being re-migrated.

Behaviour:
- Empty database          → ``alembic upgrade head`` (full DDL).
- Tables without version  → ``alembic stamp head`` (schema already complete).
- Versioned database      → ``alembic upgrade head``; when it fails because
  objects already exist (create_all ran before Alembic took over), fall back
  to ``alembic stamp head``.

The whole block is serialised across concurrent workers with a PostgreSQL
advisory lock. Failures are logged and never prevent startup: the existing
``ensure_saas_schema`` path remains the safety net.
"""

from __future__ import annotations

import os

from alembic import command
from alembic.config import Config
from sqlalchemy import Engine, inspect, text

from app.core.logging import get_logger

logger = get_logger("schema_bootstrap")

# Arbitrary application-wide lock key for bootstrap serialisation.
_ADVISORY_LOCK_ID = 727_272_001


def _project_root() -> str:
    # app/core/schema_bootstrap.py → backend/ (or the cPanel app root).
    return os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def _alembic_config(url: str) -> Config:
    root = _project_root()
    cfg = Config(os.path.join(root, "alembic.ini"))
    cfg.set_main_option("script_location", os.path.join(root, "alembic"))
    # configparser treats "%" as an interpolation marker: a URL-encoded
    # password (e.g. "%40" for "@") would raise InterpolationSyntaxError.
    # Doubling it makes configparser render the original value on read.
    cfg.set_main_option("sqlalchemy.url", url.replace("%", "%%"))
    # Keep the application's logging configuration (alembic's fileConfig would
    # reset the root logger to WARN and hide every INFO line).
    cfg.attributes["skip_fileconfig"] = True
    return cfg


def _is_existing_objects_error(exc: BaseException) -> bool:
    msg = str(exc).lower()
    return "already exists" in msg or "duplicate table" in msg


def _bootstrap(engine: Engine, url: str) -> None:
    cfg = _alembic_config(url)
    tables = set(inspect(engine).get_table_names())

    if not tables:
        command.upgrade(cfg, "head")
        logger.info("Fresh database: Alembic migrations applied to head.")
        return

    if "alembic_version" not in tables:
        command.stamp(cfg, "head")
        logger.info("Existing database without alembic_version: stamped at head.")
        return

    try:
        command.upgrade(cfg, "head")
        logger.info("Alembic migrations already at head.")
    except Exception as exc:  # noqa: BLE001
        if _is_existing_objects_error(exc):
            command.stamp(cfg, "head")
            logger.warning(
                "Alembic upgrade found objects created by create_all; "
                "stamped head instead. (%s)",
                exc,
            )
        else:
            raise


def bootstrap_schema(engine: Engine) -> None:
    """Best-effort Alembic bootstrap; never raises."""
    try:
        url = engine.url.render_as_string(hide_password=False)
        if engine.dialect.name == "postgresql":
            # Serialise concurrent workers (Passenger/gunicorn) booting at once.
            with engine.connect() as lock_conn:
                lock_conn.execute(
                    text("SELECT pg_advisory_xact_lock(:lock_id)"),
                    {"lock_id": _ADVISORY_LOCK_ID},
                )
                # Transaction (and lock) ends when the connection closes.
                _bootstrap(engine, url)
        else:
            _bootstrap(engine, url)
    except Exception as exc:  # noqa: BLE001
        logger.error(
            "Alembic schema bootstrap failed (continuing with ensure_saas_schema): %s",
            exc,
        )
