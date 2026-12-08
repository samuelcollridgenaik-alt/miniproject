# Cognify AI development handoff

Branch: `codex/cognify-academic-workspace`. The original academic report and local user data are excluded.

## Completed and verified

- Account registration and verification through SMTP, Argon2id password hashing, real login/logout, password reset with session revocation, role-based authorization, account editing/deletion and MySQL migrations. [Phase 1 integration run](https://github.com/samuelcollridgenaik-alt/miniproject/actions/runs/47929476672)
- Isolated account workspaces with subjects, documents, conversations and turns, flashcard decks and review history, quizzes and server-graded attempts, derived topic mastery, plans, focus timers and preferences. API tests exercise two verified accounts and restart the services before checking their saved records. [Academic integration run](https://github.com/samuelcollridgenaik-alt/miniproject/actions/runs/47931489640)
- Upload validation, PDF page extraction, PPTX slide relationship ordering, UTF-8 text extraction, account-local SHA-256 duplicate detection, persisted lexical vectors, cited local retrieval, indexing progress and source cleanup. The tutor supports streamed remote generation and validates source identifiers. The source-grounding tests use genuine extracted text.
- Retrieval evaluation compares expected documents/pages with actual search results. Adaptive quiz selection uses measured mastery. Grading uses server-owned answer keys. Focus sessions use server-side timestamps, and flashcard ratings determine the next due date.
- Real operational records for account and session activity, feature requests, HTTP failures, provider requests, reported token usage and document byte counts. Raw content, passwords, cookies and keys are excluded from event payloads.
- Onboarding, upload and account notifications, loading and retry states, mobile layout, and a browser test for verified signup, login, upload, cited tutor output and chat persistence after refresh. [Chromium and integration run](https://github.com/samuelcollridgenaik-alt/miniproject/actions/runs/47968277199)
- Local TypeScript checks, 39 Node tests and a production Vite build pass. Run commands and environment settings are in README.md. The GitHub workflow also rebuilds the Compose services from the lock file and runs the MySQL/SMTP tests.

## Limits and next work

- No live Gemini or Groq credentials were available during development. Provider streaming, remote fact-checks and remote embedding calls still need real-provider acceptance. A private environment can run `node --import tsx tests/live-provider-smoke.ts`. Provider failures surface as failures. A separately identified extractive mode works without credentials.
- The CRM, service desk, normalized academic collections, durable job status, quotas and entitlements are implemented on this branch. Academic reads currently assemble the account workspace in memory. Benchmark large accounts before scaling.
- Docker provides English PNG OCR. WAV transcription requires Groq. Public HTTPS, production SMTP and live-provider acceptance require deployment credentials. Single-host launch and recovery commands are in README.md.

## Completion sprint

- Added administrator account search, suspension, reactivation, entitlements, operational metrics, cost estimates and CSV export. Support staff manage cases, replies, priority and assignment. Students have a private service desk. Announcements and staff audit records are persisted.
- MySQL migration 0003 adds tenant-owned collection rows, daily counters and indexing jobs. Existing data migrates on a successful workspace write. Daily caps are checked before admission, and token metrics use provider reports.
- The first CRM integration and Chromium run passed on GitHub Actions (48008187498). Local lint, 39 Node tests and the production build passed. CI also runs a database dump/restore drill and exercises account isolation, suspension, genuine dashboard metrics, OCR, mobile layout and the browser service desk. Check the current commit's CI result before deployment.
- A signature scan of 435 historical Git blobs at the start of the sprint found no recognizable Gemini, Groq, GitHub, AWS access key ID, OpenAI token or private-key block. No credentials were identified for rotation. No live provider keys were available locally.

## Code map

| Concern | Entry points |
|---|---|
| Accounts and MySQL | `backend_python/main.py`, `models.py`, `manage.py`, `migrations/` |
| Tenant boundary and writes | `server/auth/gateway.ts`, `server/storage/workspace.ts` |
| Learning workflows | `server/workflows/academicRoutes.ts`, `practice.ts`, `studyMaterialService.ts`, `studyPlannerService.ts` |
| Documents and tutor | `server/rag/extractor.ts`, `vectorStore.ts`, `ragPipeline.ts`, `server/orchestrator/streamTutor.ts` |
| UI | `src/App.tsx`, `src/components/`, `src/hooks/useConversations.ts` |
| Verification | `tests/foundation_integration.py`, `tests/academic_integration.py`, `tests/browser-workspace.mjs`, `.github/workflows/foundation.yml` |

## Vercel release

The existing Vercel project is miniproject. Its Build Output API configuration routes /api to a separately hosted HTTPS backend before SPA fallback. The Docker overlay accepts a separate backend TLS hostname. Production promotion requires an authorized persistent host, a working SMTP relay, the Vercel frontend hostname and backend origin. Live provider, public email and end-to-end upload/stream acceptance remain outstanding.
