"""Persist operational events separately from learning records."""
from alembic import op
import sqlalchemy as sa

revision = "0002_operational_events"
down_revision = "0001_foundation"


def upgrade():
    op.create_table("operational_events",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("account_id", sa.String(36), sa.ForeignKey("accounts.id", ondelete="CASCADE")),
        sa.Column("occurred_at", sa.DateTime, nullable=False),
        sa.Column("kind", sa.String(32), nullable=False),
        sa.Column("details", sa.JSON, nullable=False))
    op.create_index("ix_operational_events_account_id", "operational_events", ["account_id"])
    op.create_index("ix_operational_events_occurred_at", "operational_events", ["occurred_at"])


def downgrade():
    op.drop_table("operational_events")
