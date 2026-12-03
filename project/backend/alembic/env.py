"""Alembic environment configuration."""

from logging.config import fileConfig

from alembic import context
from sqlalchemy import engine_from_config, pool

from app.core.config import settings
from app.core.database import Base

# Import all models so Alembic can detect them
from app.models import Application, Dataset, DatasetField, AnalysisRun, Insight  # noqa: F401

config = context.config
# A caller that passes an explicit URL (e.g. the startup schema bootstrap)
# keeps it; otherwise fall back to DATABASE_URL from Settings.
if not config.get_main_option("sqlalchemy.url"):
    # Escape "%": configparser would reject URL-encoded password characters
    # (e.g. "%40") as invalid interpolation syntax.
    config.set_main_option("sqlalchemy.url", settings.database_url.replace("%", "%%"))

if config.config_file_name is not None and not config.attributes.get("skip_fileconfig"):
    # disable_existing_loggers=False: when Alembic runs in-process (startup
    # bootstrap) it must not silence the application's already-configured loggers.
    fileConfig(config.config_file_name, disable_existing_loggers=False)

target_metadata = Base.metadata


def run_migrations_offline() -> None:
    """Run migrations in 'offline' mode."""
    url = config.get_main_option("sqlalchemy.url")
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    """Run migrations in 'online' mode."""
    connectable = engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )
    with connectable.connect() as connection:
        context.configure(
            connection=connection,
            target_metadata=target_metadata,
        )
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
