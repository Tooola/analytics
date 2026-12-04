"""add org_member_app_access table and member/invitation scoping columns

Revision ID: g2b3c4d5e6f7
Revises: f1a2b3c4d5e6
Create Date: 2026-12-04 16:00:00.000000
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'g2b3c4d5e6f7'
down_revision: Union[str, None] = 'f1a2b3c4d5e6'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "org_members",
        sa.Column("all_apps_access", sa.Boolean(), nullable=False, server_default=sa.true()),
    )
    op.add_column(
        "org_invitations",
        sa.Column("all_apps_access", sa.Boolean(), nullable=False, server_default=sa.true()),
    )
    op.add_column(
        "org_invitations",
        sa.Column("allowed_app_ids_json", sa.Text(), nullable=True),
    )
    op.create_table(
        "org_member_app_access",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("org_id", sa.String(length=36), nullable=False),
        sa.Column("member_id", sa.String(length=36), nullable=False),
        sa.Column("application_id", sa.String(length=36), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["application_id"], ["applications.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["member_id"], ["org_members.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["org_id"], ["organizations.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("member_id", "application_id", name="uq_member_app_access"),
    )
    op.create_index("ix_org_member_app_access_org_id", "org_member_app_access", ["org_id"], unique=False)
    op.create_index("ix_org_member_app_access_member_id", "org_member_app_access", ["member_id"], unique=False)
    op.create_index("ix_org_member_app_access_application_id", "org_member_app_access", ["application_id"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_org_member_app_access_application_id", table_name="org_member_app_access")
    op.drop_index("ix_org_member_app_access_member_id", table_name="org_member_app_access")
    op.drop_index("ix_org_member_app_access_org_id", table_name="org_member_app_access")
    op.drop_table("org_member_app_access")
    op.drop_column("org_invitations", "allowed_app_ids_json")
    op.drop_column("org_invitations", "all_apps_access")
    op.drop_column("org_members", "all_apps_access")
