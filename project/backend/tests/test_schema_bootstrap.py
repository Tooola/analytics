"""Startup schema bootstrap (Alembic) — fresh, legacy and versioned databases."""

from __future__ import annotations

from pathlib import Path

import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import create_engine, inspect, text

from app.core.schema_bootstrap import bootstrap_schema

BACKEND_ROOT = Path(__file__).resolve().parents[1]


def _head_revision() -> str:
    cfg = Config(str(BACKEND_ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_ROOT / "alembic"))
    return ScriptDirectory.from_config(cfg).get_current_head()


def _version(engine) -> str | None:
    with engine.connect() as conn:
        return conn.execute(text("SELECT version_num FROM alembic_version")).scalar()


@pytest.fixture()
def fresh_engine(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'bootstrap.db'}")
    yield engine
    engine.dispose()


def test_bootstrap_builds_fresh_database(fresh_engine):
    assert not inspect(fresh_engine).get_table_names()

    bootstrap_schema(fresh_engine)

    tables = set(inspect(fresh_engine).get_table_names())
    assert {"users", "organizations", "applications", "plans"} <= tables
    assert _version(fresh_engine) == _head_revision()


def test_bootstrap_stamps_legacy_create_all_database(fresh_engine):
    from app.core.database import Base
    import app.models  # noqa: F401  (registers all tables)

    Base.metadata.create_all(fresh_engine)
    assert "alembic_version" not in inspect(fresh_engine).get_table_names()

    bootstrap_schema(fresh_engine)

    assert _version(fresh_engine) == _head_revision()


def test_bootstrap_stamps_when_upgrade_hits_existing_objects(fresh_engine):
    """Schema built by create_all but version stuck on an older revision."""
    from app.core.database import Base
    import app.models  # noqa: F401

    Base.metadata.create_all(fresh_engine)
    with fresh_engine.begin() as conn:
        conn.execute(
            text("CREATE TABLE alembic_version (version_num VARCHAR(36) NOT NULL)")
        )
        conn.execute(
            text("INSERT INTO alembic_version (version_num) VALUES ('b3aabaadbb1e')")
        )

    bootstrap_schema(fresh_engine)

    assert _version(fresh_engine) == _head_revision()


def test_alembic_config_roundtrips_percent_in_url():
    """URL-encoded passwords (%40 for "@") must survive configparser."""
    from app.core.schema_bootstrap import _alembic_config

    url = (
        "postgresql+psycopg2://jolasun:Yankeedudu%4055"
        "@127.0.0.1:5432/jolasun_analytics"
    )
    cfg = _alembic_config(url)

    assert cfg.get_main_option("sqlalchemy.url") == url


def test_bootstrap_with_percent_in_url(tmp_path):
    """Full bootstrap against a URL containing interpolation-breaking %."""
    db_file = tmp_path / "boot%25x.db"
    engine = create_engine(f"sqlite:///{db_file}")
    try:
        bootstrap_schema(engine)
        assert _version(engine) == _head_revision()
        assert db_file.exists()
    finally:
        engine.dispose()
