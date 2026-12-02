-- Migration 030: the inventor may delete a draft or withdraw a pending disclosure.
--
--   delete_draft_disclosure_v1(assertion, disclosure_id)           Student / Faculty (primary inventor)   OP_DELETE_DRAFT
--       A disclosure that was never submitted (still DRAFT, no tracking number, no case) is removed for good together
--       with its uploaded files. Returns the attachment ids so the backend can remove the stored file bytes.
--   withdraw_disclosure_v1(assertion, disclosure_id, reason)       Student / Faculty (primary inventor)   OP_WITHDRAW_DISCLOSURE
--       A submitted disclosure that the IPR Cell has not accepted yet (waiting for assignment, or at Cell Review, or
--       returned to the inventor for revision) is closed. The record is kept: status WITHDRAWN, and the case ends at the
--       existing ABANDONED stage with the note "Withdrawn by the inventor". Once Cell Review has accepted the case the
--       inventor can no longer withdraw it; they talk to the IPR Cell in the case chat instead.
--
-- Deleting needs DELETE on four tables, so ipr_definer is granted exactly that (the gateway checks who and when).
-- The audit log is append-only and keeps a record of both actions.

BEGIN;

GRANT DELETE ON TABLE public.disclosures, public.attachments, public.attachment_scan_tokens, public.inventor_consents TO ipr_definer;

ALTER TABLE public.disclosures DROP CONSTRAINT IF EXISTS chk_disclosures_status;
ALTER TABLE public.disclosures
    ADD CONSTRAINT chk_disclosures_status CHECK (status IN ('DRAFT', 'SUBMITTED', 'REJECTED', 'APPROVED', 'WITHDRAWN'));

-- ---------------------------------------------------------------------------
-- delete_draft_disclosure_v1
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.delete_draft_disclosure_v1(p_assertion JSONB, p_disclosure_id UUID)
RETURNS UUID[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_d RECORD;
    v_attachment_ids UUID[];
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_DELETE_DRAFT');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Student', 'Faculty']);

    SELECT * INTO v_d FROM public.disclosures WHERE id = p_disclosure_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Disclosure "%" does not exist', p_disclosure_id;
    END IF;
    IF v_d.primary_inventor_id <> v_actor_id THEN
        RAISE EXCEPTION 'FORBIDDEN: Only the primary inventor may delete this draft' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF v_d.status <> 'DRAFT' THEN
        RAISE EXCEPTION 'INVALID_STATE: Only a draft can be deleted. A submitted disclosure can be withdrawn instead (current: %)', v_d.status;
    END IF;
    IF v_d.tracking_number IS NOT NULL OR EXISTS (SELECT 1 FROM public.patent_applications WHERE disclosure_id = p_disclosure_id) THEN
        RAISE EXCEPTION 'INVALID_STATE: This disclosure was already submitted to the IPR Cell, so it can be withdrawn but not deleted';
    END IF;

    SELECT COALESCE(array_agg(id), ARRAY[]::UUID[]) INTO v_attachment_ids FROM public.attachments WHERE disclosure_id = p_disclosure_id;

    DELETE FROM public.inventor_consents WHERE disclosure_id = p_disclosure_id;
    DELETE FROM public.attachment_scan_tokens WHERE attachment_id = ANY(v_attachment_ids);
    DELETE FROM public.attachments WHERE disclosure_id = p_disclosure_id;
    DELETE FROM public.notifications WHERE disclosure_id = p_disclosure_id;
    DELETE FROM public.disclosures WHERE id = p_disclosure_id;

    PERFORM auth_internal.write_audit_v1(v_actor_id, 'DRAFT_DELETED', 'DISCLOSURE', p_disclosure_id,
        jsonb_build_object('title', v_d.title, 'attachments_removed', COALESCE(cardinality(v_attachment_ids), 0)));
    RETURN v_attachment_ids;
END;
$$;
ALTER FUNCTION public.delete_draft_disclosure_v1(JSONB, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.delete_draft_disclosure_v1(JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_draft_disclosure_v1(JSONB, UUID) TO ipr_app;

-- ---------------------------------------------------------------------------
-- withdraw_disclosure_v1
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.withdraw_disclosure_v1(p_assertion JSONB, p_disclosure_id UUID, p_reason TEXT)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_d RECORD;
    v_app RECORD;
    v_reason TEXT := NULLIF(btrim(COALESCE(p_reason, '')), '');
    v_note TEXT;
    v_app_id UUID;
    v_history_id UUID;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_WITHDRAW_DISCLOSURE');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Student', 'Faculty']);

    IF v_reason IS NOT NULL AND char_length(v_reason) > 1000 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: The reason must be at most 1000 characters';
    END IF;
    v_note := 'Withdrawn by the inventor' || CASE WHEN v_reason IS NULL THEN '' ELSE ': ' || v_reason END;

    SELECT * INTO v_d FROM public.disclosures WHERE id = p_disclosure_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Disclosure "%" does not exist', p_disclosure_id;
    END IF;
    IF v_d.primary_inventor_id <> v_actor_id THEN
        RAISE EXCEPTION 'FORBIDDEN: Only the primary inventor may withdraw this disclosure' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF v_d.tracking_number IS NULL THEN
        RAISE EXCEPTION 'INVALID_STATE: This disclosure was never submitted, so it is deleted, not withdrawn';
    END IF;
    IF v_d.status = 'WITHDRAWN' THEN
        RAISE EXCEPTION 'INVALID_STATE: This disclosure has already been withdrawn';
    END IF;
    -- SUBMITTED = with the IPR Cell; DRAFT with a tracking number = returned to the inventor for revision.
    IF v_d.status NOT IN ('SUBMITTED', 'DRAFT') THEN
        RAISE EXCEPTION 'INVALID_STATE: A disclosure that is % cannot be withdrawn', v_d.status;
    END IF;

    SELECT * INTO v_app FROM public.patent_applications WHERE disclosure_id = p_disclosure_id ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
    IF FOUND THEN
        IF v_app.current_stage <> 'CELL_REVIEW' THEN
            RAISE EXCEPTION 'INVALID_STATE: The IPR Cell has already taken this case beyond Cell Review (%), so it can no longer be withdrawn here. Please write to the IPR Cell in the case chat', v_app.current_stage;
        END IF;
        v_history_id := auth_internal.apply_patent_stage_v1(v_app.id, v_actor_id, 'ABANDONED', v_note);
    ELSE
        -- Not assigned yet: record the closed case so the history shows what happened and when.
        INSERT INTO public.patent_applications (disclosure_id, current_stage) VALUES (p_disclosure_id, 'ABANDONED') RETURNING id INTO v_app_id;
        INSERT INTO public.patent_stage_history (patent_application_id, from_stage, to_stage, transition_reason, transitioned_by_id)
        VALUES (v_app_id, NULL, 'ABANDONED', v_note, v_actor_id) RETURNING id INTO v_history_id;
        UPDATE public.patent_applications SET current_history_id = v_history_id WHERE id = v_app_id;
    END IF;

    UPDATE public.disclosures SET status = 'WITHDRAWN', updated_at = clock_timestamp() WHERE id = p_disclosure_id;

    PERFORM auth_internal.write_audit_v1(v_actor_id, 'DISCLOSURE_WITHDRAWN', 'DISCLOSURE', p_disclosure_id,
        jsonb_build_object('tracking_number', v_d.tracking_number, 'title', v_d.title, 'reason', v_reason));
    RETURN v_history_id;
END;
$$;
ALTER FUNCTION public.withdraw_disclosure_v1(JSONB, UUID, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.withdraw_disclosure_v1(JSONB, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.withdraw_disclosure_v1(JSONB, UUID, TEXT) TO ipr_app;

COMMIT;
