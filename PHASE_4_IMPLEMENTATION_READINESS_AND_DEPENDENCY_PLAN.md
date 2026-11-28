# PHASE 4 — IMPLEMENTATION READINESS & DEPENDENCY VALIDATION

**Project:** New Parul University IPR Portal (`D:\GitHub\IPR-Parul University`)  
**Date:** November 28, 2026  
**Scope:** Read-only implementation-readiness assessment, dependency validation, security-invariant review, and sequenced P0–P4 execution plan.  
**Reference Documents Used:** `PHASE_3_FINAL_CROSS_PROJECT_RECONCILIATION.md`, `PHASE_3_CURRENT_PROJECT_RECONCILIATION.md`, and the 4 supplied legacy reports (`LEGACY_IPR_SOURCE_ANALYSIS.md`, `LEGACY_DATABASE_INVENTORY.md`, `LEGACY_FEATURE_AND_WORKFLOW_CATALOGUE.md`, `LEGACY_DATA_MIGRATION_FEASIBILITY.md` — all available in conversation context; not independently accessed in `D:\GitHub\ipr-portal`).

> **Epistemic Labels Used Throughout:**
> - **VERIFIED FACT:** Directly observed in `D:\GitHub\IPR-Parul University` files, migrations `001`–`011`, `ipr_local_dev` schema baseline, or tool output.
> - **RECOMMENDATION:** Proposed engineering action preserving all non-negotiable security invariants.
> - **ASSUMPTION:** Working premise pending confirmation.
> - **UNRESOLVED:** Business, legal, or architectural decision required before implementation.
> - **BLOCKER:** Technical or institutional prerequisite preventing immediate execution.

---

## 1. Executive Summary

- **VERIFIED FACT:** The new IPR Portal monorepo (`@ipr/shared`, `@ipr/backend`, `@ipr/frontend`) has completed Phase 2 backend integration across Student, Faculty, Reviewer, Legal, and Administrator portals with **469/469 passing tests** (42 suites), **0 TypeScript errors**, **0 ESLint errors**, and **70 Next.js routes** compiling cleanly.
- **VERIFIED FACT:** A critical runtime gap exists between the backend codebase and `ipr_local_dev`: `attachment-upload.controller.ts` and `disclosure.controller.ts` already call `public.get_attachment_upload_context_v1`, `public.abandon_attachment_v1`, and `public.cancel_consent_invitation_v1`, all of which reside in **unapplied Migration `011`**.
- **VERIFIED FACT:** A 3-way patent stage vocabulary mismatch exists between PostgreSQL (`002`/`003`: `PUBLICATION_PENDING`, `FIRST_EXAMINATION_REPORT`), `@ipr/shared` (`stages.constants.ts`: `DRAFTING`, `FILED`, `EXAMINATION`), and the Legal UI (`legal/patents/[id]/page.tsx`: `PUBLISHED`, `FER_ISSUED`).
- **RECOMMENDATION:** Do **not** begin P1–P4 feature or migration implementation until the **P0 foundation** is executed in strict order: (1) formal review & approval of Migration `011`, (2) patent lifecycle canonicalization, (3) persistent storage adapter + `authorize_attachment_download_v1`, and (4) `auth_internal.password_reset_tokens` activation/reset flow.

---

## 2. Verified Current Project Baseline

- **VERIFIED FACT (Monorepo Structure):** pnpm workspace with 3 packages:
  - `packages/shared` (`@ipr/shared`): Zod schemas, DTOs, operation scopes (`OPERATION_SCOPE_REGISTRY`), HMAC canonicalization (`buildCanonicalAssertionString`, `signCanonicalAssertion`), `InMemoryNonceStore`, `InMemoryQuarantineStorage`.
  - `packages/backend` (`@ipr/backend`): Express + TypeScript (`src/app.ts`), Pino logging, PostgreSQL `pg` pool (`ipr_app` role), `EmailService` (Nodemailer SMTP `iprcell@paruluniversity.ac.in` on `smtp.gmail.com:587`), `AuthService` (Argon2id `memoryCost: 65536, timeCost: 3, parallelism: 4`), `AntivirusScannerService` (`ipr_scanner` role).
  - `packages/frontend` (`@ipr/frontend`): Next.js 14.2.35 App Router (70 routes) + BFF proxy (`src/app/api/bff/[...path]/route.ts` & `src/server/bff-client/bff-forwarder.ts`).
- **VERIFIED FACT (Database Baseline on `ipr_local_dev`, port `5433`):**
  - Applied migrations: `001`–`010`. Migration `011` is **NOT applied**.
  - Physical tables: **16** (`5` in `auth_internal`, `11` in `public`).
  - Custom routines: **37** (`14` in `auth_internal`, `23` in `public`) + **37** `pgcrypto` functions.
  - `ipr_app` has `REVOKE ALL PRIVILEGES` on all tables (`006_grants_privileges.sql`); all reads/writes execute through `SECURITY DEFINER` routines owned by `ipr_definer` after verifying 9-element HMAC assertions + durable nonces.
- **VERIFIED FACT (Git Working Tree):** Clean relative to source code, migrations, `.env`, and tests; only untracked Phase 3 report `PHASE_3_FINAL_CROSS_PROJECT_RECONCILIATION.md` (and `PHASE_3_CURRENT_PROJECT_RECONCILIATION.md`) exist as analysis deliverables.

---

## 3. Migration 011 Readiness Assessment

**Inspected File:** `packages/backend/migrations/011_consent_and_attachment_remediation.sql` (548 lines).

### 3.1 Objects Created or Modified
1. **Constraint `chk_inventor_consents_status`** (`public.inventor_consents`): Dropped and recreated to add `'CANCELLED'` alongside `('PENDING', 'VERIFIED', 'REVOKED', 'EXPIRED', 'SUPERSEDED')`.
2. **Constraint `chk_attachments_scan_status`** (`public.attachments`): Dropped and recreated to add `'ABANDONED'` alongside `('PENDING_SCAN', 'CLEAN', 'INFECTED', 'SCAN_FAILED')`.
3. **Columns & Index on `public.attachment_scan_tokens`:** Adds `claimed_at TIMESTAMPTZ NULL`, `claimed_by_actor UUID NULL`, and index `idx_attachment_scan_tokens_claim (attachment_id, status, claimed_at, expires_at)`.
4. **New Function `public.cancel_consent_invitation_v1(JSONB, UUID)`** (`OP_CANCEL_CONSENT_INVITATION`):
   - **VERIFIED FACT:** `SECURITY DEFINER`, `SET search_path = pg_catalog, auth_internal, public, pg_temp`, owned by `ipr_definer`, `REVOKE ALL ... FROM PUBLIC`, `GRANT EXECUTE ... TO ipr_app`.
   - Verifies assertion + `['Student', 'Faculty']` role, locks row `FOR UPDATE OF ic`, enforces `primary_inventor_id = v_actor_id`, rejects non-`PENDING` (explicit `check_violation` if `VERIFIED`), updates `status = 'CANCELLED'`, inserts `INVENTOR_CONSENT_INVITATION_CANCELLED` into `public.outbox_messages`.
5. **New Function `public.get_attachment_upload_context_v1(JSONB, UUID)`** (`OP_UPLOAD_ATTACHMENT`):
   - **VERIFIED FACT:** `SECURITY DEFINER`, proper `search_path`, `ipr_definer` owned, `ipr_app` execute grant.
   - Locks `attachments` `FOR UPDATE OF a`, checks `primary_inventor_id = v_actor_id`, `disclosure_status = 'DRAFT'`, `scan_status = 'PENDING_SCAN'`, atomically claims latest unexpired `ACTIVE` token (`FOR UPDATE OF ast`, sets `claimed_at`, `claimed_by_actor`).
6. **New Function `public.abandon_attachment_v1(JSONB, UUID)`** (`OP_ABANDON_ATTACHMENT`):
   - **VERIFIED FACT:** `SECURITY DEFINER`, proper `search_path`, `ipr_definer` owned, `ipr_app` execute grant.
   - Uses `FOR UPDATE OF a NOWAIT` (returns `55P03` `LOCK_CONFLICT` if scan/upload active), restricts to primary inventor of `DRAFT` disclosure, blocks abandonment of consent-evidence attachments and `CLEAN`/`ABANDONED` files, sets `scan_status = 'ABANDONED'`, expires `ACTIVE` scan tokens, emits `ATTACHMENT_ABANDONED` to `outbox_messages`.
7. **Updated Function `public.submit_initial_disclosure_v3(JSONB, UUID)`** (`OP_SUBMIT_DISCLOSURE`):
   - **VERIFIED FACT:** Replaces `v3` in-place (note: **not** named `v4` in SQL). Excludes `CANCELLED` consents from the `10,000` bps sum (`WHERE status IN ('PENDING', 'VERIFIED')`) and excludes `ABANDONED` attachments from cleanliness/specification checks while still requiring `>= 1` non-abandoned `CLEAN` specification attachment.

### 3.2 Wiring, Tests & Risks
- **VERIFIED FACT (Backend & BFF Wiring):**
  - `disclosure.controller.ts:744` calls `cancel_consent_invitation_v1`; `app.ts:245` mounts `POST /consent/cancel`; `bff-forwarder.ts` whitelists `OP_CANCEL_CONSENT_INVITATION`.
  - `attachment-upload.controller.ts:109` calls `get_attachment_upload_context_v1` and line `354` calls `abandon_attachment_v1`; `app.ts:233–240` mounts both; `bff-forwarder.ts` whitelists `OP_UPLOAD_ATTACHMENT` and `OP_ABANDON_ATTACHMENT`.
- **VERIFIED FACT (Tests):** `packages/backend/tests/consent-and-attachment-remediation.spec.ts` and `migrations.spec.ts` cover all 3 functions and grant assertions (mocked `dbPool`).
- **RECOMMENDATION (Deployment Risk):** Currently, `attachment-upload.controller.ts` fails on `ipr_local_dev` because `get_attachment_upload_context_v1` is not yet applied. Applying `011` resolves this mismatch; `submit_initial_disclosure_v3` signature is unchanged (`(JSONB, UUID) -> TEXT`), so zero caller breakage occurs.

### Migration 011 Verdict
**VERDICT: `READY FOR FORMAL REVIEW`** *(Technically sound, adheres strictly to `SECURITY DEFINER`, `ipr_definer`, `search_path`, `ipr_app` least-privilege, and HMAC/nonce invariants; ready for DBA/reviewer sign-off to apply).*

---

## 4. Patent Lifecycle Canonicalization Proposal (P0.2)

- **VERIFIED FACT (Mismatches):**
  1. `002_foundational_tables.sql:136–154` & `003_constraints_indexes.sql:81–94` enforce 10 stages: `FILING_PREPARATION`, `FORMALITIES_CHECK`, `PUBLICATION_PENDING`, `EXAMINATION_REQUESTED`, `FIRST_EXAMINATION_REPORT`, `RESPONSE_SUBMITTED`, `HEARING_SCHEDULED`, `GRANTED`, `REJECTED`, `ABANDONED`.
  2. `packages/shared/src/constants/stages.constants.ts:1–27` defines 7 different stages: `DRAFTING`, `FILED`, `EXAMINATION`, `HEARING`, `GRANTED`, `REJECTED`, `ABANDONED`.
  3. `packages/shared/src/dtos/patent.dto.ts:32–35` (`RecordPatentStageTransitionSchema`) accepts any `z.string().min(1).max(50)` instead of a canonical enum, while `PatentApplicationDto.currentStage` is typed as the mismatched `PatentStage`.
  4. `packages/frontend/src/app/legal/patents/[id]/page.tsx` uses `PUBLISHED` and `FER_ISSUED` (which **fail `chk_patent_applications_stage`** in PostgreSQL).
  5. `patent_stage_history` (`002:116–125`) stores `from_stage`, `to_stage`, `transition_reason`, `transitioned_by_id`, `transitioned_at`.

### Canonical Lifecycle Vocabulary (`[RECOMMENDATION]` — Aligned to Existing DB State Machine)

| Canonical ID | Display Label | Permitted Preceding Stage(s) | Permitted Next Stage(s) | Authorized Role | Required Evidence / Validation | Terminal? |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `FILING_PREPARATION` | Filing Preparation | *(Initial on creation)* | `FORMALITIES_CHECK`, `ABANDONED` | `Legal`, `Administrator` | Cleared disclosure (`legal_clearance_status = 'CLEARED'`) | No |
| `FORMALITIES_CHECK` | Formalities Check / Filed | `FILING_PREPARATION` | `PUBLICATION_PENDING`, `ABANDONED` |Assigned `Legal`, `Administrator` | Filing date, application no. / CBR (when required) | No |
| `PUBLICATION_PENDING` | Publication Pending / Published | `FORMALITIES_CHECK` | `EXAMINATION_REQUESTED`, `ABANDONED` | Assigned `Legal`, `Administrator` | Transition reason | No |
| `EXAMINATION_REQUESTED` | Examination Requested | `PUBLICATION_PENDING` | `FIRST_EXAMINATION_REPORT`, `ABANDONED` | Assigned `Legal`, `Administrator` | Form 18 / examination request remarks | No |
| `FIRST_EXAMINATION_REPORT` | First Examination Report (FER) | `EXAMINATION_REQUESTED` | `RESPONSE_SUBMITTED`, `ABANDONED` | Assigned `Legal`, `Administrator` | FER receipt date / summary | No |
| `RESPONSE_SUBMITTED` | FER Response Submitted | `FIRST_EXAMINATION_REPORT` | `HEARING_SCHEDULED`, `GRANTED`, `REJECTED`, `ABANDONED` | Assigned `Legal`, `Administrator` | Response filing remarks | No |
| `HEARING_SCHEDULED` | Hearing Scheduled | `RESPONSE_SUBMITTED` | `GRANTED`, `REJECTED`, `ABANDONED` | Assigned `Legal`, `Administrator` | Hearing notice / schedule remarks | No |
| `GRANTED` | Patent Granted | `RESPONSE_SUBMITTED`, `HEARING_SCHEDULED` | *(None)* | Assigned `Legal`, `Administrator` | Grant certificate / remarks | **Yes** |
| `REJECTED` | Application Rejected | `RESPONSE_SUBMITTED`, `HEARING_SCHEDULED` | *(None)* | Assigned `Legal`, `Administrator` | Controller refusal order remarks | **Yes** |
| `ABANDONED` | Application Abandoned | Any non-terminal stage | *(None)* | Assigned `Legal`, `Administrator` | Abandonment reason | **Yes** |

- **VERIFIED FACT:** Disclosure review (`public.disclosures`: `DRAFT` &rarr; `SUBMITTED` &rarr; `APPROVED`/`REJECTED`) remains strictly separated from `public.patent_applications` (1-to-many per disclosure).

---

## 5. Authentication and Account Activation Readiness (P0.3)

- **VERIFIED FACT (Existing):**
  - `auth_internal.user_credentials` (`007:15–33`) enforces `CHECK (password_hash LIKE '$argon2id$%')`, `failed_login_attempts`, `locked_until`.
  - `auth_internal.pending_registrations` (`007:41–61`) enforces `@paruluniversity.ac.in` for new student signups.
  - `AuthService` (`auth.service.ts:27–44`) hashes passwords with Argon2id (`memoryCost: 65536, timeCost: 3, parallelism: 4`) and generates 256-bit `crypto.randomBytes(32)` + SHA-256 `tokenHash`.
  - `auth.routes.ts` mounts `/csrf`, `/register`, `/verify-email`, `/resend-verification`, `/login`, `/session`, `/logout` with rate limiters, origin validation, and pre-auth CSRF.
- **VERIFIED FACT (Missing):**
  - `forgot-password/page.tsx` (`line 24`) and `reset-password/page.tsx` (`line 30`) use **`setTimeout` simulation** with hardcoded token `'rst-9921-verified'`.
  - No `auth_internal.password_reset_tokens` table, SQL routines, or `/api/v1/auth/forgot-password` / `/reset-password` / `/activate` backend routes exist.
  - `chk_portal_users_status` (`003:11`) only allows `('ACTIVE', 'SUSPENDED', 'DEACTIVATED')` — `'PENDING_ACTIVATION'` is **not** permitted without altering `chk_portal_users_status`.
- **RECOMMENDATION (Secure Activation & Reset Design):**
  1. **Explicitly reject** placeholder hashes (`LEGACY_MIGRATED_PLACEHOLDER`), shared temporary passwords, Bcrypt migration, or credential creation without verified password setting.
  2. Migrated legacy users are inserted into `public.portal_users` (`status = 'ACTIVE'` or extended `'PENDING_ACTIVATION'`) with **0 rows** in `auth_internal.user_credentials`.
  3. Add `auth_internal.password_reset_tokens (id, user_id FK, token_hash UNIQUE, purpose, expires_at, consumed_at, created_at)` + `create_password_reset_token_v1` & `consume_password_reset_token_v1` (`SECURITY DEFINER`, `ipr_definer`).
  4. Require rate-limited request (`POST /api/v1/auth/forgot-password`), generic non-enumerating 200 response, 256-bit random token (only SHA-256 hash stored), 1-hour expiry, single-use `consumed_at` atomic check (`FOR UPDATE`), password policy validation (`>= 8` chars / complexity), Argon2id hashing via `AuthService.hashPassword()`, audit event emission, and **no automatic session creation** until the user logs in with their new credential.

---

## 6. Secure Attachment Download Readiness (P0.4)

- **VERIFIED FACT (Existing):**
  - `public.attachments` stores `storage_path`, `scan_status`, `sha256_hash`, `mime_type`, `file_size_bytes`.
  - `get_disclosure_attachments_v1` & `get_attachment_metadata_v1` return metadata only.
  - `IQuarantineStorageAdapter` (`quarantine-storage.interface.ts:68`) defines `getApprovedObject(objectId)`, implemented in-memory by `InMemoryQuarantineStorage` (`app.ts:227`).
- **VERIFIED FACT (Missing / Blockers):**
  1. `authorize_attachment_download_v1` does **not** exist in SQL (`001`–`011`).
  2. No `GET /api/v1/attachments/:id/download` route exists in `app.ts` or `bff-forwarder.ts`.
  3. **BLOCKER:** `app.ts:227` defaults to `InMemoryQuarantineStorage`, which loses all uploaded binaries on backend restart. A persistent filesystem or S3-compatible `IQuarantineStorageAdapter` is required for real downloads across restarts.
- **RECOMMENDATION:** Implement `public.authorize_attachment_download_v1(p_assertion, p_attachment_id)` (`OP_VIEW_DISCLOSURE`) verifying actor access to the disclosure/patent and strictly requiring `scan_status = 'CLEAN'`; return `storage_path`, `file_name`, `mime_type`, `sha256_hash` internally to the backend controller only (never expose `storage_path` to the client), verify checksum, and stream with `Content-Disposition: attachment` + `X-Content-Type-Options: nosniff`.

---

## 7. P1 Core Workflow Readiness

| Task | Current State | Dependencies & Gaps | Readiness |
| :--- | :--- | :--- | :--- |
| **P1.1 Reviewer Evaluations** | `disclosures` has `assigned_reviewer_id` & `review_status` (`assign_disclosure_reviewer_v1` live). BFF whitelists `POST /disclosures/:id/evaluate` (`OP_REVIEW_EVALUATION`), but UI simulates and no DB table/route exists. | Needs `public.reviewer_evaluations` table + `record_reviewer_evaluation_v1` & `get_disclosure_evaluations_v1` + backend controller (`disclosure.controller.ts` / `reviewer.controller.ts`). | **Needs Schema + Backend** |
| **P1.2 Clarifications & Stage Messaging** | UI `/student/clarifications` & `/reviewer/clarifications` use mock data; no DB tables or BFF routes exist. Legacy `stage_messages` had 0 rows (`localStorage` unrecoverable). | Needs `public.disclosure_clarifications`, `public.patent_stage_messages`, scoped `SECURITY DEFINER` gateways, BFF scopes/routes. Historical `localStorage` chats cannot be migrated. | **Needs Schema + Backend** |
| **P1.3 Patent Application Listing** | `list_patent_applications_v1` does **not** exist (`ipr_app` has `REVOKE ALL` on `patent_applications`). `/legal/patents` uses mock table + direct UUID lookup. | Needs `public.list_patent_applications_v1` (filtered by `Administrator` all, `Legal` assigned, `Student`/`Faculty` own disclosure), `GET /api/v1/patents`, BFF whitelist `GET /patents`. | **Needs Schema + Backend** |
| **P1.4 Legal Officer Assignment** | `public.assign_patent_legal_officer_v1` **already exists** in `005:975`, and `OP_ASSIGN_LEGAL_OFFICER` + BFF rule `POST /patents/:id/assign-legal` **already exist**. Only HTTP route in `app.ts` + controller handler are missing! | **Zero DB changes needed.** Wire `assignPatentLegalOfficerHandler` in `legal.controller.ts` & `app.ts` + Admin UI. | **READY (Backend/UI only)** |
| **P1.5 Academic & Inventor Info** | No `public.inventors` table exists. `portal_users` lacks institute/department/MIS/enrollment IDs; `inventor_consents` lacks affiliation columns. | Needs additive nullable columns on `portal_users` and/or `inventor_consents` + DTO updates. | **Needs Schema** |
| **P1.6 Form 1 Particulars** | `BasePIDCSObjectSchema` lacks applicant category, natural person/educational status, priority claims, biological material declaration, inventor nationality/address. | **UNRESOLVED:** Legal Cell must confirm timing (submission vs `FILING_PREPARATION`) and endorsement rules before adding `patent_applications.form1_data` + PDF export. | **Blocked by Legal Decision** |
| **P1.7 Ownership & Consent** | `inventor_consents.share_basis_points` is `NOT NULL` + `CHECK (> 0 AND <= 10000)`. `verify_inventor_consent_v1` is `Administrator`-only (while `/faculty/consent` UI exists). | To support drafts/migrated records without fabricated shares, must decide whether to allow `NULL` / `0` in draft/migrated `inventor_consents` while enforcing `> 0` and sum `= 10000` inside `submit_initial_disclosure_v3`. | **Blocked by Governance Decision** |

---

## 8. P2 Institutional and Administrative Readiness

| Feature | Table Needed? | Column Needed? | Gateway Needed? | Backend Route & BFF? | Scope & UI? | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **1. Security Audit Logs** | Optional (`security_audit_logs` for auth telemetry + legacy 88 rows) | No | `list_security_audit_events_v1` (`Administrator`) | `GET /api/v1/admin/audit-events` + BFF rule | New `OP_VIEW_AUDIT_LOGS` + wire `/admin/audit` | `outbox_messages` holds domain events only, **not** login/auth telemetry. |
| **2. User Listing & Provisioning** | No | `portal_users` affiliations | `list_portal_users_v1`, `provision_portal_user_v1` | `GET/POST /api/v1/admin/users` + BFF | New `OP_MANAGE_USERS` + wire `/admin/users` | Replaces mock directory. |
| **3. Persistent Notifications & Read Receipts** | `public.user_notifications` | No | `list_user_notifications_v1`, `mark_notification_read_v1` | `GET /notifications`, `POST /notifications/:id/read` + BFF | `OP_VIEW_NOTIFICATIONS` / reuse + wire 5 notification pages | Replaces derived-only feed. |
| **4. 6-Day / 12-Day SLA Reminders** | No (`outbox_tasks` + `ipr_worker` gateways already exist in `005`!) | `disclosures.review_assigned_at`, `review_due_at`, `reminder_*_sent` | Background scheduler / `claim_outbox_tasks_v1` | Worker process (`ipr_worker`) + `EmailService` | Admin SLA indicators | **UNRESOLVED:** Confirm dynamic role recipients vs legacy hardcoded emails. |
| **5. Hearing Scheduling** | `public.patent_hearings` | No | `schedule_patent_hearing_v1`, `list_patent_hearings_v1` | `POST/GET /patents/:id/hearings` + BFF | Wire `/legal/patents/[id]` | Linked to `HEARING_SCHEDULED`. |

---

## 9. P3 Reporting and Usability Readiness

- **VERIFIED FACT (Existing):** `GET /api/v1/reports/summary` and `GET /api/v1/reports/export/disclosures.csv` are live and enforce role isolation via `public.list_disclosures_v1`. Client-side `window.print()` is wired on `/admin/reports` and `/legal/reports`.
- **P3 Gaps & Dependencies:**
  - **Patent-Level Portfolio Reporting:** Blocked on `P1.3` (`list_patent_applications_v1`).
  - **Authoritative Innovation Leaderboard:** Must **not** use client-side `localStorage` aggregation. Requires a `SECURITY DEFINER` gateway (`get_innovation_leaderboard_v1`, `OP_VIEW_DISCLOSURE`) computing institution-wide anonymized/publicized or role-scoped counts from `disclosures` + `patent_applications`.
  - **Multi-Application per Disclosure UX:** DB (`002` & `005`) already supports 1-to-many; needs `application_type` (`PROVISIONAL`, `COMPLETE`, `PCT`, `DIVISIONAL`) column + `P1.3` listing.

---

## 10. P4 Historical Migration Readiness

| Legacy Entity (Count) | Target Entity | Readiness Classification | Notes & Blockers |
| :--- | :--- | :--- | :--- |
| `users` (8 rows) — profiles & roles | `public.portal_users` | **Migratable automatically** (after role check) | Verify Admin/Reviewer/Legal mapping; email domain valid in `portal_users`. |
| `users` (8 rows) — Bcrypt passwords | `auth_internal.user_credentials` | **Blocked / Do NOT migrate** | Incompatible with Argon2id `CHECK`; activate via `P0.3` email flow. |
| `ip_disclosures` (19 rows) | `public.disclosures` | **Migratable after manual cleansing** | Map flat columns to `pidcs_data` JSONB; resolve `'Internal'` `assigned_to`. |
| `inventors` (16 rows) — identity | `public.inventor_consents` / `portal_users` | **Migratable after manual cleansing** | **Rows 1–5 have blank names**; internal inventors need `portal_users` match; external stay `user_id = NULL`. |
| `inventors` (16 rows) — shares & consents | `public.inventor_consents` | **Blocked by target-schema constraints** | `share_basis_points` is `NOT NULL > 0` (`chk_inventor_consents_share`), legacy has **0 shares**; keep `status = 'PENDING'` (Admin-verified only). |
| `ip_disclosures` (2 `PUBLISHED`, 3 `GRANTED`) | `public.patent_applications` + `patent_stage_history` | **Requires institutional/legal approval** | Synthesize only after validating IPO application numbers, filing dates, and gazette/grant evidence. |
| `ip_disclosures.supporting_documents` JSON | `public.attachments` | **Metadata-only / Blocked by constraints** | **0 binaries on disk**; `chk_attachments_file_size (> 0)` and `chk_attachments_scan_status` block empty/missing files without schema extension. |
| `notifications` (11 rows) | `public.user_notifications` | **Blocked on P2.3 schema** | Migratable once `user_notifications` exists. |
| `audit_logs` (88 rows) | `public.security_audit_logs` | **Blocked on P2.1 schema** | Do not inject login telemetry into `outbox_messages`. |
| `StageMessages` (`localStorage`) | N/A | **Unrecoverable** | Browser-local only; 0 rows in SQLite `stage_messages`. |
| `personal_access_tokens` (76), `sessions` (4) | N/A | **Unrecoverable / Obsolete** | Never migrate runtime sessions or tokens. |

---

## 11. Security Invariant Review

- **VERIFIED FACT / RECOMMENDATION:** Every P0–P4 task preserves:
  - `SECURITY DEFINER` database access owned by `ipr_definer` (`SET search_path = pg_catalog, auth_internal, public, pg_temp`), with `REVOKE ALL` on tables for `ipr_app`.
  - 9-element HMAC-SHA256 BFF assertions + durable `consumed_assertion_nonces` replay protection.
  - Strict `Argon2id` credential storage without placeholder/fabricated hashes.
  - `Administrator`-only `verify_inventor_consent_v1` and mandatory ClamAV `CLEAN` check before submission or download (`authorize_attachment_download_v1`).
  - Append-only `outbox_messages` + non-destructive audit trail (no hard deletes).

---

## 12. Dependency Graph

```text
[P0.1 Migration 011] ──────────────────────────────────────────────────────┐
                                                                           ▼
[P0.2 Patent Lifecycle Canonicalization] ──► [P1.3 list_patent_applications_v1] ──► [P3.1 Patent Reports & Multi-App UI]
                                         └──► [P1.4 assign_patent_legal_officer Route] (Independent - DB ready!)
                                         └──► [P2.5 Hearing Scheduling]

[P0.3 Account Activation & Reset] ─────────► [P4 Historical User Migration]
[P0.4 Persistent Storage + Download] ──────► [P1.2 Stage Messaging Attachments]
                                         └──► [P4 Historical Attachment Metadata]

[P1.5 Affiliation Columns] ────────────────► [P1.6 Form 1 (after Legal Decision)] ──► [P4 Historical Disclosure/Inventor Migration]
[P1.7 Ownership/Consent Governance] ───────┘

[P2.1 Security Audit Logs] ────────────────► [P4 Historical Audit Migration]
[P2.3 Persistent Notifications] ───────────► [P2.4 SLA Reminders (outbox_tasks)] ──► [P4 Historical Notification Migration]
```

---

## 13. Prioritized Implementation Sequence (Task Matrix)

| Task ID | Priority | Feature | Current State | Dependencies | Backend Impact | Database Impact | Frontend Impact | Security Impact | Tests Required | Blockers | Readiness |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **T-01** | P0 | Apply Migration `011` | Partial (code wired, SQL unapplied) | Formal DBA/Security review | None (already wired) | `011` constraints, `cancel_consent_invitation_v1`, `get_attachment_upload_context_v1`, `abandon_attachment_v1`, `submit_initial_disclosure_v3` | Existing UI flows unblocked | Preserves `FOR UPDATE NOWAIT`, token claim & audit trail | Existing `consent-and-attachment-remediation.spec.ts` + live DB test | Approval to apply `011` | **Needs Review** |
| **T-02** | P0 | Patent Lifecycle Canonicalization | Partial (3-way mismatch) | Decision Q1 | Update `PatentApplicationDto` / `RecordPatentStageTransitionSchema` | Verify `002`/`003` stage names | Align `stages.constants.ts` & `legal/patents/[id]/page.tsx` | Prevents runtime stage-constraint bypass/errors | Unit + `legal-portal.spec.*` | Decision on `PUBLICATION_PENDING` vs `PUBLISHED` | **Needs Review** |
| **T-03** | P0 | Account Activation & Password Reset | Missing (UI simulated) | None | `auth.routes.ts`, `auth.controller.ts`, `auth.service.ts` | New `auth_internal.password_reset_tokens` + `create/consume` routines | Wire `/forgot-password`, `/reset-password`, `/activate` | Rate limiting, hashed 256-bit single-use tokens, Argon2id, generic 200 | Auth security & replay tests | None | **Ready** |
| **T-04** | P0 | Secure Attachment Download | Missing (in-memory upload only) | Persistent `IQuarantineStorageAdapter` | `attachment-upload.controller.ts`, `app.ts`, `bff-forwarder.ts` | New `authorize_attachment_download_v1` | Download button in Student/Faculty/Reviewer/Legal/Admin views | Enforces `CLEAN` scan, `OP_VIEW_DISCLOSURE`, no raw `storage_path` | 403/unclean/download integration tests | Persistent storage target (local disk vs S3) | **Blocked (Storage Decision)** |
| **T-05** | P1 | Legal Officer Assignment Route | Partial (DB & BFF ready, no route) | None | Add `assignPatentLegalOfficerHandler` in `legal.controller.ts` & `app.ts` | **None** (`assign_patent_legal_officer_v1` exists in `005`) | Admin patent assignment UI | `Administrator`-only (`OP_ASSIGN_LEGAL_OFFICER`) | `legal-portal.spec.ts` RBAC tests | None | **Ready** |
| **T-06** | P1 | Patent Application Listing | Missing | T-02 | `legal.controller.ts` (`GET /patents`), `bff-forwarder.ts` | New `public.list_patent_applications_v1` | Wire `/legal/patents` & `/admin/patents` | Case isolation for `Legal`, all for `Administrator` | RBAC & isolation tests | T-02 | **Ready after T-02** |
| **T-07** | P1 | Reviewer Evaluations | Missing (UI simulated) | None | New evaluation handler + `app.ts` mount | New `public.reviewer_evaluations` + `record_reviewer_evaluation_v1` | Wire `/reviewer/evaluation` & `/reviewer/disclosures/[id]` | Assigned `Reviewer` only (`OP_REVIEW_EVALUATION`) | `reviewer-portal.spec.*` | None | **Ready** |
| **T-08** | P1 | Clarifications & Stage Messaging | Missing (UI mock) | T-04 (if attachments allowed) | New messaging routes + `bff-forwarder.ts` | New `disclosure_clarifications`, `patent_stage_messages` + gateways | Wire `/student/clarifications`, `/reviewer/clarifications`, patent thread | Scoped to disclosure/docket participants | Access-isolation tests | None | **Ready** |
| **T-09** | P1 | Academic Affiliations & Consent/Share Rules | Partial | Decision Q2, Q4 | Update PIDCS & consent DTOs/controllers | Additive `portal_users` columns; `inventor_consents` nullable/draft share rule | Affiliation inputs + `/faculty/consent` alignment | Preserves 10,000 bps & Admin verification at submission | `student-workflow.spec.ts` | Decisions Q2, Q4 | **Blocked (Governance)** |
| **T-10** | P1 | Form 1 Statutory Particulars & PDF | Missing | T-09, Decision Q3 | Patent DTOs + Form 1 update route | `patent_applications.form1_data JSONB` + gateway | Form 1 UI & PDF export | Legal/Admin scoped | Validation tests | Legal confirmation (Q3) | **Blocked (Legal Decision)** |
| **T-11** | P2 | Admin Audit Logs & User Directory | Missing (UI preview) | None | Admin controller/routes + `bff-forwarder.ts` | `security_audit_logs`, `list_security_audit_events_v1`, `list_portal_users_v1` | Wire `/admin/audit`, `/admin/users`, `/admin/roles` | `Administrator`-only scopes | Admin RBAC tests | None | **Ready** |
| **T-12** | P2 | Notifications, SLA Worker & Hearings | Missing / Partial | T-02, Decision Q5 | Notification & hearing routes; `ipr_worker` entry point | `user_notifications`, `patent_hearings`, `disclosures` SLA columns | Wire 5 notification pages + hearing UI | User-scoped read receipts; `ipr_worker` boundary | Worker lease & notification tests | Decision Q5 | **Ready after T-02** |
| **T-13** | P3 | Patent Reports & Leaderboard | Partial | T-06 | `reporting.controller.ts` + `bff-forwarder.ts` | `get_innovation_leaderboard_v1` | Leaderboard & patent analytics | `OP_VIEW_DISCLOSURE` authoritative DB calc | Reporting RBAC tests | T-06 | **Blocked on T-06** |
| **T-14** | P4 | Historical Legacy Data Migration | Not started | T-01, T-03, T-04, T-06, T-09, T-11, T-12 | One-time migration runner (`ipr_migrator`) | Temporary `migration_staging` schema | Email activation notices | Zero fabricated hashes/shares/binaries | Staging dry-run + integrity checks | Manual cleansing + prosecution proofs | **Blocked (P0–P2 + Cleansing)** |

---

## 14. Institutional Decisions Required

1. **Q1 (Lifecycle Vocabulary):** Confirm `PUBLICATION_PENDING` / `FIRST_EXAMINATION_REPORT` (DB) vs `PUBLISHED` / `FER_ISSUED` (Legal UI) as the canonical stage names.
2. **Q2 (Draft / Legacy Ownership Shares):** Approve making `inventor_consents.share_basis_points` nullable (or `0`) during `DRAFT`/legacy import while strictly enforcing `> 0` and exact `10,000` bps sum in `submit_initial_disclosure_v3`.
3. **Q3 (Form 1 Timing & Fields):** Confirm whether Form 1 particulars are captured at Legal docketing (`FILING_PREPARATION`) or disclosure submission, and validate all statutory fields.
4. **Q4 (Faculty Consent Page):** Confirm `Administrator`-only consent verification (`verify_inventor_consent_v1`) remains permanent and `/faculty/consent` should be read-only / co-inventor response only.
5. **Q5 (SLA Escalation Recipients):** Confirm dynamic role-based recipients vs legacy fixed emails (`maulesh.parikh23175@...`, `manish.vyas40410@...`) for 6-day / 12-day reminders.
6. **Q6 (Attachment Storage Target):** Approve persistent storage adapter (local disk volume vs S3-compatible bucket) for `IQuarantineStorageAdapter`.

---

## 15. Risks and Blockers

1. **Runtime Blocker (`ipr_local_dev`):** `get_attachment_upload_context_v1`, `abandon_attachment_v1`, and `cancel_consent_invitation_v1` are called by backend controllers but do not exist in `ipr_local_dev` until Migration `011` is approved and applied.
2. **Stage Transition Blocker:** Legal UI sends `PUBLISHED` / `FER_ISSUED` which PostgreSQL `chk_patent_applications_stage` rejects.
3. **Attachment Persistence Blocker:** `app.ts:227` uses `InMemoryQuarantineStorage`; files cannot survive server restarts for `P0.4` downloads until a persistent adapter is implemented.
4. **Legacy Data Blockers:** Blank names in `inventors` rows 1–5, missing prosecution proofs for 5 `PUBLISHED`/`GRANTED` disclosures, missing ownership shares, and 0 physical attachment binaries on disk.

---

## 16. Test and Acceptance Criteria

- **P0 Gate:**
  - Migration `011` applied cleanly to disposable DB + `ipr_local_dev`; `consent-and-attachment-remediation.spec.ts` passes against live PostgreSQL.
  - Zero stage mismatch between `002`/`003`, `@ipr/shared`, backend Zod schema, and Legal UI.
  - Account activation/reset tests verify 256-bit hashed single-use tokens, expiry, Argon2id creation, rate limiting, and non-enumeration.
  - Attachment download tests verify 401/403 on unauthorized/unclean files and valid streaming for `CLEAN` files without exposing `storage_path`.
- **P1–P3 Gate:** All new `SECURITY DEFINER` routines verified for `ipr_definer` ownership, `REVOKE ALL FROM PUBLIC`, `GRANT EXECUTE TO ipr_app`, HMAC assertion consumption, and role/case isolation; full monorepo `test`, `typecheck`, `lint`, and `next build` pass with 0 errors.
- **P4 Gate:** Dry-run migration on disposable PostgreSQL verifies UUID referential integrity, 0 fabricated hashes, 0 fabricated shares, and `PENDING` status on all migrated consents.

---

## 17. Final Go/No-Go Assessment

- **Overall Readiness Verdict:** **CONDITIONAL GO FOR P0 ONLY — NO-GO FOR P4 MIGRATION UNTIL P0–P2 & DATA CLEANSING COMPLETE.**
- **VERIFIED FACT (Read-Only Confirmation):** During Phase 4, no application source code, SQL migrations, database objects, `.env` files, dependencies, tests, or Git commits/pushes were modified.
