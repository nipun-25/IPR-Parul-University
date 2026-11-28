# Migration 011 Isolated PostgreSQL Validation Report

**Repository:** `D:\GitHub\IPR-Parul University`  
**Target Migration:** [011_consent_and_attachment_remediation.sql](file:///d:/GitHub/IPR-Parul%20University/packages/backend/migrations/011_consent_and_attachment_remediation.sql)  
**SHA-256 (verified):** `FCE2DA4A7B41C21B94923B061D3E99A15560C0B53E4DE24CAD31FBD152D96140`  
**Date:** November 28, 2026  
**Target Environment Tested:** Disposable Docker PostgreSQL container `ipr_m011_verify` on `localhost:5439`  
**Persistent Database Status:** `ipr_local_dev` (port `5433`) **NOT ACCESSED / NOT MODIFIED — MIGRATION 011 NOT APPLIED**

---

## 1. Test Coverage Summary

| Scope | Status | Notes |
| :--- | :--- | :--- |
| **TC-01 through TC-10A** | **PASS** | Reported passed prior to TC-10B/TC-11 completion on `ipr_m011_verify` (port `5439`). |
| **TC-10B (Concurrency: Cancellation wins)** | **PASS** | `submit_initial_disclosure_v3` succeeded after cancellation commit, returning `IPR-202611002-Q0O`. Verified via `ipr_app` query gateways (`list_disclosures_v1`, `get_disclosure_consents_v1`, `get_disclosure_attachments_v1`):<br>- Disclosure `aaaaaaaa-0010-4000-8000-00000000000b`: `SUBMITTED`, `IPR-202611002-Q0O`.<br>- Consents: `...00b1` (`VERIFIED`, `5000` bps), `...00b2` (`VERIFIED`, `5000` bps), `...00b3` (`CANCELLED`, `1000` bps).<br>- Attachments: `tc10b_spec.pdf`, `tc10b_ev1.pdf`, `tc10b_ev2.pdf` (all `CLEAN`). |
| **TC-11 (Upload token, `55P03` lock conflict, abandonment & submission)** | **PASS** | All checks verified against `ipr_m011_verify` (`5439`) as `ipr_app`:<br>- Upload context claim & `ASSERTION_REPLAY_DETECTED` nonce rejection<br>- `PENDING_SCAN` attachment abandonment & token `EXPIRED`<br>- `CLEAN` attachment abandonment rejected (`INVALID_STATE`)<br>- `PENDING_SCAN` attachment `84d80ce9-b8f8-4281-a9c9-ba2a7c7093a1` lock contention returned SQLSTATE **`55P03`** (`LOCK_CONFLICT`) while `s1` held `FOR UPDATE OF a` via `get_attachment_upload_context_v1`<br>- Post-release abandonment succeeded and `submit_initial_disclosure_v3` returned **`IPR-202611003-1KD`**<br>- Gateway queries (`list_disclosures_v1`, `get_disclosure_consents_v1`, `get_disclosure_attachments_v1`) confirmed `SUBMITTED` (`IPR-202611003-1KD`), `5000 + 5000` bps `VERIFIED` consents, `CLEAN` spec/evidence, and `ABANDONED` attachments. |

---

## 2. SHA-256 Hash Check

- **Current SHA-256 of `packages/backend/migrations/011_consent_and_attachment_remediation.sql`:**  
  `FCE2DA4A7B41C21B94923B061D3E99A15560C0B53E4DE24CAD31FBD152D96140`
- **Recorded Original Hash Lookup:** No previously recorded SHA-256 literal was stored in `MIGRATION_011_*.md` in the repository (only `$hashBefore` / `$hashAfter` script variables exist in [MIGRATION_011_ISOLATED_POSTGRESQL_TEST_PLAN.md](file:///d:/GitHub/IPR-Parul%20University/MIGRATION_011_ISOLATED_POSTGRESQL_TEST_PLAN.md#L237-L255)). `git status -s` shows `M packages/backend/migrations/011_consent_and_attachment_remediation.sql` (working-tree modification relative to `HEAD`). Record the hash above as the baseline prior to any persistent deployment.

---

## 3. Final Migration 011 Review (`011:1–584`)

- **Transaction Wrapper:** Wrapped in `BEGIN;` (`011:25`) ... `COMMIT;` (`011:584`).
- **Schema & Constraints (`011:30–55`):** Expands `chk_inventor_consents_status` (`'CANCELLED'`) and `chk_attachments_scan_status` (`'ABANDONED'`), adds `claimed_at` / `claimed_by_actor` to `public.attachment_scan_tokens`, and creates `idx_attachment_scan_tokens_claim`.
- **Functions & Least-Privilege (`011:60–582`):** All four functions (`cancel_consent_invitation_v1`, `get_attachment_upload_context_v1`, `abandon_attachment_v1`, `submit_initial_disclosure_v3`) are `SECURITY DEFINER`, owned by `ipr_definer`, pinned with `SET search_path = pg_catalog, auth_internal, public, pg_temp`, revoked from `PUBLIC`, and granted `EXECUTE` only to `ipr_app`.
- **Lock Ordering:** `cancel_consent_invitation_v1` locks `disclosures` (`FOR UPDATE`) before `inventor_consents` (`FOR UPDATE`), matching `submit_initial_disclosure_v3` and preventing AB-BA deadlocks; `abandon_attachment_v1` uses `FOR UPDATE OF a NOWAIT` (`55P03` on lock contention).

---

## 4. Persistent Deployment Gate

- **Status:** **AWAITING EXPLICIT APPROVAL**
- Migration 011 has **not** been applied to `ipr_local_dev` (port `5433`) or any persistent database.
