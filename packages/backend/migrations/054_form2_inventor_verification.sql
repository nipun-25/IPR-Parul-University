-- Migration 054: Form 2 Inventor Verification + 7-day auto-advance to Filing
BEGIN;

ALTER TABLE public.patent_applications
  ADD COLUMN IF NOT EXISTS form2_verification_status VARCHAR(30)
    CHECK (form2_verification_status IN ('PENDING', 'APPROVED', 'CHANGES_REQUESTED', 'AUTO_APPROVED')),
  ADD COLUMN IF NOT EXISTS form2_verification_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS form2_verification_due_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS form2_verification_responded_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS form2_verification_remark TEXT;

CREATE OR REPLACE FUNCTION public.send_form2_for_verification_v1(p_assertion JSONB, p_patent_application_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_app RECORD;
    v_roles TEXT[];
    v_legal_class TEXT;
    v_due TIMESTAMPTZ;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_TRANSITION_PATENT_STAGE');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Legal', 'Administrator']);

    SELECT roles, legal_classification INTO v_roles, v_legal_class FROM public.portal_users WHERE id = v_actor_id;
    IF NOT ('Administrator' = ANY(COALESCE(v_roles, ARRAY[]::TEXT[]))) AND v_legal_class = 'INTERN' THEN
        RAISE EXCEPTION 'FORBIDDEN: Staff / Intern cannot send Form 2 for verification' USING ERRCODE = 'insufficient_privilege';
    END IF;

    SELECT * INTO v_app FROM public.patent_applications WHERE id = p_patent_application_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Patent application "%" does not exist', p_patent_application_id;
    END IF;
    IF v_app.current_stage <> 'DRAFTING' THEN
        RAISE EXCEPTION 'INVALID_STATE: Form 2 verification can only be sent at the Drafting stage';
    END IF;

    v_due := clock_timestamp() + INTERVAL '7 days';
    UPDATE public.patent_applications
    SET form2_verification_status = 'PENDING',
        form2_verification_sent_at = clock_timestamp(),
        form2_verification_due_at = v_due,
        form2_verification_responded_at = NULL,
        form2_verification_remark = NULL,
        updated_at = clock_timestamp()
    WHERE id = p_patent_application_id;

    RETURN jsonb_build_object('status', 'PENDING', 'dueAt', v_due);
END;
$$;

ALTER FUNCTION public.send_form2_for_verification_v1(JSONB, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.send_form2_for_verification_v1(JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.send_form2_for_verification_v1(JSONB, UUID) TO ipr_app;

CREATE OR REPLACE FUNCTION public.respond_form2_verification_v1(p_assertion JSONB, p_patent_application_id UUID, p_action VARCHAR, p_remark TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_app RECORD;
    v_capacity TEXT;
    v_remark TEXT;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_PATENT_CHAT');
    SELECT * INTO v_app FROM public.patent_applications WHERE id = p_patent_application_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Patent application "%" does not exist', p_patent_application_id;
    END IF;

    v_capacity := auth_internal.case_capacity_v1(v_actor_id, v_app.disclosure_id, v_app.assigned_legal_officer_id);
    IF v_capacity <> 'INVENTOR' THEN
        RAISE EXCEPTION 'FORBIDDEN: Only the inventor can respond to Form 2 verification' USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF v_app.current_stage <> 'DRAFTING' OR v_app.form2_verification_status <> 'PENDING' THEN
        RAISE EXCEPTION 'INVALID_STATE: No pending Form 2 verification for this case';
    END IF;

    IF p_action NOT IN ('APPROVE', 'REQUEST_CHANGES') THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: Action must be APPROVE or REQUEST_CHANGES';
    END IF;

    v_remark := NULLIF(btrim(COALESCE(p_remark, '')), '');
    IF p_action = 'REQUEST_CHANGES' AND v_remark IS NULL THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: Please describe the changes needed in Form 2';
    END IF;

    IF p_action = 'APPROVE' THEN
        UPDATE public.patent_applications
        SET form2_verification_status = 'APPROVED',
            form2_verification_responded_at = clock_timestamp(),
            form2_verification_remark = v_remark,
            updated_at = clock_timestamp()
        WHERE id = p_patent_application_id;

        PERFORM auth_internal.apply_patent_stage_v1(
            p_patent_application_id,
            v_actor_id,
            'FILING',
            COALESCE(v_remark, 'Form 2 approved by inventor; advancing to Filing.')
        );
        RETURN jsonb_build_object('status', 'APPROVED', 'nextStage', 'FILING');
    ELSE
        UPDATE public.patent_applications
        SET form2_verification_status = 'CHANGES_REQUESTED',
            form2_verification_responded_at = clock_timestamp(),
            form2_verification_remark = v_remark,
            updated_at = clock_timestamp()
        WHERE id = p_patent_application_id;
        RETURN jsonb_build_object('status', 'CHANGES_REQUESTED');
    END IF;
END;
$$;

ALTER FUNCTION public.respond_form2_verification_v1(JSONB, UUID, VARCHAR, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.respond_form2_verification_v1(JSONB, UUID, VARCHAR, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.respond_form2_verification_v1(JSONB, UUID, VARCHAR, TEXT) TO ipr_app;

CREATE OR REPLACE FUNCTION public.auto_advance_expired_form2_verifications_v1()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_rec RECORD;
    v_count INTEGER := 0;
BEGIN
    FOR v_rec IN
        SELECT id
        FROM public.patent_applications
        WHERE current_stage = 'DRAFTING'
          AND form2_verification_status = 'PENDING'
          AND form2_verification_due_at IS NOT NULL
          AND form2_verification_due_at <= clock_timestamp()
        FOR UPDATE SKIP LOCKED
    LOOP
        UPDATE public.patent_applications
        SET form2_verification_status = 'AUTO_APPROVED',
            form2_verification_responded_at = clock_timestamp(),
            updated_at = clock_timestamp()
        WHERE id = v_rec.id;

        PERFORM auth_internal.apply_patent_stage_v1(
            v_rec.id,
            NULL,
            'FILING',
            'Auto-approved after 7-day review window (no objection received).'
        );
        v_count := v_count + 1;
    END LOOP;
    RETURN v_count;
END;
$$;

ALTER FUNCTION public.auto_advance_expired_form2_verifications_v1() OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.auto_advance_expired_form2_verifications_v1() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.auto_advance_expired_form2_verifications_v1() TO ipr_app;

CREATE OR REPLACE FUNCTION public.get_form2_verification_v1(p_assertion JSONB, p_patent_application_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_app RECORD;
    v_has_doc BOOLEAN := FALSE;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_VIEW_PATENT_WORKFLOW');

    SELECT form2_verification_status, form2_verification_sent_at, form2_verification_due_at,
           form2_verification_responded_at, form2_verification_remark
    INTO v_app
    FROM public.patent_applications
    WHERE id = p_patent_application_id;

    SELECT EXISTS (
        SELECT 1 FROM public.patent_stage_documents
        WHERE patent_application_id = p_patent_application_id AND doc_type = 'DRAFTED_FORM2'
    ) INTO v_has_doc;

    RETURN jsonb_build_object(
        'status', v_app.form2_verification_status,
        'sentAt', v_app.form2_verification_sent_at,
        'dueAt', v_app.form2_verification_due_at,
        'respondedAt', v_app.form2_verification_responded_at,
        'remark', v_app.form2_verification_remark,
        'hasForm2Doc', v_has_doc
    );
END;
$$;

ALTER FUNCTION public.get_form2_verification_v1(JSONB, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.get_form2_verification_v1(JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_form2_verification_v1(JSONB, UUID) TO ipr_app;

COMMIT;
