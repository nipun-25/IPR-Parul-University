-- Migration 053: Allow Administrator and non-INTERN Legal Officers to decide Cell Review on any non-taken-over case
BEGIN;

CREATE OR REPLACE FUNCTION public.decide_cell_review_v1(p_assertion JSONB, p_patent_application_id UUID, p_decision VARCHAR, p_remark TEXT)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_app RECORD;
    v_d RECORD;
    v_is_admin BOOLEAN := FALSE;
    v_is_legal BOOLEAN := FALSE;
    v_legal_class TEXT;
    v_taken_over BOOLEAN := FALSE;
    v_remark TEXT;
    v_decision_id UUID;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_DECIDE_CELL_REVIEW');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Legal', 'Administrator']);

    IF p_decision NOT IN ('ACCEPTED', 'REVISION_REQUESTED', 'REJECTED') THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: Decision must be ACCEPTED, REVISION_REQUESTED or REJECTED';
    END IF;
    v_remark := NULLIF(btrim(COALESCE(p_remark, '')), '');
    IF p_decision <> 'ACCEPTED' AND v_remark IS NULL THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: A remark is required when requesting a revision or rejecting';
    END IF;
    IF v_remark IS NOT NULL AND char_length(v_remark) > 2000 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: Remark must be at most 2000 characters';
    END IF;

    SELECT * INTO v_app FROM public.patent_applications WHERE id = p_patent_application_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Patent application "%" does not exist', p_patent_application_id;
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM auth_internal.user_roles ur
        JOIN auth_internal.roles r ON r.id = ur.role_id
        WHERE ur.user_id = v_actor_id AND r.name = 'Administrator'
    ) INTO v_is_admin;

    SELECT EXISTS (
        SELECT 1 FROM auth_internal.user_roles ur
        JOIN auth_internal.roles r ON r.id = ur.role_id
        WHERE ur.user_id = v_actor_id AND r.name = 'Legal'
    ) INTO v_is_legal;

    SELECT legal_classification INTO v_legal_class FROM public.portal_users WHERE id = v_actor_id;

    SELECT EXISTS (
        SELECT 1 FROM public.disclosure_legal_assignments dla
        WHERE dla.disclosure_id = v_app.disclosure_id
          AND dla.status = 'ACTIVE'
          AND dla.assignment_type = 'ADMIN_TAKEOVER'
    ) INTO v_taken_over;

    IF NOT v_is_admin THEN
        IF NOT v_is_legal OR v_legal_class = 'INTERN' OR v_taken_over THEN
            RAISE EXCEPTION 'FORBIDDEN: Not permitted to decide this case' USING ERRCODE = 'insufficient_privilege';
        END IF;
    END IF;

    IF v_app.current_stage <> 'CELL_REVIEW' THEN
        RAISE EXCEPTION 'INVALID_STATE: Cell Review decisions can only be made while the case is at Cell Review (current: %)', v_app.current_stage;
    END IF;

    SELECT * INTO v_d FROM public.disclosures WHERE id = v_app.disclosure_id FOR UPDATE;
    IF v_d.status <> 'SUBMITTED' THEN
        RAISE EXCEPTION 'INVALID_STATE: The disclosure is with the inventor for revision; wait for it to be resubmitted';
    END IF;

    INSERT INTO public.cell_review_decisions (patent_application_id, disclosure_id, decision, remark, decided_by_id)
    VALUES (p_patent_application_id, v_app.disclosure_id, p_decision, v_remark, v_actor_id)
    RETURNING id INTO v_decision_id;

    IF p_decision = 'ACCEPTED' THEN
        PERFORM auth_internal.apply_patent_stage_v1(p_patent_application_id, v_actor_id, 'DRAFTING', COALESCE(v_remark, 'Cell Review accepted'));
    ELSIF p_decision = 'REJECTED' THEN
        PERFORM auth_internal.apply_patent_stage_v1(p_patent_application_id, v_actor_id, 'REJECTED', v_remark);
    ELSE
        UPDATE public.disclosures
        SET status = 'DRAFT', revision_requested_at = clock_timestamp(), revision_remark = v_remark,
            revision_count = revision_count + 1, updated_at = clock_timestamp()
        WHERE id = v_app.disclosure_id;
    END IF;
    RETURN v_decision_id;
END;
$$;

ALTER FUNCTION public.decide_cell_review_v1(JSONB, UUID, VARCHAR, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.decide_cell_review_v1(JSONB, UUID, VARCHAR, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.decide_cell_review_v1(JSONB, UUID, VARCHAR, TEXT) TO ipr_app;

COMMIT;
