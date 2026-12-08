# Cognify AI

Cognify AI combines a React academic workspace with an Express learning API and a FastAPI account service. See [ARCHITECTURE.md](ARCHITECTURE.md), [ROADMAP.md](ROADMAP.md), and [PROGRESS.md](PROGRESS.md) for scope and verification status.

## Run locally

Requires Docker with Compose, and Python 3 for the optional integration runner.

1. Run `cp .env.example .env`.
2. Generate three separate values with `openssl rand -hex 32` and set `COGNIFY_GATEWAY_SECRET`, `MYSQL_PASSWORD`, and `MYSQL_ROOT_PASSWORD` in `.env`.
3. Run `docker compose --profile dev up --build --wait`.
4. Open [Cognify AI](http://localhost:3000), request registration, and open [Mailpit](http://localhost:8025) for the verification email. Follow the link, set a password, and sign in.
5. Set server-side Gemini or Groq credentials in `.env` to enable the corresponding live provider. Use the model settings panel to inspect availability.

The app's default database volume persists across restarts. Use the exact origin in `COGNIFY_ORIGIN` in the browser. If you change the port, update both `COGNIFY_HTTP_PORT` and the origin.

Promote a verified account from an operator shell:

```sh
docker compose exec auth python manage.py set-role you@your-domain.example administrator
```

Use `support` to grant support permissions and `student` to revoke staff permissions. Roles take effect on subsequent requests.

## Verify

```sh
npm ci
npm run lint
npm test
npm run build
docker compose --profile dev up --build --wait
python3 tests/foundation_integration.py
npx playwright install chromium
node tests/browser-workspace.mjs
```

Use an isolated development stack for the integration runner. It creates unique email addresses, reads from the local SMTP inbox, restarts services, checks persisted data and removes its test accounts after successful execution.

## Configure a deployment

| Setting | Value |
|---|---|
| `COGNIFY_ORIGIN` | Exact public HTTPS origin with no trailing slash. |
| `COGNIFY_GATEWAY_SECRET` | Shared high-entropy secret for Express and FastAPI. |
| `MYSQL_PASSWORD`, `MYSQL_ROOT_PASSWORD` | Separate generated credentials. Use hex passwords with the provided Compose URL interpolation. |
| `COGNIFY_DATABASE_URL` | Required for standalone FastAPI. Use a URL-escaped `mysql+pymysql://...` connection string. Compose sets this automatically. |
| `BACKEND_PYTHON_URL` | Express-to-FastAPI private URL. Compose sets this automatically. |
| `COGNIFY_SMTP_HOST`, `COGNIFY_SMTP_PORT`, `COGNIFY_MAIL_FROM` | SMTP relay and verified sender. |
| `COGNIFY_SMTP_MODE` | `starttls` or `ssl` for deployment. The `local` mode is for development. |
| `COGNIFY_SMTP_USER`, `COGNIFY_SMTP_PASSWORD` | SMTP credentials when required by the relay. |
| `COGNIFY_TRUST_PROXY` | Optional trusted reverse-proxy IP addresses or CIDRs. Configure this when a trusted proxy forwards client IP addresses. |
| `GEMINI_API_KEY`, `GROQ_API_KEY`, `GEMINI_MODEL`, `GROQ_MODEL` | Optional server-side AI provider settings. |

Expose the web service through a TLS-terminating proxy. Keep FastAPI, MySQL and the SMTP inbox private. Enforce body and rate limits at the edge. Run `alembic upgrade head` once per release before starting any new auth replicas. The development container runs it at startup. Schedule `python manage.py prune` in the auth environment to clear expired records.

Before deploying to production, configure encrypted MySQL backups with point-in-time recovery. Verify a restore to an isolated environment and define retention and deletion procedures for backup copies. Review the outstanding launch checks in [ROADMAP.md](ROADMAP.md).


## Live provider verification

Configure Gemini or Groq credentials in the private environment and use model IDs available to that account. Run `node --import tsx tests/live-provider-smoke.ts` to send a small test passage to each configured provider. This opt-in check can incur provider usage. The CI suite uses genuine document extraction and local retrieval for deterministic grounding checks. It also verifies the failure response of an unconfigured remote model.

The workspace stores its academic records in MySQL and uses a 12 MiB per-account snapshot limit. The document vault accepts UTF-8 text, text-based PDFs and PPTX slide decks up to 25 MiB, subject to parser and workspace limits. The focus timer and study planner use server time. Quiz keys remain on the server until the attempt is graded. Provider-reported token counts are nullable when unavailable.
