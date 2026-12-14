"""Add meeting links and site settings."""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "20261214_0005"
down_revision: str | Sequence[str] | None = "20260728_0004"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("meetings", sa.Column("links_title", sa.String(80), nullable=True))
    op.add_column("meetings", sa.Column("links_subtitle", sa.String(160), nullable=True))
    op.create_table(
        "meeting_links",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("meeting_id", sa.Uuid(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(80), nullable=False),
        sa.Column("subtitle", sa.String(120), nullable=True),
        sa.Column("url", sa.String(2048), nullable=False),
        sa.Column("icon", sa.String(40), server_default=sa.text("'link'"), nullable=False),
        sa.Column("hidden", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["meeting_id"], ["meetings.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_meeting_links_meeting_id", "meeting_links", ["meeting_id"])
    op.create_table(
        "site_settings",
        sa.Column("id", sa.Integer(), autoincrement=False, nullable=False),
        sa.Column("title", sa.String(80), server_default=sa.text("''"), nullable=False),
        sa.Column("subtitle", sa.String(160), server_default=sa.text("''"), nullable=False),
        sa.Column("facebook", sa.String(2048), nullable=True),
        sa.Column("instagram", sa.String(2048), nullable=True),
        sa.Column("tiktok", sa.String(2048), nullable=True),
        sa.Column("threads", sa.String(2048), nullable=True),
        sa.Column("x", sa.String(2048), nullable=True),
        sa.Column("bluesky", sa.String(2048), nullable=True),
        sa.Column("website", sa.String(2048), nullable=True),
        sa.CheckConstraint("id = 1", name="ck_site_settings_singleton"),
        sa.PrimaryKeyConstraint("id"),
    )


def downgrade() -> None:
    op.drop_table("site_settings")
    op.drop_index("ix_meeting_links_meeting_id", table_name="meeting_links")
    op.drop_table("meeting_links")
    op.drop_column("meetings", "links_subtitle")
    op.drop_column("meetings", "links_title")
