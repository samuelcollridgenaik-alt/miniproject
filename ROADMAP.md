# Cognify AI implementation roadmap

## Phase 1 · Foundation

- [x] Audit live code paths and disable legacy authentication and fixture API routes.
- [x] Add SMTP-based registration and verification, login, logout, password recovery, secure cookies and request rate limiting.
- [x] Add profile editing, password-confirmed deletion, role guards and operator provisioning.
- [x] Add MySQL migrations and scope documents, chunks, study material, attempts and plans to the session owner.
- [x] Add Docker development setup and a real MySQL/SMTP integration suite to CI.
- [x] Verify migrations, sessions, isolation and restart persistence in Docker on GitHub Actions.
- [ ] Validate production SMTP delivery, secure cookies through the HTTPS proxy, and role/account flows in a browser.

## Phase 2 · Student workspace

- [ ] Preserve and verify live tutor, citations, upload and study workflows against configured providers.
- [x] Persist conversation history, add server-owned quiz questions and grading, prioritize weak topics and restore saved plans.
- [x] Add image and scan OCR, audio transcription and validated file ingestion.
- [ ] Make embeddings configurable, evaluate sentence-transformer retrieval, and move vectors to a tenant-scoped persistent index. Adopt LangChain where it improves orchestration.
- [x] Persist spaced flashcard reviews, focus sessions, server-graded attempts and learning progress.

## Phase 3 · Admin CRM

- [x] Separate administrative and support views and define permissions for each action.
- [x] Record account/session events, feature usage, AI requests, status codes and storage usage.
- [x] Add staff user search, pagination and account status management.
- [x] Add tickets, feedback, announcements and operator-assigned plan entitlements.
- [x] Report registration, retention, actual provider usage and costs, storage and service health from persisted evidence. Show empty states for missing data.

## Phase 4 · User experience

- [x] Ship a professional landing page and unify existing workspace, account and CRM components.
- [x] Verify signup, onboarding, tutor use, browser refresh and mobile width in Chromium.
- [ ] Complete a full keyboard and assistive-technology review.

## Phase 5 · Production deployment

- [ ] Harden upload validation and handling, set ingress limits, and add structured, redacted telemetry and error monitoring.
- [ ] Confirm database backup, recovery and account deletion/export policies with a restore drill.
- [ ] Set up protected deployment and rollback. Verify HTTPS, SMTP, monitoring, migrations and privacy controls on staging before launch.
