# P0.1 Supplementary Review — Migration Runner Transaction Safety

**Project:** Parul University IPR Portal (`D:\GitHub\IPR-Parul University`)  
**Target Migration:** `packages/backend/migrations/011_consent_and_attachment_remediation.sql`  
**Date:** November 28, 2026  
**Review Mode:** Strictly Read-Only (No database accessed, no migration executed, no files modified)

---

## 1. Executive Verdict

**VERDICT: `ATOMIC EXECUTION NOT GUARANTEED`**

Verified repository inspection proves that **no programmatic migration runner, migration CLI script, CI migration workflow, or database migration-tracking table exists** in `D:\GitHub\IPR-Parul University`. Because migrations are executed externally/manually (e.g., via `psql` or a SQL GUI) and `packages/backend/migrations/011_consent_and_attachment_remediation.sql` has **no explicit `BEGIN; ... COMMIT;` wrapper**, atomic execution is **not guaranteed**. If executed with default `psql` autocommit behavior, a mid-file failure can leave the database in a partially migrated, inconsistent state.

---

## 2. Actual Migration Execution Paths

1. **Application / Package Scripts (`package.json`, `packages/backend/package.json`):**
   - **VERIFIED:** No `migrate` script exists in root `package.json` (`lines 9–14`) or `packages/backend/package.json` (`lines 6–13`).
   - **VERIFIED:** No migration library (`node-pg-migrate`, `knex`, `prisma`, `typeorm`, `umzug`, etc.) is installed in `packages/backend/package.json` (`lines 14–41`).
2. **Backend Source & Scripts (`packages/backend/src/`):**
   - **VERIFIED:** `packages/backend/src/scripts/` contains only `test-email.ts`.
   - **VERIFIED:** `git grep` across `packages/backend/src/` for `pool.connect`, `BEGIN`, `COMMIT`, `ROLLBACK`, `psql`, `single-transaction`, `ON_ERROR_STOP`, and `schema_migrations` returned **0 matches**.
3. **CI / Shell / PowerShell Scripts:**
   - **VERIFIED:** `.github/` does not exist in the repository. No `.ps1`, `.sh`, or `.bat` migration scripts exist in the tracked working tree.
4. **Static Verification Only (`packages/backend/tests/migrations.spec.ts`):**
   - **VERIFIED:** `migrations.spec.ts` (`lines 1–448`) only reads `.sql` files with `fs.readFileSync` and performs string assertions; it never connects to PostgreSQL or executes SQL.
5. **Resulting Actual Path:**
   - **VERIFIED / INFERRED FROM ABSENCE:** Migrations `001`–`010` are applied **manually/externally** (e.g., via `psql` CLI or GUI client such as pgAdmin). No single standardized invocation command is codified in the repository.

---

## 3. File Paths and Line Numbers Inspected

- `package.json` (`lines 1–18`): Only `build`, `test`, `lint`, `typecheck` scripts.
- `packages/backend/package.json` (`lines 1–42`): Only `dev`, `build`, `start`, `typecheck`, `test`, `lint` scripts; `pg` (`^8.23.1`) is used only by runtime pools, not a migrator.
- `packages/backend/src/scripts/test-email.ts` (`lines 1–21`): Only script in `src/scripts/`.
- `packages/backend/tests/migrations.spec.ts` (`lines 1–60`, `385–448`): Static file assertions only.
- `packages/backend/migrations/001_roles_schemas.sql` through `011_consent_and_attachment_remediation.sql`: `git grep "^BEGIN;\|^COMMIT;"` confirmed **0 files** contain top-level `BEGIN;` / `COMMIT;` transaction wrappers.

---

## 4. Transaction Lifecycle for Every Execution Path

Because no in-repo runner exists, behavior depends entirely on how the operator invokes PostgreSQL externally:

- **Path A — Standard `psql -f packages/backend/migrations/011_consent_and_attachment_remediation.sql` (Default Autocommit):**
  - Each top-level SQL statement is committed immediately upon completion.
  - **Not atomic.** A failure at statement N leaves statements `1..(N-1)` permanently committed.
- **Path B — Hardened `psql -v ON_ERROR_STOP=1 --single-transaction -f ...`:**
  - `psql` wraps the entire file in `BEGIN; ... COMMIT;` over a single connection and halts + rolls back on the first error.
  - **Atomic**, but relies entirely on operator discipline rather than code enforcement.
- **Path C — GUI Clients (e.g., pgAdmin Query Tool):**
  - Default behavior in pgAdmin is autocommit enabled; executing the whole script executes statements sequentially without an implicit multi-statement transaction unless wrapped in `BEGIN; ... COMMIT;`.

---

## 5. Error and Rollback Behavior

- Without `--single-transaction` or explicit `BEGIN; ... COMMIT;`:
  - `psql` **continues** executing subsequent statements after an error unless `-v ON_ERROR_STOP=1` is passed.
  - If `011:28` (`DROP CONSTRAINT IF EXISTS chk_inventor_consents_status`) succeeds and `011:31` (`ADD CONSTRAINT`) fails (for example, if existing data violated a constraint), `chk_inventor_consents_status` would remain **dropped** in the live database.
  - Similarly, if `011:38` (`DROP CONSTRAINT IF EXISTS chk_attachments_scan_status`) succeeds and `011:41` fails, `attachments.scan_status` would be left unconstrained.

---

## 6. Migration Tracking Behavior

- **VERIFIED:** No `schema_migrations` or migration-history table is created by `001`–`011`, and the confirmed `ipr_local_dev` baseline contains only the 16 application/auth tables (`5` in `auth_internal`, `11` in `public`).
- Because there is no tracking table:
  - Applied status is tracked externally/manually.
  - A failed migration cannot be automatically detected as partially applied.
  - Re-running `011` after a partial failure is only safe for statements guarded by `IF NOT EXISTS` / `CREATE OR REPLACE` (`011:48–53, 58–548`), whereas `REVOKE`/`GRANT` and `DROP/ADD CONSTRAINT` depend on clean state.

---

## 7. Compatibility of Migration 011 with PostgreSQL Transactions

**VERIFIED:** Every statement in `packages/backend/migrations/011_consent_and_attachment_remediation.sql` is **100% compatible** with executing inside a single PostgreSQL transaction:
- `ALTER TABLE ... DROP CONSTRAINT IF EXISTS` (`011:28, 38`) — transactional in PostgreSQL.
- `ALTER TABLE ... ADD CONSTRAINT` (`011:31, 41`) — transactional in PostgreSQL.
- `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` (`011:48–50`) — transactional in PostgreSQL.
- `CREATE INDEX IF NOT EXISTS` (`011:52–53`) — non-`CONCURRENTLY`, so it is transactional in PostgreSQL.
- `CREATE OR REPLACE FUNCTION` (`011:58, 139, 254, 370`) — transactional in PostgreSQL.
- `ALTER FUNCTION ... OWNER TO ipr_definer` (`011:132, 247, 363, 546`) — transactional in PostgreSQL.
- `REVOKE` / `GRANT` (`011:133–134, 248–249, 364–365, 547–548`) — transactional in PostgreSQL.

No non-transactional statements (such as `CREATE INDEX CONCURRENTLY`, `VACUUM`, or `ALTER SYSTEM`) are present in `011`.

---

## 8. Is the Absence of `BEGIN; ... COMMIT;` a Real Defect?

**YES — CONFIRMED REAL DEFECT (Not Mitigated by Any Runner).**

Because the repository has no migration runner enforcing `BEGIN; ... COMMIT;` and relies on external execution, omitting `BEGIN;` and `COMMIT;` inside `011_consent_and_attachment_remediation.sql` exposes `ipr_local_dev` (and any future environment) to partial-execution risk whenever an operator runs `psql -f` or a GUI query tool without manual transaction flags.

---

## 9. Differences Between Local, CI, and Deployment Execution

- **Local Development:** Manual/external execution (no script in `package.json`).
- **Tests (`vitest`):** Static file inspection only (`migrations.spec.ts`); no SQL execution.
- **CI / Deployment:** No `.github/` workflows or deployment migration scripts exist in the repository; behavior in CI/deployment is currently undefined/manual.

---

## 10. Exact Recommended Remediation (Not Implemented)

1. **Immediate Fix for Migration `011` (Minimal):**
   - Wrap `packages/backend/migrations/011_consent_and_attachment_remediation.sql` in explicit `BEGIN;` (top) and `COMMIT;` (bottom), **and** mandate executing via:
     `psql -v ON_ERROR_STOP=1 --single-transaction -f packages/backend/migrations/011_consent_and_attachment_remediation.sql`
2. **Strategic Fix (Recommended for P0/P1):**
   - Introduce a repository-owned transactional TypeScript migration runner (using a single `pg` client with `BEGIN` / `COMMIT` / `ROLLBACK`) and a `public.schema_migrations` (or `auth_internal.schema_migrations`) table recording filename, SHA-256 checksum, and `applied_at` inside the **same** transaction as the migration SQL.

---

## 11. Read-Only Boundary Confirmation

- **No database was connected to or queried** during this review.
- **Migration `011` was NOT applied** or executed.
- **No existing files, SQL migrations, `.env` files, dependencies, tests, or Git state were modified** (only this report `MIGRATION_RUNNER_TRANSACTION_REVIEW.md` was created).
