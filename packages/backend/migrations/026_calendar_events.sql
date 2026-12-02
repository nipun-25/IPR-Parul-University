-- Migration 026: Phase 9b — calendar events.
--
-- get_calendar_events_v1(assertion, from, to): the real dated events the caller may see, nothing invented.
--   SUBMITTED  a disclosure was submitted                  (disclosures.submission_timestamp)
--   STAGE      a case moved into a stage                    (append-only patent_stage_history)
--   HEARING    the hearing date set by Legal or Administrator (patent_applications.hearing_at)
-- Who sees what: an Administrator sees every case; a Legal officer sees the cases assigned to them;
-- a Student or Faculty inventor sees the disclosures they submitted (submitter-only tracking).
-- Dates are returned as instants; the page shows them in IST. At most 400 events, soonest first.

BEGIN;

CREATE OR REPLACE FUNCTION public.get_calendar_events_v1(p_assertion JSONB, p_from DATE, p_to DATE)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_roles TEXT[];
    v_status VARCHAR(50);
    v_is_admin BOOLEAN;
    v_is_legal BOOLEAN;
    v_from TIMESTAMPTZ;
    v_to TIMESTAMPTZ;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_VIEW_CALENDAR');
    SELECT roles, status INTO v_roles, v_status FROM public.portal_users WHERE id = v_actor_id;
    IF NOT FOUND OR v_status <> 'ACTIVE' THEN
        RAISE EXCEPTION 'FORBIDDEN: Not permitted to view the calendar' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 93 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: Give a from and to date no more than 93 days apart';
    END IF;

    v_is_admin := 'Administrator' = ANY(v_roles);
    v_is_legal := 'Legal' = ANY(v_roles);
    v_from := (p_from::text || ' 00:00:00+05:30')::timestamptz;
    v_to := ((p_to + 1)::text || ' 00:00:00+05:30')::timestamptz;

    RETURN COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                   'kind', ev.kind, 'at', ev.at, 'stage', ev.stage, 'title', ev.title, 'trackingNumber', ev.tracking_number,
                   'disclosureId', ev.disclosure_id, 'patentApplicationId', ev.patent_id, 'notes', ev.notes) ORDER BY ev.at, ev.kind)
        FROM (
            SELECT * FROM (
                SELECT 'SUBMITTED' AS kind, d.submission_timestamp AS at, NULL::text AS stage, d.title, d.tracking_number,
                       d.id AS disclosure_id, NULL::uuid AS patent_id, NULL::text AS notes
                FROM public.disclosures d
                WHERE d.submission_timestamp >= v_from AND d.submission_timestamp < v_to
                  AND (v_is_admin
                       OR d.primary_inventor_id = v_actor_id
                       OR (v_is_legal AND EXISTS (SELECT 1 FROM public.patent_applications pa WHERE pa.disclosure_id = d.id AND pa.assigned_legal_officer_id = v_actor_id)))
                UNION ALL
                SELECT 'STAGE', h.transitioned_at, h.to_stage, d.title, d.tracking_number, d.id, pa.id, h.transition_reason
                FROM public.patent_stage_history h
                JOIN public.patent_applications pa ON pa.id = h.patent_application_id
                JOIN public.disclosures d ON d.id = pa.disclosure_id
                WHERE h.transitioned_at >= v_from AND h.transitioned_at < v_to
                  AND (v_is_admin OR d.primary_inventor_id = v_actor_id OR (v_is_legal AND pa.assigned_legal_officer_id = v_actor_id))
                UNION ALL
                SELECT 'HEARING', pa.hearing_at, NULL, d.title, d.tracking_number, d.id, pa.id, pa.hearing_notes
                FROM public.patent_applications pa
                JOIN public.disclosures d ON d.id = pa.disclosure_id
                WHERE pa.hearing_at >= v_from AND pa.hearing_at < v_to
                  AND (v_is_admin OR d.primary_inventor_id = v_actor_id OR (v_is_legal AND pa.assigned_legal_officer_id = v_actor_id))
            ) u ORDER BY u.at LIMIT 400
        ) ev
    ), '[]'::jsonb);
END;
$$;
ALTER FUNCTION public.get_calendar_events_v1(JSONB, DATE, DATE) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.get_calendar_events_v1(JSONB, DATE, DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_calendar_events_v1(JSONB, DATE, DATE) TO ipr_app;

COMMIT;
