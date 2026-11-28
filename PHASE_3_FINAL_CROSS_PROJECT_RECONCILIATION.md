# Phase 3 — Final Cross-Project Reconciliation

**New Project:** Parul University IPR Portal Monorepo (`D:\GitHub\IPR-Parul University`)  
**Legacy Project:** Legacy Parul University IPR Portal (`D:\GitHub\ipr-portal` — evidence via supplied reports only)  
**Date:** November 28, 2026  
**Scope:** Analysis-only cross-project architectural reconciliation, field-level migration mapping, contradiction resolution, and prioritized implementation roadmap.  

> **Epistemic Tagging Legend**
> - **[VERIFIED FACT — NEW]:** Directly observed in `D:\GitHub\IPR-Parul University` source files, SQL migrations `001`–`011`, `PHASE_3_CURRENT_PROJECT_RECONCILIATION.md`, or the `ipr_local_dev` schema baseline.
> - **[VERIFIED FACT — LEGACY REPORT]:** Explicitly documented in the four supplied legacy reports (`LEGACY_IPR_SOURCE_ANALYSIS.md`, `LEGACY_DATABASE_INVENTORY.md`, `LEGACY_FEATURE_AND_WORKFLOW_CATALOGUE.md`, `LEGACY_DATA_MIGRATION_FEASIBILITY.md`).
> - **[RECOMMENDATION]:** Proposed design, schema addition, or migration rule preserving current security invariants.
> - **[ASSUMPTION / UNRESOLVED]:** Item requiring institutional, legal, or legacy-data confirmation before implementation.

---

## 1. Executive Summary

This document reconciles the legacy Laravel 11 / React 19 / SQLite IPR Portal against the new enterprise Express / TypeScript / Next.js / PostgreSQL monorepo.

### Critical Reconciliation Findings
1. **No Placeholder Password Hashes:** The legacy feasibility report (`LEGACY_DATA_MIGRATION_FEASIBILITY.md` §3.2) proposes inserting a shared placeholder Argon2id string (`'$argon2id$v=19$m=65536,t=3,p=4$LEGACY_MIGRATED_PLACEHOLDER$'`) into `auth_internal.user_credentials`. **This proposal is rejected.** The new system must never store fabricated, shared, temporary, or login-capable placeholder hashes. Migrated users must receive a `public.portal_users` record with **no** `auth_internal.user_credentials` row until they complete a verified email activation flow and set their own Argon2id password.
2. **Constraint Conflicts in Legacy Migration Proposals:** Direct inspection of `002_foundational_tables.sql` and `003_constraints_indexes.sql` reveals that three other legacy report proposals would fail PostgreSQL `CHECK` / `NOT NULL` constraints if applied naively:
   - `public.portal_users.status` only allows `('ACTIVE', 'SUSPENDED', 'DEACTIVATED')` — `'PENDING_ACTIVATION'` is not currently permitted.
   - `public.inventor_consents.share_basis_points` is `INTEGER NOT NULL` with `CHECK (share_basis_points > 0 AND share_basis_points <= 10000)` — `NULL` is not currently permitted, and **0 ownership share columns exist in the legacy database**.
   - `public.attachments.scan_status` only allows `('PENDING_SCAN', 'CLEAN', 'INFECTED', 'SCAN_FAILED')` with `file_size_bytes > 0` — `'MISSING_BINARY_ORPHAN'` does not exist.
3. **Legacy Runtime vs. Legacy Schema Divergence:** Although the legacy SQLite database has 18 tables, **four core tables are completely empty (0 rows)** (`patents`, `reviews`, `documents`, `stage_messages`) because the legacy UI bypassed them (writing patent stages and review scores directly to `ip_disclosures`, file metadata to `ip_disclosures.supporting_documents` JSON, and stage chat to browser `localStorage`).
4. **Conflated Lifecycle & 3-Way Stage Mismatch:** Legacy `ip_disclosures.status` conflates disclosure review and patent prosecution into **11 distinct states** (misdescribed in the legacy report as a "10-state" machine). Meanwhile, the new codebase has a **3-way vocabulary mismatch** across PostgreSQL (`patent_stage_allowed_transitions`), `@ipr/shared` (`stages.constants.ts`), and the Legal UI (`legal/patents/[id]/page.tsx`).
5. **Unrecoverable Assets & LocalStorage Data:** Zero physical file binaries exist in legacy `backend/storage/app`, and stage-wise chat messages exist only in users' browser `localStorage`. Neither can be recovered from the legacy database.

---

## 2. Verified Legacy Baseline

**[VERIFIED FACT — LEGACY REPORT]** Summary from `LEGACY_DATABASE_INVENTORY.md` & `LEGACY_IPR_SOURCE_ANALYSIS.md`:

- **Stack:** Laravel 11 (PHP), React 19, SQLite 3 (`database.sqlite`), Sanctum Bearer tokens, Bcrypt (`$2y$12$...`) passwords.
- **Physical Table Counts (18 application tables, 28 Laravel migrations):**
  - `users`: **8 rows** (`Admin`: 2, `Faculty`: 2, `Student`: 4; Bcrypt `$2y$12$...`)
  - `ip_disclosures`: **19 rows** (43 flat columns; `PENDING REVIEW`: 12, `UNDER REVIEW`: 2, `PUBLISHED`: 2, `GRANTED`: 3; IDs: 15 `APP-2026-NNN`, 4 `DISC-6AFA97XXXXXXX`)
  - `inventors`: **16 rows** (23 columns; `student`: 6, `staff`: 6, `external`: 4; rows 1–5 have empty `first_name`/`last_name`; **0 ownership share columns**)
  - `patents`: **0 rows** (unused; prosecution tracked on `ip_disclosures.status`)
  - `reviews`: **0 rows** (unused; `ReviewDetail.jsx` updated `ip_disclosures` directly)
  - `documents`: **0 rows** (unused; files serialized into `ip_disclosures.supporting_documents` JSON)
  - `stage_messages`: **0 rows** (unused; `StageMessages.jsx` used browser `localStorage` `ipr_chat_*`)
  - `notifications`: **11 rows** (all for `2303051050480@paruluniversity.ac.in`, all `read = 0`)
  - `audit_logs`: **88 rows** (`login`: 84, `ip_disclosure_created`: 2, `patent_stage_updated`: 2)
  - `personal_access_tokens`: **76 rows** (obsolete Sanctum tokens)
  - `sessions` (4), `cache` (6), `jobs` (19), `cache_locks` (0), `job_batches` (0), `failed_jobs` (0), `password_reset_tokens` (0)
- **Physical Storage (`backend/storage/app`):** **0 uploaded binaries** on disk; `prototypes/`, `mous/`, `supporting_docs/`, `signatures/` directories do not exist. Records contain sample external URLs (W3Schools/Wikimedia) or orphaned relative paths.

---

## 3. Verified New-Project Baseline

**[VERIFIED FACT — NEW]** Confirmed from `D:\GitHub\IPR-Parul University` and `ipr_local_dev` (PostgreSQL port `5433`):

- **Migrations Applied:** `001_roles_schemas.sql` through `010_disclosure_queries.sql`. Migration `011_consent_and_attachment_remediation.sql` is **NOT applied** to `ipr_local_dev`.
- **Physical Tables (16 total):**
  - `auth_internal` (5): `user_credentials`, `pending_registrations`, `user_sessions`, `consumed_assertion_nonces`, `system_secrets`.
  - `public` (11): `portal_users`, `tracking_number_counters`, `disclosures`, `attachments`, `attachment_scan_tokens`, `inventor_consents`, `patent_applications`, `patent_stage_history`, `patent_stage_allowed_transitions`, `outbox_messages`, `outbox_tasks`.
- **Custom Routines (37):** `14` in `auth_internal`, `23` in `public` (+ `37` `pgcrypto` functions = 74 total).
- **Security Architecture:** `ipr_app` has `REVOKE ALL PRIVILEGES` on all physical tables (`006_grants_privileges.sql`). All reads/writes execute via `SECURITY DEFINER` routines owned by `ipr_definer` after verifying a 9-element HMAC-SHA256 BFF assertion + durable nonce.
- **Verification State:** 469/469 tests passing across 42 suites, 0 TypeScript errors, 0 ESLint errors, 70 Next.js routes building cleanly.

---

## 4. Legacy-to-New Feature Matrix

Classification key:
- **[1] Already supported** in the new project
- **[2] Partially supported** and requiring extension
- **[3] Missing** and requiring implementation
- **[4] Historical data migratable**
- **[5] Historical data unrecoverable**

| Legacy Feature | Legacy Reality (Code vs. DB) | New Project Status | Classification | Notes & Required Action |
| :--- | :--- | :--- | :--- | :--- |
| **8 Legacy User Accounts & Roles** | Code + DB (**8 rows**: 2 Admin, 2 Faculty, 4 Student; Bcrypt `$2y$12$`). `Legal` role exists in code, 0 rows in DB. | `public.portal_users` (`roles TEXT[]`) supports all 5 roles (`Student`, `Faculty`, `Reviewer`, `Legal`, `Administrator`). | **[1] Supported** (Schema)<br>**[4] Migratable** (Profile/Roles; **not** passwords) | Migrate profiles/roles to `portal_users`. Reject Bcrypt/placeholder hashes; use email activation flow. |
| **19 Invention Disclosures & Technical Info** | Code + DB (**19 rows**, 43 flat columns). | `public.disclosures` + `pidcs_data JSONB` (`BasePIDCSObjectSchema`). | **[2] Partial** (needs extra PIDCS fields)<br>**[4] Migratable** | Map core technical fields to `pidcs_data`; extend schema for TRL, category, funding, royalty, source, mode of filing. |
| **16 Inventor Records & Academic Affiliations** | Code + DB (**16 rows**: 6 student, 6 staff, 4 external; rows 1–5 missing names; **0 share fields**). | `public.inventor_consents` tracks `user_id` vs `is_external`, `external_*`, `share_basis_points` (`NOT NULL`, `> 0`), `status`. **No `public.inventors` table exists.** | **[2] Partial** (missing affiliation fields & unallocated-share support)<br>**[4] Migratable** (identity/affiliation only; **no shares**) | Add affiliation columns (`institute_name`, `department_name`, `institutional_id`, `designation`) to `portal_users` / `inventor_consents`. Do not invent shares. |
| **Reviewer Assignment & Comments/Ratings** | Code (`ReviewController`) + DB (`reviews` has **0 rows**; `ReviewDetail.jsx` wrote `review_comments`/`rating` directly to `ip_disclosures`). | `disclosures.assigned_reviewer_id` & `review_status` + `assign_disclosure_reviewer_v1` live. Evaluation scores/comments simulated in UI only. | **[2] Partial** (assignment live; scoring missing)<br>**[4] Migratable** (any populated `ip_disclosures` review fields) | Add `public.reviewer_evaluations` table + `record_reviewer_evaluation_v1` & `get_disclosure_evaluations_v1` gateways. |
| **Patent Prosecution Stages & History** | Code + DB (`patents` has **0 rows**; 11-state lifecycle stored on `ip_disclosures.status`: 12 `PENDING REVIEW`, 2 `UNDER REVIEW`, 2 `PUBLISHED`, 3 `GRANTED`). | `public.patent_applications` + `patent_stage_history` + `patent_stage_allowed_transitions` live (`record_patent_stage_transition_v2`), with 3-way stage name mismatch. | **[2] Partial** (vocabulary mismatch; `list_patent_applications_v1` missing)<br>**[4] Migratable** (synthesize `patent_applications` only for validated `PUBLISHED`/`GRANTED` cases) | Reconcile stage vocabulary; add `list_patent_applications_v1`; synthesize dockets only after validating prosecution evidence. |
| **Form 1 Statutory Particulars & PDF Generation** | Code only (`Form1.jsx` 1,222 lines, `dom-to-image-more` + `jspdf`, hardcoded PU address fallback); no Form 1 table. | Missing. `BasePIDCSObjectSchema` lacks Form 1 fields; reports use `window.print()`. | **[3] Missing** | Add `form1_data JSONB` / fields on `patent_applications` and client/server Form 1 generator after legal validation. |
| **6-Working-Day Reminders & 12-Working-Day Escalation** | Code (`SendIdfReminders.php`, Mon–Sat working days, emails to `maulesh.parikh23175@...` & `manish.vyas40410@...`) + DB flags on `ip_disclosures`. | `public.outbox_tasks` + `ipr_worker` gateways exist; `EmailService` (`iprcell@paruluniversity.ac.in`) live; no SLA columns or reminder worker. | **[2] Partial** (worker queue & SMTP exist; SLA tracking missing) | Add `review_assigned_at` / `review_due_at` + scheduled worker task dispatching reminders via `EmailService`. |
| **11 Notifications & Read Status** | Code + DB (**11 rows** in `notifications`, all for 1 student, all `read = 0`). | Missing in DB. Frontend derives read-only activity from `list_disclosures_v1` with pending-migration banner. | **[3] Missing**<br>**[4] Migratable** (if `user_notifications` is added) | Add `public.user_notifications` + `list_user_notifications_v1` & `mark_notification_read_v1`. |
| **88 Audit Records** | Code + DB (**88 rows** in `audit_logs`: 84 `login`, 2 `ip_disclosure_created`, 2 `patent_stage_updated`). | `public.outbox_messages` stores domain events, but `ipr_app` has `REVOKE ALL` and no read gateway exists. | **[2] Partial** (event emission exists; admin reader missing)<br>**[4] Migratable** (to a dedicated audit archive or ledger) | Do **not** equate `outbox_messages` with a full security audit log. Add `public.security_audit_logs` or `list_security_audit_events_v1` for Admins. |
| **Stage-Wise Messages (`localStorage`)** | Backend `StageMessageController` exists, but DB `stage_messages` has **0 rows**; UI stored messages in `localStorage` (`ipr_chat_*`). | Missing. | **[3] Missing**<br>**[5] Unrecoverable** (`localStorage` cannot be extracted from SQLite) | Add `public.patent_stage_messages` + `public.disclosure_clarifications` for forward use. |
| **Attachments (JSON Metadata & Missing Binaries)** | `documents` has **0 rows**; file paths serialized in `ip_disclosures.supporting_documents` JSON; **0 binaries on disk**. | `public.attachments` + ClamAV quarantine scan (`record_antivirus_scan_result_v5`) live; `abandon_attachment_v1` pending Migration 011. | **[2] Partial** (missing `document_category` & missing-binary status)<br>**[4] Migratable** (metadata only)<br>**[5] Unrecoverable** (missing binaries) | Catalog metadata without faking `CLEAN` scan status; flag missing binaries for re-upload. |
| **Innovation Leaderboard** | Client-side only (`Leaderboard.jsx` aggregates `/disclosures`, `/users/staff`, `/patents`, and `localStorage`). **0 DB tables.** | Missing. | **[3] Missing** | Implement server-side `SECURITY DEFINER` leaderboard summary gateway (`OP_VIEW_DISCLOSURE`) using authoritative DB records. |
| **Secure Attachment Preview & Download** | Code (`FileController.php`: Sanctum Bearer stream + signed download). | **Missing.** Only metadata gateways (`get_disclosure_attachments_v1`, `get_attachment_metadata_v1`) exist. | **[3] Missing** | Implement `authorize_attachment_download_v1` (`scan_status = 'CLEAN'` + role/case check) + `GET /api/v1/attachments/:id/download`. |

---

## 5. Database Entity and Field Mapping

All targets are verified against `002_foundational_tables.sql`, `003_constraints_indexes.sql`, and `007_authentication.sql`. Existing table names (`portal_users`, `disclosures`, `inventor_consents`, `attachments`, `patent_applications`, `patent_stage_history`, `outbox_messages`, `outbox_tasks`) are preserved.

### 5.1 Legacy ID to UUIDv4 Mapping Strategy
- **[RECOMMENDATION]:** During future migration, create a temporary `migration_staging.id_map (entity_type TEXT, legacy_id TEXT, new_uuid UUID, PRIMARY KEY (entity_type, legacy_id))` using `public.gen_random_uuid()`. Drop `migration_staging` after referential integrity verification.
- Maps: `users.id` (INT) &rarr; `portal_users.id` (UUID), `ip_disclosures.id` (VARCHAR `APP-2026-NNN` / `DISC-*`) &rarr; `disclosures.id` (UUID), `inventors.id` (INT) &rarr; `inventor_consents.id` (UUID), synthesized `patent_applications.id` (UUID).

### 5.2 Field-Level Mappings

#### A. Users & Roles (`users` &rarr; `public.portal_users` + `auth_internal.user_credentials`)
| Legacy Source (`users`) | Current Target | Transformation / Normalization | Data-Quality Risks | Manual Verification? | Auto-Migratable? |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` (INT) | `portal_users.id` (UUID) | `gen_random_uuid()` via `id_map` | None | No | Yes |
| `email` | `portal_users.email` | `lower(trim(email))` | Student accounts may use non-`@paruluniversity.ac.in` emails (current `chk_pending_student_email_domain` only applies to `pending_registrations`, not `portal_users`). | No | Yes |
| `name` | `portal_users.full_name` | `trim(name)` | None | No | Yes |
| `role` | `portal_users.roles` (`TEXT[]`) | `'Admin'` &rarr; `ARRAY['Administrator']`; `'Faculty'` &rarr; `ARRAY['Faculty']`; `'Student'` &rarr; `ARRAY['Student']`; `'Legal'` &rarr; `ARRAY['Legal']` | Check whether the 2 legacy `Admin` accounts also act as `Reviewer` or `Legal`. | **Yes** (role scope confirmation) | Yes |
| `department`, `profile_image` | *[PROPOSED]* `portal_users.department_name` | Map `department` to proposed column; `profile_image` unrecoverable if local file missing. | `portal_users` currently lacks `department_name`. | No | Partial (after schema extension) |
| `password` (`$2y$12$...`) | `auth_internal.user_credentials` | **DO NOT MIGRATE.** Leave `user_credentials` empty until user activates via email. | Bcrypt incompatible with `CHECK (password_hash LIKE '$argon2id$%')`. | No | **No** |
| `remember_token`, `personal_access_tokens`, `sessions` | N/A | **DO NOT MIGRATE.** | Obsolete runtime tokens/sessions. | No | **No** |

#### B. Disclosures & PIDCS (`ip_disclosures` &rarr; `public.disclosures`)
| Legacy Source (`ip_disclosures`) | Current Target | Transformation / Normalization | Data-Quality Risks | Manual Verification? | Auto-Migratable? |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` (`APP-2026-NNN` / `DISC-*`) | `disclosures.id` (UUID) & `disclosures.tracking_number` | New UUID for `id`; preserve legacy `id` in `tracking_number` (unique). | Must not collide with `IPR-YYYYMMNNN-XXX` generator. | No | Yes |
| `project_title` | `disclosures.title` & `pidcs_data.title` | `trim(project_title)` | None | No | Yes |
| `user_id` / `login_email` | `disclosures.primary_inventor_id` | Resolve via `id_map` / email lookup in `portal_users`. | Must resolve to a valid `portal_users.id` (`NOT NULL` FK). | **Yes** (if email != `user_id`) | Yes |
| `status` | `disclosures.status` & `review_status` & `legal_clearance_status` | Map `PENDING REVIEW` &rarr; `SUBMITTED`/`UNASSIGNED`; `UNDER REVIEW` &rarr; `SUBMITTED`/`UNDER_REVIEW`; `PUBLISHED`/`GRANTED` &rarr; `APPROVED`/`COMPLETED`/`CLEARED`. | Conflated lifecycle requires careful mapping (see §6). | **Yes** | Partial |
| `assigned_to`, `assigned_internal_at` | `disclosures.assigned_reviewer_id` | Map `'Internal'` / `maulesh.parikh23175@...` to target `portal_users.id` with `Reviewer` role. | `'Internal'` is a string literal, not a user ID. | **Yes** | Partial |
| `novelty`, `detailed_description`, `prior_art`, `industrial_application`, `problem_addressed`, `objective`, `research_gap`, `results_advantages` | `disclosures.pidcs_data` (`JSONB`) | Map to `BasePIDCSObjectSchema` (`abstract`, `fieldOfInvention`, `detailedDescription`, `commercialPotential`, `priorArtDetails`) + store extended narrative fields (`trl_level`, `keywords`, `category`, `funding_agency`, `source_of_invention`, `mode_of_filing`, `royalty_*`, `publicly_shared`). | `BasePIDCSObjectSchema` currently requires `abstract` and `commercialPotential` non-empty; legacy fields may need deterministic mapping (e.g. `objective` &rarr; `abstract`, `industrial_application` &rarr; `commercialPotential`). | **Yes** | Partial |
| `created_at`, `updated_at` | `disclosures.created_at`, `updated_at`, `submission_timestamp` | Cast SQLite UTC/local timestamps to `TIMESTAMPTZ`. | Verify timezone offset of SQLite timestamps. | No | Yes |

#### C. Inventors, Affiliations & Consents (`inventors` &rarr; `public.portal_users` + `public.inventor_consents`)
| Legacy Source (`inventors`) | Current Target | Transformation / Normalization | Data-Quality Risks | Manual Verification? | Auto-Migratable? |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id`, `disclosure_id` | `inventor_consents.id`, `disclosure_id` | Map via `id_map`. | None | No | Yes |
| `type`, `email` | `inventor_consents.is_external`, `user_id`, `external_*` | If `type IN ('student','staff')` and matches `portal_users`, set `is_external = FALSE`, `user_id = portal_users.id`. If `type = 'external'`, set `is_external = TRUE`, `user_id = NULL`, populate `external_name`, `external_email`, `external_organization`. | Rows 1–5 have empty `first_name`/`last_name`; some internal inventors may not have a `users` row yet. | **Yes** (rows 1–5 names & missing internal accounts) | Partial |
| `first_name`, `middle_name`, `last_name` | `portal_users.full_name` / `inventor_consents.external_name` | Concatenate non-empty parts. | Rows 1–5 have `""` for first/last name. | **Yes** | Partial |
| `mis_id`, `enrollment_number`, `designation`, `department`, `institutional_address`, `mobile`, `address` | *[PROPOSED]* `portal_users` / `inventor_consents` affiliation columns | Store in proposed affiliation columns. | Columns do **not** exist in current `002_foundational_tables.sql`. | No | After schema extension |
| *(None in legacy)* | `inventor_consents.share_basis_points` | **Cannot fabricate equal shares.** | Current DB enforces `NOT NULL` and `share_basis_points > 0` (`chk_inventor_consents_share`). | **Yes** (legal/inventor allocation required) | **No** (blocked until schema/data resolved) |
| `signature_path` | `inventor_consents.status` & `signature_evidence_id` | Set `status = 'PENDING'`. **Do not auto-verify.** | Physical signature files are missing on disk. | **Yes** (`Administrator` verification) | No |

#### D. Reviewer Evaluations (`ip_disclosures` / `reviews` &rarr; *[PROPOSED]* `public.reviewer_evaluations`)
- Legacy `reviews` has **0 rows**. Any `review_comments`, `rating` (1–5), and `reviewed_at` stored on `ip_disclosures` must be inspected and, if present, mapped to *[PROPOSED]* `public.reviewer_evaluations` (`detailed_remarks`, rubric/rating, `created_at`). Current `disclosures` only holds `assigned_reviewer_id` and `review_status`.

#### E. Patent Applications & Stage History (`ip_disclosures` / `patents` &rarr; `public.patent_applications` + `public.patent_stage_history`)
- Legacy `patents` has **0 rows**. Only the **2 `PUBLISHED`** and **3 `GRANTED`** rows in `ip_disclosures` represent active/completed patent prosecution, and **only after validating prosecution evidence** (IPO application number, CBR, filing date, gazette/grant proof) should rows be synthesized in `public.patent_applications` + `public.patent_stage_history` (with `current_history_id` satisfying `fk_patent_current_history`).

#### F. Notifications (`notifications` &rarr; *[PROPOSED]* `public.user_notifications`)
- Legacy `notifications` has **11 rows** (`recipient_email`, `type`, `subject`, `body`, `project_id`, `read`, `sender_name`, `created_at`). Current DB has **no** notifications table; migratable once *[PROPOSED]* `public.user_notifications` is created (resolving `recipient_email` to `user_id`).

#### G. Audit Events (`audit_logs` &rarr; *[PROPOSED]* `public.security_audit_logs` / Archive)
- Legacy `audit_logs` has **88 rows** (`user_id`, `action`, `ip_address`, `details`, `created_at`).
- **Do not** insert legacy login telemetry into `public.outbox_messages` as if they were live domain events. Archive or migrate into a dedicated `public.security_audit_logs` table readable by `Administrator` via `list_security_audit_events_v1`.

#### H. Attachment Metadata (`ip_disclosures.supporting_documents` JSON &rarr; `public.attachments`)
- Legacy `documents` has **0 rows**. File references exist in `ip_disclosures.supporting_documents`, `prototype_video_path`, `mou_proof_path`, `inventors.signature_path`, `inventors.ext_mou_proof_path`.
- Current `public.attachments` requires `file_size_bytes > 0` (`chk_attachments_file_size`), `sha256_hash VARCHAR(64) NOT NULL`, and `scan_status IN ('PENDING_SCAN', 'CLEAN', 'INFECTED', 'SCAN_FAILED')` (`chk_attachments_scan_status`).
- Because physical binaries are missing (0 bytes / absent on disk), metadata **cannot** be inserted into `public.attachments` with fake `CLEAN` status or fake SHA-256 hashes without either extending `chk_attachments_scan_status` / `chk_attachments_file_size` for `MISSING_BINARY` or storing legacy unrecoverable references in a reconciliation table.

---

## 6. Patent Lifecycle Reconciliation

### 6.1 Verification of Legacy State Machine Count
**[VERIFIED FACT — LEGACY REPORT]** `LEGACY_IPR_SOURCE_ANALYSIS.md` §1 and §5.1 describe `IpDisclosure::STATUSES` as a "10-state machine", yet the actual PHP constant listed in §5.1 contains **11 distinct states**:
`PENDING REVIEW`, `UNDER REVIEW`, `REQUIRED REVISION`, `VERIFIED`, `DRAFT`, `FILING`, `PUBLICATION`, `FER`, `HEARING`, `GRANT`, `REJECTED`.

### 6.2 Four-Way Lifecycle Comparison & Canonical Proposal

| Phase | Legacy `ip_disclosures.status` (11 states) | Current DB `patent_stage_allowed_transitions` (`002` & `003`) | Current Shared (`stages.constants.ts`) | Current Legal UI (`legal/patents/[id]/page.tsx`) | Canonical Proposal (`[RECOMMENDATION]`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Disclosure** | `PENDING REVIEW`, `UNDER REVIEW`, `REQUIRED REVISION`, `VERIFIED` | *(Handled on `disclosures.status` & `review_status` & `legal_clearance_status`)* | `DISCLOSURE_WORKFLOW_STATUSES` (unused) | *(Handled on `/legal/reviewed`)* | Keep cleanly separated on `public.disclosures` (`DRAFT` &rarr; `SUBMITTED` &rarr; `APPROVED`/`REJECTED` + `REVISION_REQUIRED` if added). |
| **Docket Prep** | `DRAFT` | `FILING_PREPARATION` | `DRAFTING` | `FILING_PREPARATION` | **`FILING_PREPARATION`** |
| **Filed** | `FILING` | `FORMALITIES_CHECK` | `FILED` | `FORMALITIES_CHECK` | **`FORMALITIES_CHECK`** |
| **Published** | `PUBLICATION` | `PUBLICATION_PENDING` | *(missing)* | `PUBLISHED` | **`PUBLICATION_PENDING`** (or align DB + UI to `PUBLISHED` via migration) |
| **Exam** | *(implicit)* | `EXAMINATION_REQUESTED` | `EXAMINATION` | `EXAMINATION_REQUESTED` | **`EXAMINATION_REQUESTED`** |
| **FER** | `FER` | `FIRST_EXAMINATION_REPORT` | *(missing)* | `FER_ISSUED` | **`FIRST_EXAMINATION_REPORT`** |
| **Response** | *(implicit)* | `RESPONSE_SUBMITTED` | *(missing)* | `RESPONSE_SUBMITTED` | **`RESPONSE_SUBMITTED`** |
| **Hearing** | `HEARING` | `HEARING_SCHEDULED` | `HEARING` | `HEARING_SCHEDULED` | **`HEARING_SCHEDULED`** |
| **Terminal** | `GRANT`, `REJECTED` | `GRANTED`, `REJECTED`, `ABANDONED` | `GRANTED`, `REJECTED`, `ABANDONED` | `GRANTED`, `REJECTED`, `ABANDONED` | **`GRANTED`**, **`REJECTED`**, **`ABANDONED`** |

- **Disclosure vs. Patent Applications:** Preserve the new project's 1-to-many separation (`public.disclosures` &rarr; `public.patent_applications`), allowing Provisional, Complete, PCT, and Divisional filings per disclosure.

---

## 7. Authentication and Account Activation Strategy

1. **Rejection of Legacy Placeholder Hash Proposal:**
   - Reject `'$argon2id$v=19$m=65536,t=3,p=4$LEGACY_MIGRATED_PLACEHOLDER$'` (`LEGACY_DATA_MIGRATION_FEASIBILITY.md` §3.2). Even if syntactically matching `LIKE '$argon2id$%'`, storing fabricated or shared placeholder hashes in `auth_internal.user_credentials` violates security hygiene.
2. **Recommended Activation Workflow (`[RECOMMENDATION]`):**
   - Migrate the 8 legacy accounts into `public.portal_users` with `status = 'ACTIVE'` (or extend `chk_portal_users_status` to include `'PENDING_ACTIVATION'`), **without** inserting any row into `auth_internal.user_credentials`.
   - When a migrated user attempts to log in (`get_login_credentials_v1`), the absence of a `user_credentials` row (or `PENDING_ACTIVATION` status) triggers a generic prompt to activate their account via email.
   - Add `auth_internal.password_reset_tokens` (`token_hash`, `expires_at`, `consumed_at`) and `/api/v1/auth/activate` / `/api/v1/auth/reset-password` endpoints using `EmailService` (`iprcell@paruluniversity.ac.in`).
   - Only after the user clicks the single-use activation link and submits a new password does `AuthService.hashPassword()` compute a real Argon2id hash (`memoryCost: 65536, timeCost: 3, parallelism: 4`) and insert the `auth_internal.user_credentials` row.
   - Do **not** migrate legacy Sanctum `personal_access_tokens` (76 rows) or Laravel `sessions` (4 rows).

---

## 8. Attachment and Missing-File Treatment

- **[VERIFIED FACT]:** Legacy `backend/storage/app` contains **0 uploaded files**. Database entries reference sample public URLs or missing local paths.
- **[RECOMMENDATION]:**
  - Do **not** fabricate binaries, SHA-256 hashes, or `CLEAN` scan results.
  - Extend `public.attachments` (via future migration) with `document_category` (`SPECIFICATION`, `CONSENT_EVIDENCE`, `MOU`, `PROTOTYPE`, `PATENT_FILING`, `HEARING_NOTICE`, `OTHER`) and either a `storage_status` / `MISSING_BINARY` state (adjusting `chk_attachments_file_size` and `chk_attachments_scan_status`) or a dedicated `legacy_unrecovered_attachments` reconciliation table.
  - Implement `public.authorize_attachment_download_v1` + `GET /api/v1/attachments/:id/download` so all new `CLEAN` uploads can be securely previewed and downloaded by authorized roles without exposing storage paths or tokens in URLs.

---

## 9. Inventor and Consent Treatment

- **No `public.inventors` Table:** Preserve `public.inventor_consents` as the authoritative inventor + consent entity; do not assume or create a duplicate `public.inventors` table unless normalized separately from consents.
- **No Fabricated Ownership Shares:** Never generate equal shares for the 16 legacy inventors. Either relax `chk_inventor_consents_share` / `NOT NULL` for `DRAFT`/migrated records (requiring `> 0` and sum `= 10000` strictly at submission/docketing) or hold unallocated legacy inventors in staging until verified.
- **Admin-Only Consent Verification:** Uploaded signature/consent files must never auto-mark `status = 'VERIFIED'`. Keep all migrated consents in `'PENDING'` until an `Administrator` invokes `verify_inventor_consent_v1`.
- **External Inventors:** Keep `is_external = TRUE` and `user_id = NULL` — external collaborators must never require `portal_users` accounts.

---

## 10. Data Migration Risks

| Risk | Severity | Impact | Mitigation |
| :--- | :---: | :--- | :--- |
| **Fabricated / Equal Ownership Shares** | **CRITICAL** | Legal invalidity under Patents Act, 1970 (§64). | Require explicit allocation (`NULL`/unallocated until signed agreement verified). |
| **Placeholder Password Hashes** | **HIGH** | Credential-stuffing / predictable hash anti-pattern. | Zero placeholder hashes; require verified email activation to create Argon2id credential. |
| **Missing Physical Attachment Binaries** | **HIGH** | Missing statutory specifications, MOUs, and signatures. | Flag as missing/unrecovered; block patent docketing until re-uploaded & scanned `CLEAN`. |
| **Blank Names in `inventors` Rows 1–5** | **MEDIUM** | Invalid Form 1 & consent records. | Mandatory manual data cleansing in staging before cutover. |
| **Synthesizing Patents Without Prosecution Proof** | **MEDIUM** | Phantom patent dockets without IPO numbers/dates. | Validate IPO application numbers, filing dates, and gazette evidence for the 5 `PUBLISHED`/`GRANTED` disclosures before creating `patent_applications` rows. |
| **Unrecoverable `localStorage` Stage Chats** | **LOW** | Loss of informal stage discussion history. | Inform IPR Cell that browser-local chats cannot be extracted server-side. |

---

## 11. Prioritized Implementation Roadmap

- **P0 — Data Integrity & Critical Security:**
  1. Apply Migration `011` (`cancel_consent_invitation_v1`, `abandon_attachment_v1`, `submit_initial_disclosure_v4`) after approval.
  2. Reconcile the 3-way patent stage vocabulary (`002` DB vs `stages.constants.ts` vs Legal UI).
  3. Implement `auth_internal.password_reset_tokens` + account activation / password reset endpoints (no placeholder hashes).
  4. Implement `public.authorize_attachment_download_v1` + `GET /api/v1/attachments/:id/download`.
- **P1 — Core Workflow Gaps:**
  1. Reviewer scoring & evaluations (`public.reviewer_evaluations`, `record_reviewer_evaluation_v1`, `/evaluate` endpoint).
  2. Clarification & stage-wise messaging (`public.disclosure_clarifications`, `public.patent_stage_messages`).
  3. Wire `assign_patent_legal_officer_v1` HTTP route + add `public.list_patent_applications_v1`.
  4. Extend `portal_users` (academic affiliations) and `attachments` (`document_category`).
  5. Capture Form 1 statutory particulars (`patent_applications.form1_data`) & PDF export.
- **P2 — Institutional & Administrative Features:**
  1. Administrative audit log reader (`public.list_security_audit_events_v1` over `outbox_messages` + `security_audit_logs`).
  2. Institutional user & role management (`public.list_portal_users_v1`, admin provisioning).
  3. Persistent notifications & read receipts (`public.user_notifications`, `list_user_notifications_v1`, `mark_notification_read_v1`).
  4. SLA reminders & escalation worker (6-working-day / 12-working-day via `outbox_tasks` + `ipr_worker` + `EmailService`).
  5. Hearing scheduling (`public.patent_hearings`).
- **P3 — Reporting, Leaderboard & Usability:**
  1. Patent-level portfolio reporting & CSV export (extending Step 5 disclosure reports).
  2. Authoritative server-side Innovation Leaderboard gateway (`OP_VIEW_DISCLOSURE`).
  3. Multi-application per disclosure UI (Provisional, Complete, PCT, Divisional).
- **P4 — Historical Migration & Reconciliation:**
  1. Manual data cleansing of the 19 legacy disclosures, 16 inventors (rows 1–5 blank names), and 5 `PUBLISHED`/`GRANTED` prosecution proofs.
  2. Execute staged PostgreSQL migration (`migration_staging` ID map), trigger email activations, and reconcile missing attachments.

---

## 12. Unresolved Questions Requiring Institutional Decisions

1. **Canonical Patent Stage Names:** Should Legal UI and `@ipr/shared` adopt `PUBLICATION_PENDING` & `FIRST_EXAMINATION_REPORT` (DB), or should DB be migrated to `PUBLISHED` & `FER_ISSUED`?
2. **Ownership Share Handling for Drafts / Legacy Records:** Should `inventor_consents.share_basis_points` be made nullable for `PENDING`/legacy rows (while remaining `NOT NULL` + sum `= 10000` at submission), or should legacy inventors without shares remain in `disclosures.pidcs_data` until allocated?
3. **Form 1 Timing:** Are Form 1 particulars (nationality, residential address, biological material, priority) collected at disclosure submission or during Legal Officer `FILING_PREPARATION`?
4. **Faculty Consent Verification:** Should `Faculty` ever verify student consents, or is `Administrator`-only verification (`verify_inventor_consent_v1`) permanent (requiring removal/repurposing of `/faculty/consent` verify action)?
5. **SLA Escalation Recipients:** Are the 6-day / 12-day reminder recipients (`maulesh.parikh23175@paruluniversity.ac.in`, `manish.vyas40410@paruluniversity.ac.in`) still the designated institutional officers, or should recipients be resolved dynamically by `Reviewer` / `Administrator` role?
6. **Legacy Email Domain Exception:** Confirm that legacy student accounts with personal emails (if any among the 4 students) are permitted in `portal_users` (`chk_pending_student_email_domain` only restricts `pending_registrations`).

---

## 13. Proposed Schema Additions and Database Gateways (PROPOSALS ONLY — NOT EXISTING OBJECTS)

> **All items below are [PROPOSAL — NOT YET IMPLEMENTED] and require formal migration approval:**

- **Proposed Table Column Extensions:**
  - `public.portal_users`: `institute_name`, `department_name`, `institutional_id`, `designation` (and optional `'PENDING_ACTIVATION'` in `chk_portal_users_status` if desired).
  - `public.disclosures`: `review_assigned_at`, `review_due_at`, `reminder_6_days_sent`, `reminder_12_days_sent`.
  - `public.attachments`: `document_category`, `storage_status` (if tracking `MISSING_BINARY`).
  - `public.patent_applications`: `application_type`, `parent_application_id`, `jurisdiction`, `cbr_number`, `form1_data JSONB`.
- **Proposed New Tables:**
  - `auth_internal.password_reset_tokens`
  - `public.reviewer_evaluations`
  - `public.disclosure_clarifications`
  - `public.patent_stage_messages`
  - `public.patent_hearings`
  - `public.user_notifications`
  - `public.security_audit_logs` (for login/auth telemetry & historical `audit_logs`, distinct from domain `outbox_messages`)
- **Proposed `SECURITY DEFINER` Gateways (`ipr_definer`):**
  - Migration `011` (pending): `cancel_consent_invitation_v1`, `abandon_attachment_v1`, `submit_initial_disclosure_v4`
  - Auth: `auth_internal.create_password_reset_token_v1`, `auth_internal.consume_password_reset_token_v1`
  - Review/Clarifications: `record_reviewer_evaluation_v1`, `get_disclosure_evaluations_v1`, `create_clarification_query_v1`, `respond_clarification_query_v1`, `list_disclosure_clarifications_v1`
  - Legal/Patents: `list_patent_applications_v1`, `create_patent_stage_message_v1`, `list_patent_stage_messages_v1`, `schedule_patent_hearing_v1`
  - Files/Notifications/Admin: `authorize_attachment_download_v1`, `list_user_notifications_v1`, `mark_notification_read_v1`, `list_portal_users_v1`, `list_security_audit_events_v1`, `get_innovation_leaderboard_v1`

---

## 14. Evidence References

- **New Project Documents & Reports:**
  - `PHASE_3_CURRENT_PROJECT_RECONCILIATION.md`
  - `packages/backend/migrations/001_roles_schemas.sql` through `011_consent_and_attachment_remediation.sql`
  - `packages/shared/src/constants/stages.constants.ts`
  - `packages/shared/src/contracts/operation-scopes.constants.ts`
  - `packages/shared/src/contracts/provisional-pidcs.schema.ts`
  - `packages/backend/src/services/auth.service.ts`
  - `packages/backend/src/routes/auth.routes.ts`
  - `packages/backend/src/app.ts`
  - `packages/frontend/src/server/bff-client/bff-forwarder.ts`
  - `packages/frontend/src/app/legal/patents/[id]/page.tsx`
- **Supplied Legacy Analysis Reports:**
  - `LEGACY_IPR_SOURCE_ANALYSIS.md`
  - `LEGACY_DATABASE_INVENTORY.md`
  - `LEGACY_FEATURE_AND_WORKFLOW_CATALOGUE.md`
  - `LEGACY_DATA_MIGRATION_FEASIBILITY.md`
