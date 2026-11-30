# Updated Implementation Roadmap — Parul University IPR Management Portal

**Document Status:** Read-Only Architecture & Implementation Plan  
**Target Repository:** `D:\GitHub\IPR-Parul University`  
**Database Baseline:** PostgreSQL 19 (`ipr_local_dev`, Migrations `001`–`013` deployed)  
**Reference Baseline:** Legacy IPR Portal (`D:\GitHub\ipr-portal`)

---

## A. Final Target Architecture & Role/Dashboard Model

- **Single Application & Common Authentication:** One Next.js + Express + PostgreSQL application with a single `/login` entry point (`POST /api/v1/auth/login`) and server-side session (`ipr_session` HttpOnly cookie -> `auth_internal.validate_user_session_v1`).
- **Four Institutional Roles (`PORTAL_ROLES` target):**
  1. `Student` -> **Student Dashboard** (`/student/dashboard`)
  2. `Faculty` -> **Faculty Dashboard** (`/faculty/dashboard`), including case-scoped technical review for disclosures where `disclosures.assigned_reviewer_id = actor_id`
  3. `Administrator` -> **Administrator Dashboard** (`/admin/dashboard`)
  4. `Legal` -> **Internal Legal Dashboard** (`/legal/dashboard`) OR **External Legal Dashboard** (`/legal/external/dashboard`, or classification-aware `/legal/dashboard`) determined by `legal_classification` (`'INTERNAL'` | `'EXTERNAL'`)
- **Legal Classification Rule:** `Legal` remains **one** institutional role (`'Legal'` in `portal_users.roles`). Do **not** create `INTERNAL_LEGAL` or `EXTERNAL_LEGAL` institutional roles. Instead, store `legal_classification VARCHAR(20)` (`'INTERNAL'` | `'EXTERNAL'`, `NULL` for non-Legal accounts) on `public.portal_users`, enforced by a `CHECK` constraint and returned in login/session DTOs for dashboard routing and authorization policies.

---

## B. Administrator Portal Feature-by-Feature Implementation Status

Verified directly against `packages/frontend/src/app/admin/**`, `packages/backend/src/**`, `packages/frontend/src/server/bff-client/bff-forwarder.ts`, and Migrations `001`–`013`:

| Feature / Page | Status | Frontend File | Backend / BFF / PostgreSQL Reality |
|---|---|---|---|
| **Admin Route & Role Gate** | **Fully implemented and backend-enforced** | `packages/frontend/src/app/admin/layout.tsx` | `requirePortalRole('Administrator')` -> `GET /api/v1/auth/session` -> `auth_internal.validate_user_session_v1` |
| **Admin Dashboard** | **UI-only or mock** | `packages/frontend/src/app/admin/dashboard/page.tsx` | Uses `MOCK_USERS[5]`, `MOCK_DISCLOSURES`, `MOCK_PATENT_APPLICATIONS`, `MOCK_AUDIT_LOGS`; zero API calls. |
| **User Listing & Role Directories** (`users`, `students`, `faculty`, `reviewers`, `legal`) | **UI-only or mock** | `admin/users/page.tsx`, `students`, `faculty`, `reviewers`, `legal` | Uses `MOCK_USERS`; displays pending-gateway banner (`list_portal_users_v1`, `admin_provision_user_v1`). |
| **User Provisioning, Temp Password & First-Login Reset** | **Completely missing** | None (forgot/reset password pages are `setTimeout` stubs) | No admin user-provisioning SQL function, backend route, BFF route, `must_change_password` flag, or password-change endpoint. |
| **Role Assignment / Revocation & Account Activation/Deactivation** | **UI-only or mock** | `packages/frontend/src/app/admin/roles/page.tsx` | Static `PORTAL_ROLES` viewer with local `setSaved(true)`; no `roles`/`status` mutation API. |
| **Disclosures Oversight** | **Partially implemented** | `packages/frontend/src/app/admin/disclosures/page.tsx` | Calls `GET /api/bff/disclosures` -> `public.list_disclosures_v1` (backend-enforced), but falls back to `MOCK_DISCLOSURES` on error and uses `MOCK_USERS` placeholders for inventor/reviewer names. |
| **Reviewer Assignment** | **Partially implemented** | `packages/frontend/src/app/admin/assignments/page.tsx` | Calls `POST /api/bff/disclosures/:id/assign-reviewer` -> `public.assign_disclosure_reviewer_v1`, **but** falls back to `MOCK_DISCLOSURES`, hardcodes fake `INSTITUTIONAL_REVIEWERS` UUIDs, and SQL rejects `Faculty` unless they hold `'Reviewer'`. |
| **Legal Assignment & Clearance Oversight** | **Partially implemented** | `admin/patents/page.tsx` (mock); backend `005` | Backend has `assign_patent_legal_officer_v1` (`Administrator` only) and `create_patent_application_v1` (`Administrator`/`Legal`), but **no** disclosure-level Legal assignment (`assigned_legal_officer_id` on `disclosures`) or BFF route for `assign_patent_legal_officer_v1`. |
| **Consent Verification Oversight** | **Partially implemented** | `admin/consent-verification/page.tsx` (mock); `disclosures/[id]/page.tsx` (wired) | Backend `POST /api/bff/consent/verify` -> `public.verify_inventor_consent_v1` (`Administrator` only) is enforced, but `/admin/consent-verification` uses `MOCK_DISCLOSURES` and has no admin queue endpoint. |
| **Audit Logs** | **Completely missing** *(events written, no reader)* | `packages/frontend/src/app/admin/audit/page.tsx` | Gateways write to `public.outbox_messages`, but there is no `list_security_audit_events_v1` SQL function, backend route, or BFF route; UI renders `MOCK_AUDIT_LOGS`. |
| **Reports & CSV Export** | **Partially implemented** | `packages/frontend/src/app/admin/reports/page.tsx` | Calls `GET /api/bff/reports/summary` & `GET /api/bff/reports/export/disclosures.csv` -> `reporting.controller.ts` -> `public.list_disclosures_v1`, but swallows fetch errors silently (`// Fallback to preview mode`). |
| **Notifications** | **Partially implemented** | `packages/frontend/src/app/admin/notifications/page.tsx` | Derives alerts client-side from `GET /api/bff/disclosures`; falls back to `MOCK_NOTIFICATIONS`; no `in_app_notifications` table. |
| **System Settings** | **UI-only or mock** | `packages/frontend/src/app/admin/settings/page.tsx` | Static form with local `setSaved(true)` state only; no `localStorage` used in any `/admin/**` page. |

---

## C. Updated Database & Backend Requirements (Migrations Needed)

New migrations (`014+`) are required because `ipr_app` has zero direct table privileges and all state must pass through `SECURITY DEFINER` (`OWNER TO ipr_definer`) SQL gateways:

1. **Migration 014 — User Management, Legal Classification & First-Login Password Enforcement:**
   - Alter `public.portal_users`: add `legal_classification VARCHAR(20) NULL` with `CHECK (( 'Legal' = ANY(roles) AND legal_classification IN ('INTERNAL', 'EXTERNAL') ) OR ( NOT ('Legal' = ANY(roles)) AND legal_classification IS NULL ))`.
   - Alter `auth_internal.user_credentials`: add `must_change_password BOOLEAN NOT NULL DEFAULT FALSE`, `temp_password_issued_at TIMESTAMPTZ NULL`.
   - New SQL gateways: `auth_internal.list_portal_users_v1`, `auth_internal.admin_provision_user_v1`, `auth_internal.admin_update_user_v1` (roles, `legal_classification`, status; prevents self-demotion/self-deactivation; emits `outbox_messages`), `auth_internal.change_password_v1` (verifies current/temp password, enforces Argon2id, clears `must_change_password`, revokes/rotates session).
   - Update `auth_internal.get_login_credentials_v1` & `auth_internal.validate_user_session_v1` to return `legal_classification` and `must_change_password`.
2. **Migration 015 — Faculty Case-Scoped Review & Legal Assignment Scope:**
   - Update `public.assign_disclosure_reviewer_v1` to accept `ARRAY['Faculty', 'Reviewer']` (transitional) and add `assigned_at TIMESTAMPTZ` on `public.disclosures`.
   - Add `public.disclosure_reviews` (`id`, `disclosure_id`, `reviewer_id`, `novelty_score`, `inventive_step_score`, `industrial_utility_score`, `recommendation`, `comments`, `created_at`) + `submit_disclosure_review_v1` (requires `assigned_reviewer_id = v_actor_id` and `'Faculty'`/`'Reviewer'` role) + `get_disclosure_reviews_v1`.
   - Add disclosure-level Legal assignment (`assigned_legal_officer_id UUID NULL REFERENCES public.portal_users(id)` on `public.disclosures`) + `public.assign_disclosure_legal_officer_v1` (`Administrator` only; target must have `'Legal'` role and `'ACTIVE'` status).
   - Update `public.list_disclosures_v1`, `get_disclosure_v1`, `get_disclosure_consents_v1`, `get_disclosure_attachments_v1`:
     - **External Legal (`legal_classification = 'EXTERNAL'`):** Access **strictly** when `d.assigned_legal_officer_id = v_actor_id` OR `pa.assigned_legal_officer_id = v_actor_id`.
     - **Internal Legal (`legal_classification = 'INTERNAL'`):** Access when explicitly assigned (`d.assigned_legal_officer_id = v_actor_id` or `pa.assigned_legal_officer_id = v_actor_id`) OR when in authorized institutional Legal queue (`d.status IN ('SUBMITTED', 'APPROVED')` and `d.assigned_legal_officer_id IS NULL`, or per explicit cell policy — never unrestricted `DRAFT` access).
3. **Migration 016 — Audit Reader, Patent Prosecution & Operational Entities:**
   - `public.list_security_audit_events_v1` (reads `public.outbox_messages` for `Administrator`; optional scoped read for `Legal` on patent/disclosure aggregates).
   - `public.list_patent_applications_v1` (scoped: `Administrator` all; `Legal` assigned / Internal Legal policy; Inventors own disclosures).
   - Patent prosecution extensions: align `patent_stage_allowed_transitions` with the 7 target stages (`CELL_REVIEW`, `DRAFTING`, `FILING`, `PUBLISHED`, `FER`, `HEARING`, `GRANTED`, plus `REJECTED`/`ABANDONED`), add `hearing_date TIMESTAMPTZ`, `hearing_notes`, `fer_deadline DATE`, `grant_number`, `grant_date`, and Form-1 metadata columns/JSONB (`applicant_category`, `address_for_service`, `priority_claims`) on `public.patent_applications`.
   - `public.stage_messages`, `public.in_app_notifications`, `public.delete_draft_disclosure_v1`, and signed attachment download metadata/token verification.

---

## D. Legal Provisioning, Classification, Temporary Password & First-Login Design

1. **Provisioning (`POST /api/bff/admin/users` -> `auth_internal.admin_provision_user_v1`):**
   - `Administrator` provides `email` (`@paruluniversity.ac.in` for Internal Legal/Faculty/Administrator; valid email policy for External Legal), `fullName`, `roles` (`['Legal']` | `['Faculty']` | `['Administrator']`), and `legalClassification` (`'INTERNAL'` | `'EXTERNAL'` when `'Legal'` is included).
   - Backend generates a cryptographically random temporary password (`crypto.randomBytes`), hashes it with Argon2id, and passes **only the Argon2id hash** to `admin_provision_user_v1` (`must_change_password = TRUE`, `temp_password_issued_at = clock_timestamp()`).
   - Backend returns the temporary password **once** in the creation response (or dispatches via secure institutional channel) and never stores or logs plaintext passwords. Existing passwords are never retrievable.
2. **Mandatory First-Login Password Change:**
   - `POST /api/v1/auth/login` and `GET /api/v1/auth/session` return `mustChangePassword: boolean` and `legalClassification: 'INTERNAL' | 'EXTERNAL' | null`.
   - While `mustChangePassword === true`:
     - All BFF routes **except** `POST /api/v1/auth/change-password` and `POST /api/v1/auth/logout` reject with `403 PASSWORD_CHANGE_REQUIRED` (enforced in backend `createBffAssertionMiddleware` / `CookieSessionProvider` / `portal-session.ts`, not just UI).
     - Frontend routes the user to `/change-password` (mandatory screen) before allowing access to `/legal/dashboard` or `/legal/external/dashboard`.
     - `POST /api/v1/auth/change-password` verifies the current (temporary) password, rejects reuse of the same password, hashes the new password with Argon2id, sets `must_change_password = FALSE`, updates `password_changed_at`, and rotates the session token.
3. **Revocation & Deactivation:**
   - `PATCH /api/bff/admin/users/:id` (`admin_update_user_v1`) can remove `'Legal'` from `roles` or set `portal_users.status = 'DEACTIVATED'` / `'SUSPENDED'`, immediately invalidating active sessions (`auth_internal.user_sessions`) while preserving all `disclosures`, `patent_applications`, `patent_stage_history`, and `outbox_messages` rows (`ON DELETE RESTRICT` remains intact).

---

## E. Faculty Case-Scoped Reviewer Migration & Safe Deprecation of `Reviewer`

### Complete `Reviewer` Dependency Inventory
- **Shared (`packages/shared`):**
  - `src/constants/roles.constants.ts` (`PORTAL_ROLES` includes `'Reviewer'`)
  - `src/contracts/operation-scopes.constants.ts` (`OP_VIEW_DISCLOSURE` and `OP_REVIEW_EVALUATION` list `'Reviewer'`)
  - `src/adapters/test-resource-authorization-provider.ts`
- **Database (`packages/backend/migrations`):**
  - `005_institutional_gateways.sql`: `assign_disclosure_reviewer_v1` line 741 (`PERFORM auth_internal.verify_actor_role_context(p_reviewer_id, 'Reviewer')`)
- **Backend (`packages/backend`):**
  - `src/controllers/disclosure.controller.ts` (error message checking `'Reviewer'`)
- **Frontend (`packages/frontend`):**
  - `src/app/reviewer/**` (11 pages + `layout.tsx` using `requirePortalRole('Reviewer')`)
  - `src/app/admin/reviewers/page.tsx`, `src/app/admin/assignments/page.tsx`, `src/data/mock-portal-data.ts`
- **Tests:**
  - `packages/shared/tests/hmac-canonical.spec.ts`, `resource-authorization.spec.ts`
  - `packages/backend/tests/auth.spec.ts`, `bff-assertion.spec.ts`, `disclosure-view.spec.ts`, `draft-submit.spec.ts`, `draft-update.spec.ts`, `draft.spec.ts`, `legal-portal.spec.ts`, `reviewer-portal.spec.ts`, `student-portal-e2e.spec.ts`
  - `packages/frontend/tests/auth-routing-and-protection.spec.tsx`, `reviewer-portal.spec.tsx`

### Safe 3-Step Deprecation Path
1. **Step 1 (Dual-Support Transition):** Update `assign_disclosure_reviewer_v1` to accept `ARRAY['Faculty', 'Reviewer']`, add `OP_REVIEW_EVALUATION` for `'Faculty'` (enforcing `assigned_reviewer_id = v_actor_id` in SQL), and expose `/faculty/reviews` + `/faculty/disclosures/[id]` review UI.
2. **Step 2 (Admin & Routing Migration):** Remove `'Reviewer'` from admin provisioning UI; migrate any legacy `'Reviewer'` users in DB to `'Faculty'`; redirect `/reviewer/*` to `/faculty/*`.
3. **Step 3 (Final Removal):** Remove `/reviewer/*` routes, update tests, and remove `'Reviewer'` from `PORTAL_ROLES` and `assign_disclosure_reviewer_v1` (`'Faculty'` only).

---

## F. Internal / External Legal Dashboard Routing & Authorization Model

- **Login & SSR Routing:**
  - `LoginPage` and `portal-session.ts` (`requirePortalRole('Legal', requiredClassification?)`) inspect `user.activeRoles` and `user.legalClassification`:
    - `Legal` + `INTERNAL` -> `/legal/dashboard`
    - `Legal` + `EXTERNAL` -> `/legal/external/dashboard`
- **Authorization Matrix (Enforced in PostgreSQL `SECURITY DEFINER` Gateways):**
  - **External Legal (`legal_classification = 'EXTERNAL'`):** Can read/act **only** on disclosures and patent applications where `assigned_legal_officer_id = v_actor_id`. Zero access to unassigned disclosures, user directories, or institutional reports.
  - **Internal Legal (`legal_classification = 'INTERNAL'`):** Can read/act on assigned disclosures/patents and authorized Cell Review queues (`SUBMITTED`/`APPROVED` disclosures), record Legal Cell Review / clearance, and manage prosecution stages per assignment policy. Never granted `Administrator` user-management or `verify_inventor_consent_v1` privileges.

---

## G. Complete Patent Prosecution Workflow Implementation Plan

Target 7-stage lifecycle for both Internal and External Legal on their assigned cases:
1. **Cell Review:** Scoped disclosure inspection (`get_disclosure_v1`, `attachments`, `consents`) + `record_legal_clearance_v1` (allow both Internal/External Legal on assigned cases).
2. **Drafting:** `create_patent_application_v1` + Form-1/Form-2 metadata (`applicant_category`, `address_for_service`, `priority_claims`) + client/server Form-1 PDF generation.
3. **Filing:** Record `application_number`, `filing_date`, filing receipt attachment via `record_patent_stage_transition_v2`.
4. **Published:** Record publication number, publication date, stage notes, and stage messages.
5. **FER (First Examination Report):** Record FER issue date, `fer_deadline`, response submission date, and response documents (`stage_messages` / `attachments`).
6. **Hearing:** Record `hearing_date`, hearing notice/venue/link, and post-hearing written submission tracking.
7. **Granting:** Record `grant_number`, `grant_date`, patent certificate reference, and terminal `GRANTED` (or `REJECTED`/`ABANDONED`) transition + notifications + audit events.

---

## H. Required Changes Summary Across Layers

- **Shared (`@ipr/shared`):** Add `LegalClassification` (`'INTERNAL' | 'EXTERNAL'`), update `UserProfileDto` / `SessionResponseDto` with `legalClassification` and `mustChangePassword`, add admin user DTOs, review DTOs, audit DTOs, and 7-stage patent DTOs.
- **Database (`migrations/014`–`016`):** Add `legal_classification`, `must_change_password`, `assigned_legal_officer_id` on `disclosures`, `disclosure_reviews`, `in_app_notifications`, `stage_messages`, Form-1/hearing/grant columns, and `SECURITY DEFINER` gateways.
- **Backend (`@ipr/backend`):** Add `admin.controller.ts`, `review.controller.ts`, `audit.controller.ts`, `changePasswordHandler`, `must_change_password` enforcement middleware, and expand `legal.controller.ts`.
- **BFF (`packages/frontend/src/server/bff-client/bff-forwarder.ts`):** Whitelist `/admin/users`, `/admin/users/:id`, `/admin/audit`, `/disclosures/:id/assign-legal`, `/disclosures/:id/reviews`, `/patents`, `/notifications`, and `/patents/:id/messages` with exact `OperationScope` bindings.
- **Frontend (`packages/frontend/src/app/**`):** Replace all `MOCK_*` usage in `/admin/*` and `/legal/*`, add `/change-password`, add `/legal/external/dashboard`, add `/faculty/reviews` (and safely deprecate `/reviewer/*`).
- **Testing:** Add backend SQL/controller integration tests (using isolated disposable DBs) for Legal classification isolation, first-login password enforcement, Faculty case-scoped reviews, and Admin provisioning; update `admin-portal.spec.tsx` and `reviewer-portal.spec.tsx`.

---

## I. Dependencies & Recommended Implementation Order

1. **Migration 014 + Auth/Admin User APIs** (unblocks user listing, Legal `INTERNAL`/`EXTERNAL` provisioning, temporary passwords, and mandatory first-login password change).
2. **Migration 015 + Faculty Review & Legal Assignment APIs** (unblocks assigning `Faculty` as reviewers, `disclosure_reviews` persistence, assigning `Legal` to disclosures, and `INTERNAL` vs `EXTERNAL` isolation).
3. **Frontend Auth/Routing + Admin Portal Real Data Wiring** (`/change-password`, `/legal/external/dashboard`, `/admin/dashboard`, `/admin/users`, `/admin/assignments`, `/admin/disclosures`).
4. **Audit Reader (`list_security_audit_events_v1`) + `/admin/audit` & `/admin/consent-verification`**.
5. **7-Stage Patent Prosecution, Form 1, Hearing Scheduling, Stage Messaging & Notifications** (Migration 016 + Legal/Faculty/Student UI).
6. **Safe Deprecation & Removal of `'Reviewer'` Role & `/reviewer/*` Routes**.

---

## J. Security Risks, Backward-Compatibility & Migration Risks

- **External Legal Data Leak Risk:** Must enforce `assigned_legal_officer_id = v_actor_id` inside PostgreSQL `SECURITY DEFINER` functions (`list_disclosures_v1`, `get_disclosure_v1`, `get_disclosure_consents_v1`, `get_disclosure_attachments_v1`, `list_patent_applications_v1`), never via frontend filters.
- **Temporary Password Exposure:** Never store plaintext temporary passwords or log them; enforce `must_change_password` server-side across all protected endpoints, not only in Next.js page redirects.
- **PostgreSQL `auth_internal` Ownership Transfer Risk:** As seen in Migration 013, any new functions in `auth_internal` (`Migration 014`) must either be deployed as `postgres` or temporarily grant/revoke `CREATE ON SCHEMA auth_internal TO ipr_definer`.
- **Backward Compatibility During `Reviewer` Deprecation:** Keep `'Reviewer'` accepted alongside `'Faculty'` in `assign_disclosure_reviewer_v1` and `PORTAL_ROLES` until all existing `'Reviewer'` accounts and tests are migrated.
- **Stage Transition Data Compatibility:** Existing `patent_applications` rows use `FILING_PREPARATION` / `FORMALITIES_CHECK` / `HEARING_SCHEDULED`; new stage migrations must preserve or map existing rows cleanly without breaking `patent_stage_allowed_transitions` foreign/check constraints.

---

## K. Phased Implementation Checklist & Acceptance Criteria

- [ ] **Phase 1 — User Management, Legal Classification & First-Login Enforcement:** `admin_provision_user_v1`, `list_portal_users_v1`, `admin_update_user_v1`, `change_password_v1` deployed; Internal/External Legal accounts provisioned with temp password; non-password-change API calls return `403` until password is changed; existing passwords never exposed.
- [ ] **Phase 2 — Faculty Case-Scoped Review & Legal Disclosure Assignment:** `Faculty` assignable as reviewer; `submit_disclosure_review_v1` blocks unassigned `Faculty`; `assign_disclosure_legal_officer_v1` assigns Legal; External Legal receives `403` on unassigned disclosures.
- [ ] **Phase 3 — Admin & Legal Portal UI Integration:** Zero `MOCK_*` imports/fallbacks in `/admin/*` and `/legal/*`; `/legal/external/dashboard` active; `/admin/assignments` uses real `Faculty` users and `Legal` officers from PostgreSQL.
- [ ] **Phase 4 — Audit Logs & Consent Oversight:** `/admin/audit` reads `list_security_audit_events_v1`; `/admin/consent-verification` reads real pending consents and calls `POST /api/bff/consent/verify`.
- [ ] **Phase 5 — 7-Stage Prosecution, Form 1, Hearing & Notifications:** All 7 prosecution stages, Form-1 metadata, hearing dates, stage messaging, and in-app notifications backed by PostgreSQL.
- [ ] **Phase 6 — `Reviewer` Deprecation:** Legacy `'Reviewer'` accounts migrated to `'Faculty'`, `/reviewer/*` retired, and `'Reviewer'` removed from `PORTAL_ROLES` with full test suite passing.

---

## Recommended First Implementation Task (Do Not Start Yet)

**Task 1: Migration 014 + Backend/BFF User Management, Legal Classification (`INTERNAL`/`EXTERNAL`), and First-Login Password Change Enforcement.**  
Implement `legal_classification` on `public.portal_users`, `must_change_password` on `auth_internal.user_credentials`, `SECURITY DEFINER` gateways (`list_portal_users_v1`, `admin_provision_user_v1`, `admin_update_user_v1`, `change_password_v1`), Express controllers/routes, and BFF whitelist entries for `/api/bff/admin/users` and `/api/v1/auth/change-password`.
