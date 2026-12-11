-- Migration 035: NAAC and NIRF patent reports.
-- Both formats need facts the portal did not record: publication and grant number/date, applicant, assignee and
-- a source proof link. They are entered on the case page by the Administrator or the assigned Authorized
-- Signatory; a report leaves a cell blank when its fact has not been entered. Safe to run again.

BEGIN;

ALTER TABLE public.patent_applications ADD COLUMN IF NOT EXISTS publication_number VARCHAR(128) NULL;
ALTER TABLE public.patent_applications ADD COLUMN IF NOT EXISTS publication_date DATE NULL;
ALTER TABLE public.patent_applications ADD COLUMN IF NOT EXISTS grant_number VARCHAR(128) NULL;
ALTER TABLE public.patent_applications ADD COLUMN IF NOT EXISTS grant_date DATE NULL;
ALTER TABLE public.patent_applications ADD COLUMN IF NOT EXISTS applicant_name VARCHAR(500) NULL;
ALTER TABLE public.patent_applications ADD COLUMN IF NOT EXISTS assignee_name VARCHAR(500) NULL;
ALTER TABLE public.patent_applications ADD COLUMN IF NOT EXISTS source_proof_url VARCHAR(2000) NULL;

CREATE OR REPLACE FUNCTION public.get_patent_publication_details_v1(p_assertion JSONB, p_patent_application_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_app RECORD;
    v_capacity TEXT;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_GENERATE_FORMS');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Legal', 'Administrator']);
    SELECT * INTO v_app FROM public.patent_applications WHERE id = p_patent_application_id;
    IF FOUND THEN
        v_capacity := auth_internal.case_capacity_v1(v_actor_id, v_app.disclosure_id, v_app.assigned_legal_officer_id);
    END IF;
    IF v_capacity IS NULL OR v_capacity = 'INVENTOR' THEN
        RAISE EXCEPTION 'FORBIDDEN: Not permitted to view this case' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN jsonb_build_object(
        'publicationNumber', v_app.publication_number, 'publicationDate', v_app.publication_date,
        'grantNumber', v_app.grant_number, 'grantDate', v_app.grant_date,
        'applicantName', v_app.applicant_name, 'assigneeName', v_app.assignee_name,
        'sourceProofUrl', v_app.source_proof_url);
END;
$$;
ALTER FUNCTION public.get_patent_publication_details_v1(JSONB, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.get_patent_publication_details_v1(JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_patent_publication_details_v1(JSONB, UUID) TO ipr_app;

CREATE OR REPLACE FUNCTION public.set_patent_publication_details_v1(
    p_assertion JSONB, p_patent_application_id UUID,
    p_publication_number TEXT, p_publication_date DATE, p_grant_number TEXT, p_grant_date DATE,
    p_applicant_name TEXT, p_assignee_name TEXT, p_source_proof_url TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_app RECORD;
    v_capacity TEXT;
    v_url TEXT := NULLIF(btrim(COALESCE(p_source_proof_url, '')), '');
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_SET_FILING_DETAILS');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Legal', 'Administrator']);
    IF p_publication_date > CURRENT_DATE OR p_grant_date > CURRENT_DATE THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: A publication or grant date cannot be in the future';
    END IF;
    IF v_url IS NOT NULL AND v_url !~ '^https?://\S+$' THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: The source proof must be a full http or https address';
    END IF;

    SELECT * INTO v_app FROM public.patent_applications WHERE id = p_patent_application_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Patent application "%" does not exist', p_patent_application_id;
    END IF;
    v_capacity := auth_internal.case_capacity_v1(v_actor_id, v_app.disclosure_id, v_app.assigned_legal_officer_id);
    IF v_capacity IS NULL OR v_capacity = 'INVENTOR' THEN
        RAISE EXCEPTION 'FORBIDDEN: Not permitted to record publication details for this case' USING ERRCODE = 'insufficient_privilege';
    END IF;

    UPDATE public.patent_applications
    SET publication_number = NULLIF(btrim(COALESCE(p_publication_number, '')), ''), publication_date = p_publication_date,
        grant_number = NULLIF(btrim(COALESCE(p_grant_number, '')), ''), grant_date = p_grant_date,
        applicant_name = NULLIF(btrim(COALESCE(p_applicant_name, '')), ''),
        assignee_name = NULLIF(btrim(COALESCE(p_assignee_name, '')), ''),
        source_proof_url = v_url, updated_at = clock_timestamp()
    WHERE id = p_patent_application_id;

    PERFORM auth_internal.write_audit_v1(v_actor_id, 'PUBLICATION_DETAILS_SET', 'PATENT_APPLICATION', p_patent_application_id,
        jsonb_build_object('publicationNumber', p_publication_number, 'publicationDate', p_publication_date,
                           'grantNumber', p_grant_number, 'grantDate', p_grant_date));
END;
$$;
ALTER FUNCTION public.set_patent_publication_details_v1(JSONB, UUID, TEXT, DATE, TEXT, DATE, TEXT, TEXT, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.set_patent_publication_details_v1(JSONB, UUID, TEXT, DATE, TEXT, DATE, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_patent_publication_details_v1(JSONB, UUID, TEXT, DATE, TEXT, DATE, TEXT, TEXT, TEXT) TO ipr_app;

-- Every case that has reached Filing, for the Administrator. Passing a format records an export in the audit log.
CREATE OR REPLACE FUNCTION public.get_patent_report_v1(p_assertion JSONB, p_ids UUID[] DEFAULT NULL, p_format TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_rows JSONB;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_PATENT_REPORT');
    PERFORM auth_internal.verify_actor_role_context(v_actor_id, 'Administrator');

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'id', pa.id, 'trackingNumber', d.tracking_number,
               'title', COALESCE(NULLIF(btrim(COALESCE(d.pidcs_data->>'title', '')), ''), d.title),
               'currentStage', pa.current_stage,
               'applicationNumber', pa.application_number, 'filingDate', pa.filing_date,
               'publicationNumber', pa.publication_number, 'publicationDate', pa.publication_date,
               'grantNumber', pa.grant_number, 'grantDate', pa.grant_date,
               'applicantName', pa.applicant_name, 'assigneeName', pa.assignee_name,
               'sourceProofUrl', pa.source_proof_url,
               'inventors', COALESCE((
                   SELECT jsonb_agg(n.name ORDER BY n.rank, n.ord)
                   FROM (SELECT COALESCE(NULLIF(btrim(concat_ws(' ', NULLIF(btrim(e.value->>'firstName'), ''),
                                    NULLIF(btrim(e.value->>'middleName'), ''), NULLIF(btrim(e.value->>'lastName'), ''))), ''),
                                    NULLIF(btrim(e.value->>'externalName'), '')) AS name,
                                CASE WHEN COALESCE((e.value->>'isPrimary')::boolean, FALSE) THEN 0 ELSE 1 END AS rank, e.ord
                         FROM jsonb_array_elements(CASE WHEN jsonb_typeof(d.pidcs_data->'inventors') = 'array' THEN d.pidcs_data->'inventors' ELSE '[]'::jsonb END)
                              WITH ORDINALITY AS e(value, ord)) n
                   WHERE n.name IS NOT NULL), '[]'::jsonb),
               'institutes', COALESCE((
                   SELECT jsonb_agg(DISTINCT btrim(e.value->>'institute'))
                   FROM jsonb_array_elements(CASE WHEN jsonb_typeof(d.pidcs_data->'inventors') = 'array' THEN d.pidcs_data->'inventors' ELSE '[]'::jsonb END) AS e(value)
                   WHERE NULLIF(btrim(COALESCE(e.value->>'institute', '')), '') IS NOT NULL), '[]'::jsonb),
               -- When the portal moved the case on; used only to filter a case whose official date is not entered yet.
               'filedStageOn', (SELECT min(h.transitioned_at)::date FROM public.patent_stage_history h WHERE h.patent_application_id = pa.id AND h.to_stage = 'FILING'),
               'publishedStageOn', (SELECT min(h.transitioned_at)::date FROM public.patent_stage_history h WHERE h.patent_application_id = pa.id AND h.to_stage = 'PUBLISHING')
           ) ORDER BY pa.created_at, pa.id), '[]'::jsonb)
    INTO v_rows
    FROM public.patent_applications pa
    JOIN public.disclosures d ON d.id = pa.disclosure_id
    WHERE pa.current_stage IN ('FILING', 'PUBLISHING', 'FER', 'HEARING', 'GRANTED')
      AND (p_ids IS NULL OR pa.id = ANY(p_ids));

    IF p_format IS NOT NULL THEN
        PERFORM auth_internal.write_audit_v1(v_actor_id, 'PATENT_REPORT_EXPORTED', 'PATENT_REPORT', v_actor_id,
            jsonb_build_object('format', p_format, 'cases', jsonb_array_length(v_rows)));
    END IF;
    RETURN v_rows;
END;
$$;
ALTER FUNCTION public.get_patent_report_v1(JSONB, UUID[], TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.get_patent_report_v1(JSONB, UUID[], TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_patent_report_v1(JSONB, UUID[], TEXT) TO ipr_app;

COMMIT;
