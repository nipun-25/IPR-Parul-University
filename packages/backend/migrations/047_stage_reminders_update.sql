-- Update stage reminder schedules (Cell Review, Drafting, Filing, FER)
-- and notify both active Administrators and the assigned Legal Officer.
BEGIN;

GRANT SELECT ON public.patent_stage_documents TO ipr_definer;

CREATE OR REPLACE FUNCTION public.queue_stage_reminders_v1()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_case RECORD;
    v_recip RECORD;
    v_milestone TEXT;
    v_days INTEGER;
    v_today DATE := (clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date;
    v_inserted INTEGER;
    v_recipients INTEGER;
    v_queued INTEGER := 0;
BEGIN
    IF SESSION_USER != 'ipr_worker' THEN
        RAISE EXCEPTION 'SECURITY_VIOLATION: Stage reminders may only be queued by session user "ipr_worker" (current: %)', SESSION_USER
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    FOR v_case IN
        SELECT pa.id AS patent_id, pa.current_stage, pa.assigned_legal_officer_id,
               d.id AS disclosure_id, d.title, d.tracking_number,
               CASE
                    WHEN pa.current_stage = 'CELL_REVIEW' AND d.revision_count > 0
                      THEN GREATEST(h.transitioned_at, d.updated_at)
                    WHEN pa.current_stage = 'FER'
                      THEN COALESCE(fer.uploaded_at, h.transitioned_at)
                    ELSE h.transitioned_at
               END AS started_at
          FROM public.patent_applications pa
          JOIN public.disclosures d ON d.id = pa.disclosure_id
          JOIN LATERAL (SELECT transitioned_at FROM public.patent_stage_history sh
                         WHERE sh.patent_application_id = pa.id AND sh.to_stage = pa.current_stage
                         ORDER BY sh.transitioned_at DESC LIMIT 1) h ON TRUE
          LEFT JOIN LATERAL (SELECT uploaded_at FROM public.patent_stage_documents sd
                              WHERE sd.patent_application_id = pa.id AND sd.doc_type = 'FER_REPORT'
                              ORDER BY sd.uploaded_at DESC LIMIT 1) fer ON TRUE
         WHERE pa.current_stage IN ('CELL_REVIEW', 'DRAFTING', 'FILING', 'FER')
           AND (pa.current_stage <> 'CELL_REVIEW' OR d.status = 'SUBMITTED')
    LOOP
        v_days := floor(extract(epoch FROM (clock_timestamp() - v_case.started_at)) / 86400)::int;
        v_milestone := CASE v_case.current_stage
            WHEN 'CELL_REVIEW' THEN CASE WHEN v_days >= 7   THEN 'DAILY' WHEN v_days >= 6   THEN 'D6' END
            WHEN 'DRAFTING'    THEN CASE WHEN v_days >= 12  THEN 'DAILY' WHEN v_days >= 7   THEN 'D7' END
            WHEN 'FILING'      THEN CASE WHEN v_days >= 6   THEN 'DAILY' WHEN v_days >= 5   THEN 'D5' END
            WHEN 'FER'         THEN CASE WHEN v_days >= 175 THEN 'DAILY' WHEN v_days >= 165 THEN 'D165' WHEN v_days >= 150 THEN 'D150' WHEN v_days >= 90 THEN 'D90' END
        END;
        CONTINUE WHEN v_milestone IS NULL;

        SELECT count(*) INTO v_recipients
          FROM public.portal_users
         WHERE status = 'ACTIVE'
           AND ('Administrator' = ANY(roles) OR id = v_case.assigned_legal_officer_id);

        INSERT INTO public.stage_reminder_log (patent_application_id, stage, clock_started_at, milestone, reminder_date, days_elapsed, recipients)
        VALUES (v_case.patent_id, v_case.current_stage, v_case.started_at, v_milestone, v_today, v_days, v_recipients)
        ON CONFLICT DO NOTHING;
        GET DIAGNOSTICS v_inserted = ROW_COUNT;
        CONTINUE WHEN v_inserted = 0;

        FOR v_recip IN
            SELECT email, ('Administrator' = ANY(roles)) AS is_admin
              FROM public.portal_users
             WHERE status = 'ACTIVE'
               AND ('Administrator' = ANY(roles) OR id = v_case.assigned_legal_officer_id)
             ORDER BY email
        LOOP
            PERFORM auth_internal.queue_email_v1(v_recip.email, 'STAGE_REMINDER', jsonb_build_object(
                'stage', v_case.current_stage, 'days', v_days, 'milestone', v_milestone,
                'title', v_case.title, 'trackingNumber', v_case.tracking_number, 'disclosureId', v_case.disclosure_id,
                'link', CASE WHEN v_recip.is_admin THEN '/admin/disclosures/' || v_case.disclosure_id ELSE '/legal/patents/' || v_case.patent_id END));
            v_queued := v_queued + 1;
        END LOOP;
    END LOOP;
    RETURN v_queued;
END;
$$;
ALTER FUNCTION public.queue_stage_reminders_v1() OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.queue_stage_reminders_v1() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.queue_stage_reminders_v1() TO ipr_worker;

COMMIT;
