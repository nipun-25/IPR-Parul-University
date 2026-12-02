-- Migration 024: Phase 8c — the disclosure dossier (full disclosure as Word / PDF).
--
-- get_dossier_v1: one read-and-audit call (an assertion is single use). Anyone who may view the disclosure
-- (administrator, primary inventor, assigned reviewer, consenting co-inventor, Legal officer assigned to
-- its case) may download it. Returns the disclosure as the inventor entered it plus the attachment list,
-- and writes DOSSIER_DOWNLOADED to the audit log with the format. Nothing is invented here.

BEGIN;

CREATE OR REPLACE FUNCTION public.get_dossier_v1(p_assertion JSONB, p_disclosure_id UUID, p_format TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_roles TEXT[];
    v_status VARCHAR(50);
    v_d RECORD;
    v_ok BOOLEAN := FALSE;
    v_attachments JSONB;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_DOWNLOAD_DOSSIER');

    IF p_format IS NULL OR p_format NOT IN ('pdf', 'docx') THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: The dossier format must be pdf or docx';
    END IF;

    SELECT roles, status INTO v_roles, v_status FROM public.portal_users WHERE id = v_actor_id;
    IF NOT FOUND OR v_status <> 'ACTIVE' THEN
        RAISE EXCEPTION 'FORBIDDEN: Not permitted to download this dossier' USING ERRCODE = 'insufficient_privilege';
    END IF;

    SELECT * INTO v_d FROM public.disclosures WHERE id = p_disclosure_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Disclosure does not exist';
    END IF;

    IF 'Administrator' = ANY(v_roles) THEN v_ok := TRUE;
    ELSIF v_d.primary_inventor_id = v_actor_id THEN v_ok := TRUE;
    ELSIF v_d.assigned_reviewer_id = v_actor_id THEN v_ok := TRUE;
    ELSIF EXISTS (SELECT 1 FROM public.inventor_consents ic WHERE ic.disclosure_id = p_disclosure_id AND ic.user_id = v_actor_id AND ic.status IN ('PENDING', 'VERIFIED')) THEN v_ok := TRUE;
    ELSIF EXISTS (SELECT 1 FROM public.patent_applications pa WHERE pa.disclosure_id = p_disclosure_id AND pa.assigned_legal_officer_id = v_actor_id) THEN v_ok := TRUE;
    END IF;
    IF NOT v_ok THEN
        RAISE EXCEPTION 'FORBIDDEN: Not permitted to download this dossier' USING ERRCODE = 'insufficient_privilege';
    END IF;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'fileName', a.file_name, 'fileSizeBytes', a.file_size_bytes, 'mimeType', a.mime_type,
               'scanStatus', a.scan_status, 'uploadedAt', a.created_at) ORDER BY a.created_at), '[]'::jsonb)
    INTO v_attachments FROM public.attachments a WHERE a.disclosure_id = p_disclosure_id;

    PERFORM auth_internal.write_audit_v1(v_actor_id, 'DOSSIER_DOWNLOADED', 'DISCLOSURE', p_disclosure_id,
        jsonb_build_object('tracking_number', v_d.tracking_number, 'format', p_format));

    RETURN jsonb_build_object(
        'trackingNumber', v_d.tracking_number,
        'title', v_d.title,
        'status', v_d.status,
        'submittedAt', v_d.submission_timestamp,
        'createdAt', v_d.created_at,
        'pidcs', COALESCE(v_d.pidcs_data, '{}'::jsonb),
        'attachments', v_attachments
    );
END;
$$;

ALTER FUNCTION public.get_dossier_v1(JSONB, UUID, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.get_dossier_v1(JSONB, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_dossier_v1(JSONB, UUID, TEXT) TO ipr_app;

COMMIT;
