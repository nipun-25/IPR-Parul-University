-- Migration 031: each inventor's signature image for Form 1 (section 12(i)).
--
-- Replaces get_case_form_data_v1 (migration 023) so every inventor also carries signatureAttachmentId and
-- signatureSha256: the signature the inventor uploaded on the disclosure form, but only when that file belongs to
-- this disclosure, was scanned CLEAN and is a PNG or JPEG (a PDF cannot be placed in the Word form). The server
-- reads the file from private storage and checks the checksum before it is printed. Nothing else changes.

BEGIN;

CREATE OR REPLACE FUNCTION public.get_case_form_data_v1(p_assertion JSONB, p_patent_application_id UUID, p_forms TEXT[] DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_app RECORD;
    v_d RECORD;
    v_capacity TEXT;
    v_inventors JSONB;
    v_institute_name TEXT;
    v_institute JSONB;
    v_agent RECORD;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_GENERATE_FORMS');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Legal', 'Administrator']);

    SELECT * INTO v_app FROM public.patent_applications WHERE id = p_patent_application_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'FORBIDDEN: Not permitted to prepare forms for this case' USING ERRCODE = 'insufficient_privilege';
    END IF;
    v_capacity := auth_internal.case_capacity_v1(v_actor_id, v_app.disclosure_id, v_app.assigned_legal_officer_id);
    IF v_capacity IS NULL OR v_capacity = 'INVENTOR' THEN
        RAISE EXCEPTION 'FORBIDDEN: Not permitted to prepare forms for this case' USING ERRCODE = 'insufficient_privilege';
    END IF;

    SELECT id, title, tracking_number, pidcs_data INTO v_d FROM public.disclosures WHERE id = v_app.disclosure_id;

    -- Only the fields the forms print; the primary inventor first, then the order they were entered.
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'isPrimary', COALESCE((e.value->>'isPrimary')::boolean, FALSE),
               'inventorType', e.value->>'inventorType',
               'firstName', e.value->>'firstName',
               'middleName', e.value->>'middleName',
               'lastName', e.value->>'lastName',
               'externalName', e.value->>'externalName',
               'institute', e.value->>'institute',
               'address', e.value->>'address',
               'city', e.value->>'city',
               'state', e.value->>'state',
               'pincode', e.value->>'pincode',
               'country', e.value->>'country',
               'nationality', e.value->>'nationality',
               'signatureAttachmentId', sig.id,
               'signatureSha256', sig.sha256_hash
           ) ORDER BY (CASE WHEN COALESCE((e.value->>'isPrimary')::boolean, FALSE) THEN 0 ELSE 1 END), e.ord), '[]'::jsonb)
    INTO v_inventors
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v_d.pidcs_data->'inventors') = 'array' THEN v_d.pidcs_data->'inventors' ELSE '[]'::jsonb END)
         WITH ORDINALITY AS e(value, ord)
         LEFT JOIN LATERAL (
             SELECT a.id, a.sha256_hash
             FROM public.attachments a
             WHERE a.disclosure_id = v_app.disclosure_id
               AND a.scan_status = 'CLEAN'
               AND a.mime_type IN ('image/png', 'image/jpeg')
               AND a.id::text = lower(COALESCE(e.value->'signature'->>'attachmentId', ''))
         ) sig ON TRUE;

    v_institute_name := NULLIF(btrim(COALESCE(v_inventors->0->>'institute', '')), '');
    IF v_institute_name IS NOT NULL THEN
        SELECT jsonb_build_object('name', i.name, 'addressLine', i.address_line, 'city', i.city, 'state', i.state,
                                  'pincode', i.pincode, 'country', i.country)
        INTO v_institute
        FROM public.institutes i WHERE lower(btrim(i.name)) = lower(v_institute_name);
    END IF;

    SELECT * INTO v_agent FROM public.agent_profile WHERE singleton;

    IF p_forms IS NOT NULL THEN
        PERFORM auth_internal.write_audit_v1(v_actor_id, 'FORMS_GENERATED', 'PATENT_APPLICATION', p_patent_application_id,
            jsonb_build_object('tracking_number', v_d.tracking_number, 'forms', to_jsonb(p_forms)));
    END IF;

    RETURN jsonb_build_object(
        'patentApplicationId', v_app.id,
        'trackingNumber', v_d.tracking_number,
        'currentStage', v_app.current_stage,
        'title', COALESCE(NULLIF(btrim(COALESCE(v_d.pidcs_data->>'title', '')), ''), v_d.title),
        'modeOfFiling', v_d.pidcs_data->>'modeOfFiling',
        'applicationNumber', v_app.application_number,
        'filingDate', v_app.filing_date,
        'inventors', v_inventors,
        'applicantInstitute', v_institute,
        'applicantInstituteName', v_institute_name,
        'agent', jsonb_build_object(
            'fullName', v_agent.full_name,
            'registrationNumber', v_agent.registration_number,
            'mobile', v_agent.mobile,
            'email', v_agent.email,
            'addressForService', v_agent.address_for_service
        ),
        'signature', CASE WHEN v_agent.signature_image IS NULL THEN NULL
                          ELSE jsonb_build_object('mimeType', v_agent.signature_mime,
                                                  'dataBase64', encode(v_agent.signature_image, 'base64')) END
    );
END;
$$;
ALTER FUNCTION public.get_case_form_data_v1(JSONB, UUID, TEXT[]) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.get_case_form_data_v1(JSONB, UUID, TEXT[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_case_form_data_v1(JSONB, UUID, TEXT[]) TO ipr_app;

COMMIT;
