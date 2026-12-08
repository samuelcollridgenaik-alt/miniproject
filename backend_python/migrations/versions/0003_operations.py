"""Add service desk, entitlements, audit trail and tenant-owned record storage."""
from alembic import op
import sqlalchemy as sa
from models import cases, replies, announcements, audit, items, usage, jobs

revision = "0003_operations"
down_revision = "0002_operational_events"

def upgrade():
    for name, default in (("status", "active"), ("plan", "standard")):
        op.add_column("accounts", sa.Column(name, sa.String(16), nullable=False, server_default=default))
    for table in (cases, replies, announcements, audit, items, usage, jobs):
        table.create(op.get_bind())

def downgrade():
    # The old schema cannot represent newly normalized academic records.
    raise RuntimeError("Restore a pre-upgrade backup to downgrade safely.")
