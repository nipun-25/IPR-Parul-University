-- Migration 020: Phase 7a — Cell Review decisions, hearing date, stage-wise chat.
--
-- 1. Cell Review decision (accept / request revision / reject) with a recorded remark.
--    * Accept moves the case to Drafting; Reject closes it as REJECTED.
--    * Request revision returns the SAME disclosure to the inventor as an editable DRAFT
--      (tracking number kept, remark shown). The case stays at Cell Review. When the inventor
--      resubmits, the existing submit gateway reuses the tracking number and the assigned Legal
--      officer and Administrators are told.
--    * The generic stage-change gateway can no longer move a case out of Cell Review to Drafting;
--      that move now goes through the decision gateway so every decision has a record.
-- 2. Hearing date set by the assigned Legal officer or an Administrator (stage FER or HEARING).
--    The countdown is computed in the page from the stored date; nothing is invented.
-- 3. Stage-wise chat on a case. Legal and Administrator write at every open stage; the inventor
--    writes only in Drafting, FER and Hearing; closed cases are read-only. Messages can carry
--    files that go through the same upload + antivirus pipeline (attachments.purpose = 'CHAT');
--    chat files never count as disclosure specification attachments.
-- 4. In-app notifications (and an email for revision requests and hearing dates) are produced by
--    triggers, the same way as Phase 6.
--
-- New operation scopes (registry in packages/shared): OP_DECIDE_CELL_REVIEW, OP_SET_PATENT_HEARING,
-- OP_VIEW_PATENT_WORKFLOW, OP_PATENT_CHAT, OP_UPLOAD_CHAT_ATTACHMENT.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Tables and columns
-- ---------------------------------------------------------------------------

ALTER TABLE public.disclosures
    ADD COLUMN IF NOT EXISTS revision_requested_at TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS revision_remark TEXT NULL,
    ADD COLUMN IF NOT EXISTS revision_count INTEGER NOT NULL DEFAULT 0;

ALTER TABLE public.patent_applications
    ADD COLUMN IF NOT EXISTS hearing_at TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS hearing_notes TEXT NULL,
    ADD COLUMN IF NOT EXISTS hearing_set_by_id UUID NULL REFERENCES public.portal_users(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS hearing_set_at TIMESTAMPTZ NULL;

ALTER TABLE public.attachments
    ADD COLUMN IF NOT EXISTS purpose VARCHAR(16) NOT NULL DEFAULT 'DISCLOSURE',
    ADD COLUMN IF NOT EXISTS patent_application_id UUID NULL REFERENCES public.patent_applications(id) ON DELETE RESTRICT;
ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS chk_attachments_purpose;
ALTER TABLE public.attachments ADD CONSTRAINT chk_attachments_purpose CHECK (
    (purpose = 'DISCLOSURE' AND patent_application_id IS NULL)
    OR (purpose = 'CHAT' AND patent_application_id IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS public.cell_review_decisions (
    id UUID PRIMARY KEY DEFAULT public.gen_random_uuid(),
    patent_application_id UUID NOT NULL REFERENCES public.patent_applications(id) ON DELETE RESTRICT,
    disclosure_id UUID NOT NULL REFERENCES public.disclosures(id) ON DELETE RESTRICT,
    decision VARCHAR(24) NOT NULL,
    remark TEXT NULL,
    decided_by_id UUID NOT NULL REFERENCES public.portal_users(id) ON DELETE RESTRICT,
    decided_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT chk_cell_review_decision CHECK (decision IN ('ACCEPTED', 'REVISION_REQUESTED', 'REJECTED')),
    CONSTRAINT chk_cell_review_remark CHECK (decision = 'ACCEPTED' OR (remark IS NOT NULL AND btrim(remark) <> ''))
);
ALTER TABLE public.cell_review_decisions OWNER TO ipr_admin;
CREATE INDEX IF NOT EXISTS idx_cell_review_decisions_patent ON public.cell_review_decisions (patent_application_id, decided_at);
GRANT SELECT, INSERT ON TABLE public.cell_review_decisions TO ipr_definer;

CREATE TABLE IF NOT EXISTS public.patent_messages (
    id UUID PRIMARY KEY DEFAULT public.gen_random_uuid(),
    patent_application_id UUID NOT NULL REFERENCES public.patent_applications(id) ON DELETE RESTRICT,
    stage VARCHAR(64) NOT NULL,
    sender_id UUID NOT NULL REFERENCES public.portal_users(id) ON DELETE RESTRICT,
    body TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT chk_patent_messages_body CHECK (char_length(body) <= 2000)
);
ALTER TABLE public.patent_messages OWNER TO ipr_admin;
CREATE INDEX IF NOT EXISTS idx_patent_messages_patent ON public.patent_messages (patent_application_id, created_at, id);
GRANT SELECT, INSERT ON TABLE public.patent_messages TO ipr_definer;

CREATE TABLE IF NOT EXISTS public.patent_message_attachments (
    message_id UUID NOT NULL REFERENCES public.patent_messages(id) ON DELETE RESTRICT,
    attachment_id UUID NOT NULL REFERENCES public.attachments(id) ON DELETE RESTRICT,
    PRIMARY KEY (message_id, attachment_id),
    CONSTRAINT uq_patent_message_attachment UNIQUE (attachment_id)
);
ALTER TABLE public.patent_message_attachments OWNER TO ipr_admin;
GRANT SELECT, INSERT ON TABLE public.patent_message_attachments TO ipr_definer;

-- ---------------------------------------------------------------------------
-- 2. Internal helpers (not callable by the application role)
-- ---------------------------------------------------------------------------

-- How the actor relates to a case: ADMIN, LEGAL (active assignee) or INVENTOR (primary inventor); NULL if none.
CREATE OR REPLACE FUNCTION auth_internal.case_capacity_v1(p_actor UUID, p_disclosure_id UUID, p_assigned_legal UUID)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_roles TEXT[];
    v_primary UUID;
BEGIN
    SELECT roles INTO v_roles FROM public.portal_users WHERE id = p_actor AND status = 'ACTIVE';
    IF v_roles IS NULL THEN RETURN NULL; END IF;
    IF 'Administrator' = ANY(v_roles) THEN RETURN 'ADMIN'; END IF;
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

-- May this capacity write in the chat at this stage? Returns NULL when allowed, otherwise the reason.
CREATE OR REPLACE FUNCTION auth_internal.chat_block_reason_v1(p_capacity TEXT, p_stage TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT CASE
        WHEN p_capacity IS NULL THEN 'You do not have access to this case.'
        WHEN p_stage IN ('GRANTED', 'REJECTED', 'ABANDONED') THEN 'This case is closed, so the chat is read-only.'
        WHEN p_capacity = 'INVENTOR' AND p_stage NOT IN ('DRAFTING', 'FER', 'HEARING')
            THEN 'You can reply here during Drafting, FER and Hearing. Legal can write at every stage.'
        ELSE NULL
    END;
$$;
ALTER FUNCTION auth_internal.chat_block_reason_v1(TEXT, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.chat_block_reason_v1(TEXT, TEXT) FROM PUBLIC;

-- Move a case to a new stage: history row, current stage, outbox event. The stage-change trigger
-- (migration 019) then audits and notifies.
CREATE OR REPLACE FUNCTION auth_internal.apply_patent_stage_v1(p_patent_id UUID, p_actor UUID, p_to_stage VARCHAR, p_reason TEXT)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_app RECORD;
    v_history_id UUID;
BEGIN
    SELECT * INTO v_app FROM public.patent_applications WHERE id = p_patent_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Patent application "%" does not exist', p_patent_id;
    END IF;
    IF v_app.current_stage IN ('GRANTED', 'REJECTED', 'ABANDONED') THEN
        RAISE EXCEPTION 'INVALID_OPERATION: Cannot transition out of terminal patent stage "%"', v_app.current_stage;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.patent_stage_allowed_transitions WHERE from_stage = v_app.current_stage AND to_stage = p_to_stage) THEN
        RAISE EXCEPTION 'INVALID_TRANSITION: Stage transition from "%" to "%" is not permitted by institutional matrix', v_app.current_stage, p_to_stage;
    END IF;

    INSERT INTO public.patent_stage_history (patent_application_id, from_stage, to_stage, transition_reason, transitioned_by_id, transitioned_at)
    VALUES (p_patent_id, v_app.current_stage, p_to_stage, p_reason, p_actor, clock_timestamp())
    RETURNING id INTO v_history_id;

    UPDATE public.patent_applications
    SET current_stage = p_to_stage, current_history_id = v_history_id, updated_at = clock_timestamp()
    WHERE id = p_patent_id;

    INSERT INTO public.outbox_messages (event_type, aggregate_type, aggregate_id, payload, created_at)
    VALUES ('PATENT_STAGE_TRANSITIONED', 'PATENT_APPLICATION', p_patent_id,
            jsonb_build_object('application_id', p_patent_id, 'from_stage', v_app.current_stage, 'to_stage', p_to_stage,
                               'transition_history_id', v_history_id, 'transitioned_by', p_actor, 'reason', p_reason),
            clock_timestamp());
    RETURN v_history_id;
END;
$$;
ALTER FUNCTION auth_internal.apply_patent_stage_v1(UUID, UUID, VARCHAR, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.apply_patent_stage_v1(UUID, UUID, VARCHAR, TEXT) FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- 3. Triggers
-- ---------------------------------------------------------------------------

-- 3a. Disclosure submitted: replaces the migration 019 version so a RESUBMISSION after a revision
--     request is reported as such (the tracking number is unchanged).
CREATE OR REPLACE FUNCTION auth_internal.trg_disclosure_submitted_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_filer RECORD;
    v_admin RECORD;
    v_pa RECORD;
BEGIN
    SELECT id, email, roles INTO v_filer FROM public.portal_users WHERE id = NEW.primary_inventor_id;

    IF OLD.revision_requested_at IS NOT NULL THEN
        PERFORM auth_internal.write_audit_v1(
            NEW.primary_inventor_id, 'DISCLOSURE_RESUBMITTED', 'DISCLOSURE', NEW.id,
            jsonb_build_object('tracking_number', NEW.tracking_number, 'title', NEW.title, 'revision', NEW.revision_count)
        );
        PERFORM auth_internal.notify_user_v1(
            NEW.primary_inventor_id, 'DISCLOSURE_RESUBMITTED', 'Revised disclosure submitted',
            format('Your revised "%s" (%s) was sent back to Cell Review.', NEW.title, NEW.tracking_number),
            auth_internal.filer_tracking_link_v1(v_filer.roles, NEW.tracking_number), NEW.id
        );
        SELECT id, assigned_legal_officer_id INTO v_pa
        FROM public.patent_applications WHERE disclosure_id = NEW.id ORDER BY created_at DESC LIMIT 1;
        IF v_pa.assigned_legal_officer_id IS NOT NULL THEN
            PERFORM auth_internal.notify_user_v1(
                v_pa.assigned_legal_officer_id, 'DISCLOSURE_RESUBMITTED', 'Revised disclosure resubmitted',
                format('The inventor resubmitted "%s" (%s). It is waiting for your Cell Review decision.', NEW.title, NEW.tracking_number),
                '/legal/patents/' || v_pa.id, NEW.id
            );
        END IF;
        FOR v_admin IN SELECT id FROM public.portal_users WHERE 'Administrator' = ANY(roles) AND status = 'ACTIVE' LOOP
            PERFORM auth_internal.notify_user_v1(
                v_admin.id, 'DISCLOSURE_RESUBMITTED', 'Revised disclosure resubmitted',
                format('"%s" (%s) was revised and resubmitted.', NEW.title, NEW.tracking_number),
                '/admin/disclosures/' || NEW.id, NEW.id
            );
        END LOOP;
        RETURN NEW;
    END IF;

    PERFORM auth_internal.write_audit_v1(
        NEW.primary_inventor_id, 'DISCLOSURE_SUBMITTED', 'DISCLOSURE', NEW.id,
        jsonb_build_object('tracking_number', NEW.tracking_number, 'title', NEW.title)
    );
    PERFORM auth_internal.notify_user_v1(
        NEW.primary_inventor_id, 'DISCLOSURE_SUBMITTED', 'Disclosure submitted',
        format('"%s" was submitted. Your tracking number is %s.', NEW.title, NEW.tracking_number),
        auth_internal.filer_tracking_link_v1(v_filer.roles, NEW.tracking_number), NEW.id
    );
    PERFORM auth_internal.queue_email_v1(
        v_filer.email, 'DISCLOSURE_SUBMITTED',
        jsonb_build_object('title', NEW.title, 'trackingNumber', NEW.tracking_number,
                           'link', auth_internal.filer_tracking_link_v1(v_filer.roles, NEW.tracking_number))
    );
    FOR v_admin IN SELECT id FROM public.portal_users WHERE 'Administrator' = ANY(roles) AND status = 'ACTIVE' LOOP
        PERFORM auth_internal.notify_user_v1(
            v_admin.id, 'DISCLOSURE_SUBMITTED', 'New disclosure submitted',
            format('"%s" (%s) is waiting for Legal assignment.', NEW.title, NEW.tracking_number),
            '/admin/disclosures/' || NEW.id, NEW.id
        );
    END LOOP;
    RETURN NEW;
END;
$$;
ALTER FUNCTION auth_internal.trg_disclosure_submitted_v1() OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.trg_disclosure_submitted_v1() FROM PUBLIC;

-- 3b. Cell Review decision recorded
CREATE OR REPLACE FUNCTION auth_internal.trg_cell_review_decided_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_d RECORD;
    v_pa RECORD;
    v_filer RECORD;
    v_admin RECORD;
BEGIN
    SELECT title, tracking_number, primary_inventor_id INTO v_d FROM public.disclosures WHERE id = NEW.disclosure_id;
    SELECT assigned_legal_officer_id INTO v_pa FROM public.patent_applications WHERE id = NEW.patent_application_id;

    PERFORM auth_internal.write_audit_v1(
        NEW.decided_by_id, 'CELL_REVIEW_DECIDED', 'PATENT_APPLICATION', NEW.patent_application_id,
        jsonb_build_object('disclosure_id', NEW.disclosure_id, 'tracking_number', v_d.tracking_number,
                           'decision', NEW.decision, 'remark', NEW.remark)
    );

    -- Accept and Reject already notify through the stage-change trigger; a revision request does not move the stage.
    IF NEW.decision = 'REVISION_REQUESTED' THEN
        SELECT id, email, roles INTO v_filer FROM public.portal_users WHERE id = v_d.primary_inventor_id;
        PERFORM auth_internal.notify_user_v1(
            v_filer.id, 'REVISION_REQUESTED', 'Revision requested',
            format('Legal asked for changes to "%s" (%s): %s', v_d.title, v_d.tracking_number, NEW.remark),
            CASE WHEN 'Faculty' = ANY(v_filer.roles) THEN '/faculty/tracking' ELSE '/student/tracking' END
                || '?tracking=' || v_d.tracking_number,
            NEW.disclosure_id
        );
        PERFORM auth_internal.queue_email_v1(
            v_filer.email, 'REVISION_REQUESTED',
            jsonb_build_object('title', v_d.title, 'trackingNumber', v_d.tracking_number, 'remark', NEW.remark,
                               'link', auth_internal.filer_tracking_link_v1(v_filer.roles, v_d.tracking_number))
        );
        IF v_pa.assigned_legal_officer_id IS NOT NULL AND v_pa.assigned_legal_officer_id IS DISTINCT FROM NEW.decided_by_id THEN
            PERFORM auth_internal.notify_user_v1(
                v_pa.assigned_legal_officer_id, 'REVISION_REQUESTED', 'Revision requested',
                format('A revision was requested for "%s" (%s).', v_d.title, v_d.tracking_number),
                '/legal/patents/' || NEW.patent_application_id, NEW.disclosure_id
            );
        END IF;
        FOR v_admin IN SELECT id FROM public.portal_users WHERE 'Administrator' = ANY(roles) AND status = 'ACTIVE' AND id IS DISTINCT FROM NEW.decided_by_id LOOP
            PERFORM auth_internal.notify_user_v1(
                v_admin.id, 'REVISION_REQUESTED', 'Revision requested',
                format('A revision was requested for "%s" (%s).', v_d.title, v_d.tracking_number),
                '/admin/disclosures/' || NEW.disclosure_id, NEW.disclosure_id
            );
        END LOOP;
    END IF;
    RETURN NEW;
END;
$$;
ALTER FUNCTION auth_internal.trg_cell_review_decided_v1() OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.trg_cell_review_decided_v1() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_cell_review_decided ON public.cell_review_decisions;
CREATE TRIGGER trg_cell_review_decided
    AFTER INSERT ON public.cell_review_decisions
    FOR EACH ROW EXECUTE FUNCTION auth_internal.trg_cell_review_decided_v1();

-- 3c. Hearing date set or changed
CREATE OR REPLACE FUNCTION auth_internal.trg_hearing_set_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_d RECORD;
    v_filer RECORD;
    v_admin RECORD;
    v_when TEXT;
BEGIN
    SELECT title, tracking_number, primary_inventor_id INTO v_d FROM public.disclosures WHERE id = NEW.disclosure_id;
    SELECT id, email, roles INTO v_filer FROM public.portal_users WHERE id = v_d.primary_inventor_id;
    v_when := to_char(NEW.hearing_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY, HH12:MI AM') || ' IST';

    PERFORM auth_internal.write_audit_v1(
        NEW.hearing_set_by_id, 'HEARING_DATE_SET', 'PATENT_APPLICATION', NEW.id,
        jsonb_build_object('disclosure_id', NEW.disclosure_id, 'tracking_number', v_d.tracking_number,
                           'hearing_at', NEW.hearing_at, 'previous', OLD.hearing_at, 'notes', NEW.hearing_notes)
    );

    IF v_filer.id IS DISTINCT FROM NEW.hearing_set_by_id THEN
        PERFORM auth_internal.notify_user_v1(
            v_filer.id, 'HEARING_DATE_SET', 'Hearing date set',
            format('The hearing for "%s" (%s) is on %s.', v_d.title, v_d.tracking_number, v_when),
            auth_internal.filer_tracking_link_v1(v_filer.roles, v_d.tracking_number), NEW.disclosure_id
        );
        PERFORM auth_internal.queue_email_v1(
            v_filer.email, 'HEARING_SCHEDULED',
            jsonb_build_object('title', v_d.title, 'trackingNumber', v_d.tracking_number, 'when', v_when,
                               'notes', NEW.hearing_notes,
                               'link', auth_internal.filer_tracking_link_v1(v_filer.roles, v_d.tracking_number))
        );
    END IF;
    IF NEW.assigned_legal_officer_id IS NOT NULL AND NEW.assigned_legal_officer_id IS DISTINCT FROM NEW.hearing_set_by_id THEN
        PERFORM auth_internal.notify_user_v1(
            NEW.assigned_legal_officer_id, 'HEARING_DATE_SET', 'Hearing date set',
            format('The hearing for "%s" (%s) is on %s.', v_d.title, v_d.tracking_number, v_when),
            '/legal/patents/' || NEW.id, NEW.disclosure_id
        );
    END IF;
    FOR v_admin IN SELECT id FROM public.portal_users WHERE 'Administrator' = ANY(roles) AND status = 'ACTIVE' AND id IS DISTINCT FROM NEW.hearing_set_by_id LOOP
        PERFORM auth_internal.notify_user_v1(
            v_admin.id, 'HEARING_DATE_SET', 'Hearing date set',
            format('The hearing for "%s" (%s) is on %s.', v_d.title, v_d.tracking_number, v_when),
            '/admin/disclosures/' || NEW.disclosure_id, NEW.disclosure_id
        );
    END LOOP;
    RETURN NEW;
END;
$$;
ALTER FUNCTION auth_internal.trg_hearing_set_v1() OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.trg_hearing_set_v1() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_hearing_set ON public.patent_applications;
CREATE TRIGGER trg_hearing_set
    AFTER UPDATE OF hearing_at ON public.patent_applications
    FOR EACH ROW
    WHEN (NEW.hearing_at IS NOT NULL AND NEW.hearing_at IS DISTINCT FROM OLD.hearing_at)
    EXECUTE FUNCTION auth_internal.trg_hearing_set_v1();

-- 3d. Chat message posted: tell the other side (in-app only)
CREATE OR REPLACE FUNCTION auth_internal.trg_patent_message_posted_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_pa RECORD;
    v_d RECORD;
    v_sender RECORD;
    v_filer RECORD;
    v_admin RECORD;
    v_title TEXT;
    v_body TEXT;
BEGIN
    SELECT id, disclosure_id, assigned_legal_officer_id INTO v_pa FROM public.patent_applications WHERE id = NEW.patent_application_id;
    SELECT title, tracking_number, primary_inventor_id INTO v_d FROM public.disclosures WHERE id = v_pa.disclosure_id;
    SELECT full_name INTO v_sender FROM public.portal_users WHERE id = NEW.sender_id;
    SELECT id, roles INTO v_filer FROM public.portal_users WHERE id = v_d.primary_inventor_id;

    v_title := 'New message on ' || v_d.tracking_number;
    v_body := format('%s wrote on "%s" (%s, %s).', v_sender.full_name, v_d.title, v_d.tracking_number, auth_internal.stage_label_v1(NEW.stage));

    IF NEW.sender_id = v_d.primary_inventor_id THEN
        IF v_pa.assigned_legal_officer_id IS NOT NULL THEN
            PERFORM auth_internal.notify_user_v1(v_pa.assigned_legal_officer_id, 'PATENT_MESSAGE', v_title, v_body,
                '/legal/patents/' || v_pa.id, v_pa.disclosure_id);
        END IF;
        FOR v_admin IN SELECT id FROM public.portal_users WHERE 'Administrator' = ANY(roles) AND status = 'ACTIVE' LOOP
            PERFORM auth_internal.notify_user_v1(v_admin.id, 'PATENT_MESSAGE', v_title, v_body,
                '/admin/disclosures/' || v_pa.disclosure_id, v_pa.disclosure_id);
        END LOOP;
    ELSE
        PERFORM auth_internal.notify_user_v1(v_filer.id, 'PATENT_MESSAGE', v_title, v_body,
            auth_internal.filer_tracking_link_v1(v_filer.roles, v_d.tracking_number), v_pa.disclosure_id);
        IF v_pa.assigned_legal_officer_id IS NOT NULL AND v_pa.assigned_legal_officer_id IS DISTINCT FROM NEW.sender_id THEN
            PERFORM auth_internal.notify_user_v1(v_pa.assigned_legal_officer_id, 'PATENT_MESSAGE', v_title, v_body,
                '/legal/patents/' || v_pa.id, v_pa.disclosure_id);
        END IF;
        FOR v_admin IN SELECT id FROM public.portal_users WHERE 'Administrator' = ANY(roles) AND status = 'ACTIVE' AND id IS DISTINCT FROM NEW.sender_id LOOP
            PERFORM auth_internal.notify_user_v1(v_admin.id, 'PATENT_MESSAGE', v_title, v_body,
                '/admin/disclosures/' || v_pa.disclosure_id, v_pa.disclosure_id);
        END LOOP;
    END IF;
    RETURN NEW;
END;
$$;
ALTER FUNCTION auth_internal.trg_patent_message_posted_v1() OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.trg_patent_message_posted_v1() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_patent_message_posted ON public.patent_messages;
CREATE TRIGGER trg_patent_message_posted
    AFTER INSERT ON public.patent_messages
    FOR EACH ROW EXECUTE FUNCTION auth_internal.trg_patent_message_posted_v1();

-- ---------------------------------------------------------------------------
-- 4. Gateways
-- ---------------------------------------------------------------------------

-- 4a. Cell Review decision (assigned Legal officer or Administrator)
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
    v_capacity TEXT;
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

    v_capacity := auth_internal.case_capacity_v1(v_actor_id, v_app.disclosure_id, v_app.assigned_legal_officer_id);
    IF v_capacity IS NULL OR v_capacity = 'INVENTOR' THEN
        RAISE EXCEPTION 'FORBIDDEN: Not permitted to decide this case' USING ERRCODE = 'insufficient_privilege';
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
        -- Back to the inventor as an editable draft; the tracking number is kept.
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

-- 4b. Hearing date (assigned Legal officer or Administrator; stage FER or HEARING)
CREATE OR REPLACE FUNCTION public.set_patent_hearing_v1(p_assertion JSONB, p_patent_application_id UUID, p_hearing_at TIMESTAMPTZ, p_notes TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_app RECORD;
    v_capacity TEXT;
    v_notes TEXT;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_SET_PATENT_HEARING');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Legal', 'Administrator']);

    IF p_hearing_at IS NULL OR p_hearing_at <= clock_timestamp() THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: The hearing date and time must be in the future';
    END IF;
    v_notes := NULLIF(btrim(COALESCE(p_notes, '')), '');
    IF v_notes IS NOT NULL AND char_length(v_notes) > 1000 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: Notes must be at most 1000 characters';
    END IF;

    SELECT * INTO v_app FROM public.patent_applications WHERE id = p_patent_application_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Patent application "%" does not exist', p_patent_application_id;
    END IF;
    v_capacity := auth_internal.case_capacity_v1(v_actor_id, v_app.disclosure_id, v_app.assigned_legal_officer_id);
    IF v_capacity IS NULL OR v_capacity = 'INVENTOR' THEN
        RAISE EXCEPTION 'FORBIDDEN: Not permitted to set the hearing date for this case' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF v_app.current_stage NOT IN ('FER', 'HEARING') THEN
        RAISE EXCEPTION 'INVALID_STATE: A hearing date can be set while the case is at FER or Hearing (current: %)', v_app.current_stage;
    END IF;

    UPDATE public.patent_applications
    SET hearing_at = p_hearing_at, hearing_notes = v_notes, hearing_set_by_id = v_actor_id,
        hearing_set_at = clock_timestamp(), updated_at = clock_timestamp()
    WHERE id = p_patent_application_id;
END;
$$;
ALTER FUNCTION public.set_patent_hearing_v1(JSONB, UUID, TIMESTAMPTZ, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.set_patent_hearing_v1(JSONB, UUID, TIMESTAMPTZ, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_patent_hearing_v1(JSONB, UUID, TIMESTAMPTZ, TEXT) TO ipr_app;

-- 4c. Workflow facts for one case (hearing, decisions, pending revision). Admin, assigned Legal, or the filer.
CREATE OR REPLACE FUNCTION public.get_patent_workflow_v1(p_assertion JSONB, p_patent_application_id UUID)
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
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_VIEW_PATENT_WORKFLOW');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Student', 'Faculty', 'Legal', 'Administrator']);

    SELECT * INTO v_app FROM public.patent_applications WHERE id = p_patent_application_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'FORBIDDEN: Not permitted to view this case' USING ERRCODE = 'insufficient_privilege';
    END IF;
    v_capacity := auth_internal.case_capacity_v1(v_actor_id, v_app.disclosure_id, v_app.assigned_legal_officer_id);
    IF v_capacity IS NULL THEN
        RAISE EXCEPTION 'FORBIDDEN: Not permitted to view this case' USING ERRCODE = 'insufficient_privilege';
    END IF;
    SELECT status, revision_requested_at, revision_remark, revision_count INTO v_d FROM public.disclosures WHERE id = v_app.disclosure_id;

    RETURN jsonb_build_object(
        'capacity', v_capacity,
        'currentStage', v_app.current_stage,
        'disclosureStatus', v_d.status,
        'hearingAt', v_app.hearing_at,
        'hearingNotes', v_app.hearing_notes,
        'hearingSetAt', v_app.hearing_set_at,
        'revision', CASE WHEN v_d.revision_requested_at IS NULL THEN NULL
                         ELSE jsonb_build_object('requestedAt', v_d.revision_requested_at, 'remark', v_d.revision_remark) END,
        'revisionCount', v_d.revision_count,
        'decisions', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('id', c.id, 'decision', c.decision, 'remark', c.remark,
                                                'decidedAt', c.decided_at, 'decidedBy', u.full_name) ORDER BY c.decided_at)
            FROM public.cell_review_decisions c JOIN public.portal_users u ON u.id = c.decided_by_id
            WHERE c.patent_application_id = p_patent_application_id
        ), '[]'::jsonb)
    );
END;
$$;
ALTER FUNCTION public.get_patent_workflow_v1(JSONB, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.get_patent_workflow_v1(JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_patent_workflow_v1(JSONB, UUID) TO ipr_app;

-- 4d. The filer's own disclosures that are waiting for their revision
CREATE OR REPLACE FUNCTION public.list_my_open_revisions_v1(p_assertion JSONB)
RETURNS TABLE(out_disclosure_id UUID, out_tracking_number VARCHAR, out_title VARCHAR, out_requested_at TIMESTAMPTZ, out_remark TEXT, out_revision_count INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_VIEW_PATENT_WORKFLOW');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Student', 'Faculty']);
    RETURN QUERY
    SELECT d.id, d.tracking_number, d.title, d.revision_requested_at, d.revision_remark, d.revision_count
    FROM public.disclosures d
    WHERE d.primary_inventor_id = v_actor_id AND d.status = 'DRAFT' AND d.revision_requested_at IS NOT NULL
    ORDER BY d.revision_requested_at DESC;
END;
$$;
ALTER FUNCTION public.list_my_open_revisions_v1(JSONB) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.list_my_open_revisions_v1(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_my_open_revisions_v1(JSONB) TO ipr_app;

-- 4e. Chat: register a file for a message (same pending-scan token as disclosure uploads)
CREATE OR REPLACE FUNCTION public.register_chat_attachment_v1(
    p_assertion JSONB, p_disclosure_id UUID, p_file_name VARCHAR, p_file_size_bytes BIGINT,
    p_mime_type VARCHAR, p_sha256_hash VARCHAR, p_storage_path TEXT
)
RETURNS TABLE(out_attachment_id UUID, out_token_id UUID, out_token_expires_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_app RECORD;
    v_reason TEXT;
    v_attachment_id UUID;
    v_token_id UUID;
    v_expiry TIMESTAMPTZ;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_PATENT_CHAT');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Student', 'Faculty', 'Legal', 'Administrator']);

    SELECT * INTO v_app FROM public.patent_applications WHERE disclosure_id = p_disclosure_id ORDER BY created_at DESC LIMIT 1;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'FORBIDDEN: Not permitted to use the chat for this case' USING ERRCODE = 'insufficient_privilege';
    END IF;
    v_reason := auth_internal.chat_block_reason_v1(
        auth_internal.case_capacity_v1(v_actor_id, v_app.disclosure_id, v_app.assigned_legal_officer_id), v_app.current_stage);
    IF v_reason IS NOT NULL THEN
        RAISE EXCEPTION 'FORBIDDEN: %', v_reason USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF p_file_size_bytes <= 0 OR length(p_sha256_hash) <> 64 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: Invalid file size or SHA256 checksum';
    END IF;

    INSERT INTO public.attachments (disclosure_id, file_name, file_size_bytes, mime_type, sha256_hash, storage_path, scan_status,
                                    uploaded_by_id, purpose, patent_application_id, created_at, updated_at)
    VALUES (p_disclosure_id, p_file_name, p_file_size_bytes, p_mime_type, p_sha256_hash, p_storage_path, 'PENDING_SCAN',
            v_actor_id, 'CHAT', v_app.id, clock_timestamp(), clock_timestamp())
    RETURNING id INTO v_attachment_id;

    v_expiry := clock_timestamp() + INTERVAL '1 hour';
    INSERT INTO public.attachment_scan_tokens (attachment_id, expected_storage_path, expected_sha256_hash, status, expires_at, created_at)
    VALUES (v_attachment_id, p_storage_path, p_sha256_hash, 'ACTIVE', v_expiry, clock_timestamp())
    RETURNING token_id INTO v_token_id;

    RETURN QUERY SELECT v_attachment_id, v_token_id, v_expiry;
END;
$$;
ALTER FUNCTION public.register_chat_attachment_v1(JSONB, UUID, VARCHAR, BIGINT, VARCHAR, VARCHAR, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.register_chat_attachment_v1(JSONB, UUID, VARCHAR, BIGINT, VARCHAR, VARCHAR, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.register_chat_attachment_v1(JSONB, UUID, VARCHAR, BIGINT, VARCHAR, VARCHAR, TEXT) TO ipr_app;

-- 4f. Chat: upload context (claims the scan token). Same return shape as get_attachment_upload_context_v1.
CREATE OR REPLACE FUNCTION public.get_chat_attachment_upload_context_v1(p_assertion JSONB, p_attachment_id UUID)
RETURNS TABLE(out_attachment_id UUID, out_disclosure_id UUID, out_file_name VARCHAR, out_file_size_bytes BIGINT,
              out_mime_type VARCHAR, out_sha256_hash VARCHAR, out_storage_path TEXT, out_token_id UUID)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_att RECORD;
    v_token_id UUID;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_UPLOAD_CHAT_ATTACHMENT');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Student', 'Faculty', 'Legal', 'Administrator']);

    SELECT a.* INTO v_att FROM public.attachments a
    WHERE a.id = p_attachment_id AND a.purpose = 'CHAT' FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Attachment "%" does not exist', p_attachment_id;
    END IF;
    IF v_att.uploaded_by_id <> v_actor_id THEN
        RAISE EXCEPTION 'FORBIDDEN: Only the person who registered this file may upload its content' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF v_att.scan_status <> 'PENDING_SCAN' THEN
        RAISE EXCEPTION 'DUPLICATE_UPLOAD: Attachment has already been processed with status "%"', v_att.scan_status;
    END IF;

    SELECT ast.token_id INTO v_token_id
    FROM public.attachment_scan_tokens ast
    WHERE ast.attachment_id = p_attachment_id AND ast.status = 'ACTIVE' AND ast.claimed_at IS NULL AND ast.expires_at > clock_timestamp()
    ORDER BY ast.created_at DESC LIMIT 1
    FOR UPDATE OF ast;
    IF v_token_id IS NULL THEN
        RAISE EXCEPTION 'INVALID_SCAN_TOKEN: No active scan token found for this attachment. Token may have expired or already been consumed';
    END IF;
    UPDATE public.attachment_scan_tokens SET claimed_at = clock_timestamp(), claimed_by_actor = v_actor_id WHERE token_id = v_token_id;

    RETURN QUERY SELECT v_att.id, v_att.disclosure_id, v_att.file_name, v_att.file_size_bytes, v_att.mime_type,
                        v_att.sha256_hash, v_att.storage_path, v_token_id;
END;
$$;
ALTER FUNCTION public.get_chat_attachment_upload_context_v1(JSONB, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.get_chat_attachment_upload_context_v1(JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_chat_attachment_upload_context_v1(JSONB, UUID) TO ipr_app;

-- 4g. Chat: post a message (text and/or CLEAN files the sender registered for this case)
CREATE OR REPLACE FUNCTION public.post_patent_message_v1(p_assertion JSONB, p_disclosure_id UUID, p_body TEXT, p_attachment_ids UUID[])
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_app RECORD;
    v_reason TEXT;
    v_body TEXT;
    v_ids UUID[];
    v_message_id UUID;
    v_ok INTEGER;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_PATENT_CHAT');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Student', 'Faculty', 'Legal', 'Administrator']);

    SELECT * INTO v_app FROM public.patent_applications WHERE disclosure_id = p_disclosure_id ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'FORBIDDEN: Not permitted to use the chat for this case' USING ERRCODE = 'insufficient_privilege';
    END IF;
    v_reason := auth_internal.chat_block_reason_v1(
        auth_internal.case_capacity_v1(v_actor_id, v_app.disclosure_id, v_app.assigned_legal_officer_id), v_app.current_stage);
    IF v_reason IS NOT NULL THEN
        RAISE EXCEPTION 'FORBIDDEN: %', v_reason USING ERRCODE = 'insufficient_privilege';
    END IF;

    v_body := btrim(COALESCE(p_body, ''));
    v_ids := COALESCE(p_attachment_ids, ARRAY[]::UUID[]);
    IF v_body = '' AND cardinality(v_ids) = 0 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: A message needs text or a file';
    END IF;
    IF char_length(v_body) > 2000 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: Message must be at most 2000 characters';
    END IF;
    IF cardinality(v_ids) > 5 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: At most 5 files per message';
    END IF;

    IF cardinality(v_ids) > 0 THEN
        SELECT count(*) INTO v_ok
        FROM public.attachments a
        WHERE a.id = ANY(v_ids) AND a.purpose = 'CHAT' AND a.patent_application_id = v_app.id
          AND a.uploaded_by_id = v_actor_id AND a.scan_status = 'CLEAN'
          AND NOT EXISTS (SELECT 1 FROM public.patent_message_attachments pma WHERE pma.attachment_id = a.id);
        IF v_ok <> (SELECT count(DISTINCT x) FROM unnest(v_ids) x) THEN
            RAISE EXCEPTION 'VALIDATION_FAILED: Every file must be your own, scanned clean, for this case, and not already sent';
        END IF;
    END IF;

    INSERT INTO public.patent_messages (patent_application_id, stage, sender_id, body)
    VALUES (v_app.id, v_app.current_stage, v_actor_id, v_body)
    RETURNING id INTO v_message_id;

    INSERT INTO public.patent_message_attachments (message_id, attachment_id)
    SELECT v_message_id, x FROM (SELECT DISTINCT unnest(v_ids) AS x) s;

    RETURN v_message_id;
END;
$$;
ALTER FUNCTION public.post_patent_message_v1(JSONB, UUID, TEXT, UUID[]) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.post_patent_message_v1(JSONB, UUID, TEXT, UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.post_patent_message_v1(JSONB, UUID, TEXT, UUID[]) TO ipr_app;

-- 4h. Chat: read the thread (latest 200 messages, oldest first) and whether the caller may write now
CREATE OR REPLACE FUNCTION public.list_patent_messages_v1(p_assertion JSONB, p_disclosure_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_app RECORD;
    v_capacity TEXT;
    v_reason TEXT;
    v_primary UUID;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_VIEW_PATENT_WORKFLOW');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Student', 'Faculty', 'Legal', 'Administrator']);

    SELECT * INTO v_app FROM public.patent_applications WHERE disclosure_id = p_disclosure_id ORDER BY created_at DESC LIMIT 1;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'FORBIDDEN: Not permitted to view the chat for this case' USING ERRCODE = 'insufficient_privilege';
    END IF;
    v_capacity := auth_internal.case_capacity_v1(v_actor_id, v_app.disclosure_id, v_app.assigned_legal_officer_id);
    IF v_capacity IS NULL THEN
        RAISE EXCEPTION 'FORBIDDEN: Not permitted to view the chat for this case' USING ERRCODE = 'insufficient_privilege';
    END IF;
    v_reason := auth_internal.chat_block_reason_v1(v_capacity, v_app.current_stage);
    SELECT primary_inventor_id INTO v_primary FROM public.disclosures WHERE id = v_app.disclosure_id;

    RETURN jsonb_build_object(
        'patentApplicationId', v_app.id,
        'currentStage', v_app.current_stage,
        'canPost', v_reason IS NULL,
        'blockedReason', v_reason,
        'messages', COALESCE((
            SELECT jsonb_agg(m.j ORDER BY m.created_at, m.id) FROM (
                SELECT pm.created_at, pm.id, jsonb_build_object(
                    'id', pm.id,
                    'stage', pm.stage,
                    'body', pm.body,
                    'createdAt', pm.created_at,
                    'mine', pm.sender_id = v_actor_id,
                    'senderName', u.full_name,
                    'senderRole', CASE WHEN pm.sender_id = v_primary THEN 'Inventor'
                                       WHEN 'Administrator' = ANY(u.roles) THEN 'Administrator' ELSE 'Legal' END,
                    'attachments', COALESCE((
                        SELECT jsonb_agg(jsonb_build_object('id', a.id, 'fileName', a.file_name, 'fileSizeBytes', a.file_size_bytes,
                                                            'mimeType', a.mime_type, 'scanStatus', a.scan_status) ORDER BY a.created_at)
                        FROM public.patent_message_attachments pma JOIN public.attachments a ON a.id = pma.attachment_id
                        WHERE pma.message_id = pm.id
                    ), '[]'::jsonb)
                ) AS j
                FROM public.patent_messages pm JOIN public.portal_users u ON u.id = pm.sender_id
                WHERE pm.patent_application_id = v_app.id
                ORDER BY pm.created_at DESC, pm.id DESC LIMIT 200
            ) m
        ), '[]'::jsonb)
    );
END;
$$;
ALTER FUNCTION public.list_patent_messages_v1(JSONB, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.list_patent_messages_v1(JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_patent_messages_v1(JSONB, UUID) TO ipr_app;

-- ---------------------------------------------------------------------------
-- 5. Replaced functions (live definitions with the smallest possible change)
-- ---------------------------------------------------------------------------

-- 5a. Stage change: Cell Review -> Drafting must go through the decision gateway. Closing a case still works.
CREATE OR REPLACE FUNCTION public.record_patent_stage_transition_v2(p_assertion jsonb, p_patent_application_id uuid, p_to_stage character varying, p_transition_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'auth_internal', 'public', 'pg_temp'
AS $$
DECLARE
    v_actor_id UUID;
    v_app RECORD;
    v_history_id UUID;
    v_actor_roles TEXT[];
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_TRANSITION_PATENT_STAGE');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Legal', 'Administrator']);

    SELECT * INTO v_app
    FROM public.patent_applications
    WHERE id = p_patent_application_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Patent application "%" does not exist', p_patent_application_id;
    END IF;

    SELECT roles INTO v_actor_roles
    FROM public.portal_users
    WHERE id = v_actor_id;

    IF 'Administrator' = ANY(v_actor_roles) THEN
        NULL;
    ELSIF 'Legal' = ANY(v_actor_roles) THEN
        IF v_app.assigned_legal_officer_id IS NULL OR v_app.assigned_legal_officer_id != v_actor_id
           OR NOT auth_internal.is_active_legal_assignee_v1(v_app.disclosure_id, v_actor_id) THEN
            RAISE EXCEPTION 'FORBIDDEN: Legal officer is not assigned to patent application "%"', p_patent_application_id
                USING ERRCODE = 'insufficient_privilege';
        END IF;
    ELSE
        RAISE EXCEPTION 'FORBIDDEN: Insufficient privileges to perform patent stage transition'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF v_app.current_stage IN ('GRANTED', 'REJECTED', 'ABANDONED') THEN
        RAISE EXCEPTION 'INVALID_OPERATION: Cannot transition out of terminal patent stage "%"', v_app.current_stage;
    END IF;

    -- 020: leaving Cell Review for Drafting is a recorded decision, not a plain stage change.
    IF v_app.current_stage = 'CELL_REVIEW' AND p_to_stage = 'DRAFTING' THEN
        RAISE EXCEPTION 'INVALID_OPERATION: Use the Cell Review decision to accept this case';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.patent_stage_allowed_transitions
        WHERE from_stage = v_app.current_stage
          AND to_stage = p_to_stage
    ) THEN
        RAISE EXCEPTION 'INVALID_TRANSITION: Stage transition from "%" to "%" is not permitted by institutional matrix',
            v_app.current_stage, p_to_stage;
    END IF;

    INSERT INTO public.patent_stage_history (
        patent_application_id, from_stage, to_stage, transition_reason, transitioned_by_id, transitioned_at
    ) VALUES (
        p_patent_application_id, v_app.current_stage, p_to_stage, p_transition_reason, v_actor_id, clock_timestamp()
    ) RETURNING id INTO v_history_id;

    UPDATE public.patent_applications
    SET current_stage = p_to_stage,
        current_history_id = v_history_id,
        updated_at = clock_timestamp()
    WHERE id = p_patent_application_id;

    INSERT INTO public.outbox_messages (
        event_type, aggregate_type, aggregate_id, payload, created_at
    ) VALUES (
        'PATENT_STAGE_TRANSITIONED',
        'PATENT_APPLICATION',
        p_patent_application_id,
        jsonb_build_object(
            'application_id', p_patent_application_id,
            'from_stage', v_app.current_stage,
            'to_stage', p_to_stage,
            'transition_history_id', v_history_id,
            'transitioned_by', v_actor_id,
            'reason', p_transition_reason
        ),
        clock_timestamp()
    );

    RETURN v_history_id;
END;
$$;
ALTER FUNCTION public.record_patent_stage_transition_v2(JSONB, UUID, VARCHAR, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.record_patent_stage_transition_v2(JSONB, UUID, VARCHAR, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_patent_stage_transition_v2(JSONB, UUID, VARCHAR, TEXT) TO ipr_app;

-- 5b. Submit: a revised disclosure keeps its tracking number and clears the open revision request.
--     Chat files never count as specification attachments.
CREATE OR REPLACE FUNCTION public.submit_initial_disclosure_v3(
    p_assertion JSONB,
    p_disclosure_id UUID
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_disclosure RECORD;
    v_spec_attachment_count INTEGER;
    v_period_key VARCHAR(6);
    v_allocated_seq INTEGER;
    v_tracking_number VARCHAR(64);
    v_suffix VARCHAR(3);
    v_bytes BYTEA;
    v_charset CONSTANT TEXT := '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    v_byte_val INTEGER;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_SUBMIT_DISCLOSURE');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Student', 'Faculty']);

    SELECT * INTO v_disclosure
    FROM public.disclosures
    WHERE id = p_disclosure_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Disclosure "%" does not exist', p_disclosure_id;
    END IF;

    IF v_disclosure.primary_inventor_id IS DISTINCT FROM v_actor_id THEN
        RAISE EXCEPTION 'FORBIDDEN: Only the primary inventor may submit this disclosure'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF v_disclosure.status != 'DRAFT' THEN
        RAISE EXCEPTION 'INVALID_STATE: Disclosure is in status "%", expected "DRAFT"', v_disclosure.status;
    END IF;

    SELECT COUNT(*)
    INTO v_spec_attachment_count
    FROM public.attachments a
    WHERE a.disclosure_id = p_disclosure_id
      AND a.purpose = 'DISCLOSURE'
      AND a.scan_status != 'ABANDONED'
      AND NOT EXISTS (
          SELECT 1 FROM public.inventor_consents ic
          WHERE ic.signature_evidence_id = a.id
      );

    IF v_spec_attachment_count = 0 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: At least one specification attachment is required for disclosure submission; consent evidence does not satisfy this requirement';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.attachments
        WHERE disclosure_id = p_disclosure_id
          AND purpose = 'DISCLOSURE'
          AND scan_status != 'ABANDONED'
          AND scan_status != 'CLEAN'
    ) THEN
        RAISE EXCEPTION 'SECURITY_VIOLATION: Cannot submit disclosure with pending, infected, or unscanned attachments';
    END IF;

    IF v_disclosure.tracking_number IS NOT NULL THEN
        -- Resubmission after a revision request: same tracking number.
        v_tracking_number := v_disclosure.tracking_number;
    ELSE
        v_period_key := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYYMM');
        INSERT INTO public.tracking_number_counters (period_key, current_seq, updated_at)
        VALUES (v_period_key, 0, clock_timestamp())
        ON CONFLICT (period_key) DO NOTHING;

        UPDATE public.tracking_number_counters
        SET current_seq = current_seq + 1, updated_at = clock_timestamp()
        WHERE period_key = v_period_key
        RETURNING current_seq INTO v_allocated_seq;

        v_bytes := public.gen_random_bytes(16);
        v_suffix := '';
        FOR i IN 0..15 LOOP
            v_byte_val := get_byte(v_bytes, i);
            IF v_byte_val < 252 THEN
                v_suffix := v_suffix || substr(v_charset, (v_byte_val % 36) + 1, 1);
                IF length(v_suffix) = 3 THEN EXIT; END IF;
            END IF;
        END LOOP;

        IF length(v_suffix) < 3 THEN
            v_bytes := public.gen_random_bytes(6);
            FOR i IN 0..5 LOOP
                v_byte_val := get_byte(v_bytes, i);
                v_suffix := v_suffix || substr(v_charset, (v_byte_val % 36) + 1, 1);
                IF length(v_suffix) = 3 THEN EXIT; END IF;
            END LOOP;
        END IF;

        v_tracking_number := 'IPR-' || v_period_key || lpad(v_allocated_seq::text, 3, '0') || '-' || v_suffix;
    END IF;

    UPDATE public.disclosures
    SET status = 'SUBMITTED', tracking_number = v_tracking_number,
        submission_timestamp = CASE WHEN v_disclosure.tracking_number IS NULL THEN clock_timestamp() ELSE submission_timestamp END,
        revision_requested_at = NULL, revision_remark = NULL,
        updated_at = clock_timestamp()
    WHERE id = p_disclosure_id;

    INSERT INTO public.outbox_messages (event_type, aggregate_type, aggregate_id, payload, created_at)
    VALUES (
        'DISCLOSURE_SUBMITTED', 'DISCLOSURE', p_disclosure_id,
        jsonb_build_object(
            'disclosure_id', p_disclosure_id,
            'tracking_number', v_tracking_number,
            'primary_inventor_id', v_disclosure.primary_inventor_id,
            'submitted_by', v_actor_id,
            'resubmission', v_disclosure.tracking_number IS NOT NULL,
            'submission_timestamp', clock_timestamp()
        ), clock_timestamp()
    );

    RETURN v_tracking_number;
END;
$$;
ALTER FUNCTION public.submit_initial_disclosure_v3(JSONB, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.submit_initial_disclosure_v3(JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_initial_disclosure_v3(JSONB, UUID) TO ipr_app;

-- 5c. Disclosure attachment list: chat files are not part of the disclosure.
CREATE OR REPLACE FUNCTION public.get_disclosure_attachments_v1(p_assertion jsonb, p_disclosure_id uuid)
 RETURNS TABLE(out_id uuid, out_disclosure_id uuid, out_file_name character varying, out_file_size_bytes bigint, out_mime_type character varying, out_sha256_hash character varying, out_scan_status character varying, out_created_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'auth_internal', 'public', 'pg_temp'
AS $$
DECLARE
    v_actor_id UUID;
    v_roles TEXT[];
    v_user_status VARCHAR(50);
    v_disclosure RECORD;
    v_is_authorized BOOLEAN := FALSE;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_VIEW_DISCLOSURE');

    SELECT roles, status INTO v_roles, v_user_status
    FROM public.portal_users
    WHERE id = v_actor_id;

    IF NOT FOUND OR v_user_status != 'ACTIVE' THEN
        RAISE EXCEPTION 'FORBIDDEN: Inactive or nonexistent user'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    SELECT * INTO v_disclosure
    FROM public.disclosures
    WHERE id = p_disclosure_id;

    IF NOT FOUND THEN
        IF 'Administrator' = ANY(v_roles) THEN
            RAISE EXCEPTION 'NOT_FOUND: Disclosure "%" does not exist', p_disclosure_id;
        END IF;
        RAISE EXCEPTION 'FORBIDDEN: Actor not authorized to view attachments for disclosure "%"', p_disclosure_id
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF 'Administrator' = ANY(v_roles) THEN
        v_is_authorized := TRUE;
    ELSIF v_disclosure.primary_inventor_id = v_actor_id THEN
        v_is_authorized := TRUE;
    ELSIF v_disclosure.assigned_reviewer_id = v_actor_id THEN
        v_is_authorized := TRUE;
    ELSIF EXISTS (
        SELECT 1 FROM public.inventor_consents ic
        WHERE ic.disclosure_id = p_disclosure_id
          AND ic.user_id = v_actor_id
          AND ic.status IN ('PENDING', 'VERIFIED')
    ) THEN
        v_is_authorized := TRUE;
    ELSIF auth_internal.is_active_legal_assignee_v1(p_disclosure_id, v_actor_id) THEN
        v_is_authorized := TRUE;
    END IF;

    IF NOT v_is_authorized THEN
        RAISE EXCEPTION 'FORBIDDEN: Actor not authorized to view attachments for disclosure "%"', p_disclosure_id
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    RETURN QUERY
    SELECT
        a.id,
        a.disclosure_id,
        a.file_name,
        a.file_size_bytes,
        a.mime_type,
        a.sha256_hash,
        a.scan_status,
        a.created_at
    FROM public.attachments a
    WHERE a.disclosure_id = p_disclosure_id
      AND a.purpose = 'DISCLOSURE'
    ORDER BY a.created_at ASC;
END;
$$;
ALTER FUNCTION public.get_disclosure_attachments_v1(JSONB, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.get_disclosure_attachments_v1(JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_disclosure_attachments_v1(JSONB, UUID) TO ipr_app;

-- 5d. The disclosure upload gateway only serves disclosure files (chat files use get_chat_attachment_upload_context_v1).
CREATE OR REPLACE FUNCTION public.get_attachment_upload_context_v1(
    p_assertion JSONB,
    p_attachment_id UUID
)
RETURNS TABLE (
    out_attachment_id UUID,
    out_disclosure_id UUID,
    out_file_name VARCHAR,
    out_file_size_bytes BIGINT,
    out_mime_type VARCHAR,
    out_sha256_hash VARCHAR,
    out_storage_path TEXT,
    out_token_id UUID
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_att RECORD;
    v_token_id UUID;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_UPLOAD_ATTACHMENT');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Student', 'Faculty']);

    SELECT
        a.id AS attachment_id,
        a.disclosure_id,
        a.file_name,
        a.file_size_bytes,
        a.mime_type,
        a.sha256_hash,
        a.storage_path,
        a.scan_status,
        d.status AS disclosure_status,
        d.primary_inventor_id
    INTO v_att
    FROM public.attachments a
    JOIN public.disclosures d ON d.id = a.disclosure_id
    WHERE a.id = p_attachment_id
      AND a.purpose = 'DISCLOSURE'
    FOR UPDATE OF a;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Attachment "%" does not exist', p_attachment_id;
    END IF;

    IF v_att.primary_inventor_id != v_actor_id THEN
        RAISE EXCEPTION 'FORBIDDEN: Only the primary inventor may upload file content to this disclosure'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF v_att.disclosure_status != 'DRAFT' THEN
        RAISE EXCEPTION 'INVALID_STATE: Attachments can only be uploaded to DRAFT disclosures (current: %)', v_att.disclosure_status;
    END IF;

    IF v_att.scan_status != 'PENDING_SCAN' THEN
        RAISE EXCEPTION 'DUPLICATE_UPLOAD: Attachment has already been processed with status "%"', v_att.scan_status;
    END IF;

    SELECT ast.token_id INTO v_token_id
    FROM public.attachment_scan_tokens ast
    WHERE ast.attachment_id = p_attachment_id
      AND ast.status = 'ACTIVE'
      AND ast.claimed_at IS NULL
      AND ast.expires_at > clock_timestamp()
    ORDER BY ast.created_at DESC
    LIMIT 1
    FOR UPDATE OF ast;

    IF v_token_id IS NULL THEN
        IF EXISTS (
            SELECT 1 FROM public.attachment_scan_tokens
            WHERE attachment_id = p_attachment_id
              AND status = 'ACTIVE'
              AND claimed_at IS NOT NULL
        ) THEN
            RAISE EXCEPTION 'INVALID_SCAN_TOKEN: Scan token for attachment "%" is already claimed by an active upload in progress', p_attachment_id;
        ELSE
            RAISE EXCEPTION 'INVALID_SCAN_TOKEN: No active scan token found for this attachment. Token may have expired or already been consumed';
        END IF;
    END IF;

    UPDATE public.attachment_scan_tokens
    SET claimed_at = clock_timestamp(),
        claimed_by_actor = v_actor_id
    WHERE token_id = v_token_id;

    RETURN QUERY SELECT
        v_att.attachment_id,
        v_att.disclosure_id,
        v_att.file_name,
        v_att.file_size_bytes,
        v_att.mime_type,
        v_att.sha256_hash,
        v_att.storage_path,
        v_token_id;
END;
$$;
ALTER FUNCTION public.get_attachment_upload_context_v1(JSONB, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.get_attachment_upload_context_v1(JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_attachment_upload_context_v1(JSONB, UUID) TO ipr_app;

COMMIT;
