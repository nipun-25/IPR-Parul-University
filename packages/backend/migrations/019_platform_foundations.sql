-- Migration 019: Platform foundations
--
-- 1. In-app notifications (public.notifications) with owner-only gateways: list, mark read,
--    mark all read, delete. Live delivery uses pg_notify('ipr_events', ...).
-- 2. Append-only audit log (public.audit_log) with an Administrator-only viewer gateway,
--    and a gateway for authentication events (login, logout, password change).
-- 3. Event wiring by triggers, so every code path is covered without editing each gateway:
--      disclosure submitted, patent stage changed, Legal assigned/unassigned, user created/updated,
--      attachment registered/scanned.
--    Notifications: the filer (in-app + email), the assigned Legal officer (in-app) and every
--    active Administrator (in-app); the person who made the change is not notified of their own action.
--    Emails are queued in public.outbox_tasks (task_type SEND_EMAIL) for the outbox worker (ipr_worker).
-- 4. Attachment download authorization gateway: Administrator, primary inventor, or the ACTIVE
--    Legal assignee; CLEAN files only; every download is audited.
-- 5. Legal visibility of attachments now follows the ACTIVE assignment (it previously followed the
--    patent row's officer, which a closed case kept after reassignment).
-- 6. verify_and_consume_request_assertion_v1 now records the verified actor in the transaction-local
--    setting "ipr.actor_id" so triggers can attribute changes. No other behaviour changes.
--
-- Retained: assertion verification and nonce consumption, role checks, ownership checks,
-- least privilege (ipr_app has no table privileges), SECURITY DEFINER with pinned search_path.
-- New operation scopes: OP_VIEW_NOTIFICATIONS, OP_MANAGE_NOTIFICATIONS, OP_VIEW_AUDIT_LOG,
-- OP_DOWNLOAD_ATTACHMENT (registered in the shared scope registry, BFF and gateways together).

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.notifications (
    id UUID PRIMARY KEY DEFAULT public.gen_random_uuid(),
    recipient_id UUID NOT NULL REFERENCES public.portal_users(id) ON DELETE RESTRICT,
    kind VARCHAR(64) NOT NULL,
    title VARCHAR(200) NOT NULL,
    body TEXT NOT NULL,
    link VARCHAR(300) NULL,
    disclosure_id UUID NULL REFERENCES public.disclosures(id) ON DELETE RESTRICT,
    read_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.notifications OWNER TO ipr_admin;
CREATE INDEX IF NOT EXISTS idx_notifications_recipient_created
    ON public.notifications (recipient_id, created_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_notifications_recipient_unread
    ON public.notifications (recipient_id) WHERE read_at IS NULL;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.notifications TO ipr_definer;

CREATE TABLE IF NOT EXISTS public.audit_log (
    id UUID PRIMARY KEY DEFAULT public.gen_random_uuid(),
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    actor_id UUID NULL REFERENCES public.portal_users(id) ON DELETE RESTRICT,
    actor_email VARCHAR(255) NULL,
    actor_roles TEXT[] NULL,
    action VARCHAR(64) NOT NULL,
    entity_type VARCHAR(64) NULL,
    entity_id UUID NULL,
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    ip_address VARCHAR(64) NULL
);
ALTER TABLE public.audit_log OWNER TO ipr_admin;
CREATE INDEX IF NOT EXISTS idx_audit_log_occurred ON public.audit_log (occurred_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_audit_log_action ON public.audit_log (action, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_actor ON public.audit_log (actor_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_entity ON public.audit_log (entity_type, entity_id);
GRANT SELECT, INSERT ON TABLE public.audit_log TO ipr_definer;

-- Append-only: no UPDATE, DELETE or TRUNCATE, for anyone (including the table owner).
CREATE OR REPLACE FUNCTION auth_internal.audit_log_immutable_v1()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    RAISE EXCEPTION 'AUDIT_LOG_IMMUTABLE: audit_log is append-only'
        USING ERRCODE = 'insufficient_privilege';
END;
$$;
ALTER FUNCTION auth_internal.audit_log_immutable_v1() OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.audit_log_immutable_v1() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_audit_log_append_only ON public.audit_log;
CREATE TRIGGER trg_audit_log_append_only
    BEFORE UPDATE OR DELETE ON public.audit_log
    FOR EACH ROW EXECUTE FUNCTION auth_internal.audit_log_immutable_v1();
DROP TRIGGER IF EXISTS trg_audit_log_no_truncate ON public.audit_log;
CREATE TRIGGER trg_audit_log_no_truncate
    BEFORE TRUNCATE ON public.audit_log
    FOR EACH STATEMENT EXECUTE FUNCTION auth_internal.audit_log_immutable_v1();

-- ---------------------------------------------------------------------------
-- 2. Internal helpers (not callable by the application role)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION auth_internal.current_actor_v1()
RETURNS UUID
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT NULLIF(current_setting('ipr.actor_id', true), '')::uuid;
$$;
ALTER FUNCTION auth_internal.current_actor_v1() OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.current_actor_v1() FROM PUBLIC;

CREATE OR REPLACE FUNCTION auth_internal.stage_label_v1(p_stage TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT CASE p_stage
        WHEN 'CELL_REVIEW' THEN 'Cell Review'
        WHEN 'DRAFTING' THEN 'Drafting'
        WHEN 'FILING' THEN 'Filing'
        WHEN 'PUBLISHING' THEN 'Publishing'
        WHEN 'FER' THEN 'FER (First Examination Report)'
        WHEN 'HEARING' THEN 'Hearing'
        WHEN 'GRANTED' THEN 'Granted'
        WHEN 'REJECTED' THEN 'Rejected'
        WHEN 'ABANDONED' THEN 'Abandoned'
        ELSE p_stage
    END;
$$;
ALTER FUNCTION auth_internal.stage_label_v1(TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.stage_label_v1(TEXT) FROM PUBLIC;

CREATE OR REPLACE FUNCTION auth_internal.write_audit_v1(
    p_actor_id UUID,
    p_action VARCHAR,
    p_entity_type VARCHAR,
    p_entity_id UUID,
    p_details JSONB DEFAULT '{}'::jsonb,
    p_ip VARCHAR DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_email VARCHAR(255);
    v_roles TEXT[];
    v_actor UUID;
BEGIN
    IF p_actor_id IS NOT NULL THEN
        SELECT u.id, u.email, u.roles INTO v_actor, v_email, v_roles
        FROM public.portal_users u WHERE u.id = p_actor_id;
    END IF;

    INSERT INTO public.audit_log (actor_id, actor_email, actor_roles, action, entity_type, entity_id, details, ip_address)
    VALUES (v_actor, v_email, v_roles, p_action, p_entity_type, p_entity_id, COALESCE(p_details, '{}'::jsonb), left(p_ip, 64));
END;
$$;
ALTER FUNCTION auth_internal.write_audit_v1(UUID, VARCHAR, VARCHAR, UUID, JSONB, VARCHAR) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.write_audit_v1(UUID, VARCHAR, VARCHAR, UUID, JSONB, VARCHAR) FROM PUBLIC;

CREATE OR REPLACE FUNCTION auth_internal.notify_user_v1(
    p_recipient_id UUID,
    p_kind VARCHAR,
    p_title VARCHAR,
    p_body TEXT,
    p_link VARCHAR,
    p_disclosure_id UUID
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_id UUID;
BEGIN
    IF p_recipient_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.portal_users WHERE id = p_recipient_id AND status = 'ACTIVE') THEN
        RETURN NULL;
    END IF;

    INSERT INTO public.notifications (recipient_id, kind, title, body, link, disclosure_id)
    VALUES (p_recipient_id, p_kind, left(p_title, 200), p_body, left(p_link, 300), p_disclosure_id)
    RETURNING id INTO v_id;

    -- Live delivery: the backend listens on this channel and pushes to the recipient's open pages.
    PERFORM pg_notify('ipr_events', jsonb_build_object('type', 'notification', 'recipient', p_recipient_id, 'id', v_id)::text);
    RETURN v_id;
END;
$$;
ALTER FUNCTION auth_internal.notify_user_v1(UUID, VARCHAR, VARCHAR, TEXT, VARCHAR, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.notify_user_v1(UUID, VARCHAR, VARCHAR, TEXT, VARCHAR, UUID) FROM PUBLIC;

CREATE OR REPLACE FUNCTION auth_internal.queue_email_v1(
    p_to VARCHAR,
    p_template VARCHAR,
    p_data JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
BEGIN
    IF p_to IS NULL OR btrim(p_to) = '' THEN
        RETURN;
    END IF;
    INSERT INTO public.outbox_tasks (task_type, payload, priority)
    VALUES ('SEND_EMAIL', jsonb_build_object('to', p_to, 'template', p_template, 'data', COALESCE(p_data, '{}'::jsonb)), 0);
END;
$$;
ALTER FUNCTION auth_internal.queue_email_v1(VARCHAR, VARCHAR, JSONB) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.queue_email_v1(VARCHAR, VARCHAR, JSONB) FROM PUBLIC;

-- Where a person lands when they open a notification about a disclosure they filed.
CREATE OR REPLACE FUNCTION auth_internal.filer_tracking_link_v1(p_roles TEXT[], p_tracking_number TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT CASE WHEN 'Faculty' = ANY(p_roles) THEN '/faculty/tracking' ELSE '/student/tracking' END
        || CASE WHEN p_tracking_number IS NULL THEN '' ELSE '?tracking=' || p_tracking_number END;
$$;
ALTER FUNCTION auth_internal.filer_tracking_link_v1(TEXT[], TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.filer_tracking_link_v1(TEXT[], TEXT) FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- 3. Event triggers
-- ---------------------------------------------------------------------------

-- 3a. Disclosure submitted
CREATE OR REPLACE FUNCTION auth_internal.trg_disclosure_submitted_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_filer RECORD;
    v_admin RECORD;
BEGIN
    SELECT id, email, roles INTO v_filer FROM public.portal_users WHERE id = NEW.primary_inventor_id;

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

DROP TRIGGER IF EXISTS trg_disclosure_submitted ON public.disclosures;
CREATE TRIGGER trg_disclosure_submitted
    AFTER UPDATE OF status ON public.disclosures
    FOR EACH ROW
    WHEN (OLD.status = 'DRAFT' AND NEW.status = 'SUBMITTED')
    EXECUTE FUNCTION auth_internal.trg_disclosure_submitted_v1();

-- 3b. Patent stage changed (also fires for the initial Cell Review row)
CREATE OR REPLACE FUNCTION auth_internal.trg_patent_stage_changed_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_pa RECORD;
    v_d RECORD;
    v_filer RECORD;
    v_admin RECORD;
    v_label TEXT;
    v_closed BOOLEAN;
    v_title TEXT;
    v_body TEXT;
BEGIN
    SELECT disclosure_id, assigned_legal_officer_id INTO v_pa
    FROM public.patent_applications WHERE id = NEW.patent_application_id;
    SELECT title, tracking_number, primary_inventor_id INTO v_d
    FROM public.disclosures WHERE id = v_pa.disclosure_id;
    SELECT id, email, roles INTO v_filer FROM public.portal_users WHERE id = v_d.primary_inventor_id;

    v_label := auth_internal.stage_label_v1(NEW.to_stage);
    v_closed := NEW.to_stage IN ('REJECTED', 'ABANDONED');
    v_title := CASE WHEN v_closed THEN 'Patent case closed' ELSE 'Patent stage updated' END;
    v_body := CASE
        WHEN v_closed THEN format('"%s" (%s) was closed as %s.', v_d.title, v_d.tracking_number, v_label)
        WHEN NEW.from_stage IS NULL THEN format('"%s" (%s) has started at %s.', v_d.title, v_d.tracking_number, v_label)
        ELSE format('"%s" (%s) has moved to %s.', v_d.title, v_d.tracking_number, v_label)
    END;

    PERFORM auth_internal.write_audit_v1(
        NEW.transitioned_by_id, 'PATENT_STAGE_CHANGED', 'PATENT_APPLICATION', NEW.patent_application_id,
        jsonb_build_object('disclosure_id', v_pa.disclosure_id, 'tracking_number', v_d.tracking_number,
                           'from_stage', NEW.from_stage, 'to_stage', NEW.to_stage, 'note', NEW.transition_reason)
    );

    -- The filer: in-app and email.
    IF v_filer.id IS DISTINCT FROM NEW.transitioned_by_id THEN
        PERFORM auth_internal.notify_user_v1(
            v_filer.id, 'PATENT_STAGE_CHANGED', v_title, v_body,
            auth_internal.filer_tracking_link_v1(v_filer.roles, v_d.tracking_number), v_pa.disclosure_id
        );
        PERFORM auth_internal.queue_email_v1(
            v_filer.email, 'STAGE_CHANGED',
            jsonb_build_object('title', v_d.title, 'trackingNumber', v_d.tracking_number,
                               'stage', NEW.to_stage, 'stageLabel', v_label, 'closed', v_closed,
                               'link', auth_internal.filer_tracking_link_v1(v_filer.roles, v_d.tracking_number))
        );
    END IF;

    -- The assigned Legal officer: in-app.
    IF v_pa.assigned_legal_officer_id IS NOT NULL AND v_pa.assigned_legal_officer_id IS DISTINCT FROM NEW.transitioned_by_id THEN
        PERFORM auth_internal.notify_user_v1(
            v_pa.assigned_legal_officer_id, 'PATENT_STAGE_CHANGED', v_title, v_body,
            '/legal/patents/' || NEW.patent_application_id, v_pa.disclosure_id
        );
    END IF;

    -- Administrators: in-app.
    FOR v_admin IN SELECT id FROM public.portal_users WHERE 'Administrator' = ANY(roles) AND status = 'ACTIVE' AND id IS DISTINCT FROM NEW.transitioned_by_id LOOP
        PERFORM auth_internal.notify_user_v1(
            v_admin.id, 'PATENT_STAGE_CHANGED', v_title, v_body,
            '/admin/disclosures/' || v_pa.disclosure_id, v_pa.disclosure_id
        );
    END LOOP;
    RETURN NEW;
END;
$$;
ALTER FUNCTION auth_internal.trg_patent_stage_changed_v1() OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.trg_patent_stage_changed_v1() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_patent_stage_changed ON public.patent_stage_history;
CREATE TRIGGER trg_patent_stage_changed
    AFTER INSERT ON public.patent_stage_history
    FOR EACH ROW EXECUTE FUNCTION auth_internal.trg_patent_stage_changed_v1();

-- 3c. Legal assignment started / ended
CREATE OR REPLACE FUNCTION auth_internal.trg_legal_assignment_created_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_d RECORD;
BEGIN
    SELECT title, tracking_number INTO v_d FROM public.disclosures WHERE id = NEW.disclosure_id;

    PERFORM auth_internal.write_audit_v1(
        NEW.assigned_by_id,
        CASE WHEN NEW.assignment_type = 'ADMIN_TAKEOVER' THEN 'ADMIN_LEGAL_TAKEOVER' ELSE 'LEGAL_ASSIGNED' END,
        'DISCLOSURE', NEW.disclosure_id,
        jsonb_build_object('assigned_user_id', NEW.assigned_user_id, 'assignment_type', NEW.assignment_type,
                           'tracking_number', v_d.tracking_number, 'notes', NEW.notes)
    );

    IF NEW.assignment_type <> 'ADMIN_TAKEOVER' AND NEW.assigned_user_id IS DISTINCT FROM NEW.assigned_by_id THEN
        PERFORM auth_internal.notify_user_v1(
            NEW.assigned_user_id, 'LEGAL_ASSIGNED', 'New case assigned',
            format('You have been assigned "%s" (%s).', v_d.title, v_d.tracking_number),
            '/legal/patents', NEW.disclosure_id
        );
    END IF;
    RETURN NEW;
END;
$$;
ALTER FUNCTION auth_internal.trg_legal_assignment_created_v1() OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.trg_legal_assignment_created_v1() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_legal_assignment_created ON public.disclosure_legal_assignments;
CREATE TRIGGER trg_legal_assignment_created
    AFTER INSERT ON public.disclosure_legal_assignments
    FOR EACH ROW EXECUTE FUNCTION auth_internal.trg_legal_assignment_created_v1();

CREATE OR REPLACE FUNCTION auth_internal.trg_legal_assignment_ended_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_d RECORD;
BEGIN
    IF OLD.assignment_type <> 'ADMIN_TAKEOVER' AND NEW.ended_by_id IS DISTINCT FROM OLD.assigned_user_id THEN
        SELECT title, tracking_number INTO v_d FROM public.disclosures WHERE id = NEW.disclosure_id;
        PERFORM auth_internal.notify_user_v1(
            OLD.assigned_user_id, 'LEGAL_UNASSIGNED', 'Case reassigned',
            format('You are no longer assigned to "%s" (%s).', v_d.title, v_d.tracking_number),
            '/legal/patents', NEW.disclosure_id
        );
    END IF;
    RETURN NEW;
END;
$$;
ALTER FUNCTION auth_internal.trg_legal_assignment_ended_v1() OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.trg_legal_assignment_ended_v1() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_legal_assignment_ended ON public.disclosure_legal_assignments;
CREATE TRIGGER trg_legal_assignment_ended
    AFTER UPDATE OF status ON public.disclosure_legal_assignments
    FOR EACH ROW
    WHEN (OLD.status = 'ACTIVE' AND NEW.status = 'ENDED')
    EXECUTE FUNCTION auth_internal.trg_legal_assignment_ended_v1();

-- 3d. Accounts created / changed
CREATE OR REPLACE FUNCTION auth_internal.trg_user_created_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
BEGIN
    PERFORM auth_internal.write_audit_v1(
        COALESCE(auth_internal.current_actor_v1(), NEW.id), 'USER_CREATED', 'USER', NEW.id,
        jsonb_build_object('email', NEW.email, 'roles', NEW.roles, 'legal_classification', NEW.legal_classification)
    );
    RETURN NEW;
END;
$$;
ALTER FUNCTION auth_internal.trg_user_created_v1() OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.trg_user_created_v1() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_user_created ON public.portal_users;
CREATE TRIGGER trg_user_created
    AFTER INSERT ON public.portal_users
    FOR EACH ROW EXECUTE FUNCTION auth_internal.trg_user_created_v1();

CREATE OR REPLACE FUNCTION auth_internal.trg_user_updated_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
BEGIN
    PERFORM auth_internal.write_audit_v1(
        auth_internal.current_actor_v1(), 'USER_UPDATED', 'USER', NEW.id,
        jsonb_build_object(
            'email', NEW.email,
            'old', jsonb_build_object('roles', OLD.roles, 'status', OLD.status, 'legal_classification', OLD.legal_classification),
            'new', jsonb_build_object('roles', NEW.roles, 'status', NEW.status, 'legal_classification', NEW.legal_classification)
        )
    );
    RETURN NEW;
END;
$$;
ALTER FUNCTION auth_internal.trg_user_updated_v1() OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.trg_user_updated_v1() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_user_updated ON public.portal_users;
CREATE TRIGGER trg_user_updated
    AFTER UPDATE ON public.portal_users
    FOR EACH ROW
    WHEN (OLD.roles IS DISTINCT FROM NEW.roles OR OLD.status IS DISTINCT FROM NEW.status
          OR OLD.legal_classification IS DISTINCT FROM NEW.legal_classification)
    EXECUTE FUNCTION auth_internal.trg_user_updated_v1();

-- 3e. Attachments registered / scanned
CREATE OR REPLACE FUNCTION auth_internal.trg_attachment_registered_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
BEGIN
    PERFORM auth_internal.write_audit_v1(
        NEW.uploaded_by_id, 'ATTACHMENT_REGISTERED', 'ATTACHMENT', NEW.id,
        jsonb_build_object('disclosure_id', NEW.disclosure_id, 'file_name', NEW.file_name, 'size_bytes', NEW.file_size_bytes)
    );
    RETURN NEW;
END;
$$;
ALTER FUNCTION auth_internal.trg_attachment_registered_v1() OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.trg_attachment_registered_v1() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_attachment_registered ON public.attachments;
CREATE TRIGGER trg_attachment_registered
    AFTER INSERT ON public.attachments
    FOR EACH ROW EXECUTE FUNCTION auth_internal.trg_attachment_registered_v1();

CREATE OR REPLACE FUNCTION auth_internal.trg_attachment_scanned_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
BEGIN
    PERFORM auth_internal.write_audit_v1(
        NULL, 'ATTACHMENT_SCANNED', 'ATTACHMENT', NEW.id,
        jsonb_build_object('disclosure_id', NEW.disclosure_id, 'file_name', NEW.file_name,
                           'from_status', OLD.scan_status, 'to_status', NEW.scan_status)
    );
    RETURN NEW;
END;
$$;
ALTER FUNCTION auth_internal.trg_attachment_scanned_v1() OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.trg_attachment_scanned_v1() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_attachment_scanned ON public.attachments;
CREATE TRIGGER trg_attachment_scanned
    AFTER UPDATE OF scan_status ON public.attachments
    FOR EACH ROW
    WHEN (OLD.scan_status IS DISTINCT FROM NEW.scan_status)
    EXECUTE FUNCTION auth_internal.trg_attachment_scanned_v1();

-- ---------------------------------------------------------------------------
-- 4. Gateways
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.list_my_notifications_v1(
    p_assertion JSONB,
    p_limit INTEGER DEFAULT 20,
    p_offset INTEGER DEFAULT 0,
    p_unread_only BOOLEAN DEFAULT FALSE
)
RETURNS TABLE(
    out_id UUID,
    out_kind VARCHAR,
    out_title VARCHAR,
    out_body TEXT,
    out_link VARCHAR,
    out_disclosure_id UUID,
    out_read_at TIMESTAMPTZ,
    out_created_at TIMESTAMPTZ,
    out_total_count BIGINT,
    out_unread_count BIGINT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_VIEW_NOTIFICATIONS');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Student', 'Faculty', 'Legal', 'Administrator']);

    IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 OR p_offset IS NULL OR p_offset < 0 THEN
        RAISE EXCEPTION 'INVALID_ARGUMENT: limit must be 1..100 and offset must be >= 0';
    END IF;

    RETURN QUERY
    WITH base AS (
        SELECT n.* FROM public.notifications n
        WHERE n.recipient_id = v_actor_id AND (NOT COALESCE(p_unread_only, FALSE) OR n.read_at IS NULL)
    ),
    cnt AS (SELECT count(*) AS total FROM base),
    unread AS (SELECT count(*) AS u FROM public.notifications WHERE recipient_id = v_actor_id AND read_at IS NULL)
    SELECT b.id, b.kind, b.title, b.body, b.link, b.disclosure_id, b.read_at, b.created_at, cnt.total, unread.u
    FROM base b CROSS JOIN cnt CROSS JOIN unread
    ORDER BY b.created_at DESC, b.id
    LIMIT p_limit OFFSET p_offset;
END;
$$;
ALTER FUNCTION public.list_my_notifications_v1(JSONB, INTEGER, INTEGER, BOOLEAN) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.list_my_notifications_v1(JSONB, INTEGER, INTEGER, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_my_notifications_v1(JSONB, INTEGER, INTEGER, BOOLEAN) TO ipr_app;

CREATE OR REPLACE FUNCTION public.mark_notification_read_v1(p_assertion JSONB, p_notification_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_MANAGE_NOTIFICATIONS');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Student', 'Faculty', 'Legal', 'Administrator']);

    UPDATE public.notifications
    SET read_at = COALESCE(read_at, clock_timestamp())
    WHERE id = p_notification_id AND recipient_id = v_actor_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Notification "%" does not exist', p_notification_id;
    END IF;
    RETURN TRUE;
END;
$$;
ALTER FUNCTION public.mark_notification_read_v1(JSONB, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.mark_notification_read_v1(JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mark_notification_read_v1(JSONB, UUID) TO ipr_app;

CREATE OR REPLACE FUNCTION public.mark_all_notifications_read_v1(p_assertion JSONB)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_count INTEGER;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_MANAGE_NOTIFICATIONS');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Student', 'Faculty', 'Legal', 'Administrator']);

    UPDATE public.notifications SET read_at = clock_timestamp()
    WHERE recipient_id = v_actor_id AND read_at IS NULL;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;
ALTER FUNCTION public.mark_all_notifications_read_v1(JSONB) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.mark_all_notifications_read_v1(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mark_all_notifications_read_v1(JSONB) TO ipr_app;

CREATE OR REPLACE FUNCTION public.delete_notification_v1(p_assertion JSONB, p_notification_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_MANAGE_NOTIFICATIONS');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Student', 'Faculty', 'Legal', 'Administrator']);

    DELETE FROM public.notifications WHERE id = p_notification_id AND recipient_id = v_actor_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Notification "%" does not exist', p_notification_id;
    END IF;
    RETURN TRUE;
END;
$$;
ALTER FUNCTION public.delete_notification_v1(JSONB, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.delete_notification_v1(JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_notification_v1(JSONB, UUID) TO ipr_app;

CREATE OR REPLACE FUNCTION public.list_audit_log_v1(
    p_assertion JSONB,
    p_action VARCHAR DEFAULT NULL,
    p_actor_email VARCHAR DEFAULT NULL,
    p_entity_type VARCHAR DEFAULT NULL,
    p_from TIMESTAMPTZ DEFAULT NULL,
    p_to TIMESTAMPTZ DEFAULT NULL,
    p_limit INTEGER DEFAULT 50,
    p_offset INTEGER DEFAULT 0
)
RETURNS TABLE(
    out_id UUID,
    out_occurred_at TIMESTAMPTZ,
    out_actor_id UUID,
    out_actor_email VARCHAR,
    out_actor_roles TEXT[],
    out_action VARCHAR,
    out_entity_type VARCHAR,
    out_entity_id UUID,
    out_details JSONB,
    out_ip_address VARCHAR,
    out_total_count BIGINT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_VIEW_AUDIT_LOG');
    PERFORM auth_internal.verify_actor_role_context(v_actor_id, 'Administrator');

    IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 OR p_offset IS NULL OR p_offset < 0 THEN
        RAISE EXCEPTION 'INVALID_ARGUMENT: limit must be 1..100 and offset must be >= 0';
    END IF;

    RETURN QUERY
    WITH base AS (
        SELECT a.* FROM public.audit_log a
        WHERE (p_action IS NULL OR a.action = p_action)
          AND (p_entity_type IS NULL OR a.entity_type = p_entity_type)
          AND (p_from IS NULL OR a.occurred_at >= p_from)
          AND (p_to IS NULL OR a.occurred_at <= p_to)
          AND (p_actor_email IS NULL OR a.actor_email ILIKE '%' || p_actor_email || '%'
               OR a.details->>'email' ILIKE '%' || p_actor_email || '%')
    ),
    cnt AS (SELECT count(*) AS total FROM base)
    SELECT b.id, b.occurred_at, b.actor_id, b.actor_email, b.actor_roles, b.action, b.entity_type,
           b.entity_id, b.details, b.ip_address, cnt.total
    FROM base b CROSS JOIN cnt
    ORDER BY b.occurred_at DESC, b.id
    LIMIT p_limit OFFSET p_offset;
END;
$$;
ALTER FUNCTION public.list_audit_log_v1(JSONB, VARCHAR, VARCHAR, VARCHAR, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER, INTEGER) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.list_audit_log_v1(JSONB, VARCHAR, VARCHAR, VARCHAR, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_audit_log_v1(JSONB, VARCHAR, VARCHAR, VARCHAR, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER, INTEGER) TO ipr_app;

-- Authentication events recorded by the backend (login, logout, password change).
CREATE OR REPLACE FUNCTION public.record_auth_event_v1(
    p_event VARCHAR,
    p_email VARCHAR,
    p_user_id UUID,
    p_ip VARCHAR
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
BEGIN
    IF p_event NOT IN ('AUTH_LOGIN_SUCCESS', 'AUTH_LOGIN_FAILED', 'AUTH_LOGOUT', 'AUTH_PASSWORD_CHANGED') THEN
        RAISE EXCEPTION 'INVALID_ARGUMENT: Unsupported authentication event "%"', p_event;
    END IF;
    PERFORM auth_internal.write_audit_v1(
        p_user_id, p_event, 'USER', p_user_id,
        jsonb_build_object('email', left(p_email, 255)), p_ip
    );
END;
$$;
ALTER FUNCTION public.record_auth_event_v1(VARCHAR, VARCHAR, UUID, VARCHAR) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.record_auth_event_v1(VARCHAR, VARCHAR, UUID, VARCHAR) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_auth_event_v1(VARCHAR, VARCHAR, UUID, VARCHAR) TO ipr_app;

-- Download authorization: returns the file's registered identity so the backend can stream
-- the stored bytes and verify them against the registered SHA-256.
CREATE OR REPLACE FUNCTION public.authorize_attachment_download_v1(p_assertion JSONB, p_attachment_id UUID)
RETURNS TABLE(
    out_attachment_id UUID,
    out_disclosure_id UUID,
    out_file_name VARCHAR,
    out_mime_type VARCHAR,
    out_file_size_bytes BIGINT,
    out_sha256_hash VARCHAR
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_roles TEXT[];
    v_att RECORD;
    v_d RECORD;
    v_is_evidence BOOLEAN;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_DOWNLOAD_ATTACHMENT');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Student', 'Faculty', 'Legal', 'Administrator']);
    SELECT roles INTO v_roles FROM public.portal_users WHERE id = v_actor_id;

    SELECT * INTO v_att FROM public.attachments WHERE id = p_attachment_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Attachment "%" does not exist', p_attachment_id;
    END IF;
    SELECT id, primary_inventor_id INTO v_d FROM public.disclosures WHERE id = v_att.disclosure_id;

    IF 'Administrator' = ANY(v_roles) THEN
        NULL;
    ELSIF v_d.primary_inventor_id = v_actor_id THEN
        NULL;
    ELSIF 'Legal' = ANY(v_roles) AND auth_internal.is_active_legal_assignee_v1(v_att.disclosure_id, v_actor_id) THEN
        NULL;
    ELSE
        RAISE EXCEPTION 'FORBIDDEN: Actor not authorized to download attachment "%"', p_attachment_id
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    SELECT EXISTS (SELECT 1 FROM public.inventor_consents WHERE signature_evidence_id = p_attachment_id) INTO v_is_evidence;
    IF v_is_evidence AND NOT ('Administrator' = ANY(v_roles)) AND NOT EXISTS (
        SELECT 1 FROM public.inventor_consents WHERE signature_evidence_id = p_attachment_id AND user_id = v_actor_id
    ) THEN
        RAISE EXCEPTION 'FORBIDDEN: Consent evidence attachments can only be accessed by Administrator or consenting inventor'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF v_att.scan_status <> 'CLEAN' THEN
        RAISE EXCEPTION 'INVALID_STATE: Attachment is not available for download (scan status: %)', v_att.scan_status;
    END IF;

    PERFORM auth_internal.write_audit_v1(
        v_actor_id, 'ATTACHMENT_DOWNLOADED', 'ATTACHMENT', p_attachment_id,
        jsonb_build_object('disclosure_id', v_att.disclosure_id, 'file_name', v_att.file_name)
    );

    RETURN QUERY SELECT v_att.id, v_att.disclosure_id, v_att.file_name, v_att.mime_type, v_att.file_size_bytes, v_att.sha256_hash;
END;
$$;
ALTER FUNCTION public.authorize_attachment_download_v1(JSONB, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.authorize_attachment_download_v1(JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.authorize_attachment_download_v1(JSONB, UUID) TO ipr_app;

-- ---------------------------------------------------------------------------
-- 5. Replaced functions (live definitions with the smallest possible change)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION auth_internal.verify_and_consume_request_assertion_v1(p_assertion jsonb, p_expected_scope text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'auth_internal', 'public', 'pg_temp'
AS $$
DECLARE
    v_method TEXT;
    v_path TEXT;
    v_query TEXT;
    v_scope TEXT;
    v_actor_id UUID;
    v_asserted_roles TEXT[];
    v_timestamp TIMESTAMPTZ;
    v_nonce VARCHAR;
    v_body_hash VARCHAR;
    v_signature VARCHAR;
    v_formatted_ts TEXT;
    v_sorted_roles TEXT;
    v_canonical_string TEXT;
    v_secret_hex VARCHAR;
    v_computed_signature VARCHAR;
    v_user_status VARCHAR(50);
    v_authoritative_roles TEXT[];
    v_must_change_password BOOLEAN := FALSE;
BEGIN
    IF p_assertion IS NULL THEN
        RAISE EXCEPTION 'UNAUTHORIZED: Request assertion is missing'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    v_method := upper(COALESCE(p_assertion->>'method', ''));
    v_path := COALESCE(p_assertion->>'canonical_path', '');
    v_query := COALESCE(p_assertion->>'canonical_query', '');
    v_scope := COALESCE(p_assertion->>'operation_scope', '');
    v_actor_id := (p_assertion->>'actor_id')::UUID;
    v_timestamp := (p_assertion->>'timestamp')::TIMESTAMPTZ;
    v_nonce := COALESCE(p_assertion->>'nonce', '');
    v_body_hash := lower(COALESCE(p_assertion->>'body_hash', ''));
    v_signature := lower(COALESCE(p_assertion->>'signature', ''));

    SELECT array_agg(elem::text)
    INTO v_asserted_roles
    FROM jsonb_array_elements_text(COALESCE(p_assertion->'asserted_roles', '[]'::jsonb)) elem;

    IF v_actor_id IS NULL OR v_scope = '' OR v_nonce = '' OR v_signature = '' THEN
        RAISE EXCEPTION 'BFF_ASSERTION_MALFORMED: Missing mandatory assertion fields'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF v_scope != p_expected_scope THEN
        RAISE EXCEPTION 'BFF_SCOPE_AUTHORIZATION_DENIED: Assertion scope "%" does not match required gateway scope "%"',
            v_scope, p_expected_scope
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF ABS(EXTRACT(EPOCH FROM (clock_timestamp() - v_timestamp))) > 300 THEN
        RAISE EXCEPTION 'BFF_ASSERTION_TIMESTAMP_EXPIRED: Assertion timestamp is outside validity window'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    v_formatted_ts := to_char(v_timestamp AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');

    SELECT COALESCE(string_agg(r, ',' ORDER BY r), '')
    INTO v_sorted_roles
    FROM (SELECT DISTINCT unnest(v_asserted_roles) AS r) sub;

    IF v_sorted_roles = '' THEN
        RAISE EXCEPTION 'BFF_ASSERTION_EMPTY_ROLES: Assertion must supply at least one role'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    v_canonical_string := v_method || E'\n' ||
                          v_path || E'\n' ||
                          v_query || E'\n' ||
                          v_scope || E'\n' ||
                          v_actor_id::text || E'\n' ||
                          v_sorted_roles || E'\n' ||
                          v_formatted_ts || E'\n' ||
                          v_nonce || E'\n' ||
                          v_body_hash;

    SELECT secret_key_hex INTO v_secret_hex
    FROM auth_internal.system_secrets
    WHERE key_name = 'bff_assertion_key';

    IF NOT FOUND THEN
        RAISE EXCEPTION 'CONFIGURATION_ERROR: BFF assertion secret key not configured'
            USING ERRCODE = 'config_file_error';
    END IF;

    v_computed_signature := encode(public.hmac(v_canonical_string::bytea, decode(v_secret_hex, 'hex'), 'sha256'), 'hex');

    IF NOT auth_internal.secure_compare_hex_v2(v_computed_signature, v_signature) THEN
        RAISE EXCEPTION 'BFF_SIGNATURE_INVALID: Cryptographic request signature verification failed'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    PERFORM auth_internal.consume_assertion_nonce(v_nonce, v_timestamp + INTERVAL '300 second');

    SELECT u.status, u.roles, COALESCE(c.must_change_password, FALSE)
    INTO v_user_status, v_authoritative_roles, v_must_change_password
    FROM public.portal_users u
    LEFT JOIN auth_internal.user_credentials c ON c.user_id = u.id
    WHERE u.id = v_actor_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'UNAUTHORIZED: Actor "%" not found in portal accounts', v_actor_id
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF v_user_status != 'ACTIVE' THEN
        RAISE EXCEPTION 'FORBIDDEN: Actor account "%" is in "%" status', v_actor_id, v_user_status
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF v_must_change_password THEN
        RAISE EXCEPTION 'PASSWORD_CHANGE_REQUIRED: Temporary password must be changed before accessing protected operations'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF NOT (v_asserted_roles <@ v_authoritative_roles) THEN
        RAISE EXCEPTION 'FORBIDDEN: Actor does not possess claimed authoritative roles'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    -- 019: expose the verified actor to triggers (transaction-local; used for audit attribution).
    PERFORM set_config('ipr.actor_id', v_actor_id::text, true);

    RETURN v_actor_id;
END;
$$;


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
    ORDER BY a.created_at ASC;
END;
$$;


CREATE OR REPLACE FUNCTION public.get_attachment_metadata_v1(p_assertion jsonb, p_attachment_id uuid)
 RETURNS TABLE(out_id uuid, out_disclosure_id uuid, out_file_name character varying, out_file_size_bytes bigint, out_mime_type character varying, out_sha256_hash character varying, out_scan_status character varying, out_uploaded_by_id uuid, out_created_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'auth_internal', 'public', 'pg_temp'
AS $$
DECLARE
    v_actor_id UUID;
    v_roles TEXT[];
    v_att RECORD;
    v_is_evidence BOOLEAN;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_VIEW_DISCLOSURE');

    SELECT roles INTO v_roles
    FROM public.portal_users
    WHERE id = v_actor_id;

    SELECT * INTO v_att
    FROM public.attachments
    WHERE id = p_attachment_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Attachment "%" does not exist', p_attachment_id;
    END IF;

    -- Parent disclosure authorization check (Requirement 3 & 4)
    -- Actor must have legitimate read access to the parent disclosure
    IF 'Administrator' = ANY(v_roles) THEN
        NULL; -- Administrator has global disclosure read access
    ELSIF EXISTS (
        SELECT 1 FROM public.disclosures d
        WHERE d.id = v_att.disclosure_id AND (
            d.primary_inventor_id = v_actor_id
            OR d.assigned_reviewer_id = v_actor_id
            OR EXISTS (
                SELECT 1 FROM public.inventor_consents ic
                WHERE ic.disclosure_id = d.id
                  AND ic.user_id = v_actor_id
                  AND ic.status IN ('PENDING', 'VERIFIED')
            )
            OR auth_internal.is_active_legal_assignee_v1(d.id, v_actor_id)
        )
    ) THEN
        NULL; -- Authorized via parent disclosure relationship
    ELSE
        RAISE EXCEPTION 'FORBIDDEN: Actor not authorized to read attachments for disclosure "%"', v_att.disclosure_id
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    -- Storage path metadata protection: physical storage path is never exposed in client queries
    -- Check if attachment is a consent evidence document
    SELECT EXISTS (
        SELECT 1 FROM public.inventor_consents WHERE signature_evidence_id = p_attachment_id
    ) INTO v_is_evidence;

    IF v_is_evidence THEN
        -- Evidence documents can only be viewed by Administrator or the specific consenting inventor
        IF NOT ('Administrator' = ANY(v_roles)) AND NOT EXISTS (
            SELECT 1 FROM public.inventor_consents
            WHERE signature_evidence_id = p_attachment_id AND user_id = v_actor_id
        ) THEN
            RAISE EXCEPTION 'FORBIDDEN: Consent evidence attachments can only be accessed by Administrator or consenting inventor'
                USING ERRCODE = 'insufficient_privilege';
        END IF;
    END IF;

    RETURN QUERY SELECT
        v_att.id,
        v_att.disclosure_id,
        v_att.file_name,
        v_att.file_size_bytes,
        v_att.mime_type,
        v_att.sha256_hash,
        v_att.scan_status,
        v_att.uploaded_by_id,
        v_att.created_at;
END;
$$;


COMMIT;
