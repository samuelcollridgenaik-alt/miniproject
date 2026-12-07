from sqlalchemy import (
    JSON, Column, DateTime, ForeignKey, Integer, MetaData, String, Table, UniqueConstraint,
)

metadata = MetaData()
accounts = Table(
    "accounts", metadata,
    Column("id", String(36), primary_key=True),
    Column("email", String(254), nullable=False, unique=True),
    Column("name", String(100), nullable=False),
    Column("password_hash", String(255), nullable=False),
    Column("role", String(20), nullable=False),
    Column("created_at", DateTime, nullable=False),
)
sessions = Table(
    "sessions", metadata,
    Column("digest", String(64), primary_key=True),
    Column("account_id", ForeignKey("accounts.id", ondelete="CASCADE"), nullable=False, index=True),
    Column("expires_at", DateTime, nullable=False, index=True),
)
email_tokens = Table(
    "email_tokens", metadata,
    Column("digest", String(64), primary_key=True),
    Column("email", String(254), nullable=False),
    Column("account_id", ForeignKey("accounts.id", ondelete="CASCADE"), index=True),
    Column("purpose", String(16), nullable=False),
    Column("expires_at", DateTime, nullable=False, index=True),
    UniqueConstraint("email", "purpose"),
)
limits = Table(
    "auth_rate_limits", metadata,
    Column("scope", String(64), primary_key=True),
    Column("bucket", Integer, primary_key=True),
    Column("hits", Integer, nullable=False),
)
workspaces = Table(
    "workspaces", metadata,
    Column("account_id", ForeignKey("accounts.id", ondelete="CASCADE"), primary_key=True),
    Column("revision", Integer, nullable=False),
    Column("data", JSON, nullable=False),
)

events = Table(
    "operational_events", metadata,
    Column("id", String(36), primary_key=True),
    Column("account_id", ForeignKey("accounts.id", ondelete="CASCADE"), index=True),
    Column("occurred_at", DateTime, nullable=False, index=True),
    Column("kind", String(32), nullable=False),
    Column("details", JSON, nullable=False),
)
