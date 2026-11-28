# Isolated PostgreSQL Validation Plan — Migration 011

**Repository:** `D:\GitHub\IPR-Parul University`  
**Target Migration:** `packages/backend/migrations/011_consent_and_attachment_remediation.sql`  
**Date:** November 28, 2026  
**Execution Status:** **PLAN ONLY — ZERO COMMANDS EXECUTED, NO DATABASE ACCESSED, NO DOCKER CONTAINER STARTED**

---

## 1. Environment Inspection & Requirements (Phase A)

- **PostgreSQL Version:** Migrations `001`–`005` specify `PostgreSQL 14+` (`007` header notes `PostgreSQL 19`, using standard PG 14+ SQL: `pgcrypto`, `gen_random_uuid()`, `TIMESTAMPTZ`, `JSONB`, `FOR UPDATE OF`, `NOWAIT`, `clock_timestamp()`). Disposable image: **`postgres:16-alpine`**.
- **Existing Docker / Scripts:** No `Dockerfile`, `docker-compose.yml`, or `migrate` script exists in the repository.
- **Port & Network Isolation:** `ipr_local_dev` uses port `5433`. The disposable container must use port **`5439`** (`--rm`, no persistent named volume) and disposable databases `ipr_m011_verify` and `ipr_m011_rollback`.
- **Credential Safety:** Never read or copy `.env` secrets or existing database credentials. All role passwords and HMAC keys below are synthetic and scoped solely to the ephemeral container.

---

## 2. Migration Prerequisites & Authentication Bootstrap (Phase B)

### 2.1 Migration Execution Order (`001`–`010`)
Apply sequentially as container superuser (`postgres`):
1. `001_roles_schemas.sql` (creates `ipr_admin`, `ipr_definer` [`NOLOGIN`], `ipr_app`, `ipr_scanner`, `ipr_worker` [`LOGIN`]; grants `ipr_admin, ipr_definer TO current_user`; installs `pgcrypto` in `public`; creates/locks `auth_internal` & `public`)
2. `002_foundational_tables.sql`
3. `003_constraints_indexes.sql`
4. `004_auth_internal_routines.sql`
5. `005_institutional_gateways.sql`
6. `006_grants_privileges.sql`
7. `007_authentication.sql`
8. `008_pidcs_partial_update.sql`
9. `009_verification_resend.sql`
10. `010_disclosure_queries.sql`

### 2.2 Complete `public.portal_users` Schema & Synthetic-User Bootstrap
Verified from `002_foundational_tables.sql:9–18`, `003_constraints_indexes.sql:9–13`, and `007_authentication.sql:11–12`:
- **Columns:** `id UUID PRIMARY KEY DEFAULT public.gen_random_uuid()`, `email VARCHAR(255) NOT NULL`, `full_name VARCHAR(255) NOT NULL`, `roles TEXT[] NOT NULL DEFAULT '{}'`, `status VARCHAR(50) NOT NULL DEFAULT 'ACTIVE'`, `created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()`.
- **Constraints:** `uq_portal_users_email UNIQUE (email)`, `uq_portal_users_email_lower UNIQUE (lower(email))`, `chk_portal_users_status CHECK (status IN ('ACTIVE', 'SUSPENDED', 'DEACTIVATED'))`.
- **Role Association:** `verify_and_consume_request_assertion_v1` (`004:293–312`) verifies `portal_users.status = 'ACTIVE'` and `v_asserted_roles <@ v_authoritative_roles` (`portal_users.roles`). No `auth_internal.user_credentials` row is needed for gateway assertion tests.

**Canonical Test Identity Map (used consistently across all test cases):**
- `U_PRIMARY`: `11111111-1111-4111-8111-111111111111` (`ARRAY['Student']`)
- `U_COINV1`: `22222222-2222-4222-8222-222222222222` (`ARRAY['Student']`)
- `U_COINV2`: `33333333-3333-4333-8333-333333333333` (`ARRAY['Faculty']`)
- `U_REVIEWER`: `44444444-4444-4444-8444-444444444444` (`ARRAY['Reviewer']`)
- `U_ADMIN`: `55555555-5555-4555-8555-555555555555` (`ARRAY['Administrator']`)

**Executable Synthetic-User & Secret Bootstrap SQL (NOT EXECUTED):**
```sql
ALTER ROLE ipr_app WITH PASSWORD 'disposable_app_pw';
ALTER ROLE ipr_scanner WITH PASSWORD 'disposable_scanner_pw';

INSERT INTO auth_internal.system_secrets (key_name, secret_key_hex)
VALUES ('bff_assertion_key', '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');

INSERT INTO public.portal_users (id, email, full_name, roles, status) VALUES
  ('11111111-1111-4111-8111-111111111111', 'primary.student@test.local', 'Synthetic Primary Student', ARRAY['Student'], 'ACTIVE'),
  ('22222222-2222-4222-8222-222222222222', 'coinv1.student@test.local',  'Synthetic Co-Inventor 1',  ARRAY['Student'], 'ACTIVE'),
  ('33333333-3333-4333-8333-333333333333', 'coinv2.faculty@test.local',  'Synthetic Co-Inventor 2',  ARRAY['Faculty'], 'ACTIVE'),
  ('44444444-4444-4444-8444-444444444444', 'reviewer.user@test.local',   'Synthetic Reviewer',       ARRAY['Reviewer'], 'ACTIVE'),
  ('55555555-5555-4555-8555-555555555555', 'admin.user@test.local',      'Synthetic Admin',          ARRAY['Administrator'], 'ACTIVE');
```

### 2.3 Reproducible Assertion Harness (Node.js ESM + Built `@ipr/shared`)
Verified from `packages/shared/package.json` (`"type": "module"`, `"exports": { ".": { "import": "./dist/index.js" } }`, `"build": "tsc -p tsconfig.build.json"`) and `packages/shared/src/security/hmac-canonical.ts:164–201`:
- Build `@ipr/shared` first so `./packages/shared/dist/index.js` exists, then run plain Node.js ESM (`.mjs`, zero extra TS runner dependencies):
```powershell
# Build @ipr/shared before running the .mjs assertion helper (NOT EXECUTED)
pnpm.cmd --filter @ipr/shared build
```
- **Executable Node.js ESM Helper (`$env:TEMP\make-assertion.mjs`, NOT EXECUTED):**
```javascript
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const sharedMod = await import(
  pathToFileURL(path.resolve('packages/shared/dist/index.js')).href
);
const { buildCanonicalAssertionString, signCanonicalAssertion } = sharedMod;

const DISPOSABLE_HMAC_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

export function makeTestAssertion({
  method,
  canonicalPath,
  queryParams = '',
  operationScope,
  actorId,
  roles,
  bodyJson = undefined,
  nonceOverride = undefined
}) {
  const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const nonce = nonceOverride ?? crypto.randomBytes(16).toString('hex');
  const bodyStr = bodyJson === undefined ? '' : JSON.stringify(bodyJson);
  const bodyHash = crypto.createHash('sha256').update(bodyStr).digest('hex');

  const canonical = buildCanonicalAssertionString({
    method,
    canonicalPath,
    queryParams,
    operationScope,
    actorId,
    roles,
    timestamp,
    nonce,
    bodyHash
  });

  const signature = signCanonicalAssertion(canonical, DISPOSABLE_HMAC_HEX);

  return JSON.stringify({
    method: method.toUpperCase(),
    canonical_path: canonicalPath,
    canonical_query: queryParams,
    operation_scope: operationScope,
    actor_id: actorId,
    asserted_roles: roles,
    timestamp,
    nonce,
    body_hash: bodyHash,
    signature
  });
}
```
- **Complete Runnable Invocation Example (verified against `packages/backend/package.json` [`pg`], `bff-forwarder.ts`, and `011:60–63`, NOT EXECUTED):**
```javascript
// Run from repo root after `pnpm.cmd --filter @ipr/shared build` and saving helper to $env:TEMP\make-assertion.mjs
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const repoRequire = createRequire(pathToFileURL(path.resolve('package.json')).href);
const { Client } = repoRequire(path.resolve('packages/backend/node_modules/pg/lib/index.js'));
const { makeTestAssertion } = await import(
  pathToFileURL(path.join(process.env.TEMP, 'make-assertion.mjs')).href
);

const iprAppClient = new Client({
  host: 'localhost',
  port: 5439,
  database: 'ipr_m011_verify',
  user: 'ipr_app',
  password: 'disposable_app_pw'
});
await iprAppClient.connect();

const body = { consentId: '<consent-uuid>' };
const assertionJson = makeTestAssertion({
  method: 'POST',
  canonicalPath: '/api/v1/consent/cancel',
  operationScope: 'OP_CANCEL_CONSENT_INVITATION',
  actorId: '11111111-1111-4111-8111-111111111111', // U_PRIMARY
  roles: ['Student'],
  bodyJson: body
});

await iprAppClient.query(
  'SELECT public.cancel_consent_invitation_v1($1::jsonb, $2::uuid)',
  [assertionJson, body.consentId]
);
await iprAppClient.end();
```
- **Nonce Consumption:** `auth_internal.consume_assertion_nonce(v_nonce, v_timestamp + INTERVAL '300 second')` (`004:290`) inserts `nonce` into `auth_internal.consumed_assertion_nonces`. Every test invocation generates a fresh `nonce`, except `TC-08(d)` which reuses a consumed `nonce` to verify `ASSERTION_REPLAY_DETECTED` (SQLSTATE `23505`, `004:168–169`).

---

## 3. Proposed Setup Commands (NOT EXECUTED)

```powershell
# 1. Start isolated disposable PostgreSQL 16 container on port 5439 (NOT EXECUTED)
docker run --rm --name ipr_m011_verify `
  -e POSTGRES_USER=postgres `
  -e POSTGRES_PASSWORD=disposable_admin_pw `
  -e POSTGRES_DB=ipr_m011_verify `
  -p 5439:5432 -d postgres:16-alpine

# 1b. Wait up to 60s for PostgreSQL readiness before running migrations (NOT EXECUTED)
$deadline = (Get-Date).AddSeconds(60)
$ready = $false
while ((Get-Date) -lt $deadline) {
  docker exec ipr_m011_verify pg_isready -U postgres -d ipr_m011_verify | Out-Null
  if ($LASTEXITCODE -eq 0) { $ready = $true; break }
  Start-Sleep -Seconds 1
}
if (-not $ready) { throw "PostgreSQL container ipr_m011_verify did not become ready within 60 seconds." }

# 2. Apply migrations 001-010 sequentially to ipr_m011_verify (NOT EXECUTED)
Get-ChildItem "packages/backend/migrations/00*.sql","packages/backend/migrations/010_*.sql" |
  Sort-Object Name |
  ForEach-Object {
    psql "postgresql://postgres:disposable_admin_pw@localhost:5439/ipr_m011_verify" `
      -v ON_ERROR_STOP=1 --single-transaction -f $_.FullName
  }

# 3. Run §2.2 SQL bootstrap on ipr_m011_verify (NOT EXECUTED)

# 4. Prepare separate disposable database ipr_m011_rollback for TC-02 (NOT EXECUTED)
psql "postgresql://postgres:disposable_admin_pw@localhost:5439/postgres" -v ON_ERROR_STOP=1 -c "CREATE DATABASE ipr_m011_rollback;"
Get-ChildItem "packages/backend/migrations/00*.sql","packages/backend/migrations/010_*.sql" |
  Sort-Object Name |
  ForEach-Object {
    psql "postgresql://postgres:disposable_admin_pw@localhost:5439/ipr_m011_rollback" `
      -v ON_ERROR_STOP=1 --single-transaction -f $_.FullName
  }

# 5. Apply Migration 011 to ipr_m011_verify (uses internal BEGIN; ... COMMIT; — NO --single-transaction) (NOT EXECUTED)
psql "postgresql://postgres:disposable_admin_pw@localhost:5439/ipr_m011_verify" `
  -v ON_ERROR_STOP=1 -f "packages/backend/migrations/011_consent_and_attachment_remediation.sql"
```

---

## 4. Test Cases & Expected Results (Phase C)

All gateway tests run as **`ipr_app`** (or **`ipr_scanner`**) against `ipr_m011_verify` using `makeTestAssertion(...)` with fresh nonces (except `TC-08(d)`).

| Test ID | Test Case | Setup / Action | Expected Result |
| :--- | :--- | :--- | :--- |
| **TC-01** | **Migration 011 applies cleanly** | Run Step 5 (`psql -v ON_ERROR_STOP=1 -f ...` without `--single-transaction`) on `ipr_m011_verify`. | Exit code `0`; `COMMIT` succeeds; `chk_inventor_consents_status` includes `'CANCELLED'`; `chk_attachments_scan_status` includes `'ABANDONED'`; `attachment_scan_tokens` has `claimed_at`, `claimed_by_actor`. |
| **TC-02** | **Atomic rollback on mid-migration failure** | On `ipr_m011_rollback` (Step 4):<br>1. Snapshot pre-`011` state (`pg_get_functiondef('public.submit_initial_disclosure_v3(jsonb, uuid)'::regprocedure)`, constraints, columns).<br>2. Generate UTF-8 (no BOM) temporary copy `$env:TEMP\011_rollback_test.sql` (preserving original `011` byte-for-byte) using PowerShell with strict single-`COMMIT;` assertion & post-write verification (§4.1a).<br>3. Execute `psql "postgresql://postgres:disposable_admin_pw@localhost:5439/ipr_m011_rollback" -v ON_ERROR_STOP=1 -f "$env:TEMP\011_rollback_test.sql"`.<br>4. Run post-failure verification queries (§4.1b). | `psql` halts immediately on `INJECTED_ROLLBACK_TEST` (`ON_ERROR_STOP=1`) **without** executing `COMMIT;`, exits non-zero, and closes the connection; PostgreSQL automatically rolls back the open aborted transaction on disconnect.<br>Post-failure queries confirm `submit_initial_disclosure_v3`, `chk_inventor_consents_status`, `chk_attachments_scan_status`, and `attachment_scan_tokens` match pre-`011` snapshot and all 3 new `011` functions are absent. |
| **TC-03** | **All 4 functions exist** | Query `pg_proc` for `cancel_consent_invitation_v1`, `get_attachment_upload_context_v1`, `abandon_attachment_v1`, `submit_initial_disclosure_v3`. | All 4 exist in `public` with exact signature `(jsonb, uuid)`. |
| **TC-04** | **Ownership, `SECURITY DEFINER`, `search_path`, effective ACL & table DML** | Execute §4.2 SQL against `ipr_m011_verify`. | `proowner = 'ipr_definer'`, `prosecdef = true`, `proconfig` includes `search_path=pg_catalog, auth_internal, public, pg_temp`, `aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner)))` shows **no** `grantee = 0` (`PUBLIC`) `EXECUTE` grant (`public_can_exec = false`), `has_function_privilege('ipr_app', oid, 'EXECUTE') = true`, and `ipr_app` has **0** table DML privileges across `public` & `auth_internal`. |
| **TC-05** | **Cancel `PENDING` consent on `DRAFT` disclosure** | `U_PRIMARY` calls `cancel_consent_invitation_v1` on a `PENDING` consent of their `DRAFT` disclosure. | Succeeds; `status = 'CANCELLED'`; `share_basis_points` & `signature_evidence_id` preserved. |
| **TC-06** | **Cancel fails on `SUBMITTED` disclosure** | Seed `SUBMITTED` disclosure with a consent row; `U_PRIMARY` calls `cancel_consent_invitation_v1`. | Fails with `INVALID_STATE: Only consent invitations on DRAFT disclosures may be cancelled (current: SUBMITTED)`. |
| **TC-07** | **`VERIFIED` consent cannot be cancelled** | `U_PRIMARY` calls `cancel_consent_invitation_v1` on a `VERIFIED` consent of a `DRAFT` disclosure. | Fails with `INVALID_STATE: Verified consent cannot be cancelled` (`ERRCODE = 23514`). |
| **TC-08** | **Invalid actor, role, ownership, assertion, or nonce rejected** | (a) `U_COINV1` calls cancel (`TC-08` fixture); (b) `U_REVIEWER` calls cancel; (c) `U_PRIMARY` with wrong `operation_scope`; (d) `U_PRIMARY` with replayed `nonce`; (e) `U_PRIMARY` with invalid HMAC signature; (f) `U_ADMIN` calls cancel. | (a) `FORBIDDEN` (`42501`, `011:101`); (b) `FORBIDDEN` (`42501`, `004:134`); (c) `BFF_SCOPE_AUTHORIZATION_DENIED` (`42501`, `004:235`); (d) `ASSERTION_REPLAY_DETECTED` (`23505`, `004:168`); (e) `BFF_SIGNATURE_INVALID` (`42501`, `004:285`); (f) `FORBIDDEN` (`42501`, `004:134`). |
| **TC-09** | **Outbox event created on cancellation** | Query `public.outbox_messages` (as `postgres`) after `TC-05`. | Row exists with `event_type = 'INVENTOR_CONSENT_INVITATION_CANCELLED'`, `aggregate_type = 'INVENTOR_CONSENT'`, `aggregate_id = 'bbbbbbbb-0005-4000-8000-000000000001'` (consent UUID), and `payload->>'disclosure_id' = 'aaaaaaaa-0005-4000-8000-000000000001'`. |
| **TC-10A** | **Concurrency: Submission wins (`Conn 1` &rarr; `Conn 2`)** | **Fixture (`DRAFT` `D1`):** `U_PRIMARY` (`VERIFIED`, `5000` bps, `CLEAN` `E1`), `U_COINV1` (`VERIFIED`, `5000` bps, `CLEAN` `E2`, consent `C_u2`), `1` `CLEAN` spec `S1`.<br>**Why `C_u2` (`VERIFIED`) is targeted:** `submit_initial_disclosure_v3` cannot succeed if any `PENDING` consent exists on `D1`; targeting `C_u2` deterministically proves `Conn 2` **blocks** on `public.disclosures FOR UPDATE` (`011:89–93`) while `Conn 1` is open, and then rejects on the **`DRAFT` check (`011:106`)** *before* reaching the `VERIFIED` check (`011:126`).<br>**Steps:** `Conn 1` (`ipr_app`): `BEGIN; SELECT public.submit_initial_disclosure_v3(a1, D1);` (hold before `COMMIT`). `Conn 2` (`ipr_app`): `SELECT public.cancel_consent_invitation_v1(a2, C_u2);`. Then `Conn 1`: `COMMIT;`. | `Conn 2` **blocks** on `D1` `FOR UPDATE` (zero deadlock). After `Conn 1` commits `D1.status = 'SUBMITTED'`, `Conn 2` unblocks, sees `v_disclosure.status = 'SUBMITTED'`, and fails at `011:106` with `INVALID_STATE: Only consent invitations on DRAFT disclosures may be cancelled (current: SUBMITTED)`. |
| **TC-10B** | **Concurrency: Cancellation wins (`Conn 1` &rarr; `Conn 2`)** | **Fixture (`DRAFT` `D2`):** 3 distinct inventors satisfying `uq_internal_inventor_active_consent` (`003:39–41`): `U_PRIMARY` (`VERIFIED`, `5000` bps, `CLEAN` `E1`), `U_COINV1` (`VERIFIED`, `5000` bps, `CLEAN` `E2`), `U_COINV2` (`PENDING`, `1000` bps, consent `C3`, `is_external = FALSE`), `1` `CLEAN` spec `S2`. (`chk_inventor_consents_share` checks each row `> 0 AND <= 10000`; no table-level `SUM <= 10000` exists in `DRAFT`.)<br>**Steps:** `Conn 1` (`ipr_app`): `BEGIN; SELECT public.cancel_consent_invitation_v1(a1, C3);` (holds `D2` & `C3` locks). `Conn 2` (`ipr_app`): `SELECT public.submit_initial_disclosure_v3(a2, D2);`. Then `Conn 1`: `COMMIT;`. | `Conn 2` **blocks** on `D2` `FOR UPDATE` (`011:441–444`). After `Conn 1` commits `C3 = 'CANCELLED'`, `Conn 2` unblocks, excludes `C3`, verifies `5000 + 5000 = 10,000` bps `VERIFIED` + `S2` `CLEAN`, and **succeeds** returning `IPR-YYYYMMNNN-XXX`. |
| **TC-11** | **Upload token claim, abandonment & submission exclusions** | (a) Call `get_attachment_upload_context_v1` twice on same `PENDING_SCAN` attachment; (b) call `abandon_attachment_v1` on `PENDING_SCAN` (succeeds), on `CLEAN` (fails `23514`), while `Conn 1` holds `FOR UPDATE` on attachment (fails `55P03`); (c) call `submit_initial_disclosure_v3` with 1 `CANCELLED` consent + 1 `ABANDONED` attachment + 1 `CLEAN` spec + `10000` bps `VERIFIED` consents. | (a) First claims `claimed_at`; second fails `INVALID_SCAN_TOKEN`; (b) `ABANDONED` & `EXPIRED` set, `CLEAN` protected, `55P03` raised on lock conflict; (c) Submission succeeds. |

### 4.1a `TC-02` Temporary Failure-Injected SQL Generation (PowerShell, NOT EXECUTED)
```powershell
$src = (Resolve-Path "packages/backend/migrations/011_consent_and_attachment_remediation.sql").Path
$dst = "$env:TEMP\011_rollback_test.sql"
$hashBefore = (Get-FileHash $src -Algorithm SHA256).Hash

$sql = [System.IO.File]::ReadAllText($src, [System.Text.UTF8Encoding]::new($false))
$commitMatches = [regex]::Matches($sql, '(?m)^COMMIT;\s*$')
if ($commitMatches.Count -ne 1) { throw "Expected exactly 1 COMMIT; in $src, found $($commitMatches.Count)" }

$idx = $commitMatches[0].Index
$injectionBlock = "DO `$`$ BEGIN RAISE EXCEPTION 'INJECTED_ROLLBACK_TEST'; END `$`$;`n"
# Index-based splice avoids .NET Regex.Replace '$$' token expansion
$injected = $sql.Substring(0, $idx) + $injectionBlock + $sql.Substring($idx)

[System.IO.File]::WriteAllText($dst, $injected, [System.Text.UTF8Encoding]::new($false))
$written = [System.IO.File]::ReadAllText($dst, [System.Text.UTF8Encoding]::new($false))
if (-not $written.Contains("DO `$`$ BEGIN RAISE EXCEPTION 'INJECTED_ROLLBACK_TEST'; END `$`$;")) {
  throw "Expected dollar-quoted injection block not found in $dst"
}

$hashAfter = (Get-FileHash $src -Algorithm SHA256).Hash
if ($hashBefore -ne $hashAfter) { throw "Original migration file modified unexpectedly ($hashBefore != $hashAfter)" }
```

### 4.1b `TC-02` Post-Failure Verification SQL (NOT EXECUTED)
```sql
SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname IN ('cancel_consent_invitation_v1','get_attachment_upload_context_v1','abandon_attachment_v1'); -- Expect 0 rows

SELECT column_name FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'attachment_scan_tokens' AND column_name IN ('claimed_at','claimed_by_actor'); -- Expect 0 rows

SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
WHERE conname IN ('chk_inventor_consents_status','chk_attachments_scan_status'); -- Expect original 003 definitions

SELECT pg_get_functiondef('public.submit_initial_disclosure_v3(jsonb, uuid)'::regprocedure); -- Expect exact pre-011 snapshot
```

### 4.2 `TC-04` Privilege & Effective ACL Verification SQL (NOT EXECUTED)
```sql
SELECT
  p.proname,
  pg_get_userbyid(p.proowner) AS owner_role,
  p.prosecdef AS is_security_definer,
  p.proconfig AS config_settings,
  EXISTS (
    SELECT 1
    FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) AS a
    WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
  ) AS public_can_exec,
  has_function_privilege('ipr_app', p.oid, 'EXECUTE') AS ipr_app_can_exec
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'cancel_consent_invitation_v1',
    'get_attachment_upload_context_v1',
    'abandon_attachment_v1',
    'submit_initial_disclosure_v3'
  );

SELECT
  t.schemaname,
  t.tablename,
  has_table_privilege('ipr_app', format('%I.%I', t.schemaname, t.tablename), 'SELECT') AS can_select,
  has_table_privilege('ipr_app', format('%I.%I', t.schemaname, t.tablename), 'INSERT') AS can_insert,
  has_table_privilege('ipr_app', format('%I.%I', t.schemaname, t.tablename), 'UPDATE') AS can_update,
  has_table_privilege('ipr_app', format('%I.%I', t.schemaname, t.tablename), 'DELETE') AS can_delete,
  has_any_column_privilege('ipr_app', format('%I.%I', t.schemaname, t.tablename), 'SELECT') AS can_col_select,
  has_any_column_privilege('ipr_app', format('%I.%I', t.schemaname, t.tablename), 'INSERT') AS can_col_insert,
  has_any_column_privilege('ipr_app', format('%I.%I', t.schemaname, t.tablename), 'UPDATE') AS can_col_update
FROM pg_tables t
WHERE t.schemaname IN ('public', 'auth_internal')
ORDER BY t.schemaname, t.tablename; -- Expect all FALSE (no table or column privileges) across all 16 tables

SELECT table_schema, table_name, privilege_type
FROM information_schema.role_table_grants
WHERE grantee = 'ipr_app' AND table_schema IN ('public', 'auth_internal'); -- Additional direct-grant check: expect 0 rows
```

### 4.3 Test Fixture Preparation and Reset Procedures (TC-05 through TC-11, NOT EXECUTED)

All fixtures below use only the synthetic canonical identities from §2.2 (`U_PRIMARY`, `U_COINV1`, `U_COINV2`, `U_REVIEWER`, `U_ADMIN`) and deterministic synthetic UUIDs isolated to `ipr_m011_verify` on port `5439`. Every mutating test (`TC-05`, `TC-06`, `TC-07`, `TC-08`, `TC-10A`, `TC-10B`, `TC-11`) uses a distinct disclosure UUID so fixtures can be seeded together or reset independently without cross-test interference; `TC-09` is a read-only outbox verification run after `TC-05`.

1. **Canonical Disclosure & Actor Ownership Map:**
   - `TC-05` (`aaaaaaaa-0005-4000-8000-000000000001`): `DRAFT` owned by `U_PRIMARY`; `PENDING` consent (`bbbbbbbb-0005-4000-8000-000000000001`) for `U_COINV1` (`5000` bps).
   - `TC-06` (`aaaaaaaa-0006-4000-8000-000000000001`): `SUBMITTED` owned by `U_PRIMARY` (`tracking_number = 'IPR-202611006-TST'`); `PENDING` consent (`bbbbbbbb-0006-4000-8000-000000000001`) for `U_COINV1` (`5000` bps).
   - `TC-07` (`aaaaaaaa-0007-4000-8000-000000000001`): `DRAFT` owned by `U_PRIMARY`; `CLEAN` evidence attachment (`cccccccc-0007-4000-8000-000000000001`) uploaded by `U_COINV1`; `VERIFIED` consent (`bbbbbbbb-0007-4000-8000-000000000001`) for `U_COINV1` (`5000` bps, `signature_evidence_id = cccccccc-0007-4000-8000-000000000001`, `verified_by_id = U_ADMIN`).
   - `TC-08` (`aaaaaaaa-0008-4000-8000-000000000001`): Dedicated `DRAFT` owned by `U_PRIMARY`; `PENDING` consent (`bbbbbbbb-0008-4000-8000-000000000001`) for `U_COINV1` (`5000` bps). Sub-cases invoke `cancel_consent_invitation_v1` as: (a) `U_COINV1` (non-owner, `FORBIDDEN` / `42501`), (b) `U_REVIEWER` (disallowed role at `011:76`, `FORBIDDEN` / `42501`), (c) `U_PRIMARY` with wrong `operation_scope` (`BFF_SCOPE_AUTHORIZATION_DENIED` / `42501`), (d) `U_PRIMARY` twice with the same nonce (`ASSERTION_REPLAY_DETECTED` / `23505`), (e) `U_PRIMARY` with invalid HMAC signature (`BFF_SIGNATURE_INVALID` / `42501`), and (f) `U_ADMIN` (disallowed role at `011:76`, `FORBIDDEN` / `42501`).
   - `TC-09` (Outbox Audit): Read-only query against `public.outbox_messages` after `TC-05` succeeds, matching `aggregate_type = 'INVENTOR_CONSENT'`, `aggregate_id = 'bbbbbbbb-0005-4000-8000-000000000001'` (the cancelled consent UUID from `011:147`), and `payload->>'disclosure_id' = 'aaaaaaaa-0005-4000-8000-000000000001'`.
   - `TC-10A` (`aaaaaaaa-0010-4000-8000-00000000000a`): Separate `DRAFT` owned by `U_PRIMARY`; `CLEAN` spec attachment (`cccccccc-0010-4000-8000-0000000000a0`) + `CLEAN` evidence attachments (`...00a1`, `...00a2`); `VERIFIED` consents for `U_PRIMARY` (`5000` bps) and `U_COINV1` (`5000` bps) totaling `10000` bps. Session 1 calls `submit_initial_disclosure_v3`; Session 2 concurrently calls `cancel_consent_invitation_v1` on `U_COINV1`'s consent (expected to block on `D1` `FOR UPDATE` and reject after `SUBMITTED`).
   - `TC-10B` (`aaaaaaaa-0010-4000-8000-00000000000b`): Separate `DRAFT` owned by `U_PRIMARY`; `CLEAN` spec attachment (`cccccccc-0010-4000-8000-0000000000b0`) + `CLEAN` evidence attachments (`...00b1`, `...00b2`); `VERIFIED` consents for `U_PRIMARY` (`5000` bps) and `U_COINV1` (`5000` bps), plus a `PENDING` consent (`bbbbbbbb-0010-4000-8000-0000000000b3`) for `U_COINV2` (`1000` bps). Session 1 calls `cancel_consent_invitation_v1` on `U_COINV2`'s `PENDING` consent; Session 2 concurrently calls `submit_initial_disclosure_v3` (expected to block on row lock and succeed once `U_COINV2` is `CANCELLED` and total verified share is `10000` bps).
   - `TC-11` (`aaaaaaaa-0011-4000-8000-000000000001`): `DRAFT` owned by `U_PRIMARY`; `CLEAN` spec attachment (`cccccccc-0011-4000-8000-000000000001`) + `PENDING_SCAN` attachment (`cccccccc-0011-4000-8000-000000000002`) with `ACTIVE` scan token (`dddddddd-0011-4000-8000-000000000002`); `VERIFIED` consents for `U_PRIMARY` (`5000` bps, evidence `...0003`) and `U_COINV1` (`5000` bps, evidence `...0004`). Calls `get_attachment_upload_context_v1`, `abandon_attachment_v1` on `...0002`, and then `submit_initial_disclosure_v3`.

2. **Fixture Seeding & `TC-09` Verification SQL (as `postgres` on `ipr_m011_verify`, NOT EXECUTED):**
```sql
-- Seed synthetic fixtures for TC-05 through TC-11 (requires §2.2 canonical users)
INSERT INTO public.disclosures (id, title, status, primary_inventor_id, tracking_number, submission_timestamp)
VALUES
  ('aaaaaaaa-0005-4000-8000-000000000001', 'TC-05 Draft Cancel Pending', 'DRAFT', '11111111-1111-4111-8111-111111111111', NULL, NULL),
  ('aaaaaaaa-0006-4000-8000-000000000001', 'TC-06 Submitted Reject Cancel', 'SUBMITTED', '11111111-1111-4111-8111-111111111111', 'IPR-202611006-TST', clock_timestamp()),
  ('aaaaaaaa-0007-4000-8000-000000000001', 'TC-07 Draft Reject Verified', 'DRAFT', '11111111-1111-4111-8111-111111111111', NULL, NULL),
  ('aaaaaaaa-0008-4000-8000-000000000001', 'TC-08 Auth & Replay Rejection', 'DRAFT', '11111111-1111-4111-8111-111111111111', NULL, NULL),
  ('aaaaaaaa-0010-4000-8000-00000000000a', 'TC-10A Concurrent Submit vs Cancel', 'DRAFT', '11111111-1111-4111-8111-111111111111', NULL, NULL),
  ('aaaaaaaa-0010-4000-8000-00000000000b', 'TC-10B Concurrent Cancel vs Submit', 'DRAFT', '11111111-1111-4111-8111-111111111111', NULL, NULL),
  ('aaaaaaaa-0011-4000-8000-000000000001', 'TC-11 Attachment Abandon & Submit', 'DRAFT', '11111111-1111-4111-8111-111111111111', NULL, NULL);

INSERT INTO public.attachments (id, disclosure_id, file_name, file_size_bytes, mime_type, sha256_hash, storage_path, scan_status, uploaded_by_id)
VALUES
  ('cccccccc-0007-4000-8000-000000000001', 'aaaaaaaa-0007-4000-8000-000000000001', 'tc07_consent.pdf', 1024, 'application/pdf', repeat('a', 64), 'synthetic/tc07/consent.pdf', 'CLEAN', '22222222-2222-4222-8222-222222222222'),
  ('cccccccc-0010-4000-8000-0000000000a0', 'aaaaaaaa-0010-4000-8000-00000000000a', 'tc10a_spec.pdf', 2048, 'application/pdf', repeat('b', 64), 'synthetic/tc10a/spec.pdf', 'CLEAN', '11111111-1111-4111-8111-111111111111'),
  ('cccccccc-0010-4000-8000-0000000000a1', 'aaaaaaaa-0010-4000-8000-00000000000a', 'tc10a_ev1.pdf', 1024, 'application/pdf', repeat('c', 64), 'synthetic/tc10a/ev1.pdf', 'CLEAN', '11111111-1111-4111-8111-111111111111'),
  ('cccccccc-0010-4000-8000-0000000000a2', 'aaaaaaaa-0010-4000-8000-00000000000a', 'tc10a_ev2.pdf', 1024, 'application/pdf', repeat('d', 64), 'synthetic/tc10a/ev2.pdf', 'CLEAN', '22222222-2222-4222-8222-222222222222'),
  ('cccccccc-0010-4000-8000-0000000000b0', 'aaaaaaaa-0010-4000-8000-00000000000b', 'tc10b_spec.pdf', 2048, 'application/pdf', repeat('e', 64), 'synthetic/tc10b/spec.pdf', 'CLEAN', '11111111-1111-4111-8111-111111111111'),
  ('cccccccc-0010-4000-8000-0000000000b1', 'aaaaaaaa-0010-4000-8000-00000000000b', 'tc10b_ev1.pdf', 1024, 'application/pdf', repeat('f', 64), 'synthetic/tc10b/ev1.pdf', 'CLEAN', '11111111-1111-4111-8111-111111111111'),
  ('cccccccc-0010-4000-8000-0000000000b2', 'aaaaaaaa-0010-4000-8000-00000000000b', 'tc10b_ev2.pdf', 1024, 'application/pdf', repeat('1', 64), 'synthetic/tc10b/ev2.pdf', 'CLEAN', '22222222-2222-4222-8222-222222222222'),
  ('cccccccc-0011-4000-8000-000000000001', 'aaaaaaaa-0011-4000-8000-000000000001', 'tc11_spec.pdf', 2048, 'application/pdf', repeat('2', 64), 'synthetic/tc11/spec.pdf', 'CLEAN', '11111111-1111-4111-8111-111111111111'),
  ('cccccccc-0011-4000-8000-000000000002', 'aaaaaaaa-0011-4000-8000-000000000001', 'tc11_pending.pdf', 1024, 'application/pdf', repeat('3', 64), 'synthetic/tc11/pending.pdf', 'PENDING_SCAN', '11111111-1111-4111-8111-111111111111'),
  ('cccccccc-0011-4000-8000-000000000003', 'aaaaaaaa-0011-4000-8000-000000000001', 'tc11_ev1.pdf', 1024, 'application/pdf', repeat('4', 64), 'synthetic/tc11/ev1.pdf', 'CLEAN', '11111111-1111-4111-8111-111111111111'),
  ('cccccccc-0011-4000-8000-000000000004', 'aaaaaaaa-0011-4000-8000-000000000001', 'tc11_ev2.pdf', 1024, 'application/pdf', repeat('5', 64), 'synthetic/tc11/ev2.pdf', 'CLEAN', '22222222-2222-4222-8222-222222222222');

INSERT INTO public.attachment_scan_tokens (token_id, attachment_id, expected_storage_path, expected_sha256_hash, status, expires_at)
VALUES
  ('dddddddd-0011-4000-8000-000000000002', 'cccccccc-0011-4000-8000-000000000002', 'synthetic/tc11/pending.pdf', repeat('3', 64), 'ACTIVE', clock_timestamp() + INTERVAL '1 hour');

INSERT INTO public.inventor_consents (id, disclosure_id, user_id, is_external, share_basis_points, status, signature_evidence_id, verified_at, verified_by_id)
VALUES
  ('bbbbbbbb-0005-4000-8000-000000000001', 'aaaaaaaa-0005-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', FALSE, 5000, 'PENDING', NULL, NULL, NULL),
  ('bbbbbbbb-0006-4000-8000-000000000001', 'aaaaaaaa-0006-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', FALSE, 5000, 'PENDING', NULL, NULL, NULL),
  ('bbbbbbbb-0007-4000-8000-000000000001', 'aaaaaaaa-0007-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', FALSE, 5000, 'VERIFIED', 'cccccccc-0007-4000-8000-000000000001', clock_timestamp(), '55555555-5555-4555-8555-555555555555'),
  ('bbbbbbbb-0008-4000-8000-000000000001', 'aaaaaaaa-0008-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', FALSE, 5000, 'PENDING', NULL, NULL, NULL),
  ('bbbbbbbb-0010-4000-8000-0000000000a1', 'aaaaaaaa-0010-4000-8000-00000000000a', '11111111-1111-4111-8111-111111111111', FALSE, 5000, 'VERIFIED', 'cccccccc-0010-4000-8000-0000000000a1', clock_timestamp(), '55555555-5555-4555-8555-555555555555'),
  ('bbbbbbbb-0010-4000-8000-0000000000a2', 'aaaaaaaa-0010-4000-8000-00000000000a', '22222222-2222-4222-8222-222222222222', FALSE, 5000, 'VERIFIED', 'cccccccc-0010-4000-8000-0000000000a2', clock_timestamp(), '55555555-5555-4555-8555-555555555555'),
  ('bbbbbbbb-0010-4000-8000-0000000000b1', 'aaaaaaaa-0010-4000-8000-00000000000b', '11111111-1111-4111-8111-111111111111', FALSE, 5000, 'VERIFIED', 'cccccccc-0010-4000-8000-0000000000b1', clock_timestamp(), '55555555-5555-4555-8555-555555555555'),
  ('bbbbbbbb-0010-4000-8000-0000000000b2', 'aaaaaaaa-0010-4000-8000-00000000000b', '22222222-2222-4222-8222-222222222222', FALSE, 5000, 'VERIFIED', 'cccccccc-0010-4000-8000-0000000000b2', clock_timestamp(), '55555555-5555-4555-8555-555555555555'),
  ('bbbbbbbb-0010-4000-8000-0000000000b3', 'aaaaaaaa-0010-4000-8000-00000000000b', '33333333-3333-4333-8333-333333333333', FALSE, 1000, 'PENDING', NULL, NULL, NULL),
  ('bbbbbbbb-0011-4000-8000-000000000001', 'aaaaaaaa-0011-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', FALSE, 5000, 'VERIFIED', 'cccccccc-0011-4000-8000-000000000003', clock_timestamp(), '55555555-5555-4555-8555-555555555555'),
  ('bbbbbbbb-0011-4000-8000-000000000002', 'aaaaaaaa-0011-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', FALSE, 5000, 'VERIFIED', 'cccccccc-0011-4000-8000-000000000004', clock_timestamp(), '55555555-5555-4555-8555-555555555555');

-- TC-09 outbox verification query (run after TC-05; verifies event_type, aggregate_type, aggregate_id, and payload disclosure_id)
SELECT event_type, aggregate_type, aggregate_id, payload->>'disclosure_id' AS disclosure_id
FROM public.outbox_messages
WHERE aggregate_type = 'INVENTOR_CONSENT'
  AND aggregate_id = 'bbbbbbbb-0005-4000-8000-000000000001'
  AND event_type = 'INVENTOR_CONSENT_INVITATION_CANCELLED';
```

3. **Fresh Nonce Generation & Fixture Reset:**
   - **Per-Call Nonces:** Every gateway call in `TC-05`–`TC-11` invokes `makeTestAssertion(...)` from §2.3, which generates a fresh 16-byte hex `nonce` (`crypto.randomBytes(16).toString('hex')`), current UTC `timestamp`, and HMAC-SHA256 signature over the exact `scope`, `method`, `path`, `actorId`, sorted `roles`, and `body`. Only `TC-08(d)` intentionally reuses the exact JSONB assertion object from a prior call to verify `auth_internal.consumed_assertion_nonces` replay rejection (`ASSERTION_REPLAY_DETECTED`, `23505`).
   - **Clean Reset Between Runs (as `postgres` on `ipr_m011_verify`, NOT EXECUTED):** Delete test rows in reverse foreign-key order (preserving `portal_users` and `system_secrets`) before re-running the seeding SQL above:
```sql
DELETE FROM auth_internal.consumed_assertion_nonces;
DELETE FROM public.outbox_messages;
DELETE FROM public.attachment_scan_tokens WHERE token_id = 'dddddddd-0011-4000-8000-000000000002';
DELETE FROM public.inventor_consents WHERE disclosure_id IN (
  'aaaaaaaa-0005-4000-8000-000000000001', 'aaaaaaaa-0006-4000-8000-000000000001',
  'aaaaaaaa-0007-4000-8000-000000000001', 'aaaaaaaa-0008-4000-8000-000000000001',
  'aaaaaaaa-0010-4000-8000-00000000000a', 'aaaaaaaa-0010-4000-8000-00000000000b',
  'aaaaaaaa-0011-4000-8000-000000000001'
);
DELETE FROM public.attachments WHERE disclosure_id IN (
  'aaaaaaaa-0005-4000-8000-000000000001', 'aaaaaaaa-0006-4000-8000-000000000001',
  'aaaaaaaa-0007-4000-8000-000000000001', 'aaaaaaaa-0008-4000-8000-000000000001',
  'aaaaaaaa-0010-4000-8000-00000000000a', 'aaaaaaaa-0010-4000-8000-00000000000b',
  'aaaaaaaa-0011-4000-8000-000000000001'
);
DELETE FROM public.disclosures WHERE id IN (
  'aaaaaaaa-0005-4000-8000-000000000001', 'aaaaaaaa-0006-4000-8000-000000000001',
  'aaaaaaaa-0007-4000-8000-000000000001', 'aaaaaaaa-0008-4000-8000-000000000001',
  'aaaaaaaa-0010-4000-8000-00000000000a', 'aaaaaaaa-0010-4000-8000-00000000000b',
  'aaaaaaaa-0011-4000-8000-000000000001'
);
```

4. **Complete Assertion & Invocation Parameters (`TC-10A`, `TC-10B`, `TC-11`, NOT EXECUTED):**
   All calls below execute via `iprAppClient` (database role **`ipr_app`**) using `makeTestAssertion(...)` from §2.3 (fresh 16-byte `nonce` per call) and exact routes/scopes verified from `packages/backend/src/app.ts` and `011_consent_and_attachment_remediation.sql`:
   - **`TC-10A` (`Conn 1` vs `Conn 2`):**
     - `Conn 1` (`a1` — `submit_initial_disclosure_v3`): Role `ipr_app`; `actorId`: `U_PRIMARY` (`11111111-1111-4111-8111-111111111111`); `roles`: `['Student']`; `method`: `'POST'`; `canonicalPath`: `'/api/v1/drafts/aaaaaaaa-0010-4000-8000-00000000000a/submit'` (`app.ts:213,296`); `operationScope`: `'OP_SUBMIT_DISCLOSURE'` (`011:430`); `bodyJson`: `undefined` (empty body, SHA-256 of `''`). Invoke inside `BEGIN; SELECT public.submit_initial_disclosure_v3($1::jsonb, 'aaaaaaaa-0010-4000-8000-00000000000a'::uuid);` and hold before `COMMIT;`.
     - `Conn 2` (`a2` — `cancel_consent_invitation_v1`): Role `ipr_app`; `actorId`: `U_PRIMARY` (`11111111-1111-4111-8111-111111111111`); `roles`: `['Student']`; `method`: `'POST'`; `canonicalPath`: `'/api/v1/consent/cancel'` (`app.ts:249,296`); `operationScope`: `'OP_CANCEL_CONSENT_INVITATION'` (`011:75`); `bodyJson`: `{ consentId: 'bbbbbbbb-0010-4000-8000-0000000000a2' }`. Invoke `SELECT public.cancel_consent_invitation_v1($1::jsonb, 'bbbbbbbb-0010-4000-8000-0000000000a2'::uuid);` while `Conn 1` is open, then `COMMIT;` `Conn 1`.
   - **`TC-10B` (`Conn 1` vs `Conn 2`):**
     - `Conn 1` (`a1` — `cancel_consent_invitation_v1`): Role `ipr_app`; `actorId`: `U_PRIMARY` (`11111111-1111-4111-8111-111111111111`); `roles`: `['Student']`; `method`: `'POST'`; `canonicalPath`: `'/api/v1/consent/cancel'`; `operationScope`: `'OP_CANCEL_CONSENT_INVITATION'`; `bodyJson`: `{ consentId: 'bbbbbbbb-0010-4000-8000-0000000000b3' }`. Invoke inside `BEGIN; SELECT public.cancel_consent_invitation_v1($1::jsonb, 'bbbbbbbb-0010-4000-8000-0000000000b3'::uuid);` and hold before `COMMIT;`.
     - `Conn 2` (`a2` — `submit_initial_disclosure_v3`): Role `ipr_app`; `actorId`: `U_PRIMARY` (`11111111-1111-4111-8111-111111111111`); `roles`: `['Student']`; `method`: `'POST'`; `canonicalPath`: `'/api/v1/drafts/aaaaaaaa-0010-4000-8000-00000000000b/submit'`; `operationScope`: `'OP_SUBMIT_DISCLOSURE'`; `bodyJson`: `undefined`. Invoke `SELECT public.submit_initial_disclosure_v3($1::jsonb, 'aaaaaaaa-0010-4000-8000-00000000000b'::uuid);` while `Conn 1` is open, then `COMMIT;` `Conn 1`.
   - **`TC-11` (`get_attachment_upload_context_v1`, `abandon_attachment_v1`, `submit_initial_disclosure_v3`):**
     - `get_attachment_upload_context_v1`: Role `ipr_app` (`011:283`); `actorId`: `U_PRIMARY` (`11111111-1111-4111-8111-111111111111`); `roles`: `['Student']`; `method`: `'POST'`; `canonicalPath`: `'/api/v1/attachments/cccccccc-0011-4000-8000-000000000002/upload'` (`app.ts:238,296`); `operationScope`: `'OP_UPLOAD_ATTACHMENT'` (`011:196`); `bodyJson`: `undefined` (at the SQL gateway, `verify_and_consume_request_assertion_v1` verifies the signed `body_hash` of `''`; HTTP `app.ts:111` parses raw upload bytes). First call returns the attachment row with `out_token_id = 'dddddddd-0011-4000-8000-000000000002'` and sets `claimed_at` / `claimed_by_actor`; second call (fresh nonce) fails with `INVALID_SCAN_TOKEN`.
     - `abandon_attachment_v1`: Role `ipr_app` (`011:399`); `actorId`: `U_PRIMARY`; `roles`: `['Student']`; `method`: `'POST'`; `operationScope`: `'OP_ABANDON_ATTACHMENT'` (`011:301`); `bodyJson`: `undefined`. Execute in strict order:
       1. *Lock conflict (`55P03`)* — `Conn 1` (`postgres`) runs `BEGIN; SELECT id FROM public.attachments WHERE id = 'cccccccc-0011-4000-8000-000000000002' FOR UPDATE;` and holds the lock. `Conn 2` (`ipr_app`) signs `canonicalPath`: `'/api/v1/attachments/cccccccc-0011-4000-8000-000000000002/abandon'` (`app.ts:242,296`) and calls `abandon_attachment_v1` on `cccccccc-0011-4000-8000-000000000002`; fails immediately with `LOCK_CONFLICT` (SQLSTATE `55P03`, `011:320–322`).
       2. *Release & retry abandonment* — `Conn 1` runs `COMMIT;` (or `ROLLBACK;`) to release the row lock, then `Conn 2` (`ipr_app`, fresh nonce, same exact `canonicalPath`: `'/api/v1/attachments/cccccccc-0011-4000-8000-000000000002/abandon'`) retries `abandon_attachment_v1` on `cccccccc-0011-4000-8000-000000000002`; succeeds (`scan_status = 'ABANDONED'`, token `status = 'EXPIRED'`, `ATTACHMENT_ABANDONED` outbox event emitted).
       3. *`CLEAN` protection (`23514`)* — `ipr_app` signs `canonicalPath`: `'/api/v1/attachments/cccccccc-0011-4000-8000-000000000001/abandon'` and calls `abandon_attachment_v1` on `cccccccc-0011-4000-8000-000000000001` (`CLEAN`); fails with `INVALID_STATE` (`23514`, `011:350–351`).
     - `submit_initial_disclosure_v3`: Role `ipr_app` (`011:582`); `actorId`: `U_PRIMARY`; `roles`: `['Student']`; `method`: `'POST'`; `canonicalPath`: `'/api/v1/drafts/aaaaaaaa-0011-4000-8000-000000000001/submit'`; `operationScope`: `'OP_SUBMIT_DISCLOSURE'`; `bodyJson`: `undefined`. Succeeds after `...0002` is `ABANDONED`, returning `IPR-YYYYMMNNN-XXX`.

---

## 5. Cleanup Procedure (NOT EXECUTED)

```powershell
# Remove temporary injected SQL/helper files and destroy ephemeral container (NOT EXECUTED)
Remove-Item "$env:TEMP\011_rollback_test.sql","$env:TEMP\make-assertion.mjs" -ErrorAction SilentlyContinue
docker stop ipr_m011_verify
```

---

## 6. Risks & Remaining Blockers

1. **Docker Availability:** Requires local Docker daemon when executed.
2. **Approval Required:** Running `TC-01`–`TC-11` requires explicit approval to start the ephemeral container on port `5439`.

---

## 7. Read-Only Boundary Confirmation

- **No database was accessed or modified.**
- **No SQL was executed and no Docker container was created or started.**
- **No migration, source file, configuration, or test file was modified** (only `MIGRATION_011_ISOLATED_POSTGRESQL_TEST_PLAN.md` was updated).
