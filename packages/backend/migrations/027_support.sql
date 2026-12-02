-- Migration 027: Phase 10b — support: contact messages, announcements and the FAQ.
--
--   get_support_content_v1(assertion)       any signed-in role   scope OP_VIEW_SUPPORT
--       active FAQ, the announcements meant for the caller's role (not expired), and the caller's own messages
--   submit_support_message_v1(...)          any signed-in role   scope OP_SEND_SUPPORT_MESSAGE
--       stores the message under the caller's account (name and e-mail come from the account, never typed),
--       tells every active Administrator in-app, queues a confirmation e-mail to the sender, writes the audit log
--   get_support_admin_v1(assertion)         Administrator        scope OP_MANAGE_SUPPORT
--   save_announcement_v1 / save_faq_item_v1 / reply_support_message_v1    Administrator    scope OP_MANAGE_SUPPORT
--
-- The FAQ is seeded once (only while the table is empty) with answers that describe how this portal works.
-- Questions that depend on University policy (fees, timelines, mandatory documents, grace periods, consent
-- timing) are deliberately NOT seeded; the Administrator adds them once the IPR Cell confirms the answers.

BEGIN;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.announcements (
    id UUID PRIMARY KEY DEFAULT public.gen_random_uuid(),
    title VARCHAR(200) NOT NULL,
    body TEXT NOT NULL,
    audience TEXT[] NOT NULL DEFAULT '{}',          -- empty = every signed-in role
    expires_at TIMESTAMPTZ NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_by_id UUID NOT NULL REFERENCES public.portal_users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.announcements OWNER TO ipr_admin;
GRANT SELECT, INSERT, UPDATE ON TABLE public.announcements TO ipr_definer;

CREATE TABLE IF NOT EXISTS public.faq_items (
    id UUID PRIMARY KEY DEFAULT public.gen_random_uuid(),
    category VARCHAR(120) NOT NULL,
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.faq_items OWNER TO ipr_admin;
GRANT SELECT, INSERT, UPDATE ON TABLE public.faq_items TO ipr_definer;

CREATE TABLE IF NOT EXISTS public.support_messages (
    id UUID PRIMARY KEY DEFAULT public.gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.portal_users(id) ON DELETE RESTRICT,
    topic VARCHAR(64) NOT NULL,
    message TEXT NOT NULL,
    tracking_number VARCHAR(64) NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ANSWERED')),
    reply TEXT NULL,
    replied_by_id UUID NULL REFERENCES public.portal_users(id) ON DELETE RESTRICT,
    replied_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.support_messages OWNER TO ipr_admin;
CREATE INDEX IF NOT EXISTS idx_support_messages_user ON public.support_messages (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_messages_status ON public.support_messages (status, created_at DESC);
GRANT SELECT, INSERT, UPDATE ON TABLE public.support_messages TO ipr_definer;

-- ---------------------------------------------------------------------------
-- Seed FAQ (only while empty)
-- ---------------------------------------------------------------------------
INSERT INTO public.faq_items (category, question, answer, sort_order)
SELECT v.category, v.question, v.answer, v.sort_order
FROM (VALUES
  ('Getting started', 'What is the Parul University IPR Portal?',
   'It is the online portal where Parul University students and faculty submit invention disclosures and track their intellectual property cases. The IPR Cell, including Legal officers and Administrators, reviews and guides each case from submission to patent grant.', 10),
  ('Getting started', 'Who can use this portal?',
   'Students and faculty of Parul University register themselves and submit disclosures. Legal officer and Administrator accounts are created by an Administrator, and those users handle cases on behalf of the IPR Cell.', 20),
  ('Submitting a disclosure', 'What is an invention disclosure?',
   'An invention disclosure is a confidential written description of your idea, product or process. It explains the problem your invention solves, how it works and what makes it new, so the IPR Cell can evaluate it for patent protection.', 30),
  ('Submitting a disclosure', 'Can I save my disclosure as a draft before submitting?',
   'Yes. You can save the form as a draft at any time, come back to update your details and upload your files, and submit only when everything is ready.', 40),
  ('Inventors and co-inventors', 'Can I add co-inventors to my disclosure?',
   'Yes. You can add internal co-inventors (other Parul University students or faculty) and external co-inventors from other institutions or industry. Every inventor needs a name, a valid e-mail address and an address on the form.', 50),
  ('Tracking my case', 'Why is a tracking number issued when I submit a disclosure?',
   'When you submit, the system gives your disclosure a unique tracking number. Quote it in any message to the IPR Cell so your case can be found quickly.', 60),
  ('Tracking my case', 'Who can see my disclosure?',
   'Your disclosure is confidential. It can be seen by you, by co-inventors who are registered on the portal and listed on it, by Administrators, and by the Legal officer assigned to your case. The patent stage of your case is tracked from the person who submitted it.', 70),
  ('Patent stages explained', 'What happens during Cell Review, Drafting and Filing?',
   'Cell Review: the IPR Cell checks your disclosure. It can accept it, ask you to revise and resubmit it with remarks, or reject it. Drafting: the patent specification and the required forms are prepared. Filing: the application is filed with the patent office and its application number is recorded in the portal.', 80),
  ('Patent stages explained', 'What happens during Publication, FER, Hearing and Grant?',
   'Publication: the application is published by the patent office. FER (First Examination Report): the patent office raises objections and the Legal team prepares a response. Hearing: if objections remain, a hearing is held; its date is recorded in the portal and you see a countdown. Grant: once all requirements are met, the patent is granted.', 90),
  ('Documents and files', 'Why was my uploaded file flagged or not accepted?',
   'Every uploaded file is scanned automatically before it is accepted. If a file is flagged, or is not an allowed type or size, remove it and upload a clean copy before you submit.', 100),
  ('Account and password', 'How do I create an account?',
   'Choose Register on the home page, pick whether you are a Student or Faculty, fill in your details and verify your e-mail address using the link that is sent to you.', 110),
  ('Account and password', 'How do I change or reset my password?',
   'When you are signed in, open My Profile and choose Change password. If you have forgotten it, use Forgot password on the sign-in page to receive a reset link by e-mail.', 120)
) AS v(category, question, answer, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM public.faq_items);

-- ---------------------------------------------------------------------------
-- Reading: FAQ, announcements for my role, my own messages
-- ---------------------------------------------------------------------------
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
        'announcements', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'body', a.body, 'createdAt', a.created_at, 'expiresAt', a.expires_at) ORDER BY a.created_at DESC)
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

-- ---------------------------------------------------------------------------
-- Sending a message
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_support_message_v1(p_assertion JSONB, p_topic TEXT, p_message TEXT, p_tracking_number TEXT)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_user RECORD;
    v_id UUID;
    v_admin UUID;
    v_message TEXT := btrim(COALESCE(p_message, ''));
    v_tracking TEXT := NULLIF(btrim(COALESCE(p_tracking_number, '')), '');
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_SEND_SUPPORT_MESSAGE');
    SELECT id, email, full_name, status INTO v_user FROM public.portal_users WHERE id = v_actor_id;
    IF NOT FOUND OR v_user.status <> 'ACTIVE' THEN
        RAISE EXCEPTION 'FORBIDDEN: Not permitted to send a support message' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF p_topic IS NULL OR p_topic NOT IN ('Disclosure Submission Help', 'Tracking & Status Update', 'Co-Inventor & Consent Issue',
                                          'Document Upload / Technical Issue', 'Patent Stages & Legal Query', 'Account & Password Support') THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: Choose one of the listed topics';
    END IF;
    IF char_length(v_message) < 10 OR char_length(v_message) > 4000 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: The message must be between 10 and 4000 characters';
    END IF;
    IF v_tracking IS NOT NULL AND char_length(v_tracking) > 64 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: The tracking number is too long';
    END IF;
    -- A person may not flood the Administrators: at most 10 messages per hour.
    IF (SELECT count(*) FROM public.support_messages WHERE user_id = v_actor_id AND created_at > clock_timestamp() - interval '1 hour') >= 10 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: You have sent several messages in the last hour. Please wait before sending another';
    END IF;

    INSERT INTO public.support_messages (user_id, topic, message, tracking_number)
    VALUES (v_actor_id, p_topic, v_message, v_tracking)
    RETURNING id INTO v_id;

    FOR v_admin IN SELECT id FROM public.portal_users WHERE 'Administrator' = ANY(roles) AND status = 'ACTIVE' AND id <> v_actor_id LOOP
        PERFORM auth_internal.notify_user_v1(v_admin, 'SUPPORT_MESSAGE', 'New support message: ' || p_topic,
                                             v_user.full_name || ' wrote to the IPR Cell.', '/admin/support', NULL);
    END LOOP;

    PERFORM auth_internal.queue_email_v1(v_user.email, 'SUPPORT_MESSAGE_RECEIVED',
                                         jsonb_build_object('name', v_user.full_name, 'topic', p_topic, 'trackingNumber', v_tracking));

    PERFORM auth_internal.write_audit_v1(v_actor_id, 'SUPPORT_MESSAGE_SENT', 'SUPPORT_MESSAGE', v_id,
                                         jsonb_build_object('topic', p_topic, 'tracking_number', v_tracking));
    RETURN v_id;
END;
$$;
ALTER FUNCTION public.submit_support_message_v1(JSONB, TEXT, TEXT, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.submit_support_message_v1(JSONB, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_support_message_v1(JSONB, TEXT, TEXT, TEXT) TO ipr_app;

-- ---------------------------------------------------------------------------
-- Administrator: everything, and the three kinds of change
-- ---------------------------------------------------------------------------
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
                                    'expiresAt', a.expires_at, 'isActive', a.is_active, 'createdAt', a.created_at) ORDER BY a.created_at DESC)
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

CREATE OR REPLACE FUNCTION public.save_announcement_v1(p_assertion JSONB, p_id UUID, p_title TEXT, p_body TEXT, p_audience TEXT[], p_expires_at TIMESTAMPTZ, p_is_active BOOLEAN)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_id UUID;
    v_audience TEXT[] := COALESCE(p_audience, '{}');
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_MANAGE_SUPPORT');
    PERFORM auth_internal.verify_actor_role_context(v_actor_id, 'Administrator');
    IF btrim(COALESCE(p_title, '')) = '' OR char_length(p_title) > 200 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: A title of up to 200 characters is required';
    END IF;
    IF btrim(COALESCE(p_body, '')) = '' OR char_length(p_body) > 5000 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: A message of up to 5000 characters is required';
    END IF;
    IF NOT (v_audience <@ ARRAY['Student', 'Faculty', 'Legal', 'Administrator']) THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: The audience may only list Student, Faculty, Legal or Administrator';
    END IF;

    IF p_id IS NULL THEN
        INSERT INTO public.announcements (title, body, audience, expires_at, is_active, created_by_id)
        VALUES (btrim(p_title), btrim(p_body), v_audience, p_expires_at, COALESCE(p_is_active, TRUE), v_actor_id)
        RETURNING id INTO v_id;
    ELSE
        UPDATE public.announcements
           SET title = btrim(p_title), body = btrim(p_body), audience = v_audience, expires_at = p_expires_at,
               is_active = COALESCE(p_is_active, is_active), updated_at = clock_timestamp()
         WHERE id = p_id RETURNING id INTO v_id;
        IF v_id IS NULL THEN
            RAISE EXCEPTION 'NOT_FOUND: Announcement does not exist';
        END IF;
    END IF;

    PERFORM auth_internal.write_audit_v1(v_actor_id, 'ANNOUNCEMENT_SAVED', 'ANNOUNCEMENT', v_id,
        jsonb_build_object('title', btrim(p_title), 'audience', v_audience, 'is_active', COALESCE(p_is_active, TRUE), 'created', p_id IS NULL));
    RETURN v_id;
END;
$$;
ALTER FUNCTION public.save_announcement_v1(JSONB, UUID, TEXT, TEXT, TEXT[], TIMESTAMPTZ, BOOLEAN) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.save_announcement_v1(JSONB, UUID, TEXT, TEXT, TEXT[], TIMESTAMPTZ, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_announcement_v1(JSONB, UUID, TEXT, TEXT, TEXT[], TIMESTAMPTZ, BOOLEAN) TO ipr_app;

CREATE OR REPLACE FUNCTION public.save_faq_item_v1(p_assertion JSONB, p_id UUID, p_category TEXT, p_question TEXT, p_answer TEXT, p_sort_order INT, p_is_active BOOLEAN)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_id UUID;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_MANAGE_SUPPORT');
    PERFORM auth_internal.verify_actor_role_context(v_actor_id, 'Administrator');
    IF btrim(COALESCE(p_category, '')) = '' OR char_length(p_category) > 120 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: A category of up to 120 characters is required';
    END IF;
    IF btrim(COALESCE(p_question, '')) = '' OR char_length(p_question) > 500 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: A question of up to 500 characters is required';
    END IF;
    IF btrim(COALESCE(p_answer, '')) = '' OR char_length(p_answer) > 5000 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: An answer of up to 5000 characters is required';
    END IF;

    IF p_id IS NULL THEN
        INSERT INTO public.faq_items (category, question, answer, sort_order, is_active)
        VALUES (btrim(p_category), btrim(p_question), btrim(p_answer), COALESCE(p_sort_order, 0), COALESCE(p_is_active, TRUE))
        RETURNING id INTO v_id;
    ELSE
        UPDATE public.faq_items
           SET category = btrim(p_category), question = btrim(p_question), answer = btrim(p_answer),
               sort_order = COALESCE(p_sort_order, sort_order), is_active = COALESCE(p_is_active, is_active), updated_at = clock_timestamp()
         WHERE id = p_id RETURNING id INTO v_id;
        IF v_id IS NULL THEN
            RAISE EXCEPTION 'NOT_FOUND: FAQ entry does not exist';
        END IF;
    END IF;

    PERFORM auth_internal.write_audit_v1(v_actor_id, 'FAQ_SAVED', 'FAQ_ITEM', v_id,
        jsonb_build_object('question', left(btrim(p_question), 200), 'is_active', COALESCE(p_is_active, TRUE), 'created', p_id IS NULL));
    RETURN v_id;
END;
$$;
ALTER FUNCTION public.save_faq_item_v1(JSONB, UUID, TEXT, TEXT, TEXT, INT, BOOLEAN) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.save_faq_item_v1(JSONB, UUID, TEXT, TEXT, TEXT, INT, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_faq_item_v1(JSONB, UUID, TEXT, TEXT, TEXT, INT, BOOLEAN) TO ipr_app;

CREATE OR REPLACE FUNCTION public.reply_support_message_v1(p_assertion JSONB, p_id UUID, p_reply TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_m RECORD;
    v_slug TEXT;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_MANAGE_SUPPORT');
    PERFORM auth_internal.verify_actor_role_context(v_actor_id, 'Administrator');
    IF btrim(COALESCE(p_reply, '')) = '' OR char_length(p_reply) > 4000 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: A reply of up to 4000 characters is required';
    END IF;

    UPDATE public.support_messages
       SET status = 'ANSWERED', reply = btrim(p_reply), replied_by_id = v_actor_id, replied_at = clock_timestamp()
     WHERE id = p_id
    RETURNING * INTO v_m;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Message does not exist';
    END IF;

    SELECT CASE WHEN 'Faculty' = ANY(roles) THEN 'faculty' WHEN 'Legal' = ANY(roles) THEN 'legal'
                WHEN 'Administrator' = ANY(roles) THEN 'admin' ELSE 'student' END
      INTO v_slug FROM public.portal_users WHERE id = v_m.user_id;
    IF v_m.user_id <> v_actor_id THEN
        PERFORM auth_internal.notify_user_v1(v_m.user_id, 'SUPPORT_REPLY', 'The IPR Cell replied to your message',
                                             'Re: ' || v_m.topic, '/' || v_slug || '/support', NULL);
    END IF;
    PERFORM auth_internal.write_audit_v1(v_actor_id, 'SUPPORT_MESSAGE_REPLIED', 'SUPPORT_MESSAGE', p_id,
                                         jsonb_build_object('topic', v_m.topic, 'to_user', v_m.user_id));
END;
$$;
ALTER FUNCTION public.reply_support_message_v1(JSONB, UUID, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.reply_support_message_v1(JSONB, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reply_support_message_v1(JSONB, UUID, TEXT) TO ipr_app;

COMMIT;
