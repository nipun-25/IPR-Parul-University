# IPR Portal — Critical Authorization Verification (`AUTHORIZATION_DEEP_DIVE.md`)

**Repository:** `D:\GitHub\IPR-Parul University`  
**Audit Mode:** Read-Only Verification (no source code, migrations, database records, permissions, or environment files modified)  
**Date:** 2026-12-01  

---

## Executive Summary

A previous audit suspected that Student, Faculty, and Legal disclosure/attachment endpoints lacked ownership and assignment checks because the Express controllers (`disclosure.controller.ts`, `draft.controller.ts`, `legal.controller.ts`, `attachment-upload.controller.ts`) do not perform inline role or ownership checks.

**Result of Deep-Dive Verification:**  
The suspected Student, Faculty, and Legal horizontal/vertical disclosure-access vulnerabilities are **NOT exploitable**. The system implements a **3-tier defense-in-depth authorization architecture**:

1. **BFF Layer (`packages/frontend/src/server/bff-client/bff-forwarder.ts`)**: Resolves server-side session (`actorId`, `roles`, `mustChangePassword`), whitelists routes, maps each route to an `OperationScope`, and signs a 9-element HMAC-SHA256 canonical assertion.
2. **Backend Middleware (`packages/backend/src/middleware/bff-assertion.middleware.ts`)**: Verifies the 9-element HMAC signature, timestamp skew (`±300s`), body SHA-256 hash, `validateScopeAuthorization(scope, method, roles)` against `OPERATION_SCOPE_REGISTRY`, and consumes the single-use nonce.
3. **PostgreSQL `SECURITY DEFINER` Gateways (`ipr_definer` owner, `ipr_app` `EXECUTE`-only)**: Re-verify the HMAC assertion and nonce inside the database (`auth_internal.verify_and_consume_request_assertion_v1`), verify `portal_users.status = 'ACTIVE'` and authoritative `roles` (preventing role spoofing), and enforce **per-resource ownership, co-inventor consent membership, reviewer assignment, Legal assignment (`is_active_legal_assignee_v1`), or Administrator oversight** directly in SQL.

However, this deep dive **did confirm** concrete authorization/consistency gaps—most notably that **Migration 016 updated `list_disclosures_v1` and `get_disclosure_v1` to use `auth_internal.is_active_legal_assignee_v1`, but omitted the promised updates to `get_disclosure_consents_v1` and `get_disclosure_attachments_v1`**, leaving pre-patent assigned Legal officers unable to read consents or attachments on disclosures assigned to them.

---

## 1. Disclosure Access Verification

All disclosure routes are mounted under `protectedApiRouter` in `packages/backend/src/app.ts` (lines 207–234), which unconditionally applies `createBffAssertionMiddleware` (lines 210–214).

### 1.1 Disclosure List (`GET /api/v1/disclosures`)

- **Trace:**
  `GET /api/bff/disclosures` (`BffForwarder`, scope `OP_VIEW_DISCLOSURE`) → `protectedApiRouter.get('/disclosures', ...)` (`app.ts:226`) → `createBffAssertionMiddleware` (`bff-assertion.middleware.ts:52`) → `listDisclosuresHandler` (`disclosure.controller.ts:145–255`) → `SELECT ... FROM public.list_disclosures_v1($1::jsonb)` (`016_disclosure_legal_assignments_and_admin_oversight.sql:550–610`).
- **Exact SQL Authorization Conditions (`list_disclosures_v1` in Migration 016, lines 574–608):**
  ```sql
  v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_VIEW_DISCLOSURE');
  SELECT roles, status INTO v_roles, v_user_status FROM public.portal_users WHERE id = v_actor_id;
  IF NOT FOUND OR v_user_status != 'ACTIVE' THEN
      RAISE EXCEPTION 'FORBIDDEN: Inactive or nonexistent user' USING ERRCODE = 'insufficient_privilege';
  END IF;
  ...
  WHERE ('Administrator' = ANY(v_roles))
     OR (d.primary_inventor_id = v_actor_id)
     OR (d.assigned_reviewer_id = v_actor_id)
     OR EXISTS (
         SELECT 1 FROM public.inventor_consents ic
         WHERE ic.disclosure_id = d.id
           AND ic.user_id = v_actor_id
           AND ic.status IN ('PENDING', 'VERIFIED')
     )
     OR ('Legal' = ANY(v_roles) AND auth_internal.is_active_legal_assignee_v1(d.id, v_actor_id))
  ```
- **Answers:**
  - Filters records by authenticated actor? **Yes** (`v_actor_id` verified from HMAC + `portal_users`).
  - Checks disclosure ownership? **Yes** (`d.primary_inventor_id = v_actor_id`).
  - Checks inventor membership? **Yes** (`inventor_consents` with `status IN ('PENDING', 'VERIFIED')`; `REVOKED`/`CANCELLED` co-inventors are excluded).
  - Permits institution-wide access? **Only for `Administrator`** (`'Administrator' = ANY(v_roles)`).
  - Distinguishes Student, Faculty, Legal, and Administrator? **Yes**: Student/Faculty see only disclosures where they are primary inventor or active/pending co-inventor; Legal sees only disclosures where `is_active_legal_assignee_v1(d.id, v_actor_id)` is true; Administrator sees all.

### 1.2 Disclosure Detail (`GET /api/v1/disclosures/:id`)

- **Trace:**
  `GET /api/bff/disclosures/:id` (`OP_VIEW_DISCLOSURE`) → `app.ts:229` → `createBffAssertionMiddleware` → `getDisclosureHandler` (`disclosure.controller.ts:23–143`) → `SELECT ... FROM public.get_disclosure_v1($1::jsonb, $2::uuid)` (`016_disclosure_legal_assignments_and_admin_oversight.sql:616–704`).
- **Exact SQL Authorization Conditions (`get_disclosure_v1` in Migration 016, lines 645–688):**
  - Verifies assertion for `OP_VIEW_DISCLOSURE` and `ACTIVE` user status.
  - **Existence-Oracle Protection (lines 660–666):** If disclosure does not exist, only `Administrator` receives `NOT_FOUND` (404); all other roles receive `FORBIDDEN` (`42501`), preventing UUID enumeration.
  - **Authorization Matrix (lines 668–688):**
    ```sql
    IF 'Administrator' = ANY(v_roles) THEN v_is_authorized := TRUE;
    ELSIF v_row.primary_inventor_id = v_actor_id THEN v_is_authorized := TRUE;
    ELSIF v_row.assigned_reviewer_id = v_actor_id THEN v_is_authorized := TRUE;
    ELSIF EXISTS (
        SELECT 1 FROM public.inventor_consents
        WHERE disclosure_id = p_disclosure_id AND user_id = v_actor_id AND status IN ('PENDING', 'VERIFIED')
    ) THEN v_is_authorized := TRUE;
    ELSIF 'Legal' = ANY(v_roles) AND auth_internal.is_active_legal_assignee_v1(p_disclosure_id, v_actor_id) THEN
        v_is_authorized := TRUE;
    END IF;
    ```
- **Answers:** Filters by `v_actor_id`, checks primary ownership, checks active/pending co-inventor consent membership, restricts institution-wide access to `Administrator`, and scopes `Legal` via `is_active_legal_assignee_v1`.

### 1.3 Disclosure Draft Update (`PATCH /api/v1/drafts/:id`)

- **Trace:**
  `PATCH|PUT /api/bff/drafts/:id` (`OP_UPDATE_DRAFT`) → `app.ts:220` (`PATCH /drafts/:id`) → `createBffAssertionMiddleware` → `updateDraftHandler` (`draft.controller.ts:74–173`) → `SELECT public.update_draft_disclosure_v1($1::jsonb, $2::uuid, $3::varchar, $4::jsonb)` (`008_pidcs_partial_update.sql:71–141`).
- **Exact SQL Authorization Conditions (`update_draft_disclosure_v1`, lines 88–115):**
  ```sql
  v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_UPDATE_DRAFT');
  PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Student', 'Faculty']);
  ...
  IF v_disclosure.status != 'DRAFT' THEN
      RAISE EXCEPTION 'INVALID_STATE: Only DRAFT disclosures can be updated (current: %)', v_disclosure.status;
  END IF;
  IF v_disclosure.primary_inventor_id != v_actor_id THEN
      RAISE EXCEPTION 'FORBIDDEN: Only primary inventor may update draft disclosure' USING ERRCODE = 'insufficient_privilege';
  END IF;
  ```
- **Answers:** Filters by `v_actor_id`, enforces `Student` or `Faculty` role at both middleware (`OP_UPDATE_DRAFT`) and SQL (`verify_actor_any_role_context`), and enforces strict primary-inventor ownership (`v_disclosure.primary_inventor_id = v_actor_id`). Co-inventors, Legal, Reviewers, and Administrators cannot update drafts.  
- *Minor Observation:* `008_pidcs_partial_update.sql:107–115` checks `status != 'DRAFT'` before `primary_inventor_id != v_actor_id` (unlike `submit_initial_disclosure_v3` which was remediated in Migration 012 to check ownership before workflow state).

### 1.4 Disclosure Submission (`POST /api/v1/drafts/:id/submit`)

- **Trace:**
  `POST /api/bff/drafts/:id/submit` (`OP_SUBMIT_DISCLOSURE`) → `app.ts:223` → `createBffAssertionMiddleware` → `submitDraftHandler` (`draft.controller.ts:175–332`) → `SELECT public.submit_initial_disclosure_v3($1::jsonb, $2::uuid)` (`012_auth_order_and_existence_oracle_remediation.sql:21–195`).
- **Exact SQL Authorization Conditions (`submit_initial_disclosure_v3`, lines 47–74):**
  ```sql
  v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_SUBMIT_DISCLOSURE');
  PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Student', 'Faculty']);
  ...
  IF v_disclosure.primary_inventor_id IS DISTINCT FROM v_actor_id THEN
      RAISE EXCEPTION 'FORBIDDEN: Only the primary inventor may submit this disclosure' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF v_disclosure.status != 'DRAFT' THEN
      RAISE EXCEPTION 'INVALID_STATE: Disclosure is in status "%", expected "DRAFT"', v_disclosure.status;
  END IF;
  ```
- **Answers:** Strictly `Student` or `Faculty`, strictly primary inventor (`primary_inventor_id = v_actor_id`), and ownership is checked *before* `DRAFT` state (preventing state-oracle leakage).

---

## 2. Attachment Access Verification

| Operation | Route & Controller | SQL Gateway | Parent Disclosure Authorization Check |
|-----------|--------------------|-------------|---------------------------------------|
| **Register metadata** | `POST /api/v1/attachments` (`createAttachmentHandler`, `disclosure.controller.ts:436`) | `public.create_attachment_metadata_v1` (`005_institutional_gateways.sql:314–364`) | **Yes.** `OP_UPLOAD_ATTACHMENT` (`Student`, `Faculty`), `v_disclosure.status = 'DRAFT'`, and `v_disclosure.primary_inventor_id = v_actor_id`. |
| **Upload binary content** | `POST /api/v1/attachments/:id/upload` (`uploadAttachmentContentHandler`, `attachment-upload.controller.ts:26`) | `public.get_attachment_upload_context_v1` (`011_consent_and_attachment_remediation.sql:173–225`) | **Yes.** Joins `public.attachments a JOIN public.disclosures d ON d.id = a.disclosure_id` and enforces `v_att.primary_inventor_id = v_actor_id` and `d.status = 'DRAFT'`. |
| **List attachments** | `GET /api/v1/disclosures/:id/attachments` (`getDisclosureAttachmentsHandler`, `disclosure.controller.ts:348`) | `public.get_disclosure_attachments_v1` (`012_auth_order_and_existence_oracle_remediation.sql:413–501`) | **Yes, with a Legal-scope regression (see Finding #1).** Checks `Administrator`, `primary_inventor_id`, `assigned_reviewer_id`, active/pending `inventor_consents`, or `patent_applications.assigned_legal_officer_id` (stale!). |
| **Abandon/Delete** | `POST /api/v1/attachments/:id/abandon` (`abandonAttachmentHandler`, `attachment-upload.controller.ts`) | `public.abandon_attachment_v1` (`011_consent_and_attachment_remediation.sql:288–357`) | **Yes.** Joins `attachments` to `disclosures`, enforces `v_att.primary_inventor_id = v_actor_id`, `DRAFT` status, not `CLEAN`, and not linked as `signature_evidence_id`. |
| **Download / Binary Preview** | *No route mounted* | `public.get_attachment_metadata_v1` exists in `005:1640`, but no `/attachments/:id/download` or `/attachments/:id` route exists in `app.ts` or `BFF_ROUTE_WHITELIST`. | **Not Implemented** (binary download/preview endpoint does not exist yet). |

---

## 3. Legal Assignment Access & Role Model

### 3.1 Actual Role Model
- Institutional roles in `public.portal_users.roles` are **`Student`**, **`Faculty`**, **`Administrator`**, **`Reviewer`**, and **`Legal`** (`packages/shared/src/constants/roles.constants.ts`, `014_admin_user_mgmt_legal_classification.sql`).
- There are **no** `INTERNAL_LEGAL` or `EXTERNAL_LEGAL` institutional roles. Instead, Legal users hold the `Legal` institutional role plus a separate attribute `portal_users.legal_classification` (`INTERNAL` or `EXTERNAL`, enforced by `chk_portal_users_legal_classification` in Migration 014).

### 3.2 Legal Assignment & Oversight Functions (Migration 016)
- **`auth_internal.is_active_legal_assignee_v1(p_disclosure_id, p_user_id)`** (`016:57–81`):
  Verifies an `ACTIVE` row in `public.disclosure_legal_assignments` for `(p_disclosure_id, p_user_id)`, `u.status = 'ACTIVE'`, `'Legal' = ANY(u.roles)`, and classification match (`INTERNAL_LEGAL` ↔ `INTERNAL`, `EXTERNAL_LEGAL` ↔ `EXTERNAL`). `REVOKE ALL` from `PUBLIC` and `ipr_app`.
- **`public.assign_disclosure_legal_v1`** (`016:88–247`, route `POST /api/v1/disclosures/:id/legal-assignment`, `legal.controller.ts:596`):
  Requires `OP_ASSIGN_LEGAL_OFFICER` + `verify_actor_role_context(v_actor_id, 'Administrator')`. Validates target user is `ACTIVE`, holds `Legal`, and matches `INTERNAL_LEGAL`/`EXTERNAL_LEGAL`. Ends any prior `ACTIVE` assignment (enforced by partial unique index `idx_disclosure_legal_assignments_one_active`), syncs `patent_applications.assigned_legal_officer_id`, and emits `LEGAL_ASSIGNMENT_ENDED` + `LEGAL_OFFICER_ASSIGNED`/`LEGAL_OFFICER_REASSIGNED` outbox events.
- **`public.admin_takeover_disclosure_legal_v1`** (`016:254–375`, route `POST /api/v1/disclosures/:id/legal-takeover`, `legal.controller.ts:667`):
  Requires `OP_ADMIN_LEGAL_TAKEOVER` + `Administrator`. Ends prior `ACTIVE` assignment, inserts `ADMIN_TAKEOVER`, sets `patent_applications.assigned_legal_officer_id = NULL` (preserving actor separation), and emits `ADMIN_LEGAL_TAKEOVER`.
- **`public.get_disclosure_legal_assignment_history_v1`** (`016:382–455`, route `GET /api/v1/disclosures/:id/legal-assignment-history`, `legal.controller.ts:732`):
  Permits `Administrator` (all disclosures) or `Legal` only if `is_active_legal_assignee_v1(p_disclosure_id, v_actor_id)`.
- **`public.record_legal_clearance_v1`** (`016:462–543`, route `POST /api/v1/disclosures/:id/legal-clearance`, `legal.controller.ts:22`):
  Permits `Administrator` (institution-wide) or `Legal` only if `is_active_legal_assignee_v1(p_disclosure_id, v_actor_id)`.
- **`public.list_patent_applications_v1`** (`016:964–1034`, route `GET /api/v1/patents`, `legal.controller.ts:846`):
  Permits `Administrator` (all) or `Legal` only where `pa.assigned_legal_officer_id = v_actor_id AND auth_internal.is_active_legal_assignee_v1(pa.disclosure_id, v_actor_id)`.
- **`public.get_patent_application_v1`** (`005:1562–1636`) & **`public.record_patent_stage_transition_v2`** (`005:1034–1135`):
  Permit `Administrator` (all) or `Legal` only where `v_app.assigned_legal_officer_id = v_actor_id` (`get_patent_application_v1` also permits primary/consenting inventors).

---

## 4. Shared Scope Registry (`packages/shared/src/contracts/operation-scopes.constants.ts`)

| Scope Identifier | Permitted Methods | Permitted Roles | Endpoints Using Scope (`app.ts` / `bff-forwarder.ts`) | Resource-Level Auth Enforced? |
|---|---|---|---|---|
| `OP_CREATE_DRAFT` | `POST` | `Faculty`, `Student` | `POST /api/v1/drafts` | Yes (creates owned by `v_actor_id`) |
| `OP_UPDATE_DRAFT` | `PUT`, `PATCH` | `Faculty`, `Student` | `PATCH /api/v1/drafts/:id` | Yes (`primary_inventor_id = v_actor_id`) |
| `OP_SUBMIT_DISCLOSURE` | `POST` | `Faculty`, `Student` | `POST /api/v1/drafts/:id/submit` | Yes (`primary_inventor_id = v_actor_id`) |
| `OP_VIEW_DISCLOSURE` | `GET` | `Administrator`, `Reviewer`, `Legal`, `Faculty`, `Student` | `GET /disclosures`, `/disclosures/:id`, `/disclosures/:id/consents`, `/disclosures/:id/attachments`, `/disclosures/:id/legal-assignment-history`, `/patents`, `/patents/:id`, `/reports/summary`, `/reports/export/disclosures.csv` | **Yes** in SQL gateways (`list_disclosures_v1`, `get_disclosure_v1`, `list_patent_applications_v1`, etc.), **except** `get_disclosure_consents_v1` & `get_disclosure_attachments_v1` use stale `patent_applications` check for Legal |
| `OP_UPLOAD_ATTACHMENT` | `POST` | `Faculty`, `Student` | `POST /attachments`, `POST /attachments/:id/upload` | Yes (`primary_inventor_id = v_actor_id`) |
| `OP_ABANDON_ATTACHMENT` | `POST` | `Faculty`, `Student` | `POST /attachments/:id/abandon` | Yes (`primary_inventor_id = v_actor_id`) |
| `OP_CREATE_CONSENT` | `POST` | `Faculty`, `Student` | `POST /consent/request` | Yes (`primary_inventor_id = v_actor_id`) |
| `OP_VERIFY_CONSENT` | `POST` | `Administrator` | `POST /consent/verify` | Yes (`Administrator` role) |
| `OP_REVOKE_CONSENT` | `POST` | `Faculty`, `Student` | `POST /consent/revoke` | Yes (consenting `user_id = v_actor_id`) |
| `OP_CANCEL_CONSENT_INVITATION` | `POST` | `Faculty`, `Student` | `POST /consent/cancel` | Yes (`primary_inventor_id = v_actor_id`) |
| `OP_ASSIGN_REVIEWER` | `POST` | `Administrator` | `POST /disclosures/:id/assign-reviewer` | Yes (`Administrator` role) |
| `OP_REVIEW_EVALUATION` | `POST` | `Reviewer` | `BFF` maps `/disclosures/:id/evaluate`, **not mounted in `app.ts`** | N/A (route not mounted) |
| `OP_LEGAL_CLEARANCE` | `POST` | `Legal`, `Administrator` | `POST /disclosures/:id/legal-clearance` | Yes (`Administrator` or `is_active_legal_assignee_v1`) |
| `OP_CREATE_PATENT_APPLICATION` | `POST` | `Legal`, `Administrator` | `POST /patents` | Yes (`Administrator` or `is_active_legal_assignee_v1`) |
| `OP_ASSIGN_LEGAL_OFFICER` | `POST` | `Administrator` | `POST /disclosures/:id/legal-assignment`, `POST /patents/:id/assign-legal` | Yes (`Administrator` role) |
| `OP_ADMIN_LEGAL_TAKEOVER` | `POST` | `Administrator` | `POST /disclosures/:id/legal-takeover` | Yes (`Administrator` role) |
| `OP_TRANSITION_PATENT_STAGE` | `POST` | `Legal`, `Administrator` | `POST /patents/:id/stage-transition` | Yes (`Administrator` or `pa.assigned_legal_officer_id = v_actor_id`) |
| `OP_ADMIN_MANAGE_USERS` | `GET`, `POST`, `PATCH` | `Administrator` | `GET/POST /admin/users`, `PATCH /admin/users/:id` | Yes (`Administrator` role + `FORBIDDEN_LAST_ADMIN`) |

---

## 5. Local PostgreSQL Migration Status (Read-Only Query)

- **Tracking Mechanism:** No migration runner script or `schema_migrations`/`migrations` tracking table exists in the repository or database (`MIGRATION_TABLES: []`). Migrations `001`–`016` are applied sequentially via `psql`.
- **Live Read-Only Verification (`ipr_local_dev` on `localhost:5433` as `ipr_app`):**
  - **Connected:** `current_database = 'ipr_local_dev'`, `current_user = 'ipr_app'`.
  - **Table Least Privilege:** `ipr_app` has direct visibility to only 1 table (`public.patent_stage_allowed_transitions`); all sensitive tables are inaccessible to `ipr_app`.
  - **Applied Routines Confirmed (38 routines):**
    - Migration 014 routines present: `auth_internal.list_portal_users_v1`, `auth_internal.admin_provision_user_v1`, `auth_internal.change_password_v1`.
    - Migration 015 routines present: `auth_internal.admin_update_user_v1`.
    - Migration 016 routines present: `public.assign_disclosure_legal_v1`, `public.admin_takeover_disclosure_legal_v1`, `public.get_disclosure_legal_assignment_history_v1`, `public.list_patent_applications_v1`, `public.record_legal_clearance_v1`, `public.create_patent_application_v1`, `public.assign_patent_legal_officer_v1`, `public.list_disclosures_v1`, `public.get_disclosure_v1`.
  - **Conclusion:** Migrations `001`–`016` are **all applied** in `ipr_local_dev`.

---

## 6. Test Suite Results (Executed Read-Only)

| Package | Test Files | Tests Passed | Failures | Key Authorization Specs Covered |
|---|---|---|---|---|
| `@ipr/shared` | 6 | 64 | 0 | `hmac-canonical.spec.ts`, `resource-authorization.spec.ts`, `nonce-store.spec.ts` |
| `@ipr/backend` | 28 | 350 | 0 | `bff-assertion.spec.ts`, `disclosure-view.spec.ts`, `auth-order-and-oracle.spec.ts`, `draft-update.spec.ts`, `draft-submit.spec.ts`, `attachment-upload.spec.ts`, `consent-and-attachment-remediation.spec.ts`, `legal-portal.spec.ts`, `admin-legal-oversight.spec.ts`, `admin-user-mgmt.spec.ts`, `migrations.spec.ts` |
| `@ipr/frontend` | 17 | 115 | 0 | `bff-forwarder.spec.ts`, `auth-routing-and-protection.spec.tsx`, `legal-portal.spec.tsx`, `admin-legal-oversight.spec.tsx`, `faculty-portal.spec.tsx` |
| **Total** | **51** | **529** | **0** | — |

---

## 7. Prioritized Confirmed Issues & Recommended Fixes

*(No fixes were implemented during this read-only audit.)*

1. **[HIGH] Migration 016 omitted `get_disclosure_consents_v1` and `get_disclosure_attachments_v1` (and `get_attachment_metadata_v1` in 005)**  
   - **Evidence:** `016_disclosure_legal_assignments_and_admin_oversight.sql` lines 17–18 state it updates `get_disclosure_consents_v1` and `get_disclosure_attachments_v1`, but neither function is defined in `016`. They still use Migration 012's `EXISTS (SELECT 1 FROM public.patent_applications pa WHERE pa.disclosure_id = p_disclosure_id AND pa.assigned_legal_officer_id = v_actor_id)`.  
   - **Impact:** An Internal/External Legal officer actively assigned to a disclosure via `assign_disclosure_legal_v1` (before a patent application is created) can view `GET /disclosures/:id` (`200 OK`), **but receives `403 FORBIDDEN` on `GET /disclosures/:id/consents` and `GET /disclosures/:id/attachments`**.  
   - **Recommended Fix:** Add a follow-up migration replacing `get_disclosure_consents_v1`, `get_disclosure_attachments_v1`, and `get_attachment_metadata_v1` to check `('Legal' = ANY(v_roles) AND auth_internal.is_active_legal_assignee_v1(p_disclosure_id, v_actor_id))`.

2. **[MEDIUM] `update_draft_disclosure_v1` checks `DRAFT` state before primary-inventor ownership**  
   - **Evidence:** `008_pidcs_partial_update.sql` lines 107–115 check `v_disclosure.status != 'DRAFT'` (`422 INVALID_WORKFLOW_STATE`) before `v_disclosure.primary_inventor_id != v_actor_id` (`403 FORBIDDEN`), and returns `NOT_FOUND` (404) for nonexistent UUIDs to non-Admin actors.  
   - **Impact:** Minor state/existence oracle if a Student/Faculty guesses another user's disclosure UUID and sends `PATCH /api/v1/drafts/:id`.  
   - **Recommended Fix:** Mirror Migration 012's `submit_initial_disclosure_v3` pattern: check `primary_inventor_id != v_actor_id` (and return `FORBIDDEN` on `NOT FOUND`) before checking `status != 'DRAFT'`.

3. **[MEDIUM] `BffForwarder` whitelists `POST /disclosures/:id/evaluate` (`OP_REVIEW_EVALUATION`), but `app.ts` does not mount it**  
   - **Evidence:** `bff-forwarder.ts:128–132` vs `app.ts:262–264`.  
   - **Impact:** Reviewer evaluation requests through the BFF hit Express's 404 `ROUTE_NOT_FOUND` handler.  
   - **Recommended Fix:** Mount `POST /disclosures/:id/evaluate` on `protectedApiRouter` with the Reviewer evaluation gateway, or remove the stale BFF rule if deferred.

4. **[LOW] No attachment binary download/preview endpoint mounted**  
   - **Evidence:** `get_attachment_metadata_v1` exists in `005:1640`, but neither `app.ts` nor `BFF_ROUTE_WHITELIST` exposes a download route.  
   - **Recommended Fix:** Implement `GET /api/v1/attachments/:id/download` backed by a `SECURITY DEFINER` gateway enforcing parent disclosure authorization + `CLEAN` scan status + consent-evidence restrictions.

5. **[LOW] No automated database migration tracking table**  
   - **Evidence:** `MIGRATION_TABLES: []` in `ipr_local_dev`.  
   - **Recommended Fix:** Introduce an idempotent `schema_migrations` tracking table / runner script for deterministic deployments.
