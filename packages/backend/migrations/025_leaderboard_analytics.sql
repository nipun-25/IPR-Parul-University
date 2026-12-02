-- Migration 025: Phase 9a — leaderboard, admin analytics and the annual patent performance tracker.
--
-- Points rule (owner decision): an invention counts once its case has passed Cell Review (it reached
-- DRAFTING). Each inventor earns 1 / (number of inventors on that invention). The stage tabs count an
-- invention for every stage its case has reached: Filing, Publication (PUBLISHING), FER, Grant (GRANTED).
-- Inventors are identified by e-mail (name when no e-mail was given), so one person's points add up across
-- inventions; the role (Student / Faculty) is taken from the matching portal account when there is one.
-- Everything is computed from the stored disclosures and the append-only stage history — nothing is invented.
--
--   get_leaderboard_v1(assertion, stage, year)  every signed-in role      scope OP_VIEW_LEADERBOARD
--   get_analytics_v1(assertion, year)           Administrator only         scope OP_VIEW_ANALYTICS

BEGIN;

CREATE OR REPLACE FUNCTION auth_internal.leaderboard_rows_v1(p_stage_key TEXT, p_year INT)
RETURNS TABLE (out_name TEXT, out_institute TEXT, out_role TEXT, out_points NUMERIC, out_projects INT)
LANGUAGE sql
STABLE
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
    WITH counted AS (
        SELECT pa.disclosure_id
        FROM public.patent_applications pa
        JOIN public.patent_stage_history h ON h.patent_application_id = pa.id
        WHERE h.to_stage = p_stage_key
        GROUP BY pa.disclosure_id
        HAVING p_year IS NULL OR extract(year FROM min(h.transitioned_at) AT TIME ZONE 'Asia/Kolkata')::int = p_year
    ),
    inv AS (
        SELECT c.disclosure_id,
               jsonb_array_length(d.pidcs_data->'inventors') AS n,
               COALESCE(NULLIF(lower(btrim(e.value->>'email')), ''),
                        lower(btrim(concat_ws(' ', e.value->>'firstName', e.value->>'middleName', e.value->>'lastName', e.value->>'externalName')))) AS person_key,
               NULLIF(btrim(regexp_replace(concat_ws(' ', e.value->>'firstName', e.value->>'middleName', e.value->>'lastName'), '\s+', ' ', 'g')), '') AS full_name,
               NULLIF(btrim(e.value->>'externalName'), '') AS external_name,
               NULLIF(btrim(e.value->>'institute'), '') AS institute
        FROM counted c
        JOIN public.disclosures d ON d.id = c.disclosure_id
        CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(d.pidcs_data->'inventors') = 'array' THEN d.pidcs_data->'inventors' ELSE '[]'::jsonb END) e
    ),
    grouped AS (
        SELECT person_key,
               max(COALESCE(full_name, external_name)) AS name,
               max(institute) AS institute,
               sum(1.0 / n) AS points,
               count(DISTINCT disclosure_id)::int AS projects
        FROM inv
        WHERE person_key <> ''
        GROUP BY person_key
    )
    SELECT g.name, g.institute,
           CASE WHEN 'Faculty' = ANY(u.roles) THEN 'Faculty' WHEN 'Student' = ANY(u.roles) THEN 'Student' ELSE NULL END,
           round(g.points, 3), g.projects
    FROM grouped g
    LEFT JOIN public.portal_users u ON lower(u.email) = g.person_key
    WHERE g.name IS NOT NULL
    ORDER BY g.points DESC, g.projects DESC, g.name;
$$;
ALTER FUNCTION auth_internal.leaderboard_rows_v1(TEXT, INT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.leaderboard_rows_v1(TEXT, INT) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.get_leaderboard_v1(p_assertion JSONB, p_stage TEXT DEFAULT 'TOTAL', p_year INT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_status VARCHAR(50);
    v_key TEXT;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_VIEW_LEADERBOARD');
    SELECT status INTO v_status FROM public.portal_users WHERE id = v_actor_id;
    IF NOT FOUND OR v_status <> 'ACTIVE' THEN
        RAISE EXCEPTION 'FORBIDDEN: Not permitted to view the leaderboard' USING ERRCODE = 'insufficient_privilege';
    END IF;

    v_key := CASE upper(COALESCE(p_stage, 'TOTAL'))
        WHEN 'TOTAL' THEN 'DRAFTING' WHEN 'FILING' THEN 'FILING' WHEN 'PUBLICATION' THEN 'PUBLISHING'
        WHEN 'FER' THEN 'FER' WHEN 'GRANT' THEN 'GRANTED' ELSE NULL END;
    IF v_key IS NULL THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: The stage must be one of TOTAL, FILING, PUBLICATION, FER, GRANT';
    END IF;

    RETURN jsonb_build_object(
        'stage', upper(COALESCE(p_stage, 'TOTAL')),
        'year', p_year,
        'entries', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('rank', rn, 'name', out_name, 'institute', out_institute, 'role', out_role,
                                                'points', out_points, 'projects', out_projects) ORDER BY rn)
            FROM (SELECT r.*, row_number() OVER () AS rn FROM auth_internal.leaderboard_rows_v1(v_key, p_year) r LIMIT 100) q
        ), '[]'::jsonb)
    );
END;
$$;
ALTER FUNCTION public.get_leaderboard_v1(JSONB, TEXT, INT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.get_leaderboard_v1(JSONB, TEXT, INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_leaderboard_v1(JSONB, TEXT, INT) TO ipr_app;

CREATE OR REPLACE FUNCTION public.get_analytics_v1(p_assertion JSONB, p_year INT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_result JSONB;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_VIEW_ANALYTICS');
    PERFORM auth_internal.verify_actor_role_context(v_actor_id, 'Administrator');

    WITH first_reach AS (
        SELECT pa.disclosure_id, h.to_stage AS stage, min(h.transitioned_at) AS at
        FROM public.patent_applications pa
        JOIN public.patent_stage_history h ON h.patent_application_id = pa.id
        GROUP BY pa.disclosure_id, h.to_stage
    ),
    events AS (
        -- one row per (disclosure, event) with the IST year and month it happened in
        SELECT d.id AS disclosure_id, 'SUBMITTED' AS event, d.submission_timestamp AS at
        FROM public.disclosures d WHERE d.submission_timestamp IS NOT NULL
        UNION ALL
        SELECT disclosure_id,
               CASE stage WHEN 'DRAFTING' THEN 'PASSED_CELL_REVIEW' WHEN 'FILING' THEN 'FILED' WHEN 'PUBLISHING' THEN 'PUBLISHED'
                          WHEN 'FER' THEN 'FER' WHEN 'HEARING' THEN 'HEARING' WHEN 'GRANTED' THEN 'GRANTED'
                          WHEN 'REJECTED' THEN 'REJECTED' WHEN 'ABANDONED' THEN 'ABANDONED' END,
               at
        FROM first_reach WHERE stage IN ('DRAFTING', 'FILING', 'PUBLISHING', 'FER', 'HEARING', 'GRANTED', 'REJECTED', 'ABANDONED')
    ),
    dated AS (
        SELECT disclosure_id, event,
               extract(year FROM at AT TIME ZONE 'Asia/Kolkata')::int AS y,
               extract(month FROM at AT TIME ZONE 'Asia/Kolkata')::int AS m
        FROM events
    ),
    yearly AS (
        SELECT y,
               count(*) FILTER (WHERE event = 'SUBMITTED') AS submitted,
               count(*) FILTER (WHERE event = 'PASSED_CELL_REVIEW') AS passed,
               count(*) FILTER (WHERE event = 'FILED') AS filed,
               count(*) FILTER (WHERE event = 'PUBLISHED') AS published,
               count(*) FILTER (WHERE event = 'FER') AS fer,
               count(*) FILTER (WHERE event = 'HEARING') AS hearing,
               count(*) FILTER (WHERE event = 'GRANTED') AS granted,
               count(*) FILTER (WHERE event IN ('REJECTED', 'ABANDONED')) AS closed
        FROM dated GROUP BY y
    ),
    months AS (
        SELECT g.m,
               count(*) FILTER (WHERE d.event = 'SUBMITTED') AS submitted,
               count(*) FILTER (WHERE d.event = 'FILED') AS filed
        FROM generate_series(1, 12) g(m)
        LEFT JOIN dated d ON d.m = g.m AND (p_year IS NULL OR d.y = p_year)
        GROUP BY g.m
    ),
    totals AS (
        SELECT count(*) FILTER (WHERE event = 'SUBMITTED') AS submitted,
               count(*) FILTER (WHERE event = 'PASSED_CELL_REVIEW') AS passed,
               count(*) FILTER (WHERE event = 'FILED') AS filed,
               count(*) FILTER (WHERE event = 'PUBLISHED') AS published,
               count(*) FILTER (WHERE event = 'FER') AS fer,
               count(*) FILTER (WHERE event = 'HEARING') AS hearing,
               count(*) FILTER (WHERE event = 'GRANTED') AS granted,
               count(*) FILTER (WHERE event IN ('REJECTED', 'ABANDONED')) AS closed
        FROM dated WHERE p_year IS NULL OR y = p_year
    ),
    board AS (
        SELECT * FROM auth_internal.leaderboard_rows_v1('DRAFTING', p_year)
    ),
    by_institute AS (
        SELECT COALESCE(out_institute, 'Not provided') AS institute, round(sum(out_points), 3) AS points, sum(out_projects)::int AS inventors_projects
        FROM board GROUP BY 1
    ),
    current_stage AS (
        SELECT current_stage AS stage, count(*) AS n FROM public.patent_applications GROUP BY 1
    )
    SELECT jsonb_build_object(
        'year', p_year,
        'years', COALESCE((SELECT jsonb_agg(y ORDER BY y DESC) FROM yearly), '[]'::jsonb),
        'totals', (SELECT to_jsonb(t) FROM totals t),
        'monthly', (SELECT jsonb_agg(jsonb_build_object('month', m, 'submitted', submitted, 'filed', filed) ORDER BY m) FROM months),
        'yearly', COALESCE((SELECT jsonb_agg(jsonb_build_object('year', yr.y, 'submitted', yr.submitted, 'passed', yr.passed, 'filed', yr.filed, 'published', yr.published, 'fer', yr.fer, 'hearing', yr.hearing, 'granted', yr.granted, 'closed', yr.closed) ORDER BY yr.y DESC) FROM yearly yr), '[]'::jsonb),
        'currentStages', COALESCE((SELECT jsonb_object_agg(stage, n) FROM current_stage), '{}'::jsonb),
        'topInnovators', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', out_name, 'institute', out_institute, 'role', out_role, 'points', out_points, 'projects', out_projects)) FROM (SELECT * FROM board LIMIT 10) b), '[]'::jsonb),
        'topFaculty', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', out_name, 'institute', out_institute, 'points', out_points, 'projects', out_projects)) FROM (SELECT * FROM board WHERE out_role = 'Faculty' LIMIT 10) b), '[]'::jsonb),
        'topStudents', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', out_name, 'institute', out_institute, 'points', out_points, 'projects', out_projects)) FROM (SELECT * FROM board WHERE out_role = 'Student' LIMIT 10) b), '[]'::jsonb),
        'instituteRanking', COALESCE((SELECT jsonb_agg(jsonb_build_object('institute', institute, 'points', points) ORDER BY points DESC, institute) FROM by_institute), '[]'::jsonb)
    ) INTO v_result;

    RETURN v_result;
END;
$$;
ALTER FUNCTION public.get_analytics_v1(JSONB, INT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.get_analytics_v1(JSONB, INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_analytics_v1(JSONB, INT) TO ipr_app;

COMMIT;
