# Migration 011 — Independent Formal Review

**Target File:** `packages/backend/migrations/011_consent_and_attachment_remediation.sql` *(548 lines; note prompt reference `011_consent_attachment_remediation.sql`)*  
**Project:** Parul University IPR Portal (`D:\GitHub\IPR-Parul University`)  
**Database Baseline:** `ipr_local_dev` (PostgreSQL port `5433`, migrations `001`–`010` applied; `011` **NOT** applied)  
**Date:** November 28, 2026  
**Review Mode:** Strictly Read-Only (No SQL executed, no files modified, no migrations applied)

---

## 1. Executive Verdict

**VERDICT: `CONDITIONALLY APPROVABLE`**

`packages/backend/migrations/011_consent_and_attachment_remediation.sql` is technically sound in its `SECURITY DEFINER` architecture, `ipr_definer` ownership, `search_path` hardening, least-privilege `ipr_app` grants, HMAC/nonce verification, and caller signature compatibility. However, **unconditional sign-off is withheld** pending three conditions:
1. **Single-Transaction Execution Guarantee:** The SQL file lacks an explicit `BEGIN; ... COMMIT;` wrapper (`011:1–548`). It must either be wrapped in `BEGIN; ... COMMIT;` or executed strictly with `psql -v ON_ERROR_STOP=1 --single-transaction` (`-1`) so partial DDL failure cannot leave constraints dropped or columns half-applied.
2. **Isolated Disposable PostgreSQL Verification:** Existing tests (`consent-and-attachment-remediation.spec.ts`, `migrations.spec.ts`) are mocked/static only. Execution against a disposable PostgreSQL instance (`001`–`010` followed by `011`) must pass before applying to `ipr_local_dev`.
3. **Optional Pre-Sign-Off Hardening (`cancel_consent_invitation_v1`):** Add an explicit `d.status = 'DRAFT'` check (`011:74–105`) to match `abandon_attachment_v1` (`011:302–304`), or formally accept the risk that a `PENDING` consent on a non-`DRAFT` disclosure could be cancelled.

---

## 2. Scope and Files Inspected

- `packages/backend/migrations/011_consent_and_attachment_remediation.sql` (lines `1–548`)
- `packages/backend/migrations/002_foundational_tables.sql` (lines `49–99`)
- `packages/backend/migrations/003_constraints_indexes.sql` (lines `28–70`)
- `packages/backend/migrations/005_institutional_gateways.sql` (`submit_initial_disclosure_v3` lines `11–185`; `verify_inventor_consent_v1` lines `557–650`; `revoke_inventor_consent_v1` lines `654–710`; `record_antivirus_scan_result_v5` lines `1146–1231`)
- `packages/backend/migrations/006_grants_privileges.sql` (lines `62–109`)
- `packages/backend/src/controllers/attachment-upload.controller.ts` (lines `80–170`, `235–275`, `320–405`)
- `packages/backend/src/controllers/disclosure.controller.ts` (lines `720–785`)
- `packages/backend/src/services/scanner.service.ts` (lines `1–64`)
- `packages/backend/tests/consent-and-attachment-remediation.spec.ts` & `packages/backend/tests/migrations.spec.ts`

---

## 3. Migration Structure and Dependency Analysis

### 3.1 Objects Created or Altered
1. **`public.inventor_consents` (`011:28–33`):** Drops `chk_inventor_consents_status` (from `003:30`) and recreates it adding `'CANCELLED'`.
2. **`public.attachments` (`011:38–43`):** Drops `chk_attachments_scan_status` (from `003:58`) and recreates it adding `'ABANDONED'`.
3. **`public.attachment_scan_tokens` (`011:48–53`):** Adds `claimed_at TIMESTAMPTZ NULL`, `claimed_by_actor UUID NULL`, and index `idx_attachment_scan_tokens_claim`.
4. **`public.cancel_consent_invitation_v1(JSONB, UUID)` (`011:58–134`):** New `SECURITY DEFINER` function.
5. **`public.get_attachment_upload_context_v1(JSONB, UUID)` (`011:139–249`):** New `SECURITY DEFINER` function.
6. **`public.abandon_attachment_v1(JSONB, UUID)` (`011:254–365`):** New `SECURITY DEFINER` function.
7. **`public.submit_initial_disclosure_v3(JSONB, UUID)` (`011:370–548`):** In-place `CREATE OR REPLACE FUNCTION` updating `005:11–185`.

### 3.2 Compatibility, Idempotency & Transaction Behavior
- **Dependency Satisfaction (Verified):** All referenced tables (`inventor_consents`, `disclosures`, `attachments`, `attachment_scan_tokens`, `tracking_number_counters`, `outbox_messages`, `portal_users`), roles (`ipr_definer`, `ipr_app`), and `auth_internal` helpers (`verify_and_consume_request_assertion_v1`, `verify_actor_any_role_context`) exist in migrations `001`–`010`.
- **Idempotency:** `DROP CONSTRAINT IF EXISTS` + `ADD CONSTRAINT` (`011:28–43`), `ADD COLUMN IF NOT EXISTS` (`011:48–50`), `CREATE INDEX IF NOT EXISTS` (`011:52`), and `CREATE OR REPLACE FUNCTION` make the DDL/function statements safe on re-run **if** wrapped in a transaction, though `REVOKE`/`GRANT` and `ADD CONSTRAINT` on a non-clean state should still be treated as a **one-time versioned migration**.
- **Transaction Risk (Confirmed Defect — High):** There is no `BEGIN;` / `COMMIT;` in `011`. In PostgreSQL, `ALTER TABLE ... DROP/ADD CONSTRAINT` and `CREATE OR REPLACE FUNCTION` are transactional, **but** only if the migration runner executes the entire file inside one transaction. If split statement-by-statement without `ON_ERROR_STOP` or transaction wrapping, a failure between line `28` (`DROP CONSTRAINT`) and line `31` (`ADD CONSTRAINT`) would leave `inventor_consents.status` unconstrained.
- **Recovery Strategy:** If executed in a single transaction (`--single-transaction`), any failure rolls back completely with zero partial state. No data is deleted, so rollback is clean.

---

## 4. Function-by-Function Findings

### 4.1 `public.cancel_consent_invitation_v1(p_assertion JSONB, p_consent_id UUID) RETURNS VOID` (`011:58–134`)
- **Authorization & Ownership:** Consumes `OP_CANCEL_CONSENT_INVITATION` assertion (`011:71`), checks `['Student', 'Faculty']` (`011:72`), locks `ic` (`FOR UPDATE OF ic`, `011:79`), verifies `v_consent.primary_inventor_id = v_actor_id` (`011:86`).
- **State Validation:** Only `'PENDING'` may transition to `'CANCELLED'` (`011:92–99`). `'VERIFIED'` raises `check_violation`. Repeated calls deterministically fail with `INVALID_STATE: Only PENDING consent invitations may be cancelled (current: CANCELLED)`.
- **Confirmed Risk (Medium):** `011:74–79` joins `public.disclosures d`, **but does not check `d.status = 'DRAFT'`**. By contrast, `abandon_attachment_v1` (`011:302–304`) explicitly enforces `DRAFT`.

### 4.2 `public.get_attachment_upload_context_v1(p_assertion JSONB, p_attachment_id UUID) RETURNS TABLE (...)` (`011:139–249`)
- **Authorization & Ownership:** Consumes `OP_UPLOAD_ATTACHMENT` (`011:162`), checks `['Student', 'Faculty']` (`011:163`), locks `attachments` (`FOR UPDATE OF a`, `011:181`), enforces `primary_inventor_id = v_actor_id` (`011:188`), `disclosure_status = 'DRAFT'` (`011:194`), `scan_status = 'PENDING_SCAN'` (`011:199`).
- **Token Claiming:** Locks latest active, unclaimed (`claimed_at IS NULL`), unexpired token (`FOR UPDATE OF ast`, `011:205–213`), sets `claimed_at = clock_timestamp()` and `claimed_by_actor = v_actor_id` (`011:230–233`). Prevents concurrent upload double-claim and replay.

### 4.3 `public.abandon_attachment_v1(p_assertion JSONB, p_attachment_id UUID) RETURNS VOID` (`011:254–365`)
- **Authorization & Ownership:** Consumes `OP_ABANDON_ATTACHMENT` (`011:267`), checks `['Student', 'Faculty']` (`011:268`), uses `FOR UPDATE OF a NOWAIT` (`011:285`) catching `55P03` (`LOCK_CONFLICT`, `011:286–289`). Enforces `primary_inventor_id = v_actor_id` (`011:296`) and `disclosure_status = 'DRAFT'` (`011:302`).
- **State & Evidence Guards:** Blocks if linked in `inventor_consents.signature_evidence_id` (`011:307–312`), blocks `'CLEAN'` (`011:315–318`), blocks `'ABANDONED'` (`011:321–323`), permits only `('PENDING_SCAN', 'INFECTED', 'SCAN_FAILED')` (`011:326–328`). Transitions to `'ABANDONED'`, expires `ACTIVE` tokens (`011:337–340`), and emits `ATTACHMENT_ABANDONED` to `outbox_messages` (`011:343–359`).

### 4.4 Updated `public.submit_initial_disclosure_v3(p_assertion JSONB, p_disclosure_id UUID) RETURNS TEXT` (`011:370–548`)
- **Regression Comparison vs. `005:11–185`:**
  - Lines `395–439` (`OP_SUBMIT_DISCLOSURE`, `['Student', 'Faculty']`, `FOR UPDATE` on `disclosures`, `DRAFT` check, `primary_inventor_id = v_actor_id`, `SUM(share_basis_points) = 10000` over `status IN ('PENDING', 'VERIFIED')`, `unverified_count = 0`) are **100% identical** to `005:36–80`. `CANCELLED` consents are cleanly excluded from the 10,000 bps sum.
  - Lines `443–466` add `AND a.scan_status != 'ABANDONED'` (and `AND scan_status != 'ABANDONED'`) so abandoned attachments neither satisfy the `>= 1` specification requirement nor block submission, while all non-abandoned attachments (specification + consent evidence) must still be `'CLEAN'`.
  - Lines `468–543` (UTC `YYYYMM` counter, unbiased `gen_random_bytes` rejection sampling, `IPR-YYYYMMNNN-XXX`, `SUBMITTED` update, `DISCLOSURE_SUBMITTED` outbox event) are **100% identical** to `005:106–180`.
- **Minor Observation (Low):** `v_unclean_attachments` (`011:384, 445`) is assigned and unused (inherited from `005:25, 86`).

---

## 5. Security and Privilege Findings

- **VERIFIED:** All 4 functions use `SECURITY DEFINER`, `SET search_path = pg_catalog, auth_internal, public, pg_temp`, `OWNER TO ipr_definer`, `REVOKE ALL ... FROM PUBLIC`, and `GRANT EXECUTE ... TO ipr_app`.
- **VERIFIED:** Zero direct table DML privileges are granted to `ipr_app`. Zero dynamic SQL (`EXECUTE`) is used.
- **VERIFIED:** All `ipr_app`-callable functions begin by consuming a single-use HMAC-signed BFF assertion via `auth_internal.verify_and_consume_request_assertion_v1`.
- **VERIFIED (`out_storage_path`):** `get_attachment_upload_context_v1` returns `out_storage_path` to `attachment-upload.controller.ts:107, 130` for internal `scannerService.scanAndRecord(...)` use only; it is **not** returned in HTTP responses.

---

## 6. Consent Cancellation Findings

- Only `PENDING` invitations can be cancelled by the `primary_inventor_id`.
- `VERIFIED`, `REVOKED`, `EXPIRED`, `SUPERSEDED`, and already-`CANCELLED` rows are rejected deterministically (`011:92–99`).
- Record is preserved (`status = 'CANCELLED'`), `share_basis_points` and `signature_evidence_id` are untouched, and full snapshot is written to `outbox_messages` (`011:108–128`).
- **Concurrency:** Both `cancel_consent_invitation_v1` (`011:79`) and `verify_inventor_consent_v1` (`005:581`) lock the `inventor_consents` row `FOR UPDATE`, preventing concurrent cancel + verify races. Whichever commits first transitions out of `PENDING`, and the second fails with `INVALID_STATE`.

---

## 7. Attachment Upload & Abandonment Findings

- Upload context is issued only to `primary_inventor_id` on `DRAFT` disclosures with `PENDING_SCAN` attachments and an unclaimed, unexpired `ACTIVE` scan token.
- `record_antivirus_scan_result_v5` (`005:1173–1205`) locks `attachments FOR UPDATE`, checks `scan_status = 'PENDING_SCAN'`, verifies `sha256_hash` and `storage_path`, and atomically consumes the `ACTIVE` unexpired token (`ipr_scanner` role only).
- **Concurrency Note (Medium):** Because `get_attachment_upload_context_v1` commits before Node.js runs `putQuarantineObject` + `AntivirusScannerService.scanAndRecord`, there is a brief window between DB calls where `attachments` is unlocked. If `abandon_attachment_v1` runs in that window, it sets `scan_status = 'ABANDONED'` and expires `ACTIVE` tokens; `record_antivirus_scan_result_v5` (`005:1183`) will then safely reject the late scan with `INVALID_STATE` (security preserved, though `SCAN_IN_PROGRESS` `NOWAIT` only triggers during an active DB transaction).

---

## 8. Backend / BFF Compatibility Findings

- **VERIFIED Signatures & Return Shapes:**
  - `disclosure.controller.ts:744` calls `SELECT public.cancel_consent_invitation_v1($1::jsonb, $2::uuid)` — matches `011:58–62`.
  - `attachment-upload.controller.ts:100–111` selects `out_attachment_id, out_disclosure_id, out_file_name, out_file_size_bytes, out_mime_type, out_sha256_hash, out_storage_path, out_token_id FROM public.get_attachment_upload_context_v1($1::jsonb, $2::uuid)` — matches `011:139–152` column-for-column (`out_file_size_bytes` `BIGINT` handled as `string` on line `94, 127`).
  - `attachment-upload.controller.ts:354` calls `SELECT public.abandon_attachment_v1($1::jsonb, $2::uuid)` — matches `011:254–258`. Error handling (`403`, `409 55P03`, `422 CLEAN`, `409 already abandoned`) matches `011` exceptions.
- **Confirmed Runtime Defect Before `011` Is Applied (High):** Because `attachment-upload.controller.ts` and `disclosure.controller.ts` already invoke `011` functions, all attachment uploads, attachment abandonments, and consent invitation cancellations **currently fail with HTTP 500 (`42883 function does not exist`)** against `ipr_local_dev` (`001`–`010`).

---

## 9. Test Coverage and Limitations

- **Static Inspection (`migrations.spec.ts:385–425`):** Verifies presence of function names, `OWNER TO ipr_definer`, `REVOKE ALL FROM PUBLIC`, and `GRANT EXECUTE TO ipr_app` via string matching.
- **Mocked Unit/Controller Tests (`consent-and-attachment-remediation.spec.ts`, 21 tests):** Uses mocked `dbPool` and `InMemoryNonceStore` / `InMemoryQuarantineStorage`. Covers unauthorized actors, wrong ownership, verified consent protection, clean attachment protection, simulated lock conflict, token reuse, and submission exclusion.
- **Missing Real-DB Coverage (Limitation):** **Zero tests execute `011_consent_and_attachment_remediation.sql` against a real PostgreSQL engine.** Mocked tests do **not** prove PL/pgSQL syntax, `ALTER TABLE` constraint compatibility on existing rows, `FOR UPDATE OF` alias resolution, or `ERRCODE = '55P03'` / `'check_violation'` propagation.

---

## 10. Classified Findings Summary

| ID | Severity | Finding | Location |
| :--- | :---: | :--- | :--- |
| **F-01** | **High** | Backend controllers already call `011` functions (`get_attachment_upload_context_v1`, `abandon_attachment_v1`, `cancel_consent_invitation_v1`) that do not exist in `ipr_local_dev` (`001`–`010`), causing HTTP 500 until `011` is applied. | `attachment-upload.controller.ts:109, 354`; `disclosure.controller.ts:744` |
| **F-02** | **High** | Migration `011` omits an explicit `BEGIN; ... COMMIT;` wrapper; statement-by-statement execution without `--single-transaction` could leave `chk_inventor_consents_status` or `chk_attachments_scan_status` dropped on mid-script failure. | `011_consent_and_attachment_remediation.sql:1–548` |
| **F-03** | **Medium** | `cancel_consent_invitation_v1` does not verify `d.status = 'DRAFT'` (unlike `abandon_attachment_v1`). | `011_consent_and_attachment_remediation.sql:74–105` |
| **F-04** | **Medium** | `get_attachment_upload_context_v1` releases its row lock before Node.js file isolation/scanning, so `abandon_attachment_v1` can mark an in-flight JS upload `ABANDONED` (safely rejected later by `record_antivirus_scan_result_v5`, but without `55P03` lock error). | `011:139–245`; `attachment-upload.controller.ts:109–271` |
| **F-05** | **Medium** | No automated real-PostgreSQL execution test exists in the repository for `011`; all existing tests mock `dbPool`. | `consent-and-attachment-remediation.spec.ts` |
| **F-06** | **Low** | Unused `v_unclean_attachments` variable in `submit_initial_disclosure_v3` (inherited from `005`). | `011:384, 445` |
| **F-07** | **Low** | Filename in repo is `011_consent_and_attachment_remediation.sql` (prompt wrote `011_consent_attachment_remediation.sql`). | `packages/backend/migrations/` |

---

## 11. Exact Remediation Recommendations (Not Implemented)

1. **Before Applying `011`:** Wrap execution in `BEGIN; ... COMMIT;` (or enforce `psql -v ON_ERROR_STOP=1 --single-transaction -f ...`).
2. **Optional Hardening in `cancel_consent_invitation_v1` (`011:74–105`):** Add `IF v_consent.disclosure_status != 'DRAFT' THEN RAISE EXCEPTION 'INVALID_STATE: ...'; END IF;` (selecting `d.status AS disclosure_status` on line `74`).
3. **Real-DB Test Coverage:** Run the isolated disposable PostgreSQL validation plan (§12) before signing off `011` for `ipr_local_dev`.

---

## 12. Safe, Isolated Disposable PostgreSQL Validation Plan

> **Not executed in this session** to guarantee zero connection to `ipr_local_dev` or any shared database.

1. Start a fresh, isolated disposable PostgreSQL container on a dedicated port (e.g. `5439`, ephemeral tmpfs/volume, never port `5433`):
   - `docker run --rm --name ipr_m011_verify -e POSTGRES_PASSWORD=verify_only -p 5439:5432 -d postgres:16`
2. Apply migrations `001` through `010` sequentially with `-v ON_ERROR_STOP=1 --single-transaction`.
3. Seed minimal synthetic test fixtures (1 `Student` user, 1 `Administrator`, 1 `DRAFT` disclosure, 1 `PENDING` consent, 1 `VERIFIED` consent, 1 `PENDING_SCAN` attachment + scan token).
4. Apply `011_consent_and_attachment_remediation.sql` with `-v ON_ERROR_STOP=1 --single-transaction`.
5. Execute SQL verification assertions:
   - Confirm `pg_proc` ownership (`ipr_definer`), `prosecdef = true`, `proconfig` (`search_path`), and `has_function_privilege('ipr_app', ..., 'EXECUTE') = true` / `'public'` = `false`.
   - Test `cancel_consent_invitation_v1` on `PENDING` (succeeds, `CANCELLED` + outbox), repeated call (`INVALID_STATE`), `VERIFIED` (`check_violation`), wrong user (`FORBIDDEN`).
   - Test `get_attachment_upload_context_v1` (claims token once, second concurrent/sequential call fails with `INVALID_SCAN_TOKEN`).
   - Test `abandon_attachment_v1` on `PENDING_SCAN` (succeeds, `ABANDONED`, tokens `EXPIRED`, outbox), `CLEAN` (`check_violation`), consent-evidence attachment (`INVALID_STATE`), wrong user (`FORBIDDEN`), concurrent `FOR UPDATE` (`55P03`).
   - Test `submit_initial_disclosure_v3` with `CANCELLED` consent + `ABANDONED` attachment + 1 `CLEAN` specification attachment (succeeds).
6. Destroy the disposable container (`docker stop ipr_m011_verify`).

---

## 13. Read-Only Boundary Confirmation

- Migration `011` was **NOT** applied to `ipr_local_dev` or any other database.
- **Zero** SQL statements were executed against any database.
- **Zero** source files, migrations, `.env` files, dependencies, tests, or Git commits/state were modified (only this review report `MIGRATION_011_FORMAL_REVIEW.md` was created).

---

## 14. Final Approval Checklist for Project Owner

- [ ] Confirm `F-01` runtime urgency (`attachment-upload` & `cancel-consent` require `011`).
- [ ] Decide whether to add `d.status = 'DRAFT'` guard in `cancel_consent_invitation_v1` (`F-03`) before sign-off.
- [ ] Approve single-transaction execution (`--single-transaction` / `BEGIN; ... COMMIT;`) (`F-02`).
- [ ] Execute §12 disposable PostgreSQL validation plan on an isolated instance and record pass output.
- [ ] Grant formal sign-off to apply `011_consent_and_attachment_remediation.sql` to `ipr_local_dev`.
