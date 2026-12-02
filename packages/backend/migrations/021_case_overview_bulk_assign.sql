-- Migration 021: Phase 7b — case overview (filters, stage record lists) and bulk Legal assignment.
--
-- 1. auth_internal.assign_legal_core_v1: the body of "assign Legal to one disclosure" moved out of
--    assign_disclosure_legal_v1 so the single and the bulk gateway share exactly the same rules.
--    assign_disclosure_legal_v1 keeps its signature, scope and result shape.
-- 2. bulk_assign_disclosure_legal_v1: assign one Legal officer to up to 100 disclosures at once
--    (Administrator only, scope OP_ASSIGN_LEGAL_OFFICER). Every disclosure is processed on its own:
--    one that cannot be assigned (already closed, not submitted, ...) is reported with its reason
--    and does not stop or undo the others.
-- 3. list_case_overview_v1: one row per submitted disclosure with its case stage and handler,
--    server-side filters (stage, handler, text search, submitted-date range), pagination and a
--    count per stage computed over the same filters (the stage tabs). Administrators see every
--    submitted disclosure and every case that is back with its inventor for a revision; Legal
--    officers see only the cases they actively handle. Scope OP_VIEW_DISCLOSURE.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Shared assignment rules
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION auth_internal.assign_legal_core_v1(
    p_actor_id UUID,
    p_disclosure_id UUID,
    p_assigned_user_id UUID,
    p_assignment_type VARCHAR,
    p_notes TEXT,
    OUT out_id UUID,
    OUT out_assigned_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_roles TEXT[];
    v_target_user RECORD;
    v_prev RECORD;
    v_event_type VARCHAR(64);
    v_disclosure_status VARCHAR(32);
BEGIN
    SELECT roles INTO v_actor_roles FROM public.portal_users WHERE id = p_actor_id;

    IF p_assignment_type NOT IN ('INTERNAL_LEGAL', 'EXTERNAL_LEGAL') THEN
        RAISE EXCEPTION 'INVALID_ARGUMENT: Assignment type must be INTERNAL_LEGAL or EXTERNAL_LEGAL';
    END IF;

    -- Lock target disclosure to serialize concurrent assignments/takeovers
    SELECT status INTO v_disclosure_status FROM public.disclosures WHERE id = p_disclosure_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Disclosure "%" does not exist', p_disclosure_id;
    END IF;

    -- Legal is assigned to submitted work only.
    IF v_disclosure_status NOT IN ('SUBMITTED', 'APPROVED') THEN
        RAISE EXCEPTION 'INVALID_STATE: Legal can only be assigned to SUBMITTED disclosures (current: %)', v_disclosure_status;
    END IF;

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

    SELECT * INTO v_prev
    FROM public.disclosure_legal_assignments
    WHERE disclosure_id = p_disclosure_id AND status = 'ACTIVE'
    FOR UPDATE;

    IF FOUND THEN
        UPDATE public.disclosure_legal_assignments
        SET status = 'ENDED', ended_by_id = p_actor_id, ended_at = clock_timestamp()
        WHERE id = v_prev.id;

        INSERT INTO public.outbox_messages (event_type, aggregate_type, aggregate_id, payload, created_at)
        VALUES (
            'LEGAL_ASSIGNMENT_ENDED', 'DISCLOSURE', p_disclosure_id,
            jsonb_build_object(
                'event_type', 'LEGAL_ASSIGNMENT_ENDED', 'outcome', 'SUCCESS',
                'disclosure_id', p_disclosure_id, 'actor_id', p_actor_id, 'actor_roles', v_actor_roles,
                'previous_assignee_id', v_prev.assigned_user_id, 'previous_assignment_type', v_prev.assignment_type,
                'ended_at', clock_timestamp()
            ),
            clock_timestamp()
        );
        v_event_type := 'LEGAL_OFFICER_REASSIGNED';
    ELSE
        v_event_type := 'LEGAL_OFFICER_ASSIGNED';
    END IF;

    INSERT INTO public.disclosure_legal_assignments (
        disclosure_id, assigned_user_id, assignment_type, status, assigned_by_id, notes
    ) VALUES (
        p_disclosure_id, p_assigned_user_id, p_assignment_type, 'ACTIVE', p_actor_id,
        NULLIF(btrim(COALESCE(p_notes, '')), '')
    )
    RETURNING id, assigned_at INTO out_id, out_assigned_at;

    -- Assigning Legal starts the patent case at CELL_REVIEW, or moves the open case to the new officer.
    PERFORM auth_internal.start_patent_cell_review_v1(
        p_disclosure_id, p_actor_id, p_assigned_user_id,
        'Legal officer assigned by Administrator; Cell Review started'
    );

    INSERT INTO public.outbox_messages (event_type, aggregate_type, aggregate_id, payload, created_at)
    VALUES (
        v_event_type, 'DISCLOSURE', p_disclosure_id,
        jsonb_build_object(
            'event_type', v_event_type, 'outcome', 'SUCCESS',
            'disclosure_id', p_disclosure_id, 'actor_id', p_actor_id, 'actor_roles', v_actor_roles,
            'previous_assignee_id', CASE WHEN v_prev.id IS NOT NULL THEN v_prev.assigned_user_id ELSE NULL END,
            'new_assignee_id', p_assigned_user_id,
            'previous_assignment_type', CASE WHEN v_prev.id IS NOT NULL THEN v_prev.assignment_type ELSE NULL END,
            'new_assignment_type', p_assignment_type,
            'assigned_at', out_assigned_at
        ),
        clock_timestamp()
    );
END;
$$;
ALTER FUNCTION auth_internal.assign_legal_core_v1(UUID, UUID, UUID, VARCHAR, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.assign_legal_core_v1(UUID, UUID, UUID, VARCHAR, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_internal.assign_legal_core_v1(UUID, UUID, UUID, VARCHAR, TEXT) FROM ipr_app;

CREATE OR REPLACE FUNCTION public.assign_disclosure_legal_v1(p_assertion jsonb, p_disclosure_id uuid, p_assigned_user_id uuid, p_assignment_type character varying, p_notes text DEFAULT NULL::text)
 RETURNS TABLE(out_id uuid, out_disclosure_id uuid, out_assigned_user_id uuid, out_assignment_type character varying, out_status character varying, out_assigned_by_id uuid, out_assigned_at timestamp with time zone, out_notes text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'auth_internal', 'public', 'pg_temp'
AS $$
DECLARE
    v_actor_id UUID;
    v_new_id UUID;
    v_assigned_at TIMESTAMPTZ;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_ASSIGN_LEGAL_OFFICER');
    PERFORM auth_internal.verify_actor_role_context(v_actor_id, 'Administrator');

    SELECT c.out_id, c.out_assigned_at INTO v_new_id, v_assigned_at
    FROM auth_internal.assign_legal_core_v1(v_actor_id, p_disclosure_id, p_assigned_user_id, p_assignment_type, p_notes) c;

    RETURN QUERY SELECT
        v_new_id, p_disclosure_id, p_assigned_user_id, p_assignment_type, 'ACTIVE'::VARCHAR(20),
        v_actor_id, v_assigned_at, NULLIF(btrim(COALESCE(p_notes, '')), '');
END;
$$;
ALTER FUNCTION public.assign_disclosure_legal_v1(JSONB, UUID, UUID, VARCHAR, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.assign_disclosure_legal_v1(JSONB, UUID, UUID, VARCHAR, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.assign_disclosure_legal_v1(JSONB, UUID, UUID, VARCHAR, TEXT) TO ipr_app;

-- ---------------------------------------------------------------------------
-- 2. Bulk assignment
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.bulk_assign_disclosure_legal_v1(
    p_assertion JSONB,
    p_disclosure_ids UUID[],
    p_assigned_user_id UUID,
    p_assignment_type VARCHAR,
    p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_id UUID;
    v_ids UUID[];
    v_done JSONB := '[]'::jsonb;
    v_failed JSONB := '[]'::jsonb;
    v_title TEXT;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_ASSIGN_LEGAL_OFFICER');
    PERFORM auth_internal.verify_actor_role_context(v_actor_id, 'Administrator');

    SELECT COALESCE(array_agg(DISTINCT x), ARRAY[]::UUID[]) INTO v_ids FROM unnest(COALESCE(p_disclosure_ids, ARRAY[]::UUID[])) AS x;
    IF cardinality(v_ids) = 0 THEN
        RAISE EXCEPTION 'INVALID_ARGUMENT: Choose at least one disclosure';
    END IF;
    IF cardinality(v_ids) > 100 THEN
        RAISE EXCEPTION 'INVALID_ARGUMENT: At most 100 disclosures can be assigned at once';
    END IF;

    FOREACH v_id IN ARRAY v_ids LOOP
        SELECT title INTO v_title FROM public.disclosures WHERE id = v_id;
        BEGIN
            PERFORM auth_internal.assign_legal_core_v1(v_actor_id, v_id, p_assigned_user_id, p_assignment_type, p_notes);
            v_done := v_done || jsonb_build_array(jsonb_build_object('disclosureId', v_id, 'title', v_title));
        EXCEPTION WHEN OTHERS THEN
            -- This disclosure's changes are rolled back; the rest continue.
            v_failed := v_failed || jsonb_build_array(jsonb_build_object(
                'disclosureId', v_id, 'title', v_title,
                'reason', regexp_replace(SQLERRM, '^[A-Z_]+: ', '')
            ));
        END;
    END LOOP;

    RETURN jsonb_build_object('assigned', v_done, 'failed', v_failed);
END;
$$;
ALTER FUNCTION public.bulk_assign_disclosure_legal_v1(JSONB, UUID[], UUID, VARCHAR, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.bulk_assign_disclosure_legal_v1(JSONB, UUID[], UUID, VARCHAR, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.bulk_assign_disclosure_legal_v1(JSONB, UUID[], UUID, VARCHAR, TEXT) TO ipr_app;

-- ---------------------------------------------------------------------------
-- 3. Case overview with filters and per-stage counts
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.list_case_overview_v1(
    p_assertion JSONB,
    p_stage VARCHAR DEFAULT NULL,
    p_handler_id UUID DEFAULT NULL,
    p_search TEXT DEFAULT NULL,
    p_submitted_from TIMESTAMPTZ DEFAULT NULL,
    p_submitted_to TIMESTAMPTZ DEFAULT NULL,
    p_limit INTEGER DEFAULT 25,
    p_offset INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_roles TEXT[];
    v_is_admin BOOLEAN;
    v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100);
    v_offset INTEGER := GREATEST(COALESCE(p_offset, 0), 0);
    v_stage TEXT := NULLIF(btrim(COALESCE(p_stage, '')), '');
    v_search TEXT := NULLIF(btrim(COALESCE(p_search, '')), '');
    v_pattern TEXT;
    v_total BIGINT;
    v_counts JSONB;
    v_items JSONB;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_VIEW_DISCLOSURE');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Administrator', 'Legal']);
    SELECT roles INTO v_roles FROM public.portal_users WHERE id = v_actor_id;
    v_is_admin := 'Administrator' = ANY(v_roles);

    IF v_stage IS NOT NULL AND v_stage <> 'AWAITING_ASSIGNMENT'
       AND v_stage NOT IN ('CELL_REVIEW', 'DRAFTING', 'FILING', 'PUBLISHING', 'FER', 'HEARING', 'GRANTED', 'REJECTED', 'ABANDONED') THEN
        RAISE EXCEPTION 'INVALID_ARGUMENT: Unknown stage "%"', v_stage;
    END IF;

    -- Escape LIKE wildcards so the search is literal.
    IF v_search IS NOT NULL THEN
        v_pattern := '%' || replace(replace(replace(lower(v_search), '\', '\\'), '%', '\%'), '_', '\_') || '%';
    END IF;

    WITH latest_case AS (
        SELECT DISTINCT ON (pa.disclosure_id)
               pa.disclosure_id, pa.id AS case_id, pa.current_stage, pa.assigned_legal_officer_id, pa.updated_at AS case_updated_at
        FROM public.patent_applications pa
        ORDER BY pa.disclosure_id, pa.created_at DESC
    ),
    base AS (
        SELECT d.id AS disclosure_id, d.tracking_number, d.title, d.status AS disclosure_status,
               d.submission_timestamp, d.updated_at AS disclosure_updated_at,
               iu.full_name AS inventor_name,
               lc.case_id, lc.current_stage, lc.case_updated_at, lc.assigned_legal_officer_id,
               hu.full_name AS handler_name, hu.legal_classification AS handler_classification,
               COALESCE(lc.current_stage, 'AWAITING_ASSIGNMENT') AS stage
        FROM public.disclosures d
        JOIN public.portal_users iu ON iu.id = d.primary_inventor_id
        LEFT JOIN latest_case lc ON lc.disclosure_id = d.id
        LEFT JOIN public.portal_users hu ON hu.id = lc.assigned_legal_officer_id
        WHERE CASE
                WHEN v_is_admin THEN (d.status <> 'DRAFT' OR lc.case_id IS NOT NULL)
                ELSE lc.case_id IS NOT NULL
                     AND lc.assigned_legal_officer_id = v_actor_id
                     AND auth_internal.is_active_legal_assignee_v1(d.id, v_actor_id)
              END
          AND (p_handler_id IS NULL OR lc.assigned_legal_officer_id = p_handler_id)
          AND (p_submitted_from IS NULL OR d.submission_timestamp >= p_submitted_from)
          AND (p_submitted_to IS NULL OR d.submission_timestamp < p_submitted_to)
          AND (v_pattern IS NULL
               OR lower(d.title) LIKE v_pattern
               OR lower(COALESCE(d.tracking_number, '')) LIKE v_pattern
               OR lower(iu.full_name) LIKE v_pattern)
    ),
    counts AS (
        SELECT stage, COUNT(*) AS n FROM base GROUP BY stage
    ),
    page AS (
        SELECT * FROM base
        WHERE v_stage IS NULL OR stage = v_stage
        ORDER BY COALESCE(case_updated_at, disclosure_updated_at) DESC, disclosure_id
        LIMIT v_limit OFFSET v_offset
    )
    SELECT
        (SELECT COUNT(*) FROM base WHERE v_stage IS NULL OR stage = v_stage),
        COALESCE((SELECT jsonb_object_agg(stage, n) FROM counts), '{}'::jsonb),
        COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'disclosureId', p.disclosure_id,
            'trackingNumber', p.tracking_number,
            'title', p.title,
            'disclosureStatus', p.disclosure_status,
            'submittedAt', p.submission_timestamp,
            'inventorName', p.inventor_name,
            'patentApplicationId', p.case_id,
            'currentStage', p.current_stage,
            'handlerId', p.assigned_legal_officer_id,
            'handlerName', p.handler_name,
            'handlerClassification', p.handler_classification,
            'updatedAt', COALESCE(p.case_updated_at, p.disclosure_updated_at)
        ) ORDER BY COALESCE(p.case_updated_at, p.disclosure_updated_at) DESC, p.disclosure_id) FROM page p), '[]'::jsonb)
    INTO v_total, v_counts, v_items;

    RETURN jsonb_build_object('total', v_total, 'stageCounts', v_counts, 'items', v_items);
END;
$$;
ALTER FUNCTION public.list_case_overview_v1(JSONB, VARCHAR, UUID, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER, INTEGER) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.list_case_overview_v1(JSONB, VARCHAR, UUID, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_case_overview_v1(JSONB, VARCHAR, UUID, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER, INTEGER) TO ipr_app;

COMMIT;
