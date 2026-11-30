-- ==============================================================================
-- Migration 016: Disclosure-Level Legal Assignments, Takeover & Admin Oversight
-- ==============================================================================
-- Purpose:
--   1. Create public.disclosure_legal_assignments with append-only history and
--      partial unique index enforcing at most ONE ACTIVE assignment per disclosure.
--   2. Support INTERNAL_LEGAL, EXTERNAL_LEGAL, and ADMIN_TAKEOVER assignment types.
--   3. Implement SECURITY DEFINER gateways:
--        - public.assign_disclosure_legal_v1
--        - public.admin_takeover_disclosure_legal_v1
--        - public.get_disclosure_legal_assignment_history_v1
--        - public.list_patent_applications_v1
--   4. Update existing gateways for Option A authorization & patent compatibility:
--        - public.record_legal_clearance_v1 (allow Administrator + assigned Legal)
--        - public.create_patent_application_v1 (sync disclosure-level assignment)
--        - public.assign_patent_legal_officer_v1 (sync disclosure-level assignment)
--        - public.list_disclosures_v1, get_disclosure_v1,
--          get_disclosure_consents_v1, get_disclosure_attachments_v1
--   5. Preserve SECURITY DEFINER, ipr_definer ownership, restricted search_path,
--      PUBLIC revocation, and ipr_app EXECUTE-only privilege model.
-- ==============================================================================

BEGIN;

-- 1. Disclosure-Level Legal Assignments Table
CREATE TABLE IF NOT EXISTS public.disclosure_legal_assignments (
    id UUID PRIMARY KEY DEFAULT public.gen_random_uuid(),
    disclosure_id UUID NOT NULL REFERENCES public.disclosures(id) ON DELETE RESTRICT,
    assigned_user_id UUID NOT NULL REFERENCES public.portal_users(id) ON DELETE RESTRICT,
    assignment_type VARCHAR(30) NOT NULL CHECK (assignment_type IN ('INTERNAL_LEGAL', 'EXTERNAL_LEGAL', 'ADMIN_TAKEOVER')),
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ENDED')),
    assigned_by_id UUID NOT NULL REFERENCES public.portal_users(id) ON DELETE RESTRICT,
    assigned_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    ended_by_id UUID NULL REFERENCES public.portal_users(id) ON DELETE RESTRICT,
    ended_at TIMESTAMPTZ NULL,
    notes TEXT NULL
);
ALTER TABLE public.disclosure_legal_assignments OWNER TO ipr_admin;

REVOKE ALL ON TABLE public.disclosure_legal_assignments FROM PUBLIC;
REVOKE ALL ON TABLE public.disclosure_legal_assignments FROM ipr_app;
GRANT SELECT, INSERT, UPDATE ON TABLE public.disclosure_legal_assignments TO ipr_definer;

-- Enforce at most ONE ACTIVE Legal assignment per disclosure at the database level
CREATE UNIQUE INDEX IF NOT EXISTS idx_disclosure_legal_assignments_one_active
    ON public.disclosure_legal_assignments (disclosure_id)
    WHERE status = 'ACTIVE';

CREATE INDEX IF NOT EXISTS idx_disclosure_legal_assignments_disclosure_at
    ON public.disclosure_legal_assignments (disclosure_id, assigned_at DESC);

CREATE INDEX IF NOT EXISTS idx_disclosure_legal_assignments_active_user
    ON public.disclosure_legal_assignments (assigned_user_id)
    WHERE status = 'ACTIVE';

-- 2. Internal helper: Check whether a Legal user holds the active Legal assignment for a disclosure
CREATE OR REPLACE FUNCTION auth_internal.is_active_legal_assignee_v1(
    p_disclosure_id UUID,
    p_user_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.disclosure_legal_assignments dla
        JOIN public.portal_users u ON u.id = p_user_id
        WHERE dla.disclosure_id = p_disclosure_id
          AND dla.assigned_user_id = p_user_id
          AND dla.status = 'ACTIVE'
          AND u.status = 'ACTIVE'
          AND 'Legal' = ANY(u.roles)
          AND (
              (dla.assignment_type = 'INTERNAL_LEGAL' AND u.legal_classification = 'INTERNAL')
              OR (dla.assignment_type = 'EXTERNAL_LEGAL' AND u.legal_classification = 'EXTERNAL')
          )
    );
$$;

ALTER FUNCTION auth_internal.is_active_legal_assignee_v1(UUID, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.is_active_legal_assignee_v1(UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_internal.is_active_legal_assignee_v1(UUID, UUID) FROM ipr_app;

-- 3. Assign / Reassign Disclosure Legal Officer Gateway (Administrator-only)
CREATE OR REPLACE FUNCTION public.assign_disclosure_legal_v1(
    p_assertion JSONB,
    p_disclosure_id UUID,
    p_assigned_user_id UUID,
    p_assignment_type VARCHAR(30),
    p_notes TEXT DEFAULT NULL
)
RETURNS TABLE (
    out_id UUID,
    out_disclosure_id UUID,
    out_assigned_user_id UUID,
    out_assignment_type VARCHAR(30),
    out_status VARCHAR(20),
    out_assigned_by_id UUID,
    out_assigned_at TIMESTAMPTZ,
    out_notes TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_actor_roles TEXT[];
    v_target_user RECORD;
    v_prev RECORD;
    v_new_id UUID;
    v_assigned_at TIMESTAMPTZ;
    v_event_type VARCHAR(64);
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_ASSIGN_LEGAL_OFFICER');
    PERFORM auth_internal.verify_actor_role_context(v_actor_id, 'Administrator');

    SELECT roles INTO v_actor_roles FROM public.portal_users WHERE id = v_actor_id;

    IF p_assignment_type NOT IN ('INTERNAL_LEGAL', 'EXTERNAL_LEGAL') THEN
        RAISE EXCEPTION 'INVALID_ARGUMENT: Assignment type must be INTERNAL_LEGAL or EXTERNAL_LEGAL';
    END IF;

    -- Lock target disclosure to serialize concurrent assignments/takeovers
    PERFORM 1 FROM public.disclosures WHERE id = p_disclosure_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Disclosure "%" does not exist', p_disclosure_id;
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

    -- Synchronize any existing patent applications for this disclosure
    UPDATE public.patent_applications
    SET assigned_legal_officer_id = p_assigned_user_id,
        updated_at = clock_timestamp()
    WHERE disclosure_id = p_disclosure_id;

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
$$;

ALTER FUNCTION public.assign_disclosure_legal_v1(JSONB, UUID, UUID, VARCHAR, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.assign_disclosure_legal_v1(JSONB, UUID, UUID, VARCHAR, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.assign_disclosure_legal_v1(JSONB, UUID, UUID, VARCHAR, TEXT) TO ipr_app;

-- 4. Administrator Legal Takeover Gateway
CREATE OR REPLACE FUNCTION public.admin_takeover_disclosure_legal_v1(
    p_assertion JSONB,
    p_disclosure_id UUID,
    p_notes TEXT DEFAULT NULL
)
RETURNS TABLE (
    out_id UUID,
    out_disclosure_id UUID,
    out_assigned_user_id UUID,
    out_assignment_type VARCHAR(30),
    out_status VARCHAR(20),
    out_assigned_by_id UUID,
    out_assigned_at TIMESTAMPTZ,
    out_notes TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_actor_roles TEXT[];
    v_prev RECORD;
    v_new_id UUID;
    v_assigned_at TIMESTAMPTZ;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_ADMIN_LEGAL_TAKEOVER');
    PERFORM auth_internal.verify_actor_role_context(v_actor_id, 'Administrator');

    SELECT roles INTO v_actor_roles FROM public.portal_users WHERE id = v_actor_id;

    PERFORM 1 FROM public.disclosures WHERE id = p_disclosure_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Disclosure "%" does not exist', p_disclosure_id;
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

    -- Under ADMIN_TAKEOVER, do NOT convert Administrator into patent assigned_legal_officer_id
    UPDATE public.patent_applications
    SET assigned_legal_officer_id = NULL,
        updated_at = clock_timestamp()
    WHERE disclosure_id = p_disclosure_id;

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
$$;

ALTER FUNCTION public.admin_takeover_disclosure_legal_v1(JSONB, UUID, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.admin_takeover_disclosure_legal_v1(JSONB, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_takeover_disclosure_legal_v1(JSONB, UUID, TEXT) TO ipr_app;

-- 5. Legal Assignment History Query Gateway
CREATE OR REPLACE FUNCTION public.get_disclosure_legal_assignment_history_v1(
    p_assertion JSONB,
    p_disclosure_id UUID
)
RETURNS TABLE (
    out_id UUID,
    out_disclosure_id UUID,
    out_assigned_user_id UUID,
    out_assigned_user_email VARCHAR(255),
    out_assigned_user_name VARCHAR(255),
    out_assignment_type VARCHAR(30),
    out_status VARCHAR(20),
    out_assigned_by_id UUID,
    out_assigned_by_email VARCHAR(255),
    out_assigned_at TIMESTAMPTZ,
    out_ended_by_id UUID,
    out_ended_at TIMESTAMPTZ,
    out_notes TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_roles TEXT[];
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_VIEW_DISCLOSURE');
    SELECT roles INTO v_roles FROM public.portal_users WHERE id = v_actor_id AND status = 'ACTIVE';

    IF NOT FOUND THEN
        RAISE EXCEPTION 'FORBIDDEN: Inactive or nonexistent user'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.disclosures WHERE id = p_disclosure_id) THEN
        IF 'Administrator' = ANY(v_roles) THEN
            RAISE EXCEPTION 'NOT_FOUND: Disclosure "%" does not exist', p_disclosure_id;
        END IF;
        RAISE EXCEPTION 'FORBIDDEN: Actor not authorized to view legal assignment history'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF 'Administrator' = ANY(v_roles) THEN
        NULL;
    ELSIF 'Legal' = ANY(v_roles) AND auth_internal.is_active_legal_assignee_v1(p_disclosure_id, v_actor_id) THEN
        NULL;
    ELSE
        RAISE EXCEPTION 'FORBIDDEN: Actor not authorized to view legal assignment history'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    RETURN QUERY
    SELECT
        dla.id,
        dla.disclosure_id,
        dla.assigned_user_id,
        au.email,
        au.full_name,
        dla.assignment_type,
        dla.status,
        dla.assigned_by_id,
        ab.email,
        dla.assigned_at,
        dla.ended_by_id,
        dla.ended_at,
        dla.notes
    FROM public.disclosure_legal_assignments dla
    JOIN public.portal_users au ON au.id = dla.assigned_user_id
    JOIN public.portal_users ab ON ab.id = dla.assigned_by_id
    WHERE dla.disclosure_id = p_disclosure_id
    ORDER BY dla.assigned_at DESC;
END;
$$;

ALTER FUNCTION public.get_disclosure_legal_assignment_history_v1(JSONB, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.get_disclosure_legal_assignment_history_v1(JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_disclosure_legal_assignment_history_v1(JSONB, UUID) TO ipr_app;

-- 6. Update Legal Clearance Gateway (Administrator institution-wide + Assigned Legal only)
CREATE OR REPLACE FUNCTION public.record_legal_clearance_v1(
    p_assertion JSONB,
    p_disclosure_id UUID,
    p_clearance_status VARCHAR,
    p_clearance_notes TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_actor_roles TEXT[];
    v_disclosure RECORD;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_LEGAL_CLEARANCE');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Legal', 'Administrator']);

    SELECT roles INTO v_actor_roles FROM public.portal_users WHERE id = v_actor_id;

    IF p_clearance_status NOT IN ('CLEARED', 'REJECTED') THEN
        RAISE EXCEPTION 'INVALID_ARGUMENT: Legal clearance status must be CLEARED or REJECTED';
    END IF;

    SELECT * INTO v_disclosure
    FROM public.disclosures
    WHERE id = p_disclosure_id
    FOR UPDATE;

    IF NOT FOUND THEN
        IF 'Administrator' = ANY(v_actor_roles) THEN
            RAISE EXCEPTION 'NOT_FOUND: Disclosure "%" does not exist', p_disclosure_id;
        END IF;
        RAISE EXCEPTION 'FORBIDDEN: Actor is not assigned to record legal clearance for disclosure "%"', p_disclosure_id
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF 'Administrator' = ANY(v_actor_roles) THEN
        NULL; -- Administrator has institution-wide Legal access without impersonation or reassignment
    ELSIF 'Legal' = ANY(v_actor_roles) THEN
        IF NOT auth_internal.is_active_legal_assignee_v1(p_disclosure_id, v_actor_id) THEN
            RAISE EXCEPTION 'FORBIDDEN: Legal officer is not actively assigned to disclosure "%"', p_disclosure_id
                USING ERRCODE = 'insufficient_privilege';
        END IF;
    ELSE
        RAISE EXCEPTION 'FORBIDDEN: Insufficient privileges to record legal clearance'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF v_disclosure.status NOT IN ('SUBMITTED', 'APPROVED') THEN
        RAISE EXCEPTION 'INVALID_STATE: Legal clearance can only be recorded on SUBMITTED or APPROVED disclosures';
    END IF;

    UPDATE public.disclosures
    SET legal_clearance_status = p_clearance_status,
        legal_cleared_by_id = v_actor_id,
        legal_cleared_at = clock_timestamp(),
        legal_clearance_notes = p_clearance_notes,
        updated_at = clock_timestamp()
    WHERE id = p_disclosure_id;

    INSERT INTO public.outbox_messages (
        event_type, aggregate_type, aggregate_id, payload, created_at
    ) VALUES (
        'DISCLOSURE_LEGAL_CLEARED',
        'DISCLOSURE',
        p_disclosure_id,
        jsonb_build_object(
            'event_type', 'DISCLOSURE_LEGAL_CLEARED',
            'outcome', 'SUCCESS',
            'disclosure_id', p_disclosure_id,
            'clearance_status', p_clearance_status,
            'cleared_by', v_actor_id,
            'actor_id', v_actor_id,
            'actor_roles', v_actor_roles,
            'cleared_at', clock_timestamp()
        ),
        clock_timestamp()
    );
END;
$$;

ALTER FUNCTION public.record_legal_clearance_v1(JSONB, UUID, VARCHAR, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.record_legal_clearance_v1(JSONB, UUID, VARCHAR, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_legal_clearance_v1(JSONB, UUID, VARCHAR, TEXT) TO ipr_app;

-- 7. Update Disclosure Read & List Gateways to enforce disclosure-level Legal assignments
CREATE OR REPLACE FUNCTION public.list_disclosures_v1(
    p_assertion JSONB
)
RETURNS TABLE (
    out_id UUID,
    out_tracking_number VARCHAR(64),
    out_title VARCHAR(500),
    out_status VARCHAR(50),
    out_primary_inventor_id UUID,
    out_assigned_reviewer_id UUID,
    out_review_status VARCHAR(50),
    out_legal_clearance_status VARCHAR(50),
    out_created_at TIMESTAMPTZ,
    out_updated_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_roles TEXT[];
    v_user_status VARCHAR(50);
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_VIEW_DISCLOSURE');

    SELECT roles, status INTO v_roles, v_user_status
    FROM public.portal_users
    WHERE id = v_actor_id;

    IF NOT FOUND OR v_user_status != 'ACTIVE' THEN
        RAISE EXCEPTION 'FORBIDDEN: Inactive or nonexistent user'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    RETURN QUERY
    SELECT
        d.id,
        d.tracking_number,
        d.title,
        d.status,
        d.primary_inventor_id,
        d.assigned_reviewer_id,
        d.review_status,
        d.legal_clearance_status,
        d.created_at,
        d.updated_at
    FROM public.disclosures d
    WHERE ('Administrator' = ANY(v_roles))
       OR (d.primary_inventor_id = v_actor_id)
       OR (d.assigned_reviewer_id = v_actor_id)
       OR EXISTS (
           SELECT 1 FROM public.inventor_consents ic
           WHERE ic.disclosure_id = d.id
             AND ic.user_id = v_actor_id
             AND ic.status IN ('PENDING', 'VERIFIED')
       )
       OR ('Legal' = ANY(v_roles) AND auth_internal.is_active_legal_assignee_v1(d.id, v_actor_id))
    ORDER BY d.created_at DESC;
END;
$$;

ALTER FUNCTION public.list_disclosures_v1(JSONB) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.list_disclosures_v1(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_disclosures_v1(JSONB) TO ipr_app;

CREATE OR REPLACE FUNCTION public.get_disclosure_v1(
    p_assertion JSONB,
    p_disclosure_id UUID
)
RETURNS TABLE (
    out_id UUID,
    out_tracking_number VARCHAR,
    out_title VARCHAR,
    out_status VARCHAR,
    out_primary_inventor_id UUID,
    out_assigned_reviewer_id UUID,
    out_review_status VARCHAR,
    out_legal_clearance_status VARCHAR,
    out_pidcs_data JSONB,
    out_submission_timestamp TIMESTAMPTZ,
    out_created_at TIMESTAMPTZ,
    out_updated_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_roles TEXT[];
    v_user_status VARCHAR(50);
    v_row RECORD;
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

    SELECT * INTO v_row
    FROM public.disclosures
    WHERE id = p_disclosure_id;

    IF NOT FOUND THEN
        IF 'Administrator' = ANY(v_roles) THEN
            RAISE EXCEPTION 'NOT_FOUND: Disclosure "%" does not exist', p_disclosure_id;
        END IF;
        RAISE EXCEPTION 'FORBIDDEN: Actor not authorized to read disclosure "%"', p_disclosure_id
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF 'Administrator' = ANY(v_roles) THEN
        v_is_authorized := TRUE;
    ELSIF v_row.primary_inventor_id = v_actor_id THEN
        v_is_authorized := TRUE;
    ELSIF v_row.assigned_reviewer_id = v_actor_id THEN
        v_is_authorized := TRUE;
    ELSIF EXISTS (
        SELECT 1 FROM public.inventor_consents
        WHERE disclosure_id = p_disclosure_id
          AND user_id = v_actor_id
          AND status IN ('PENDING', 'VERIFIED')
    ) THEN
        v_is_authorized := TRUE;
    ELSIF 'Legal' = ANY(v_roles) AND auth_internal.is_active_legal_assignee_v1(p_disclosure_id, v_actor_id) THEN
        v_is_authorized := TRUE;
    END IF;

    IF NOT v_is_authorized THEN
        RAISE EXCEPTION 'FORBIDDEN: Actor not authorized to read disclosure "%"', p_disclosure_id
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    RETURN QUERY SELECT
        v_row.id,
        v_row.tracking_number,
        v_row.title,
        v_row.status,
        v_row.primary_inventor_id,
        v_row.assigned_reviewer_id,
        v_row.review_status,
        v_row.legal_clearance_status,
        v_row.pidcs_data,
        v_row.submission_timestamp,
        v_row.created_at,
        v_row.updated_at;
END;
$$;

ALTER FUNCTION public.get_disclosure_v1(JSONB, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.get_disclosure_v1(JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_disclosure_v1(JSONB, UUID) TO ipr_app;

-- 8. Update Patent Application Creation & Assignment Compatibility
CREATE OR REPLACE FUNCTION public.create_patent_application_v1(
    p_assertion JSONB,
    p_disclosure_id UUID,
    p_assigned_legal_officer_id UUID
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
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

    IF v_disclosure.legal_clearance_status != 'CLEARED' THEN
        RAISE EXCEPTION 'INVALID_STATE: Patent applications can only be created from disclosures with CLEARED legal clearance (current: %)',
            v_disclosure.legal_clearance_status;
    END IF;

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
        'FILING_PREPARATION',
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
        'FILING_PREPARATION',
        'Initial patent application docket created following legal clearance',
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
$$;

ALTER FUNCTION public.create_patent_application_v1(JSONB, UUID, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.create_patent_application_v1(JSONB, UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_patent_application_v1(JSONB, UUID, UUID) TO ipr_app;

CREATE OR REPLACE FUNCTION public.assign_patent_legal_officer_v1(
    p_assertion JSONB,
    p_patent_application_id UUID,
    p_legal_officer_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_actor_roles TEXT[];
    v_app RECORD;
    v_target_classification VARCHAR(20);
    v_prev RECORD;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_ASSIGN_LEGAL_OFFICER');
    PERFORM auth_internal.verify_actor_role_context(v_actor_id, 'Administrator');
    SELECT roles INTO v_actor_roles FROM public.portal_users WHERE id = v_actor_id;

    IF p_legal_officer_id IS NOT NULL THEN
        PERFORM auth_internal.verify_actor_role_context(p_legal_officer_id, 'Legal');
        SELECT legal_classification INTO v_target_classification FROM public.portal_users WHERE id = p_legal_officer_id;
    END IF;

    SELECT * INTO v_app
    FROM public.patent_applications
    WHERE id = p_patent_application_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Patent application "%" does not exist', p_patent_application_id;
    END IF;

    UPDATE public.patent_applications
    SET assigned_legal_officer_id = p_legal_officer_id,
        updated_at = clock_timestamp()
    WHERE id = p_patent_application_id;

    -- Keep disclosure-level Legal assignment synchronized
    SELECT * INTO v_prev
    FROM public.disclosure_legal_assignments
    WHERE disclosure_id = v_app.disclosure_id
      AND status = 'ACTIVE'
    FOR UPDATE;

    IF p_legal_officer_id IS NULL THEN
        IF v_prev.id IS NOT NULL THEN
            UPDATE public.disclosure_legal_assignments
            SET status = 'ENDED', ended_by_id = v_actor_id, ended_at = clock_timestamp()
            WHERE id = v_prev.id;
        END IF;
    ELSIF v_prev.id IS NULL OR v_prev.assigned_user_id IS DISTINCT FROM p_legal_officer_id THEN
        IF v_prev.id IS NOT NULL THEN
            UPDATE public.disclosure_legal_assignments
            SET status = 'ENDED', ended_by_id = v_actor_id, ended_at = clock_timestamp()
            WHERE id = v_prev.id;
        END IF;
        INSERT INTO public.disclosure_legal_assignments (
            disclosure_id, assigned_user_id, assignment_type, status, assigned_by_id, notes
        ) VALUES (
            v_app.disclosure_id,
            p_legal_officer_id,
            CASE WHEN v_target_classification = 'EXTERNAL' THEN 'EXTERNAL_LEGAL' ELSE 'INTERNAL_LEGAL' END,
            'ACTIVE',
            v_actor_id,
            'Assigned via patent application docket'
        );
    END IF;

    INSERT INTO public.outbox_messages (
        event_type, aggregate_type, aggregate_id, payload, created_at
    ) VALUES (
        'PATENT_LEGAL_OFFICER_ASSIGNED',
        'PATENT_APPLICATION',
        p_patent_application_id,
        jsonb_build_object(
            'application_id', p_patent_application_id,
            'disclosure_id', v_app.disclosure_id,
            'assigned_legal_officer_id', p_legal_officer_id,
            'assigned_by', v_actor_id,
            'actor_roles', v_actor_roles,
            'assigned_at', clock_timestamp()
        ),
        clock_timestamp()
    );
END;
$$;

ALTER FUNCTION public.assign_patent_legal_officer_v1(JSONB, UUID, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.assign_patent_legal_officer_v1(JSONB, UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.assign_patent_legal_officer_v1(JSONB, UUID, UUID) TO ipr_app;

-- 9. List Patent Applications Gateway (Institution-wide for Admin, Assignment-scoped for Legal)
CREATE OR REPLACE FUNCTION public.list_patent_applications_v1(
    p_assertion JSONB,
    p_stage VARCHAR(64) DEFAULT NULL,
    p_legal_officer_id UUID DEFAULT NULL,
    p_limit INTEGER DEFAULT 50,
    p_offset INTEGER DEFAULT 0
)
RETURNS TABLE (
    out_id UUID,
    out_disclosure_id UUID,
    out_disclosure_title VARCHAR(500),
    out_disclosure_tracking_number VARCHAR(64),
    out_current_stage VARCHAR(64),
    out_assigned_legal_officer_id UUID,
    out_assigned_legal_officer_name VARCHAR(255),
    out_assigned_legal_officer_classification VARCHAR(20),
    out_current_history_id UUID,
    out_filing_date DATE,
    out_application_number VARCHAR(128),
    out_created_at TIMESTAMPTZ,
    out_updated_at TIMESTAMPTZ,
    out_total_count BIGINT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_roles TEXT[];
    v_limit INTEGER;
    v_offset INTEGER;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_VIEW_DISCLOSURE');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Administrator', 'Legal']);

    SELECT roles INTO v_roles FROM public.portal_users WHERE id = v_actor_id;

    v_limit := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);
    v_offset := GREATEST(COALESCE(p_offset, 0), 0);

    RETURN QUERY
    SELECT
        pa.id,
        pa.disclosure_id,
        d.title,
        d.tracking_number,
        pa.current_stage,
        pa.assigned_legal_officer_id,
        lu.full_name,
        lu.legal_classification,
        pa.current_history_id,
        pa.filing_date,
        pa.application_number,
        pa.created_at,
        pa.updated_at,
        COUNT(*) OVER() AS total_count
    FROM public.patent_applications pa
    JOIN public.disclosures d ON d.id = pa.disclosure_id
    LEFT JOIN public.portal_users lu ON lu.id = pa.assigned_legal_officer_id
    WHERE (
            'Administrator' = ANY(v_roles)
            OR ('Legal' = ANY(v_roles) AND pa.assigned_legal_officer_id = v_actor_id AND auth_internal.is_active_legal_assignee_v1(pa.disclosure_id, v_actor_id))
          )
      AND (p_stage IS NULL OR btrim(p_stage) = '' OR pa.current_stage = p_stage)
      AND (p_legal_officer_id IS NULL OR pa.assigned_legal_officer_id = p_legal_officer_id)
    ORDER BY pa.updated_at DESC
    LIMIT v_limit
    OFFSET v_offset;
END;
$$;

ALTER FUNCTION public.list_patent_applications_v1(JSONB, VARCHAR, UUID, INTEGER, INTEGER) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.list_patent_applications_v1(JSONB, VARCHAR, UUID, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_patent_applications_v1(JSONB, VARCHAR, UUID, INTEGER, INTEGER) TO ipr_app;

COMMIT;
