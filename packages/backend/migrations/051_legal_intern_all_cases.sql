-- Migration 051: Allow Staff / Intern (legal_classification = 'INTERN') to view and work on all patent cases
-- without requiring per-case assignment.
BEGIN;

CREATE OR REPLACE FUNCTION auth_internal.case_capacity_v1(p_actor UUID, p_disclosure_id UUID, p_assigned_legal UUID)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_roles TEXT[];
    v_class VARCHAR(20);
    v_primary UUID;
BEGIN
    SELECT roles, legal_classification INTO v_roles, v_class FROM public.portal_users WHERE id = p_actor AND status = 'ACTIVE';
    IF v_roles IS NULL THEN RETURN NULL; END IF;
    IF 'Administrator' = ANY(v_roles) THEN RETURN 'ADMIN'; END IF;
    IF 'Legal' = ANY(v_roles) AND v_class = 'INTERN' AND p_assigned_legal IS NOT NULL THEN
        RETURN 'LEGAL';
    END IF;
    IF 'Legal' = ANY(v_roles) AND p_assigned_legal IS NOT DISTINCT FROM p_actor
       AND auth_internal.is_active_legal_assignee_v1(p_disclosure_id, p_actor) THEN
        RETURN 'LEGAL';
    END IF;
    SELECT primary_inventor_id INTO v_primary FROM public.disclosures WHERE id = p_disclosure_id;
    IF v_primary = p_actor THEN RETURN 'INVENTOR'; END IF;
    RETURN NULL;
END;
$$;
ALTER FUNCTION auth_internal.case_capacity_v1(UUID, UUID, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.case_capacity_v1(UUID, UUID, UUID) FROM PUBLIC;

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
      AND p.proname IN ('list_patent_applications_v1', 'list_case_overview_v1', 'get_patent_application_v1', 'get_disclosure_v1', 'get_disclosure_attachments_v1', 'list_disclosures_v1')
  LOOP
    SELECT pg_get_functiondef(r.oid) INTO v_def;
    IF v_def IS NOT NULL AND v_def NOT LIKE '%INTERN_HIDE_TAKEN_OVER%' THEN
      v_def := replace(
        v_def,
        '''Administrator'' = ANY(v_roles)',
        '(''Administrator'' = ANY(v_roles) OR (''Legal'' = ANY(v_roles) AND EXISTS (SELECT 1 FROM public.portal_users pu WHERE pu.id = v_actor_id AND pu.legal_classification = ''INTERN'')))'
      );
      -- Ensure INTERN uses the dedicated WHEN branch (excluding taken-over/unassigned cases)
      v_def := replace(
        v_def,
        'WHEN v_is_admin THEN (d.status <> ''DRAFT'' OR lc.case_id IS NOT NULL)',
        'WHEN ''Administrator'' = ANY(v_roles) THEN (d.status <> ''DRAFT'' OR lc.case_id IS NOT NULL)
                WHEN ''Legal'' = ANY(v_roles) AND EXISTS (SELECT 1 FROM public.portal_users pu WHERE pu.id = v_actor_id AND pu.legal_classification = ''INTERN'') THEN (lc.case_id IS NOT NULL AND lc.assigned_legal_officer_id IS NOT NULL) /* INTERN_HIDE_TAKEN_OVER */'
      );
      EXECUTE v_def;
    END IF;
  END LOOP;
END $$;

COMMIT;
