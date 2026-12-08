# Cognify AI architecture

## Repository audit

| Area | What the academic repository contained | Foundation decision |
|---|---|---|
| Frontend | React, TypeScript, Vite, Tailwind and custom components. Sign-in used separate local and hosted code paths. | Preserve the workspace and existing design system. Use one same-origin account flow. |
| API | Express implements the live learning workflows. The FastAPI reference service returned fixture tutor and indexing responses. | Keep the real Express learning handlers. Use FastAPI for authentication and persistence. |
| Identity | Local seed users, plaintext passwords, client-controlled IDs, and a hosted Neon session path. | Remove these app entry points. Authenticate every workspace request against MySQL-backed sessions. |
| Learning data | Documents, chunks, quiz attempts and plans used JSON files. Conversations used browser storage. | Persist server learning data in account-scoped MySQL snapshots. Persist conversation state in the same revision-checked account workspace. |
| Retrieval | Existing PDF, PPTX and text extraction, lexical scoring, optional Gemini embeddings and source citations. | Preserve existing retrieval and scope every vector operation to the authenticated account. Vectors are stored in MySQL. The Docker image runs English OCR on PNG files and can transcribe WAV files through configured Groq credentials. |
| Analytics | Student mastery derives from submitted attempts, but the browser supplies quiz answer keys. Provider metrics were in process memory. | Store server-owned quiz keys and grade submissions against them. Calculate mastery from verified attempts. Store operational events in a separate table and evaluate retrieval against student-selected reference pages. |
| Operations | Legacy Vercel bundle and deployment workflow, no MySQL migration or Docker foundation. | Use the Compose topology and Alembic migration. Add a CI job that runs the real integration suite. |

## Request and storage boundaries

```mermaid
flowchart TD
  Browser["Browser"]
  Web["React and Express gateway"]
  Auth["FastAPI account service"]
  SQL["MySQL"]
  Mail["SMTP"]
  Models["Configured AI providers"]
  Browser --> Web
  Web --> Auth
  Auth --> SQL
  Auth --> Mail
  Web --> Models
```

- Express serves the SPA, checks request origin on API writes, and proxies a fixed set of account endpoints. It forwards the browser cookie and authenticates to FastAPI with a private gateway secret. FastAPI and MySQL are private services.
- Account creation completes only after the mailbox owner submits a one-time verification token and chooses a password. Passwords use Argon2id. Reset tokens and opaque session cookies are stored as digests. Password reset invalidates all sessions. HTTPS uses a secure, host-only cookie.
- FastAPI applies database-backed rate limits to credential and email flows. The operator CLI changes roles on verified accounts. New registrations always receive the student role.
- Each academic API request loads the current account's workspace by session. Storage and retrieval read from that request's snapshot. A write is acknowledged after MySQL accepts the expected revision. A stale revision returns HTTP 409 for a client retry.
- MySQL stores academic lists and vectors as tenant-owned collection rows. Express assembles request-local state and sends modified collections back under an optimistic revision check. Original uploaded files are processed in memory. Deleting the account cascades to server workspace data, sessions and linked tokens. The account deletion cascade also removes server-side conversation history and operational records associated with the account. The UI clears the legacy local history key in the current browser.
- Existing academic JSON files and identity records are excluded from the new account store. A future import needs a verified ownership mapping. Existing provider keys belong in service configuration.


## Academic persistence and observability

The MySQL workspace row is the ownership boundary for subjects, documents, lexical vectors, optional Gemini embeddings, conversations, messages, decks, scheduled card reviews, quizzes, attempts, plans, timers, preferences and retrieval evaluations. Mastery is derived from server-graded attempts. Historical browser-graded attempts are excluded. Tenant queries never accept an account ID as an authorization credential.

The gateway performs revision checks, including on chat saves. Independent settings changes can rebase on an unrelated revision. Concurrent edits to the same data receive HTTP 409. File indexing progress is ephemeral and scoped to an account and upload request. Parsed content, actual page and slide locations, and vectors persist after indexing. Duplicate detection uses a per-account SHA-256 comparison. PowerPoint locations follow the slide list relationship order.

FastAPI records account activity and feature/AI events in MySQL. Provider-reported token counts can be absent. Feature metrics use route templates; upload metrics record submitted file byte counts and serialized workspace size. The latter measures application payload size, not MySQL disk allocation. Content, raw errors, emails, credentials and cookie values do not belong in operational events. Gateway feature telemetry is best-effort and reports delivery failures to service logs.
