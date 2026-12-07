import os
from urllib.parse import urlsplit

from sqlalchemy import create_engine
from sqlalchemy.engine import make_url


def required(name):
    value = os.environ.get(name, "").strip()
    if not value:
        raise RuntimeError(f"{name} is required")
    return value


database_url = make_url(required("COGNIFY_DATABASE_URL"))
if database_url.drivername != "mysql+pymysql":
    raise RuntimeError("COGNIFY_DATABASE_URL must use mysql+pymysql")

engine = create_engine(database_url, pool_pre_ping=True, hide_parameters=True, isolation_level="READ COMMITTED")


def web_settings():
    origin = required("COGNIFY_ORIGIN")
    parsed = urlsplit(origin)
    local_http = parsed.scheme == "http" and parsed.hostname in {"localhost", "127.0.0.1"}
    if (
        (parsed.scheme != "https" and not local_http)
        or not parsed.hostname or parsed.username or parsed.password
        or parsed.path or parsed.query or parsed.fragment
    ):
        raise RuntimeError("COGNIFY_ORIGIN must be an HTTPS origin or local HTTP origin")
    key = required("COGNIFY_GATEWAY_SECRET")
    if len(key) < 32:
        raise RuntimeError("COGNIFY_GATEWAY_SECRET must contain at least 32 characters")
    return origin, not local_http, key
