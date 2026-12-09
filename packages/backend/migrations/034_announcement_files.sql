-- Migration 034: an announcement can carry one PDF or Word file (up to 15 MB).
-- Same rules as the Resources & Policies files: only the Administrator attaches a file, the type is checked by the
-- server, and the file is virus scanned before it gets here. Everyone who may see the announcement may open its file.
-- The two support readers are replaced only to add "fileName" to each announcement. Safe to run again.

BEGIN;

ALTER TABLE public.announcements ADD COLUMN IF NOT EXISTS file_data BYTEA NULL;
ALTER TABLE public.announcements ADD COLUMN IF NOT EXISTS file_name VARCHAR(255) NULL;
ALTER TABLE public.announcements ADD COLUMN IF NOT EXISTS file_mime VARCHAR(128) NULL;

CREATE OR REPLACE FUNCTION public.get_support_content_v1(p_assertion JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_user RECORD;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_VIEW_SUPPORT');
    SELECT roles, status INTO v_user FROM public.portal_users WHERE id = v_actor_id;
    IF NOT FOUND OR v_user.status <> 'ACTIVE' THEN
        RAISE EXCEPTION 'FORBIDDEN: Not permitted to view support' USING ERRCODE = 'insufficient_privilege';
    END IF;

    RETURN jsonb_build_object(
        'faq', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'category', f.category, 'question', f.question, 'answer', f.answer) ORDER BY f.sort_order, f.created_at)
                         FROM public.faq_items f WHERE f.is_active), '[]'::jsonb),
        'announcements', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'body', a.body, 'createdAt', a.created_at, 'expiresAt', a.expires_at, 'fileName', a.file_name) ORDER BY a.created_at DESC)
                                   FROM public.announcements a
                                   WHERE a.is_active AND (a.expires_at IS NULL OR a.expires_at > clock_timestamp())
                                     AND (cardinality(a.audience) = 0 OR a.audience && v_user.roles)), '[]'::jsonb),
        'myMessages', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'topic', m.topic, 'message', m.message, 'trackingNumber', m.tracking_number,
                                                                    'status', m.status, 'reply', m.reply, 'repliedAt', m.replied_at, 'createdAt', m.created_at) ORDER BY m.created_at DESC)
                                FROM public.support_messages m WHERE m.user_id = v_actor_id), '[]'::jsonb)
    );
END;
$$;
ALTER FUNCTION public.get_support_content_v1(JSONB) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.get_support_content_v1(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_support_content_v1(JSONB) TO ipr_app;

CREATE OR REPLACE FUNCTION public.get_support_admin_v1(p_assertion JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_MANAGE_SUPPORT');
    PERFORM auth_internal.verify_actor_role_context(v_actor_id, 'Administrator');
    RETURN jsonb_build_object(
        'messages', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'topic', m.topic, 'message', m.message, 'trackingNumber', m.tracking_number,
                                    'status', m.status, 'reply', m.reply, 'repliedAt', m.replied_at, 'createdAt', m.created_at,
                                    'senderName', u.full_name, 'senderEmail', u.email, 'senderRoles', u.roles)
                                    ORDER BY (m.status = 'OPEN') DESC, m.created_at DESC)
                              FROM public.support_messages m JOIN public.portal_users u ON u.id = m.user_id), '[]'::jsonb),
        'announcements', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'body', a.body, 'audience', a.audience,
                                    'expiresAt', a.expires_at, 'isActive', a.is_active, 'createdAt', a.created_at, 'fileName', a.file_name) ORDER BY a.created_at DESC)
                                   FROM public.announcements a), '[]'::jsonb),
        'faq', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'category', f.category, 'question', f.question, 'answer', f.answer,
                                    'sortOrder', f.sort_order, 'isActive', f.is_active) ORDER BY f.sort_order, f.created_at)
                         FROM public.faq_items f), '[]'::jsonb)
    );
END;
$$;
ALTER FUNCTION public.get_support_admin_v1(JSONB) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.get_support_admin_v1(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_support_admin_v1(JSONB) TO ipr_app;

CREATE OR REPLACE FUNCTION public.set_announcement_file_v1(p_assertion JSONB, p_id UUID, p_data BYTEA, p_name TEXT, p_mime TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_title TEXT;
    v_name TEXT := regexp_replace(COALESCE(p_name, ''), '[\\/:*?"<>|[:cntrl:]]', '_', 'g');
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_MANAGE_SUPPORT');
    PERFORM auth_internal.verify_actor_role_context(v_actor_id, 'Administrator');
    IF p_data IS NULL OR octet_length(p_data) = 0 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: Choose a file to upload';
    END IF;
    IF octet_length(p_data) > 15728640 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: The file must be 15 MB or smaller';
    END IF;
    IF p_mime IS NULL OR p_mime NOT IN ('application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: Only PDF and Word (.docx) files are accepted';
    END IF;
    IF btrim(v_name) = '' OR char_length(v_name) > 255 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: The file needs a name of up to 255 characters';
    END IF;
    UPDATE public.announcements
       SET file_data = p_data, file_name = v_name, file_mime = p_mime, updated_at = clock_timestamp()
     WHERE id = p_id RETURNING title INTO v_title;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Announcement does not exist';
    END IF;
    PERFORM auth_internal.write_audit_v1(v_actor_id, 'ANNOUNCEMENT_FILE_SET', 'ANNOUNCEMENT', p_id,
        jsonb_build_object('title', v_title, 'file_name', v_name, 'bytes', octet_length(p_data)));
END;
$$;
ALTER FUNCTION public.set_announcement_file_v1(JSONB, UUID, BYTEA, TEXT, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.set_announcement_file_v1(JSONB, UUID, BYTEA, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_announcement_file_v1(JSONB, UUID, BYTEA, TEXT, TEXT) TO ipr_app;

-- The file of an announcement: the Administrator sees every one; anyone else only a visible, unexpired
-- announcement meant for one of their roles.
CREATE OR REPLACE FUNCTION public.get_announcement_file_v1(p_assertion JSONB, p_id UUID, OUT out_data BYTEA, OUT out_name VARCHAR, OUT out_mime VARCHAR)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_user RECORD;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_VIEW_SUPPORT');
    SELECT roles, status INTO v_user FROM public.portal_users WHERE id = v_actor_id;
    IF NOT FOUND OR v_user.status <> 'ACTIVE' THEN
        RAISE EXCEPTION 'FORBIDDEN: Not permitted to view support' USING ERRCODE = 'insufficient_privilege';
    END IF;
    SELECT a.file_data, a.file_name, a.file_mime INTO out_data, out_name, out_mime
      FROM public.announcements a
     WHERE a.id = p_id AND a.file_data IS NOT NULL
       AND ('Administrator' = ANY(v_user.roles)
            OR (a.is_active AND (a.expires_at IS NULL OR a.expires_at > clock_timestamp())
                AND (cardinality(a.audience) = 0 OR a.audience && v_user.roles)));
    IF out_data IS NULL THEN
        RAISE EXCEPTION 'NOT_FOUND: File does not exist';
    END IF;
END;
$$;
ALTER FUNCTION public.get_announcement_file_v1(JSONB, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.get_announcement_file_v1(JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_announcement_file_v1(JSONB, UUID) TO ipr_app;

COMMIT;
