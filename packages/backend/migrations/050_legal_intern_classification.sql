-- Migration 050: Add 'INTERN' (Staff / Intern) to portal_users.legal_classification
-- and allow assignment_note on disclosure_legal_assignments.
BEGIN;

ALTER TABLE public.portal_users
  DROP CONSTRAINT IF EXISTS chk_portal_users_legal_classification;

ALTER TABLE public.portal_users
  ADD CONSTRAINT chk_portal_users_legal_classification
  CHECK (
    (
      'Legal' = ANY(roles)
      AND legal_classification IS NOT NULL
      AND legal_classification IN ('INTERNAL', 'EXTERNAL', 'INTERN')
    )
    OR (
      NOT ('Legal' = ANY(roles))
      AND legal_classification IS NULL
    )
  );

ALTER TABLE public.disclosure_legal_assignments
  ADD COLUMN IF NOT EXISTS assignment_note TEXT NULL;

DO $$
DECLARE
  r RECORD;
  v_def TEXT;
BEGIN
  FOR r IN
    SELECT p.oid
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('admin_create_user_v1', 'admin_update_user_v1')
  LOOP
    SELECT pg_get_functiondef(r.oid) INTO v_def;
    IF v_def IS NOT NULL AND v_def NOT LIKE '%''INTERN''%' THEN
      v_def := replace(v_def, $q$('INTERNAL', 'EXTERNAL')$q$, $q$('INTERNAL', 'EXTERNAL', 'INTERN')$q$);
      EXECUTE v_def;
    END IF;
  END LOOP;
END $$;

COMMIT;
