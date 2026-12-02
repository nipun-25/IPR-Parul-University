# Pre-deploy audit (IPR Portal)

Scope: settings, secrets, storage, scanner, mail, worker, dependencies. Static review of code and config plus read-only checks. Nothing was changed. Date: 2026-12-02.

## Blockers (fix before any public deployment)

1. **Next.js 14.2.35 has critical and high advisories** (unauthenticated remote code execution, denial of service, SSRF, middleware bypass). Fixed versions start at Next 15.5.15 (15.x). This is a major upgrade and needs the owner's decision plus a full re-test. `cross-spawn` (critical, Windows only) and `postcss` (high) also appear.
2. **A database dump is published on public GitHub.** `ipr_local_dev_pre_014.dump` was added in commit `c58791f` and is on `origin/main`. It is a compressed custom-format dump, so I could not read its rows. The project notes say it holds secrets and password hashes. Needed: owner approval to remove it from history (rewrite and force-push), then treat every credential from that time as exposed and rotate it (database role passwords, `BFF_SHARED_SECRET`, `CSRF_SECRET`, SMTP password, and the password of every user account that existed then). Deleting the file in a new commit is not enough. The two `admin_*_definition.txt` files and the empty `dir` file at the repo root should also be reviewed and removed.
3. **No hosting plan or deployment files exist** (no Docker by decision, no service definitions, no reverse proxy or HTTPS configuration, no backup plan).

## Important (fix or decide before launch)

4. Frontend sends only `Referrer-Policy`. No `Content-Security-Policy`, `X-Frame-Options` / `frame-ancestors`, `X-Content-Type-Options` or HSTS on the pages users see. The backend uses helmet; the Next.js side does not. HSTS and TLS can live in the reverse proxy.
5. Rate limiting is in memory per process (documented in its own source). Fine for one backend instance; it resets on restart and does not share across instances.
6. `DB_PASSWORD` defaults to the string `placeholder_secret` when unset. In production it should be required, not defaulted.
7. Mail: the example config points at `smtp.gmail.com` with a personal-style test address. A University mail relay or a verified sender is needed; delivery has not been tested against a real server.
8. Real file scanning: ClamAV is reachable here on port 3310, and production rejects the test scanner. ClamAV must run as a service in production, with signature updates enabled. Files are limited to 25 MB.
9. Backups: nothing covers the database or the `STORAGE_ROOT` folder. Both must be backed up together.
10. CI runs the dependency audit as report-only, so the advisories above do not fail the build.

## Checked and fine

- Production settings are validated at startup: real scanner required, `STORAGE_ROOT`, worker and scanner passwords required, `CSRF_SECRET` separate from `BFF_SHARED_SECRET` and at least 32 characters, no blind `TRUST_PROXY=true`, database TLS and CA file required, credentials not reused across roles.
- Secrets: `.env` and `.env.local` are git-ignored and were never committed. Only `.env.example` is tracked. No `.pem` or `.key` files in history.
- Session cookie: `HttpOnly`, `SameSite=Lax`, `Secure` in production. Session extraction ignores mock headers.
- Uploads: stored in a private filesystem folder (`storage/` is git-ignored), scanned, checksummed, quarantined until clean.
- Outbox worker runs inside the backend process under its own `ipr_worker` role. If its password is missing it logs and emails stay queued. It shuts down cleanly on SIGTERM.
- Tests: backend 597, frontend 380, shared 66 passing; typecheck and lint clean; CI runs them.

## Not verified here

- Real email delivery, production database TLS, a production build run (`next build` + `node dist`), load behaviour, HTTPS and proxy behaviour.
- Contents of the dump (cannot be read without restoring it).
