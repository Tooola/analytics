"""add export_usage_json on analysis_runs and used_quantity on org_addons

Revision ID: i4d5e6f7a8b9
Revises: h3c4d5e6f7a8
Create Date: 2026-12-08 18:30:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "i4d5e6f7a8b9"
down_revision: Union[str, None] = "h3c4d5e6f7a8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _existing_columns(table_name: str) -> set[str]:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if not inspector.has_table(table_name):
        return set()
    return {col["name"] for col in inspector.get_columns(table_name)}


def upgrade() -> None:
    if "export_usage_json" not in _existing_columns("analysis_runs"):
        op.add_column("analysis_runs", sa.Column("export_usage_json", sa.Text(), nullable=True))
    if "used_quantity" not in _existing_columns("org_addons"):
        op.add_column("org_addons", sa.Column("used_quantity", sa.Integer(), nullable=False, server_default="0"))


def downgrade() -> None:
    op.drop_column("org_addons", "used_quantity")
    op.drop_column("analysis_runs", "export_usage_json")
