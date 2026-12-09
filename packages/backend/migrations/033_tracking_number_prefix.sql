-- Migration 033: tracking numbers start with "P-" instead of "IPR-" (IPR-202612000-ABC becomes P-202612000-ABC).
-- Only the prefix changes: for new submissions, and for numbers already issued. The audit log is append-only, so
-- its past entries keep the old form. Safe to run again.

BEGIN;

-- 1. Every function that builds a tracking number. pg_get_functiondef + CREATE OR REPLACE keeps each function's
--    body, owner and grants; only the prefix literal changes.
DO $$
DECLARE
    v_fn RECORD;
BEGIN
    FOR v_fn IN
        SELECT p.oid
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname IN ('public', 'auth_internal') AND p.prosrc LIKE '%:= ''IPR-'' ||%'
    LOOP
        EXECUTE replace(pg_get_functiondef(v_fn.oid), ':= ''IPR-'' ||', ':= ''P-'' ||');
    END LOOP;

    IF NOT EXISTS (
        SELECT 1 FROM pg_proc
        WHERE proname = 'submit_initial_disclosure_v3' AND prosrc LIKE '%:= ''P-'' ||%'
    ) THEN
        RAISE EXCEPTION 'TRACKING_PREFIX_NOT_APPLIED';
    END IF;
END $$;

-- 2. Numbers already issued, and the places that copied them. The pattern matches only a complete number
--    (IPR-, year and month, sequence, three characters), so other text containing "IPR" is untouched.
UPDATE public.disclosures
SET tracking_number = 'P-' || substr(tracking_number, 5)
WHERE tracking_number ~ '^IPR-[0-9]{9,}-[A-Z0-9]{3}$';

UPDATE public.support_messages
SET tracking_number = 'P-' || substr(btrim(tracking_number), 5)
WHERE btrim(tracking_number) ~* '^IPR-[0-9]{9,}-[A-Z0-9]{3}$';

-- In-app notifications quote the number and link to it.
UPDATE public.notifications
SET title = regexp_replace(title, 'IPR-([0-9]{9,}-[A-Z0-9]{3})', 'P-\1', 'g'),
    body = regexp_replace(body, 'IPR-([0-9]{9,}-[A-Z0-9]{3})', 'P-\1', 'g'),
    link = regexp_replace(link, 'IPR-([0-9]{9,}-[A-Z0-9]{3})', 'P-\1', 'g')
WHERE concat_ws(' ', title, body, link) ~ 'IPR-[0-9]{9,}-[A-Z0-9]{3}';

-- Emails still waiting to be sent.
UPDATE public.outbox_tasks
SET payload = regexp_replace(payload::text, 'IPR-([0-9]{9,}-[A-Z0-9]{3})', 'P-\1', 'g')::jsonb
WHERE status <> 'COMPLETED' AND payload::text ~ 'IPR-[0-9]{9,}-[A-Z0-9]{3}';

COMMIT;
