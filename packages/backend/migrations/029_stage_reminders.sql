-- Migration 029: Phase 10 — stage reminders to the Administrators.
--
-- Rules (owner, 2026-12-02), counted in whole days since the case entered the stage:
--   CELL_REVIEW  waiting for the IPR Cell (disclosure SUBMITTED, not with the inventor for a revision):
--                day 6        one reminder "not reviewed yet"
--                day 12       one reminder "not reviewed since 12 days"
--                day 13 on    one reminder every day
--                A revision request, a rejection or the move to DRAFTING stops them; a resubmitted revision
--                restarts the count from the resubmission.
--   DRAFTING     day 14 on    one reminder every day until the case moves to FILING
--   FILING       day 7 on     one reminder every day until the case moves on
--   later stages              no reminders
--
-- Recipients: every active Administrator. The mail carries the tracking number, title and disclosure id.
-- One mail per Administrator per milestone/day is guaranteed by public.stage_reminder_log, so running the
-- gateway as often as the worker likes never repeats a reminder. Days are IST calendar days.
-- Only the outbox worker's database login (ipr_worker) may run it.

BEGIN;

CREATE TABLE IF NOT EXISTS public.stage_reminder_log (
    id UUID PRIMARY KEY DEFAULT public.gen_random_uuid(),
    patent_application_id UUID NOT NULL REFERENCES public.patent_applications(id) ON DELETE RESTRICT,
    stage VARCHAR(64) NOT NULL,
    clock_started_at TIMESTAMPTZ NOT NULL,
    milestone VARCHAR(8) NOT NULL CHECK (milestone IN ('D6', 'D12', 'DAILY')),
    reminder_date DATE NOT NULL,
    days_elapsed INTEGER NOT NULL,
    recipients INTEGER NOT NULL,
    sent_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.stage_reminder_log OWNER TO ipr_admin;
CREATE UNIQUE INDEX IF NOT EXISTS uq_stage_reminder_once
    ON public.stage_reminder_log (patent_application_id, stage, clock_started_at, milestone) WHERE milestone IN ('D6', 'D12');
CREATE UNIQUE INDEX IF NOT EXISTS uq_stage_reminder_daily
    ON public.stage_reminder_log (patent_application_id, stage, clock_started_at, reminder_date) WHERE milestone = 'DAILY';
GRANT SELECT, INSERT ON TABLE public.stage_reminder_log TO ipr_definer;

CREATE OR REPLACE FUNCTION public.queue_stage_reminders_v1()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_case RECORD;
    v_admin RECORD;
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
        SELECT pa.id AS patent_id, pa.current_stage, d.id AS disclosure_id, d.title, d.tracking_number,
               CASE WHEN pa.current_stage = 'CELL_REVIEW' AND d.revision_count > 0
                    THEN GREATEST(h.transitioned_at, d.updated_at) ELSE h.transitioned_at END AS started_at
          FROM public.patent_applications pa
          JOIN public.disclosures d ON d.id = pa.disclosure_id
          JOIN LATERAL (SELECT transitioned_at FROM public.patent_stage_history sh
                         WHERE sh.patent_application_id = pa.id AND sh.to_stage = pa.current_stage
                         ORDER BY sh.transitioned_at DESC LIMIT 1) h ON TRUE
         WHERE pa.current_stage IN ('CELL_REVIEW', 'DRAFTING', 'FILING')
           AND (pa.current_stage <> 'CELL_REVIEW' OR d.status = 'SUBMITTED')
    LOOP
        v_days := floor(extract(epoch FROM (clock_timestamp() - v_case.started_at)) / 86400)::int;
        v_milestone := CASE v_case.current_stage
            WHEN 'CELL_REVIEW' THEN CASE WHEN v_days >= 13 THEN 'DAILY' WHEN v_days >= 12 THEN 'D12' WHEN v_days >= 6 THEN 'D6' END
            WHEN 'DRAFTING'    THEN CASE WHEN v_days >= 14 THEN 'DAILY' END
            WHEN 'FILING'      THEN CASE WHEN v_days >= 7  THEN 'DAILY' END
        END;
        CONTINUE WHEN v_milestone IS NULL;

        SELECT count(*) INTO v_recipients FROM public.portal_users WHERE 'Administrator' = ANY(roles) AND status = 'ACTIVE';

        INSERT INTO public.stage_reminder_log (patent_application_id, stage, clock_started_at, milestone, reminder_date, days_elapsed, recipients)
        VALUES (v_case.patent_id, v_case.current_stage, v_case.started_at, v_milestone, v_today, v_days, v_recipients)
        ON CONFLICT DO NOTHING;
        GET DIAGNOSTICS v_inserted = ROW_COUNT;
        CONTINUE WHEN v_inserted = 0;

        FOR v_admin IN SELECT email FROM public.portal_users WHERE 'Administrator' = ANY(roles) AND status = 'ACTIVE' ORDER BY email LOOP
            PERFORM auth_internal.queue_email_v1(v_admin.email, 'STAGE_REMINDER', jsonb_build_object(
                'stage', v_case.current_stage, 'days', v_days, 'milestone', v_milestone,
                'title', v_case.title, 'trackingNumber', v_case.tracking_number, 'disclosureId', v_case.disclosure_id,
                'link', '/admin/disclosures/' || v_case.disclosure_id));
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
