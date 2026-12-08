"""add daily/weekly anti-pump quotas, one-time plan pricing fields, and org expiry tracking

Revision ID: h3c4d5e6f7a8
Revises: g2b3c4d5e6f7
Create Date: 2026-12-08 16:00:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "h3c4d5e6f7a8"
down_revision: Union[str, None] = "g2b3c4d5e6f7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _existing_columns(table_name: str) -> set[str]:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if not inspector.has_table(table_name):
        return set()
    return {col["name"] for col in inspector.get_columns(table_name)}


def upgrade() -> None:
    plan_cols = _existing_columns("plans")
    for col in (
        sa.Column("max_requests_per_day", sa.Integer(), nullable=False, server_default="-1"),
        sa.Column("max_requests_per_week", sa.Integer(), nullable=False, server_default="-1"),
        sa.Column("one_time_enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("one_time_discount_percent", sa.Float(), nullable=False, server_default="25.0"),
        sa.Column("one_time_duration_days", sa.Integer(), nullable=False, server_default="30"),
    ):
        if col.name not in plan_cols:
            op.add_column("plans", col)

    org_cols = _existing_columns("organizations")
    for col in (
        sa.Column("max_requests_per_day", sa.Integer(), nullable=False, server_default="-1"),
        sa.Column("max_requests_per_week", sa.Integer(), nullable=False, server_default="-1"),
        sa.Column("requests_today", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("quota_day", sa.String(length=10), nullable=True),
        sa.Column("requests_this_week", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("quota_week", sa.String(length=10), nullable=True),
        sa.Column("expiry_warning_sent_at", sa.DateTime(timezone=True), nullable=True),
    ):
        if col.name not in org_cols:
            op.add_column("organizations", col)


def downgrade() -> None:
    op.drop_column("organizations", "expiry_warning_sent_at")
    op.drop_column("organizations", "quota_week")
    op.drop_column("organizations", "requests_this_week")
    op.drop_column("organizations", "quota_day")
    op.drop_column("organizations", "requests_today")
    op.drop_column("organizations", "max_requests_per_week")
    op.drop_column("organizations", "max_requests_per_day")

    op.drop_column("plans", "one_time_duration_days")
    op.drop_column("plans", "one_time_discount_percent")
    op.drop_column("plans", "one_time_enabled")
    op.drop_column("plans", "max_requests_per_week")
    op.drop_column("plans", "max_requests_per_day")
