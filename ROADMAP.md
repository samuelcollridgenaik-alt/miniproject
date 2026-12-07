# Cognify AI implementation roadmap

## Phase 1 · Foundation

- [x] Audit live code paths and disable legacy authentication and fixture API routes.
- [x] Add SMTP-based registration and verification, login, logout, password recovery, secure cookies and request rate limiting.
- [x] Add profile editing, password-confirmed deletion, role guards and operator provisioning.
- [x] Add MySQL migrations and scope documents, chunks, study material, attempts and plans to the session owner.
- [x] Add Docker development setup and a real MySQL/SMTP integration suite to CI.
- [ ] Run migration and integration verification in a Docker-capable environment.
- [ ] Validate production SMTP delivery, secure cookies through the HTTPS proxy, and role/account flows in a browser.

## Phase 2 · Student workspace

- [ ] Preserve and verify live tutor, citations, upload and study workflows against configured providers.
- [ ] Persist conversation history across devices. Add server-owned quiz questions and grading, adaptive practice, weak-topic tracking and study plan history.
- [ ] Add image and scan OCR, audio transcription and validated file ingestion.
- [ ] Make embeddings configurable, evaluate sentence-transformer retrieval, and move vectors to a tenant-scoped persistent index. Adopt LangChain where it improves orchestration.
- [ ] Add persistent flashcard review and progress records.

## Phase 3 · Admin CRM

- [ ] Separate administrative and support views and define permissions for each action.
- [ ] Add user search, pagination, activity, account status and audit events.
- [ ] Add tickets, feedback, announcements and subscription records.
- [ ] Report registration, retention, actual provider usage and costs, storage and service health from persisted evidence. Show empty states for missing data.

## Phase 4 · User experience

- [ ] Ship a professional landing page and unify existing workspace, account and CRM components.
- [ ] Verify responsive layouts, light/dark themes, keyboard navigation, collapsible sidebar, interaction states and accessibility.

## Phase 5 · Production deployment

- [ ] Harden upload validation and handling, set ingress limits, and add structured, redacted telemetry and error monitoring.
- [ ] Confirm database backup, recovery and account deletion/export policies with a restore drill.
- [ ] Set up protected deployment and rollback. Verify HTTPS, SMTP, monitoring, migrations and privacy controls on staging before launch.
