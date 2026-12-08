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

accounts.append_column(Column("status", String(16), nullable=False, server_default="active"))
accounts.append_column(Column("plan", String(16), nullable=False, server_default="standard"))

def identifier():
    return Column("id", String(36), primary_key=True)

def owner(name="account_id", deletion="CASCADE"):
    return Column(name, ForeignKey("accounts.id", ondelete=deletion), index=True)

cases = Table("service_cases", metadata, identifier(), owner(), owner("assignee","SET NULL"),
    Column("kind", String(12), nullable=False), Column("subject", String(160), nullable=False),
    Column("body", String(4000), nullable=False), Column("priority", String(12), nullable=False),
    Column("status", String(16), nullable=False), Column("created_at", DateTime, nullable=False, index=True))
replies = Table("service_replies", metadata, identifier(),
    Column("case_id", ForeignKey("service_cases.id", ondelete="CASCADE"), nullable=False, index=True),
    owner("author","SET NULL"), Column("body", String(4000), nullable=False), Column("created_at", DateTime, nullable=False))
announcements = Table("announcements", metadata, identifier(), Column("title", String(160), nullable=False),
    Column("body", String(4000), nullable=False), Column("created_at", DateTime, nullable=False))
audit = Table("staff_audit", metadata, identifier(), owner("actor","SET NULL"), Column("action", String(60), nullable=False),
    Column("target", String(36)), Column("created_at", DateTime, nullable=False, index=True))
items = Table("workspace_items", metadata, Column("account_id", ForeignKey("accounts.id", ondelete="CASCADE"), primary_key=True),
    Column("collection", String(32), primary_key=True), Column("position", Integer, primary_key=True), Column("value", JSON, nullable=False))
usage = Table("daily_usage", metadata, Column("account_id", ForeignKey("accounts.id", ondelete="CASCADE"), primary_key=True),
    Column("day", String(10), primary_key=True), Column("feature", String(16), primary_key=True), Column("hits", Integer, nullable=False))
jobs = Table("index_jobs", metadata, Column("account_id", ForeignKey("accounts.id", ondelete="CASCADE"), primary_key=True),
    Column("job_id",String(64),primary_key=True), Column("data",JSON,nullable=False), Column("updated_at",DateTime,nullable=False))
