-- Migration 055: Staff / Intern Workspace (Notes + Multiple Documents) on Patent Cases
BEGIN;

ALTER TABLE public.patent_applications
  ADD COLUMN IF NOT EXISTS staff_note TEXT,
  ADD COLUMN IF NOT EXISTS staff_note_updated_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS public.patent_staff_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patent_application_id UUID NOT NULL REFERENCES public.patent_applications(id) ON DELETE CASCADE,
  file_name VARCHAR(255) NOT NULL,
  file_mime VARCHAR(150) NOT NULL,
  file_bytes BYTEA NOT NULL,
  uploaded_by_name VARCHAR(200),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_patent_staff_docs_patent_id
  ON public.patent_staff_documents(patent_application_id, created_at DESC);

GRANT SELECT, INSERT, DELETE ON public.patent_staff_documents TO ipr_app;
GRANT ALL ON public.patent_staff_documents TO ipr_definer;

CREATE OR REPLACE FUNCTION public.get_staff_workspace_v1(p_assertion JSONB, p_patent_application_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_app RECORD;
    v_docs JSONB;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_VIEW_PATENT_WORKFLOW');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Legal', 'Administrator']);

    SELECT staff_note, staff_note_updated_at INTO v_app
    FROM public.patent_applications
    WHERE id = p_patent_application_id;

    SELECT COALESCE(jsonb_agg(
        jsonb_build_object(
            'id', d.id,
            'fileName', d.file_name,
            'fileMime', d.file_mime,
            'uploadedBy', d.uploaded_by_name,
            'createdAt', d.created_at
        ) ORDER BY d.created_at DESC
    ), '[]'::jsonb)
    INTO v_docs
    FROM public.patent_staff_documents d
    WHERE d.patent_application_id = p_patent_application_id;

    RETURN jsonb_build_object(
        'note', COALESCE(v_app.staff_note, ''),
        'noteUpdatedAt', v_app.staff_note_updated_at,
        'documents', v_docs
    );
END;
$$;

ALTER FUNCTION public.get_staff_workspace_v1(JSONB, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.get_staff_workspace_v1(JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_staff_workspace_v1(JSONB, UUID) TO ipr_app;

CREATE OR REPLACE FUNCTION public.save_staff_note_v1(p_assertion JSONB, p_patent_application_id UUID, p_note TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_roles TEXT[];
    v_legal_class TEXT;
    v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_VIEW_PATENT_WORKFLOW');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Legal', 'Administrator']);

    SELECT roles, legal_classification INTO v_roles, v_legal_class FROM public.portal_users WHERE id = v_actor_id;
    IF NOT ('Administrator' = ANY(COALESCE(v_roles, ARRAY[]::TEXT[]))) AND v_legal_class = 'INTERN' THEN
        RAISE EXCEPTION 'FORBIDDEN: Only Administrator or Legal Officer can edit the staff note' USING ERRCODE = 'insufficient_privilege';
    END IF;

    UPDATE public.patent_applications
    SET staff_note = NULLIF(btrim(COALESCE(p_note, '')), ''),
        staff_note_updated_at = v_now
    WHERE id = p_patent_application_id;

    RETURN jsonb_build_object('note', COALESCE(NULLIF(btrim(COALESCE(p_note, '')), ''), ''), 'noteUpdatedAt', v_now);
END;
$$;

ALTER FUNCTION public.save_staff_note_v1(JSONB, UUID, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.save_staff_note_v1(JSONB, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_staff_note_v1(JSONB, UUID, TEXT) TO ipr_app;

COMMIT;
