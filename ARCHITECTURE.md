# Cognify AI architecture

## Repository audit

| Area | What the academic repository contained | Foundation decision |
|---|---|---|
| Frontend | React, TypeScript, Vite, Tailwind and custom components. Sign-in used separate local and hosted code paths. | Preserve the workspace and existing design system. Use one same-origin account flow. |
| API | Express implements the live learning workflows. The FastAPI reference service returned fixture tutor and indexing responses. | Keep the real Express learning handlers. Use FastAPI for authentication and persistence. |
| Identity | Local seed users, plaintext passwords, client-controlled IDs, and a hosted Neon session path. | Remove these app entry points. Authenticate every workspace request against MySQL-backed sessions. |
| Learning data | Documents, chunks, quiz attempts and plans used JSON files. Conversations used browser storage. | Persist server learning data in account-scoped MySQL snapshots. Move conversation history to server storage in Phase 2. |
| Retrieval | Existing PDF, PPTX and text extraction, lexical scoring, optional Gemini embeddings and source citations. | Preserve existing retrieval and scope every vector operation to the authenticated account. ChromaDB, LangChain, sentence-transformers, OCR and transcription are pending. |
| Analytics | Student mastery derives from submitted attempts, but the browser supplies quiz answer keys. Provider metrics were in process memory. | Preserve the learning UI. Treat existing quiz statistics as unverified until server grading ships. No CRM metrics or fixture evaluation endpoints are exposed. |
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
- Academic snapshots currently hold document metadata, extracted chunks, embeddings, generated summaries and cards, attempts and plans. The write limit is 12 MiB per account. Original uploaded files are processed in memory. Deleting the account cascades to server workspace data, sessions and linked tokens. Browser-local conversation history is removed from the current browser on account deletion.
- Existing academic JSON files and identity records are excluded from the new account store. A future import needs a verified ownership mapping. Existing provider keys belong in service configuration.
