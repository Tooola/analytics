"""add org_members setup token columns (owner activation e-mail)

Revision ID: f1a2b3c4d5e6
Revises: e9c30f13c57b
Create Date: 2026-12-04 12:30:00.000000
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'f1a2b3c4d5e6'
down_revision: Union[str, None] = 'e9c30f13c57b'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("org_members", sa.Column("setup_token_hash", sa.String(length=64), nullable=True))
    op.add_column("org_members", sa.Column("setup_token_expires_at", sa.DateTime(timezone=True), nullable=True))
    op.create_index("ix_org_members_setup_token_hash", "org_members", ["setup_token_hash"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_org_members_setup_token_hash", table_name="org_members")
    op.drop_column("org_members", "setup_token_expires_at")
    op.drop_column("org_members", "setup_token_hash")
