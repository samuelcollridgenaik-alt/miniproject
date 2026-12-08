import argparse
from datetime import UTC, datetime
import time

from email_validator import validate_email
from uuid import uuid4
from sqlalchemy import delete, insert, select, update

from config import engine
from models import audit, jobs, accounts, email_tokens, limits, sessions


def main():
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    role = commands.add_parser("set-role")
    role.add_argument("email")
    role.add_argument("role", choices=("student", "support", "administrator"))
    commands.add_parser("prune")
    args = parser.parse_args()
    with engine.begin() as db:
        if args.command == "set-role":
            email = validate_email(args.email, check_deliverability=False).normalized.lower()
            changed = db.execute(update(accounts).where(accounts.c.email == email).values(role=args.role))
            target=db.scalar(select(accounts.c.id).where(accounts.c.email==email))
            if target:
                db.execute(insert(audit).values(id=str(uuid4()),actor=None,action="host.role."+args.role,target=target,created_at=datetime.now(UTC).replace(tzinfo=None)))
            if not changed.rowcount:
                parser.error("No verified account has that email.")
        else:
            now = datetime.now(UTC).replace(tzinfo=None)
            from datetime import timedelta
            db.execute(delete(jobs).where(jobs.c.updated_at<now-timedelta(days=7)))
            db.execute(delete(sessions).where(sessions.c.expires_at <= now))
            db.execute(delete(email_tokens).where(email_tokens.c.expires_at <= now))
            db.execute(delete(limits).where(limits.c.bucket < int(time.time()) // 900))


if __name__ == "__main__":
    main()
