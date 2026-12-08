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

Growing academic collections and vectors are persisted as tenant-owned MySQL rows; legacy collections migrate transactionally on the next successful write. The document vault accepts UTF-8 text, text-based PDFs and PPTX slide decks up to 25 MiB, subject to configured upload and parser limits. The focus timer and study planner use server time. Quiz keys remain on the server until the attempt is graded. Provider-reported token counts are nullable when unavailable.

## Launch on a persistent Linux host

Use Docker Engine with Compose 2.24.4 or newer and a persistent disk. Point your hostname to the host, permit inbound TCP 80/443 and restrict SSH to operators. Caddy obtains and renews TLS certificates. Only Caddy publishes ports. Use a host where the ingress subnet in compose.production.yaml is available.

```sh
git clone --branch codex/cognify-academic-workspace https://github.com/samuelcollridgenaik-alt/miniproject.git
cd miniproject
umask 077
cp .env.example .env
```

Set COGNIFY_DOMAIN to the public hostname. The production overlay derives the HTTPS origin for both services from this value. Generate all three database/gateway secrets independently with `openssl rand -hex 32`. Configure the verified SMTP sender, relay, TLS mode and credentials. Configure only the providers and models that the account can access. Keep .env on the deployment host. Run the following from the checkout.

```sh
export COMPOSE_FILE=compose.yaml:compose.production.yaml
docker compose config --quiet
docker compose up -d --build --wait
docker compose ps
# After registering and verifying the operator account in the browser
docker compose exec -T auth python manage.py set-role operator@your-domain.tld administrator
```

Run `docker compose exec -T auth python manage.py prune` daily. Health checks probe MySQL, FastAPI and Express. Staff access Support & operations in the sidebar. Support can triage tickets and feedback. Administrators can manage account access, entitlements, announcements, usage and the audit log. Both plans are operator-assigned. Daily counters reserve admitted study and upload requests before processing, including failures. Configure caps and the per-file limit in .env. A blank pricing map leaves estimated costs unavailable. Costs include only reported usage from priced models.

### Privacy and account deletion

Students can remove individual documents from the vault or open Account settings, select Delete account and confirm their password. Account deletion revokes sessions and removes the live account, workspace, vectors and owned support cases. Support staff can read messages submitted to the service desk. The CRM shows operational measures and account metadata. When external AI is enabled, the relevant inputs can be sent to the configured providers, including retrieved passages for generation, text for embeddings and WAV recordings for transcription. Operators should disclose the enabled providers and their retention terms to students.

Backups can contain previously deleted records until their retention period expires. Before reopening a recovered database, reconcile deletions and suspensions made after the backup and invalidate restored sessions and outstanding email tokens.

### Back up and restore

Use an encrypted persistent disk and an encrypted off-host backup destination. Schedule this dump daily and before upgrades. Configure an operator-owned retention window and expire old copies, including records removed by account deletion. Run in Bash with COMPOSE_FILE set as above.

```sh
set -euo pipefail
umask 077
mkdir -p /var/backups/cognify
dump="/var/backups/cognify/cognify-$(date -u +%Y%m%dT%H%M%SZ).sql.gz"
docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" exec mysqldump --single-transaction --quick --no-tablespaces --set-gtid-purged=OFF -u cognify cognify' | gzip > "$dump.partial"
gzip -t "$dump.partial"
mv "$dump.partial" "$dump"
```

Copy completed dumps to the encrypted off-host destination. On a separate recovery host with fresh credentials and an empty data volume, restore before starting the application. Keep the restored environment isolated from real SMTP and provider services until verification is complete.

```sh
export COMPOSE_FILE=compose.yaml:compose.production.yaml
docker compose up -d --wait mysql
gzip -dc "$dump" | docker compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql -u cognify cognify'
docker compose up -d --build --wait
```

Verify schema revision, account counts, a designated recovery account and its saved documents. Back up the encrypted deployment configuration separately. For point-in-time recovery, also retain encrypted MySQL binary logs from your host or managed database service.

### Vercel frontend with a persistent backend

Use the existing Vercel project `miniproject` with the repository root and production branch `main`. On the Docker host, set `COGNIFY_DOMAIN` to the canonical public frontend hostname and `COGNIFY_BACKEND_DOMAIN` to the backend hostname whose DNS points to that host. Caddy obtains the backend certificate. Express and FastAPI use the frontend HTTPS origin for CSRF checks and verification links. Keep the database, gateway, SMTP and provider credentials exclusively on the Docker host. Run the production Compose commands above.

In the Vercel production environment set `COGNIFY_BACKEND_ORIGIN=https://<backend-hostname>`. Set a separate staging origin in Preview if available, with matching frontend origin on the staging backend. The build packages Vite assets in `.vercel/output/static`. API calls, streaming and multipart uploads are routed at the edge to Express. A preview without a backend returns HTTP 503 for API calls. Production builds require the configured backend to return the expected unauthenticated JSON response. Before promoting, test from the canonical frontend using a real inbox, a file larger than 4.5 MiB within the backend limit, a streamed tutor response, and a second login after backend restart.
