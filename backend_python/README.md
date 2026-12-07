# Cognify AI account service

FastAPI manages account registration, mailbox verification, password recovery, sessions, roles, and account-scoped workspace storage. It is called by the Express gateway on a private network.

Use the Compose setup in the [project README](../README.md). For a standalone launch, install `requirements.txt`, supply the documented environment variables, then run:

```sh
alembic upgrade head
uvicorn main:app --host 127.0.0.1 --port 8000 --no-proxy-headers
```

The `manage.py` commands support role provisioning and expired-record cleanup.
