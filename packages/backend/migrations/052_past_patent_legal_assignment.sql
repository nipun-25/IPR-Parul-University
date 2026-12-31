-- Migration 052: Backfill disclosure_legal_assignments for imported past patents
-- and ensure future imports create the active assignment row automatically.
BEGIN;

INSERT INTO public.disclosure_legal_assignments (
  disclosure_id,
  assigned_user_id,
  assignment_type,
  status,
  assigned_by_id,
  assigned_at
)
SELECT
  pa.disclosure_id,
  pa.assigned_legal_officer_id,
  CASE WHEN pu.legal_classification = 'EXTERNAL' THEN 'EXTERNAL_LEGAL' ELSE 'INTERNAL_LEGAL' END,
  'ACTIVE',
  COALESCE(
    (SELECT id FROM public.portal_users WHERE 'Administrator' = ANY(roles) AND status = 'ACTIVE' ORDER BY created_at ASC LIMIT 1),
    pa.assigned_legal_officer_id
  ),
  pa.created_at
FROM public.patent_applications pa
JOIN public.portal_users pu ON pu.id = pa.assigned_legal_officer_id
WHERE pa.assigned_legal_officer_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM public.disclosure_legal_assignments dla
    WHERE dla.disclosure_id = pa.disclosure_id
      AND dla.status = 'ACTIVE'
  );

DO $$
DECLARE
  v_def TEXT;
BEGIN
  SELECT pg_get_functiondef(p.oid)
    INTO v_def
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'import_past_patent_v1'
   LIMIT 1;

  IF v_def IS NOT NULL AND v_def NOT LIKE '%disclosure_legal_assignments%' THEN
    v_def := replace(
      v_def,
      'RETURN v_patent_id;',
      $ins$IF p_legal_officer_id IS NOT NULL THEN
        INSERT INTO public.disclosure_legal_assignments (
          disclosure_id, assigned_user_id, assignment_type, status, assigned_by_id, assigned_at
        )
        SELECT
          v_disclosure_id,
          p_legal_officer_id,
          CASE WHEN pu.legal_classification = 'EXTERNAL' THEN 'EXTERNAL_LEGAL' ELSE 'INTERNAL_LEGAL' END,
          'ACTIVE',
          v_actor_id,
          clock_timestamp()
        FROM public.portal_users pu
        WHERE pu.id = p_legal_officer_id
        ON CONFLICT DO NOTHING;
    END IF;
    RETURN v_patent_id;$ins$
    );
    EXECUTE v_def;
  END IF;

  SELECT pg_get_functiondef(p.oid)
    INTO v_def
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'list_case_overview_v1'
   LIMIT 1;

  IF v_def IS NOT NULL AND v_def NOT LIKE '%COALESCE(d.tracking_number, lc.application_number)%' THEN
    v_def := replace(
      v_def,
      'pa.disclosure_id, pa.id AS case_id, pa.current_stage, pa.assigned_legal_officer_id, pa.updated_at AS case_updated_at',
      'pa.disclosure_id, pa.id AS case_id, pa.current_stage, pa.assigned_legal_officer_id, pa.updated_at AS case_updated_at, pa.application_number'
    );
    v_def := replace(
      v_def,
      'SELECT d.id AS disclosure_id, d.tracking_number,',
      'SELECT d.id AS disclosure_id, COALESCE(d.tracking_number, lc.application_number) AS tracking_number,'
    );
    EXECUTE v_def;
  END IF;
END $$;

COMMIT;
