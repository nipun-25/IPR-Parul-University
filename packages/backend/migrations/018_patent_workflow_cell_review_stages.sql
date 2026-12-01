-- Migration 018: Approved patent workflow (owner decision, 2026-12-01)
--
-- 1. Replaces the 10-stage patent model with the approved 7 stages, strictly in order:
--      CELL_REVIEW -> DRAFTING -> FILING -> PUBLISHING -> FER -> HEARING -> GRANTED
--    Legal or Administrator may close any non-terminal case as REJECTED or ABANDONED.
--    Same lifecycle for Internal and External Legal.
-- 2. Patent tracking starts when the Administrator assigns Legal (or takes the case
--    over): the patent application is created at CELL_REVIEW. Cell Review replaces
--    the separate legal-clearance ("CLEARED") prerequisite.
-- 3. Legal can only be assigned to SUBMITTED/APPROVED disclosures (previously a
--    DRAFT could be assigned).
-- 4. Adds list_my_patent_tracking_v1 so a signed-in Student/Faculty submitter sees
--    the current stage of their own disclosures only.
-- 5. Stage transitions by Legal now also require the ACTIVE disclosure assignment,
--    matching the rule already used for Legal case visibility.
--
-- Retained: assertion verification and nonce consumption, operation scopes,
-- Administrator-only assignment, Legal case isolation, terminal-stage lockout,
-- append-only stage history, and outbox auditing.
-- No operation-scope strings are added or changed.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Stage vocabulary
-- ---------------------------------------------------------------------------

ALTER TABLE public.patent_applications DROP CONSTRAINT chk_patent_applications_stage;

-- Map existing records from the old vocabulary. History rows are renamed too so
-- current_history_id stays consistent; one outbox event per application records
-- the original stage for audit.
CREATE TEMP TABLE tmp_patent_stage_map (old_stage VARCHAR(64) PRIMARY KEY, new_stage VARCHAR(64) NOT NULL) ON COMMIT DROP;
INSERT INTO tmp_patent_stage_map VALUES
    ('FILING_PREPARATION',       'DRAFTING'),
    ('FORMALITIES_CHECK',        'FILING'),
    ('PUBLICATION_PENDING',      'PUBLISHING'),
    ('EXAMINATION_REQUESTED',    'PUBLISHING'),
    ('FIRST_EXAMINATION_REPORT', 'FER'),
    ('RESPONSE_SUBMITTED',       'FER'),
    ('HEARING_SCHEDULED',        'HEARING'),
    ('GRANTED',                  'GRANTED'),
    ('REJECTED',                 'REJECTED'),
    ('ABANDONED',                'ABANDONED');

INSERT INTO public.outbox_messages (event_type, aggregate_type, aggregate_id, payload, created_at)
SELECT 'PATENT_STAGE_VOCABULARY_MIGRATED', 'PATENT_APPLICATION', pa.id,
       jsonb_build_object('application_id', pa.id, 'from_stage', pa.current_stage, 'to_stage', m.new_stage, 'migration', '018'),
       clock_timestamp()
FROM public.patent_applications pa
JOIN tmp_patent_stage_map m ON m.old_stage = pa.current_stage
WHERE m.old_stage <> m.new_stage;

UPDATE public.patent_applications pa
SET current_stage = m.new_stage
FROM tmp_patent_stage_map m
WHERE m.old_stage = pa.current_stage
  AND m.old_stage <> m.new_stage;

UPDATE public.patent_stage_history h
SET from_stage = m.new_stage
FROM tmp_patent_stage_map m
WHERE m.old_stage = h.from_stage
  AND m.old_stage <> m.new_stage;

UPDATE public.patent_stage_history h
SET to_stage = m.new_stage
FROM tmp_patent_stage_map m
WHERE m.old_stage = h.to_stage
  AND m.old_stage <> m.new_stage;

ALTER TABLE public.patent_applications
    ALTER COLUMN current_stage SET DEFAULT 'CELL_REVIEW';

ALTER TABLE public.patent_applications
    ADD CONSTRAINT chk_patent_applications_stage CHECK (
        current_stage IN ('CELL_REVIEW', 'DRAFTING', 'FILING', 'PUBLISHING', 'FER', 'HEARING', 'GRANTED', 'REJECTED', 'ABANDONED')
    );

DELETE FROM public.patent_stage_allowed_transitions;
INSERT INTO public.patent_stage_allowed_transitions (from_stage, to_stage) VALUES
    ('CELL_REVIEW', 'DRAFTING'),
    ('DRAFTING',    'FILING'),
    ('FILING',      'PUBLISHING'),
    ('PUBLISHING',  'FER'),
    ('FER',         'HEARING'),
    ('HEARING',     'GRANTED'),
    ('CELL_REVIEW', 'REJECTED'), ('CELL_REVIEW', 'ABANDONED'),
    ('DRAFTING',    'REJECTED'), ('DRAFTING',    'ABANDONED'),
    ('FILING',      'REJECTED'), ('FILING',      'ABANDONED'),
    ('PUBLISHING',  'REJECTED'), ('PUBLISHING',  'ABANDONED'),
    ('FER',         'REJECTED'), ('FER',         'ABANDONED'),
    ('HEARING',     'REJECTED'), ('HEARING',     'ABANDONED');

-- ---------------------------------------------------------------------------
-- 2. Internal helper: start Cell Review (or keep the active case in sync)
--    Not callable by the application role; used only by the gateways below.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION auth_internal.start_patent_cell_review_v1(
    p_disclosure_id UUID,
    p_actor_id UUID,
    p_legal_officer_id UUID,
    p_reason TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_application_id UUID;
    v_history_id UUID;
BEGIN
    SELECT id INTO v_application_id
    FROM public.patent_applications
    WHERE disclosure_id = p_disclosure_id
      AND current_stage NOT IN ('GRANTED', 'REJECTED', 'ABANDONED')
    ORDER BY created_at DESC
    LIMIT 1
    FOR UPDATE;

    IF FOUND THEN
        -- An open case already exists: only keep its Legal officer in sync.
        UPDATE public.patent_applications
        SET assigned_legal_officer_id = p_legal_officer_id,
            updated_at = clock_timestamp()
        WHERE id = v_application_id;
        RETURN v_application_id;
    END IF;

    -- A granted case is final; do not open a second one automatically.
    IF EXISTS (SELECT 1 FROM public.patent_applications WHERE disclosure_id = p_disclosure_id AND current_stage = 'GRANTED') THEN
        RETURN NULL;
    END IF;

    INSERT INTO public.patent_applications (disclosure_id, current_stage, assigned_legal_officer_id)
    VALUES (p_disclosure_id, 'CELL_REVIEW', p_legal_officer_id)
    RETURNING id INTO v_application_id;

    INSERT INTO public.patent_stage_history (patent_application_id, from_stage, to_stage, transition_reason, transitioned_by_id)
    VALUES (v_application_id, NULL, 'CELL_REVIEW', p_reason, p_actor_id)
    RETURNING id INTO v_history_id;

    UPDATE public.patent_applications
    SET current_history_id = v_history_id
    WHERE id = v_application_id;

    INSERT INTO public.outbox_messages (event_type, aggregate_type, aggregate_id, payload, created_at)
    VALUES (
        'PATENT_APPLICATION_CREATED', 'PATENT_APPLICATION', v_application_id,
        jsonb_build_object(
            'application_id', v_application_id,
            'disclosure_id', p_disclosure_id,
            'assigned_legal_officer_id', p_legal_officer_id,
            'initial_stage', 'CELL_REVIEW',
            'created_by', p_actor_id,
            'created_at', clock_timestamp()
        ),
        clock_timestamp()
    );

    RETURN v_application_id;
END;
$$;

ALTER FUNCTION auth_internal.start_patent_cell_review_v1(UUID, UUID, UUID, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.start_patent_cell_review_v1(UUID, UUID, UUID, TEXT) FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- 3. Gateways (bodies based on the live definitions after migration 017)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.assign_disclosure_legal_v1(p_assertion jsonb, p_disclosure_id uuid, p_assigned_user_id uuid, p_assignment_type character varying, p_notes text DEFAULT NULL::text)
 RETURNS TABLE(out_id uuid, out_disclosure_id uuid, out_assigned_user_id uuid, out_assignment_type character varying, out_status character varying, out_assigned_by_id uuid, out_assigned_at timestamp with time zone, out_notes text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'auth_internal', 'public', 'pg_temp'
AS $$
DECLARE
    v_actor_id UUID;
    v_actor_roles TEXT[];
    v_target_user RECORD;
    v_prev RECORD;
    v_new_id UUID;
    v_assigned_at TIMESTAMPTZ;
    v_event_type VARCHAR(64);
    v_disclosure_status VARCHAR(32);
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_ASSIGN_LEGAL_OFFICER');
    PERFORM auth_internal.verify_actor_role_context(v_actor_id, 'Administrator');

    SELECT roles INTO v_actor_roles FROM public.portal_users WHERE id = v_actor_id;

    IF p_assignment_type NOT IN ('INTERNAL_LEGAL', 'EXTERNAL_LEGAL') THEN
        RAISE EXCEPTION 'INVALID_ARGUMENT: Assignment type must be INTERNAL_LEGAL or EXTERNAL_LEGAL';
    END IF;

    -- Lock target disclosure to serialize concurrent assignments/takeovers
    SELECT status INTO v_disclosure_status FROM public.disclosures WHERE id = p_disclosure_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Disclosure "%" does not exist', p_disclosure_id;
    END IF;

    -- 018: Legal is assigned to submitted work only.
    IF v_disclosure_status NOT IN ('SUBMITTED', 'APPROVED') THEN
        RAISE EXCEPTION 'INVALID_STATE: Legal can only be assigned to SUBMITTED disclosures (current: %)', v_disclosure_status;
    END IF;

    -- Validate target Legal officer account, status, and classification
    SELECT id, roles, legal_classification, status INTO v_target_user
    FROM public.portal_users
    WHERE id = p_assigned_user_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Target Legal user "%" does not exist', p_assigned_user_id;
    END IF;

    IF v_target_user.status != 'ACTIVE' THEN
        RAISE EXCEPTION 'INVALID_TARGET_STATUS: Target Legal user must be ACTIVE (current: %)', v_target_user.status;
    END IF;

    IF NOT ('Legal' = ANY(v_target_user.roles)) THEN
        RAISE EXCEPTION 'INVALID_TARGET_ROLE: Target user must hold the Legal institutional role';
    END IF;

    IF p_assignment_type = 'INTERNAL_LEGAL' AND v_target_user.legal_classification IS DISTINCT FROM 'INTERNAL' THEN
        RAISE EXCEPTION 'INVALID_LEGAL_CLASSIFICATION: INTERNAL_LEGAL assignment requires target legalClassification = INTERNAL';
    END IF;

    IF p_assignment_type = 'EXTERNAL_LEGAL' AND v_target_user.legal_classification IS DISTINCT FROM 'EXTERNAL' THEN
        RAISE EXCEPTION 'INVALID_LEGAL_CLASSIFICATION: EXTERNAL_LEGAL assignment requires target legalClassification = EXTERNAL';
    END IF;

    -- Close any existing active assignment
    SELECT * INTO v_prev
    FROM public.disclosure_legal_assignments
    WHERE disclosure_id = p_disclosure_id
      AND status = 'ACTIVE'
    FOR UPDATE;

    IF FOUND THEN
        UPDATE public.disclosure_legal_assignments
        SET status = 'ENDED',
            ended_by_id = v_actor_id,
            ended_at = clock_timestamp()
        WHERE id = v_prev.id;

        INSERT INTO public.outbox_messages (event_type, aggregate_type, aggregate_id, payload, created_at)
        VALUES (
            'LEGAL_ASSIGNMENT_ENDED',
            'DISCLOSURE',
            p_disclosure_id,
            jsonb_build_object(
                'event_type', 'LEGAL_ASSIGNMENT_ENDED',
                'outcome', 'SUCCESS',
                'disclosure_id', p_disclosure_id,
                'actor_id', v_actor_id,
                'actor_roles', v_actor_roles,
                'previous_assignee_id', v_prev.assigned_user_id,
                'previous_assignment_type', v_prev.assignment_type,
                'ended_at', clock_timestamp()
            ),
            clock_timestamp()
        );
        v_event_type := 'LEGAL_OFFICER_REASSIGNED';
    ELSE
        v_event_type := 'LEGAL_OFFICER_ASSIGNED';
    END IF;

    INSERT INTO public.disclosure_legal_assignments (
        disclosure_id,
        assigned_user_id,
        assignment_type,
        status,
        assigned_by_id,
        notes
    ) VALUES (
        p_disclosure_id,
        p_assigned_user_id,
        p_assignment_type,
        'ACTIVE',
        v_actor_id,
        NULLIF(btrim(COALESCE(p_notes, '')), '')
    )
    RETURNING id, assigned_at INTO v_new_id, v_assigned_at;

    -- 018: Assigning Legal starts the patent case at CELL_REVIEW, or moves the
    -- open case to the new officer. Closed cases keep their historical officer.
    PERFORM auth_internal.start_patent_cell_review_v1(
        p_disclosure_id, v_actor_id, p_assigned_user_id,
        'Legal officer assigned by Administrator; Cell Review started'
    );

    INSERT INTO public.outbox_messages (event_type, aggregate_type, aggregate_id, payload, created_at)
    VALUES (
        v_event_type,
        'DISCLOSURE',
        p_disclosure_id,
        jsonb_build_object(
            'event_type', v_event_type,
            'outcome', 'SUCCESS',
            'disclosure_id', p_disclosure_id,
            'actor_id', v_actor_id,
            'actor_roles', v_actor_roles,
            'previous_assignee_id', CASE WHEN v_prev.id IS NOT NULL THEN v_prev.assigned_user_id ELSE NULL END,
            'new_assignee_id', p_assigned_user_id,
            'previous_assignment_type', CASE WHEN v_prev.id IS NOT NULL THEN v_prev.assignment_type ELSE NULL END,
            'new_assignment_type', p_assignment_type,
            'assigned_at', v_assigned_at
        ),
        clock_timestamp()
    );

    RETURN QUERY SELECT
        v_new_id,
        p_disclosure_id,
        p_assigned_user_id,
        p_assignment_type,
        'ACTIVE'::VARCHAR(20),
        v_actor_id,
        v_assigned_at,
        NULLIF(btrim(COALESCE(p_notes, '')), '');
END;
$$
;

CREATE OR REPLACE FUNCTION public.admin_takeover_disclosure_legal_v1(p_assertion jsonb, p_disclosure_id uuid, p_notes text DEFAULT NULL::text)
 RETURNS TABLE(out_id uuid, out_disclosure_id uuid, out_assigned_user_id uuid, out_assignment_type character varying, out_status character varying, out_assigned_by_id uuid, out_assigned_at timestamp with time zone, out_notes text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'auth_internal', 'public', 'pg_temp'
AS $$
DECLARE
    v_actor_id UUID;
    v_actor_roles TEXT[];
    v_prev RECORD;
    v_new_id UUID;
    v_assigned_at TIMESTAMPTZ;
    v_disclosure_status VARCHAR(32);
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_ADMIN_LEGAL_TAKEOVER');
    PERFORM auth_internal.verify_actor_role_context(v_actor_id, 'Administrator');

    SELECT roles INTO v_actor_roles FROM public.portal_users WHERE id = v_actor_id;

    SELECT status INTO v_disclosure_status FROM public.disclosures WHERE id = p_disclosure_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Disclosure "%" does not exist', p_disclosure_id;
    END IF;

    -- 018: only submitted work enters the patent workflow.
    IF v_disclosure_status NOT IN ('SUBMITTED', 'APPROVED') THEN
        RAISE EXCEPTION 'INVALID_STATE: Administrator takeover requires a SUBMITTED disclosure (current: %)', v_disclosure_status;
    END IF;

    SELECT * INTO v_prev
    FROM public.disclosure_legal_assignments
    WHERE disclosure_id = p_disclosure_id
      AND status = 'ACTIVE'
    FOR UPDATE;

    IF FOUND THEN
        UPDATE public.disclosure_legal_assignments
        SET status = 'ENDED',
            ended_by_id = v_actor_id,
            ended_at = clock_timestamp()
        WHERE id = v_prev.id;

        INSERT INTO public.outbox_messages (event_type, aggregate_type, aggregate_id, payload, created_at)
        VALUES (
            'LEGAL_ASSIGNMENT_ENDED',
            'DISCLOSURE',
            p_disclosure_id,
            jsonb_build_object(
                'event_type', 'LEGAL_ASSIGNMENT_ENDED',
                'outcome', 'SUCCESS',
                'disclosure_id', p_disclosure_id,
                'actor_id', v_actor_id,
                'actor_roles', v_actor_roles,
                'previous_assignee_id', v_prev.assigned_user_id,
                'previous_assignment_type', v_prev.assignment_type,
                'ended_at', clock_timestamp()
            ),
            clock_timestamp()
        );
    END IF;

    INSERT INTO public.disclosure_legal_assignments (
        disclosure_id,
        assigned_user_id,
        assignment_type,
        status,
        assigned_by_id,
        notes
    ) VALUES (
        p_disclosure_id,
        v_actor_id,
        'ADMIN_TAKEOVER',
        'ACTIVE',
        v_actor_id,
        NULLIF(btrim(COALESCE(p_notes, '')), '')
    )
    RETURNING id, assigned_at INTO v_new_id, v_assigned_at;

    -- Under ADMIN_TAKEOVER, do NOT convert Administrator into patent assigned_legal_officer_id.
    -- 018: start Cell Review if no case is open yet; otherwise clear the officer on the open case.
    PERFORM auth_internal.start_patent_cell_review_v1(
        p_disclosure_id, v_actor_id, NULL,
        'Administrator took over the case; Cell Review started'
    );

    INSERT INTO public.outbox_messages (event_type, aggregate_type, aggregate_id, payload, created_at)
    VALUES (
        'ADMIN_LEGAL_TAKEOVER',
        'DISCLOSURE',
        p_disclosure_id,
        jsonb_build_object(
            'event_type', 'ADMIN_LEGAL_TAKEOVER',
            'outcome', 'SUCCESS',
            'disclosure_id', p_disclosure_id,
            'actor_id', v_actor_id,
            'actor_roles', v_actor_roles,
            'previous_assignee_id', CASE WHEN v_prev.id IS NOT NULL THEN v_prev.assigned_user_id ELSE NULL END,
            'new_assignee_id', v_actor_id,
            'previous_assignment_type', CASE WHEN v_prev.id IS NOT NULL THEN v_prev.assignment_type ELSE NULL END,
            'new_assignment_type', 'ADMIN_TAKEOVER',
            'assigned_at', v_assigned_at
        ),
        clock_timestamp()
    );

    RETURN QUERY SELECT
        v_new_id,
        p_disclosure_id,
        v_actor_id,
        'ADMIN_TAKEOVER'::VARCHAR(30),
        'ACTIVE'::VARCHAR(20),
        v_actor_id,
        v_assigned_at,
        NULLIF(btrim(COALESCE(p_notes, '')), '');
END;
$$
;

CREATE OR REPLACE FUNCTION public.create_patent_application_v1(p_assertion jsonb, p_disclosure_id uuid, p_assigned_legal_officer_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'auth_internal', 'public', 'pg_temp'
AS $$
DECLARE
    v_actor_id UUID;
    v_disclosure RECORD;
    v_application_id UUID;
    v_history_id UUID;
    v_actor_roles TEXT[];
    v_effective_legal_id UUID;
    v_active_dla RECORD;
    v_target_classification VARCHAR(20);
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_CREATE_PATENT_APPLICATION');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Administrator', 'Legal']);

    SELECT roles INTO v_actor_roles FROM public.portal_users WHERE id = v_actor_id;

    IF p_assigned_legal_officer_id IS NOT NULL AND NOT ('Administrator' = ANY(v_actor_roles)) THEN
        RAISE EXCEPTION 'FORBIDDEN: Only Administrator may assign legal officers to patent applications'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    SELECT * INTO v_disclosure
    FROM public.disclosures
    WHERE id = p_disclosure_id
    FOR UPDATE;

    IF NOT FOUND THEN
        IF 'Administrator' = ANY(v_actor_roles) THEN
            RAISE EXCEPTION 'NOT_FOUND: Disclosure "%" does not exist', p_disclosure_id;
        END IF;
        RAISE EXCEPTION 'FORBIDDEN: Legal officer is not assigned to disclosure "%"', p_disclosure_id
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF NOT ('Administrator' = ANY(v_actor_roles)) THEN
        IF NOT auth_internal.is_active_legal_assignee_v1(p_disclosure_id, v_actor_id) THEN
            RAISE EXCEPTION 'FORBIDDEN: Legal officer is not actively assigned to disclosure "%"', p_disclosure_id
                USING ERRCODE = 'insufficient_privilege';
        END IF;
    END IF;

    IF v_disclosure.status NOT IN ('SUBMITTED', 'APPROVED') THEN
        RAISE EXCEPTION 'INVALID_STATE: Patent applications can only be created from SUBMITTED or APPROVED disclosures (current: %)', v_disclosure.status;
    END IF;

    -- 018: Cell Review replaces the separate legal-clearance prerequisite.

    SELECT * INTO v_active_dla
    FROM public.disclosure_legal_assignments
    WHERE disclosure_id = p_disclosure_id
      AND status = 'ACTIVE'
    FOR UPDATE;

    IF p_assigned_legal_officer_id IS NOT NULL THEN
        PERFORM auth_internal.verify_actor_role_context(p_assigned_legal_officer_id, 'Legal');
        SELECT legal_classification INTO v_target_classification FROM public.portal_users WHERE id = p_assigned_legal_officer_id;
        v_effective_legal_id := p_assigned_legal_officer_id;

        -- Keep disclosure-level assignment synchronized if none exists or different
        IF NOT FOUND OR v_active_dla.assigned_user_id IS DISTINCT FROM p_assigned_legal_officer_id THEN
            IF v_active_dla.id IS NOT NULL THEN
                UPDATE public.disclosure_legal_assignments
                SET status = 'ENDED', ended_by_id = v_actor_id, ended_at = clock_timestamp()
                WHERE id = v_active_dla.id;
            END IF;
            INSERT INTO public.disclosure_legal_assignments (
                disclosure_id, assigned_user_id, assignment_type, status, assigned_by_id, notes
            ) VALUES (
                p_disclosure_id,
                p_assigned_legal_officer_id,
                CASE WHEN v_target_classification = 'EXTERNAL' THEN 'EXTERNAL_LEGAL' ELSE 'INTERNAL_LEGAL' END,
                'ACTIVE',
                v_actor_id,
                'Synchronized during patent application creation'
            );
        END IF;
    ELSIF v_active_dla.id IS NOT NULL AND v_active_dla.assignment_type IN ('INTERNAL_LEGAL', 'EXTERNAL_LEGAL') THEN
        v_effective_legal_id := v_active_dla.assigned_user_id;
    ELSE
        -- Unassigned or ADMIN_TAKEOVER: never convert Administrator into a Legal officer
        v_effective_legal_id := NULL;
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.patent_applications
        WHERE disclosure_id = p_disclosure_id
          AND current_stage NOT IN ('ABANDONED', 'REJECTED')
    ) THEN
        RAISE EXCEPTION 'DUPLICATE_APPLICATION: An active patent application already exists for disclosure "%"', p_disclosure_id;
    END IF;

    INSERT INTO public.patent_applications (
        disclosure_id,
        current_stage,
        assigned_legal_officer_id
    ) VALUES (
        p_disclosure_id,
        'CELL_REVIEW',
        v_effective_legal_id
    )
    RETURNING id INTO v_application_id;

    INSERT INTO public.patent_stage_history (
        patent_application_id,
        from_stage,
        to_stage,
        transition_reason,
        transitioned_by_id
    ) VALUES (
        v_application_id,
        NULL,
        'CELL_REVIEW',
        'Patent application created; Cell Review started',
        v_actor_id
    )
    RETURNING id INTO v_history_id;

    UPDATE public.patent_applications
    SET current_history_id = v_history_id
    WHERE id = v_application_id;

    INSERT INTO public.outbox_messages (
        event_type, aggregate_type, aggregate_id, payload, created_at
    ) VALUES (
        'PATENT_APPLICATION_CREATED',
        'PATENT_APPLICATION',
        v_application_id,
        jsonb_build_object(
            'application_id', v_application_id,
            'disclosure_id', p_disclosure_id,
            'assigned_legal_officer_id', v_effective_legal_id,
            'created_by', v_actor_id,
            'actor_roles', v_actor_roles,
            'created_at', clock_timestamp()
        ),
        clock_timestamp()
    );

    RETURN v_application_id;
END;
$$
;

ALTER FUNCTION public.assign_disclosure_legal_v1(JSONB, UUID, UUID, VARCHAR, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.assign_disclosure_legal_v1(JSONB, UUID, UUID, VARCHAR, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.assign_disclosure_legal_v1(JSONB, UUID, UUID, VARCHAR, TEXT) TO ipr_app;

ALTER FUNCTION public.admin_takeover_disclosure_legal_v1(JSONB, UUID, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.admin_takeover_disclosure_legal_v1(JSONB, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_takeover_disclosure_legal_v1(JSONB, UUID, TEXT) TO ipr_app;

ALTER FUNCTION public.create_patent_application_v1(JSONB, UUID, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.create_patent_application_v1(JSONB, UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_patent_application_v1(JSONB, UUID, UUID) TO ipr_app;

-- Stage transitions: unchanged except that Legal must hold the active assignment.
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

    -- Enforce institutional boundaries:
    -- Administrators can transition patent applications under institutional oversight.
    -- Legal Officers can transition only patent applications assigned to them.
    IF 'Administrator' = ANY(v_actor_roles) THEN
        NULL; -- Administrator permitted under institutional oversight
    ELSIF 'Legal' = ANY(v_actor_roles) THEN
        -- 018: the officer must also hold the ACTIVE disclosure assignment (same rule as case visibility).
        IF v_app.assigned_legal_officer_id IS NULL OR v_app.assigned_legal_officer_id != v_actor_id
           OR NOT auth_internal.is_active_legal_assignee_v1(v_app.disclosure_id, v_actor_id) THEN
            RAISE EXCEPTION 'FORBIDDEN: Legal officer is not assigned to patent application "%"', p_patent_application_id
                USING ERRCODE = 'insufficient_privilege';
        END IF;
    ELSE
        RAISE EXCEPTION 'FORBIDDEN: Insufficient privileges to perform patent stage transition'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    -- Terminal Stage Lockout
    IF v_app.current_stage IN ('GRANTED', 'REJECTED', 'ABANDONED') THEN
        RAISE EXCEPTION 'INVALID_OPERATION: Cannot transition out of terminal patent stage "%"', v_app.current_stage;
    END IF;

    -- Transition Matrix Validation Check
    IF NOT EXISTS (
        SELECT 1 FROM public.patent_stage_allowed_transitions
        WHERE from_stage = v_app.current_stage
          AND to_stage = p_to_stage
    ) THEN
        RAISE EXCEPTION 'INVALID_TRANSITION: Stage transition from "%" to "%" is not permitted by institutional matrix',
            v_app.current_stage, p_to_stage;
    END IF;

    INSERT INTO public.patent_stage_history (
        patent_application_id,
        from_stage,
        to_stage,
        transition_reason,
        transitioned_by_id,
        transitioned_at
    ) VALUES (
        p_patent_application_id,
        v_app.current_stage,
        p_to_stage,
        p_transition_reason,
        v_actor_id,
        clock_timestamp()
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

-- ---------------------------------------------------------------------------
-- 4. Submitter tracking: a signed-in Student/Faculty primary inventor sees the
--    current stage of their own submitted disclosures. No Legal identities,
--    transition reasons or other inventors' data are returned.
--    Reuses OP_VIEW_DISCLOSURE (already granted to Student and Faculty).
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.list_my_patent_tracking_v1(p_assertion JSONB)
RETURNS TABLE(
    out_disclosure_id UUID,
    out_tracking_number VARCHAR,
    out_title VARCHAR,
    out_disclosure_status VARCHAR,
    out_submitted_at TIMESTAMPTZ,
    out_patent_application_id UUID,
    out_current_stage VARCHAR,
    out_stage_updated_at TIMESTAMPTZ,
    out_handler_assigned BOOLEAN,
    out_stage_history JSONB
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_VIEW_DISCLOSURE');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Student', 'Faculty']);

    RETURN QUERY
    SELECT
        d.id,
        d.tracking_number,
        d.title,
        d.status,
        d.submission_timestamp,
        pa.id,
        pa.current_stage,
        pa.updated_at,
        EXISTS (
            SELECT 1 FROM public.disclosure_legal_assignments dla
            WHERE dla.disclosure_id = d.id AND dla.status = 'ACTIVE'
        ),
        COALESCE((
            SELECT jsonb_agg(jsonb_build_object('stage', h.to_stage, 'at', h.transitioned_at) ORDER BY h.transitioned_at, h.id)
            FROM public.patent_stage_history h
            WHERE h.patent_application_id = pa.id
        ), '[]'::jsonb)
    FROM public.disclosures d
    LEFT JOIN LATERAL (
        SELECT p.id, p.current_stage, p.updated_at
        FROM public.patent_applications p
        WHERE p.disclosure_id = d.id
        ORDER BY p.created_at DESC
        LIMIT 1
    ) pa ON TRUE
    WHERE d.primary_inventor_id = v_actor_id
      AND d.status <> 'DRAFT'
    ORDER BY d.submission_timestamp DESC NULLS LAST, d.created_at DESC;
END;
$$;

ALTER FUNCTION public.list_my_patent_tracking_v1(JSONB) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.list_my_patent_tracking_v1(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_my_patent_tracking_v1(JSONB) TO ipr_app;

COMMIT;
