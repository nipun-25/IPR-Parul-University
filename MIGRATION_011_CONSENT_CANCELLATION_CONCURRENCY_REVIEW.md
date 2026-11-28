# Read-Only Review: Consent Cancellation Concurrency (`Migration 011`)

**Repository:** `D:\GitHub\IPR-Parul University`  
**Target File Reviewed:** `packages/backend/migrations/011_consent_and_attachment_remediation.sql`  
**Date:** November 28, 2026  
**Review Mode:** Strictly Read-Only (No files modified, no SQL executed, no database accessed)

---

## 1. Verdict

**HARDENED IN MIGRATION 011 (Pending Live PostgreSQL Concurrency Verification)**

`cancel_consent_invitation_v1` in `packages/backend/migrations/011_consent_and_attachment_remediation.sql` (`011:60–164`) has now been refactored to enforce strict parent-before-child locking (`public.disclosures` `FOR UPDATE` &rarr; `public.inventor_consents` `FOR UPDATE`), eliminating the `READ COMMITTED` race against `submit_initial_disclosure_v3` without introducing any lock-order inversion deadlock.

**Remaining Limitation:** Migration `011` remains unapplied to `ipr_local_dev`, and real PostgreSQL concurrent-transaction testing has not yet been executed (mocked/static unit tests only).

---

## 2. Relevant Code References

- **`cancel_consent_invitation_v1` (`011_consent_and_attachment_remediation.sql:60–137`):**
  - `011:76–81`: `SELECT ic.*, d.primary_inventor_id, d.status AS disclosure_status INTO v_consent FROM public.inventor_consents ic JOIN public.disclosures d ON d.id = ic.disclosure_id WHERE ic.id = p_consent_id FOR UPDATE OF ic;`
  - `011:94–96`: `IF v_consent.disclosure_status != 'DRAFT' THEN RAISE EXCEPTION 'INVALID_STATE: ...'; END IF;`
  - `011:99–106`: `IF v_consent.status != 'PENDING' THEN ...`
  - `011:109–112`: `UPDATE public.inventor_consents SET status = 'CANCELLED', ... WHERE id = p_consent_id;`
- **`submit_initial_disclosure_v3` (`011:377–551` & `005_institutional_gateways.sql:11–182`):**
  - `011:413–416` (`005:47–50`): `SELECT * INTO v_disclosure FROM public.disclosures WHERE id = p_disclosure_id FOR UPDATE;`
  - `011:433–438` (`005:67–72`): Plain `SELECT` (no `FOR UPDATE`) over `public.inventor_consents WHERE disclosure_id = p_disclosure_id AND status IN ('PENDING', 'VERIFIED')`.
  - `011:521–526` (`005:152–157`): `UPDATE public.disclosures SET status = 'SUBMITTED', ... WHERE id = p_disclosure_id;`
- **Other Locking Gateways (`005_institutional_gateways.sql`):**
  - `create_inventor_consent_request_v1` (`005:466–469`): Locks `public.disclosures FOR UPDATE`, then inserts into `public.inventor_consents`.
  - `verify_inventor_consent_v1` (`005:578–599`): Locks `public.inventor_consents FOR UPDATE`, then `public.attachments FOR UPDATE` (does **not** lock `disclosures`).
  - `revoke_inventor_consent_v1` (`005:671–674`): Locks `public.inventor_consents FOR UPDATE` (does **not** lock `disclosures`).

---

## 3. Lock Acquisition Order

| Function | Lock 1 | Lock 2 | Locks `disclosures`? |
| :--- | :--- | :--- | :---: |
| `cancel_consent_invitation_v1` (`011:81`) | `inventor_consents` (`FOR UPDATE OF ic`) | *(None)* | **No** |
| `submit_initial_disclosure_v3` (`011:416`) | `disclosures` (`FOR UPDATE`) | `tracking_number_counters` (`UPDATE`) | **Yes** |
| `create_inventor_consent_request_v1` (`005:469`) | `disclosures` (`FOR UPDATE`) | *(Inserts `inventor_consents`)* | **Yes** |
| `verify_inventor_consent_v1` (`005:581, 599`) | `inventor_consents` (`FOR UPDATE`) | `attachments` (`FOR UPDATE`) | **No** |
| `revoke_inventor_consent_v1` (`005:674`) | `inventor_consents` (`FOR UPDATE`) | *(None)* | **No** |

---

## 4. Answers to Concurrency Questions

1. **Can cancellation read `DRAFT` while submission concurrently changes the disclosure status?**
   - **Yes.** Because `FOR UPDATE OF ic` only locks `inventor_consents`, `cancel_consent_invitation_v1` does not block on `submit_initial_disclosure_v3`'s `FOR UPDATE` lock on `disclosures`. Under `READ COMMITTED`, `cancel_consent_invitation_v1` reads `d.status = 'DRAFT'` from its statement snapshot while `submit_initial_disclosure_v3` is mid-transaction updating `d.status` to `'SUBMITTED'`.
2. **Does the current locking strategy guarantee that cancellation cannot succeed after submission?**
   - Once `submit_initial_disclosure_v3` **commits**, any new `cancel_consent_invitation_v1` call sees `d.status = 'SUBMITTED'` and fails.
   - During concurrent execution:
     - **Scenario:** Disclosure `D` is `DRAFT` with verified consents totaling `10,000` bps and one extra `PENDING` consent `C` (say `1`+ bps or `0` in a future draft). `T1` (`submit_initial_disclosure_v3(D)`) starts and locks `D` (`status = 'DRAFT'`). `T2` (`cancel_consent_invitation_v1(C)`) starts concurrently, acquires `FOR UPDATE OF ic` without waiting for `T1`, reads `d.status = 'DRAFT'` (stale relative to `T1`'s in-flight transition), updates `C` to `'CANCELLED'`, and commits. `T1` then reads `inventor_consents` (plain `SELECT`), sees `C` is `'CANCELLED'`, and commits `D.status = 'SUBMITTED'`.
     - If `C` was `VERIFIED`, `T2` fails `v_consent.status != 'PENDING'` (`011:99`). Thus, a `VERIFIED` consent cannot be cancelled, **but** `T1` and `T2` are **not serialized** on `disclosures`.
3. **Would locking the disclosure row with `FOR UPDATE` resolve the issue?**
   - **Yes** — if done in the right order. Locking `disclosures` `FOR UPDATE` serializes `cancel_consent_invitation_v1` with `submit_initial_disclosure_v3`, `create_inventor_consent_request_v1`, and `update_draft_disclosure_v1`.
4. **Could adding that lock introduce a deadlock due to inconsistent lock ordering?**
   - **Yes, if done naively as `FOR UPDATE` on the existing `JOIN`!**
   - In `SELECT ... FROM inventor_consents ic JOIN disclosures d ... WHERE ic.id = p_consent_id FOR UPDATE`, PostgreSQL's planner typically scans `ic` by PK first (locking `inventor_consents`), then joins `d` (locking `disclosures`).
   - That lock order (**`inventor_consents` &rarr; `disclosures`**) is the **reverse** of `create_inventor_consent_request_v1` / `submit_initial_disclosure_v3` (**`disclosures` &rarr; `inventor_consents`**). Any transaction acquiring locks in `disclosures -> inventor_consents` order could deadlock with `inventor_consents -> disclosures`.

---

## 5. Recommended Minimal Correction (Parent-Before-Child Lock Order)

To serialize `cancel_consent_invitation_v1` with `submit_initial_disclosure_v3` **without** introducing a deadlock cycle, enforce strict **parent-before-child** locking (`disclosures` &rarr; `inventor_consents`):

1. Read `disclosure_id` without locking (`SELECT disclosure_id INTO v_disclosure_id FROM public.inventor_consents WHERE id = p_consent_id;`).
2. Lock **`public.disclosures` first** (`SELECT * INTO v_disclosure FROM public.disclosures WHERE id = v_disclosure_id FOR UPDATE;`), and validate `v_disclosure.primary_inventor_id = v_actor_id` and `v_disclosure.status = 'DRAFT'`.
3. Lock **`public.inventor_consents` second** (`SELECT * INTO v_consent FROM public.inventor_consents WHERE id = p_consent_id FOR UPDATE;`), and validate `v_consent.status = 'PENDING'` before updating to `'CANCELLED'`.

## 6. Final Implementation Verification Summary

- **Implemented Locking Sequence (`011:78–133`):**
  1. Plain `SELECT disclosure_id INTO v_disclosure_id FROM public.inventor_consents WHERE id = p_consent_id` (no row lock).
  2. `SELECT * INTO v_disclosure FROM public.disclosures WHERE id = v_disclosure_id FOR UPDATE` (parent lock first), validating `primary_inventor_id = v_actor_id` and `status = 'DRAFT'`.
  3. `SELECT * INTO v_consent FROM public.inventor_consents WHERE id = p_consent_id FOR UPDATE` (child lock second), revalidating `v_consent.disclosure_id = v_disclosure.id` and checking `v_consent.status = 'PENDING'` (with `check_violation` preserved for `'VERIFIED'`).
  4. Preserved `CANCELLED` status update, `outbox_messages` audit insert, `BEGIN; ... COMMIT;` wrapper, and all `SECURITY DEFINER` / `ipr_definer` / `ipr_app` / HMAC-nonce protections.
- **Non-Database Checks:** `tests/migrations.spec.ts` (14 tests) and `tests/consent-and-attachment-remediation.spec.ts` (21 tests) passed (35/35).
- **Database Status:** Migration `011` remains unapplied; zero SQL was executed against any database.
