# Cognify AI development handoff

## Current state

Phase 1 code is implemented in the current working tree. Live verification is pending. The working React and Express learning features remain in place. FastAPI now handles authenticated accounts and account-scoped MySQL storage. The app serves through the Docker web service, with public account routes proxied by Express.

### Where to resume

| Area | Entry points |
|---|---|
| Accounts and security | `backend_python/main.py`, `backend_python/mail.py`, `backend_python/manage.py` |
| Configuration and schema | `backend_python/config.py`, `backend_python/models.py`, `backend_python/migrations/versions/0001_foundation.py` |
| Gateway and isolation | `server/auth/gateway.ts`, `server/storage/workspace.ts`, `server/storage/db.ts`, `server/rag/vectorStore.ts` |
| Frontend | `src/App.tsx`, `src/components/LoginPage.tsx`, `src/components/ModelSettingsModal.tsx` |
| Integration | `compose.yaml`, `tests/foundation_integration.py`, `.github/workflows/foundation.yml` |

### Verified in this session

- `npm run lint` passed.
- `npm test` passed 39 tests, including concurrent document/vector workspace isolation.
- `npm run build` passed.
- Python sources compiled and `git diff --check` passed.
- Dependency installation used the pre-existing local Node dependencies. A fresh online install and the CI workflow have not been run here.

### Open verification and development

1. Follow the README to generate local configuration and run `docker compose --profile dev up --build --wait`. Run `python3 tests/foundation_integration.py` and fix any actual migration, SMTP, authentication, role, deletion or durability failures. Docker and MySQL were absent here. The Python package index was unreachable and the sandbox denied binding the web server's local TCP port.
2. Verify the browser flows with test inboxes, and run a staging HTTPS and production SMTP delivery check.
3. Continue Phase 2 from the existing academic handlers. Move the browser-only tutor history to server storage, replace browser-supplied quiz answer keys with server-owned questions and grading, and exercise the configured live AI providers.
4. Follow ROADMAP.md for CRM, product design and launch readiness. Existing academic reports in the repository are separate from implementation evidence.
