# Final Migration 011 Security Verification

**Repository:** `D:\GitHub\IPR-Parul University`  
**Target Migration:** `packages/backend/migrations/011_consent_and_attachment_remediation.sql`  
**Date:** November 28, 2026  
**Mode:** Strictly Read-Only (No files modified, no SQL executed, no database accessed, Migration 011 unapplied)

---

## 1. `public.disclosures.primary_inventor_id` Nullability & Comparison Verification

- **Schema Definition (`002_foundational_tables.sql:34`):**
  ```sql
  primary_inventor_id UUID NOT NULL REFERENCES public.portal_users(id) ON DELETE RESTRICT,
  ```
- **Alteration Check (`001`–`010` & `011`):** `git grep -n "primary_inventor_id" packages/backend/migrations/` confirms **zero** `ALTER TABLE` statements relax `NOT NULL` on `primary_inventor_id`. It is guaranteed non-null at the schema level.
- **Actor Operand (`v_actor_id`):** `auth_internal.verify_and_consume_request_assertion_v1` (`004_auth_internal_routines.sql:228–231`) explicitly raises `BFF_ASSERTION_MALFORMED` if `v_actor_id IS NULL`.
- **Conclusion on `v_disclosure.primary_inventor_id != v_actor_id` (`011:100`):** Because both `v_disclosure.primary_inventor_id` and `v_actor_id` are guaranteed non-null (and `IF NOT FOUND` precedes line `100`), the `!=` comparison **cannot evaluate to `NULL`**. *(Note: `IS DISTINCT FROM` is not required for correctness here, though it remains a harmless defensive alternative in future routines.)*

---

## 2. `FOR UPDATE` Lock Ordering & Deadlock Analysis

All `FOR UPDATE` clauses across `001`–`011` form a strict, acyclic directed graph (**`disclosures` &rarr; `inventor_consents` &rarr; `attachments` &rarr; `attachment_scan_tokens`**):

| Function | Lock Order | Reference |
| :--- | :--- | :--- |
| `cancel_consent_invitation_v1` | `disclosures` (`FOR UPDATE`) &rarr; `inventor_consents` (`FOR UPDATE`) | `011:89–115` |
| `submit_initial_disclosure_v3` | `disclosures` (`FOR UPDATE`) &rarr; `tracking_number_counters` (`UPDATE`) | `011:441–444, 506` |
| `create_inventor_consent_request_v1` | `disclosures` (`FOR UPDATE`) &rarr; `INSERT inventor_consents` | `005:469` |
| `update_draft_disclosure_v1` | `disclosures` (`FOR UPDATE`) | `008` |
| `verify_inventor_consent_v1` | `inventor_consents` (`FOR UPDATE`) &rarr; `attachments` (`FOR UPDATE`) | `005:581, 599` |
| `revoke_inventor_consent_v1` | `inventor_consents` (`FOR UPDATE`) | `005:674` |
| `get_attachment_upload_context_v1` | `attachments` (`FOR UPDATE OF a`) &rarr; `attachment_scan_tokens` (`FOR UPDATE OF ast`) | `011:216, 248` |
| `abandon_attachment_v1` | `attachments` (`FOR UPDATE OF a NOWAIT`) | `011:320` |

**Result:** No reverse-order lock cycle exists. The revised `cancel_consent_invitation_v1` locking order **does not introduce a deadlock**.

---

## 3. Immutability of `inventor_consents.disclosure_id`

- `git grep -n -A 8 "UPDATE public.inventor_consents" packages/backend/migrations/` confirms only three `UPDATE` statements exist across all migrations:
  1. `verify_inventor_consent_v1` (`005:622–629`): updates `status`, `signature_evidence_id`, `verification_notes`, `verified_by_id`, `verified_at`, `updated_at`.
  2. `revoke_inventor_consent_v1` (`005:694–697`): updates `status`, `updated_at`.
  3. `cancel_consent_invitation_v1` (`011:136–139`): updates `status`, `updated_at`.
- **Result:** No gateway updates `inventor_consents.disclosure_id`, and `ipr_app` has `REVOKE ALL` on tables. The `IF v_consent.disclosure_id != v_disclosure.id` revalidation (`011:121–123`) remains a clean defense-in-depth guard.

---

## 4. Transaction Wrapper & Security Protections

- `BEGIN;` (`011:25`) and `COMMIT;` (`011:584`) enclose every DDL and `CREATE OR REPLACE FUNCTION` / `OWNER` / `REVOKE` / `GRANT` statement in Migration `011`.
- All four functions in `011` preserve `SECURITY DEFINER`, `OWNER TO ipr_definer`, `SET search_path = pg_catalog, auth_internal, public, pg_temp`, `REVOKE ALL ... FROM PUBLIC`, `GRANT EXECUTE ... TO ipr_app`, and single-use HMAC/nonce assertion consumption.

---

## 5. Remaining Concerns

1. **Real-PostgreSQL Execution Still Pending:** Migration `011` has not yet been executed against a disposable PostgreSQL container (`001`–`010` + `011`) or `ipr_local_dev`.
2. **Pre-Migration Runtime Gap:** Backend endpoints invoking `get_attachment_upload_context_v1`, `abandon_attachment_v1`, and `cancel_consent_invitation_v1` remain non-functional against `ipr_local_dev` (`001`–`010`) until Migration `011` is approved and applied.
3. **Execution Command Discipline:** When approved, execute via `psql -v ON_ERROR_STOP=1 -f packages/backend/migrations/011_consent_and_attachment_remediation.sql` (without `--single-transaction`, since `BEGIN;`/`COMMIT;` is inside the file).

---

## 6. Read-Only Confirmation

No source files, migrations, `.env` files, or Git state were modified during this verification, no SQL was executed, no database was accessed, and Migration `011` remains unapplied.
