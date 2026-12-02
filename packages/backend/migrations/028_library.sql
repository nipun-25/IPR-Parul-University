-- Migration 028: Phase 10b-2 — Resources and Policy documents library.
--
-- The Administrator publishes real documents. Each entry is one of:
--   FILE  an uploaded PDF or Word file (virus-scanned by the backend before it reaches the database)
--   LINK  an http(s) address
--   TEXT  plain text shown in the portal
-- Nothing is seeded: the IPR Cell supplies the official files and wording. An entry stays hidden from users
-- until it is published, and a FILE entry cannot be published without a file.
--
--   list_library_v1(assertion, include_unpublished)   every role (unpublished: Administrator only)   OP_VIEW_LIBRARY
--   get_library_document_v1(assertion, id)            every role (unpublished: Administrator only)   OP_VIEW_LIBRARY
--   get_library_file_v1(assertion, id)                every role (unpublished: Administrator only)   OP_VIEW_LIBRARY
--   save_library_document_v1 / set_library_file_v1 / delete_library_document_v1   Administrator      OP_MANAGE_LIBRARY

BEGIN;

CREATE TABLE IF NOT EXISTS public.library_documents (
    id UUID PRIMARY KEY DEFAULT public.gen_random_uuid(),
    category VARCHAR(16) NOT NULL CHECK (category IN ('RESOURCE', 'POLICY')),
    title VARCHAR(200) NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    kind VARCHAR(8) NOT NULL CHECK (kind IN ('FILE', 'LINK', 'TEXT')),
    link_url TEXT NULL,
    body_text TEXT NULL,
    file_name VARCHAR(255) NULL,
    file_mime VARCHAR(128) NULL,
    file_data BYTEA NULL,
    version_label VARCHAR(64) NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_published BOOLEAN NOT NULL DEFAULT FALSE,
    created_by_id UUID NOT NULL REFERENCES public.portal_users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT library_link_has_url CHECK (kind <> 'LINK' OR link_url ~ '^https?://[^[:space:]]+$'),
    CONSTRAINT library_text_has_body CHECK (kind <> 'TEXT' OR (body_text IS NOT NULL AND btrim(body_text) <> '')),
    CONSTRAINT library_file_only_for_file CHECK (kind = 'FILE' OR file_data IS NULL),
    CONSTRAINT library_published_file_present CHECK (NOT (is_published AND kind = 'FILE' AND file_data IS NULL))
);
ALTER TABLE public.library_documents OWNER TO ipr_admin;
CREATE INDEX IF NOT EXISTS idx_library_documents_listing ON public.library_documents (category, sort_order, created_at);
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.library_documents TO ipr_definer;

-- ---------------------------------------------------------------------------
-- Listing (never returns file bytes)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.list_library_v1(p_assertion JSONB, p_include_unpublished BOOLEAN)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_is_admin BOOLEAN;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_VIEW_LIBRARY');
    SELECT 'Administrator' = ANY(roles) AND status = 'ACTIVE' INTO v_is_admin FROM public.portal_users WHERE id = v_actor_id;
    IF v_is_admin IS NULL OR NOT EXISTS (SELECT 1 FROM public.portal_users WHERE id = v_actor_id AND status = 'ACTIVE') THEN
        RAISE EXCEPTION 'FORBIDDEN: Not permitted to view the library' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF COALESCE(p_include_unpublished, FALSE) AND NOT v_is_admin THEN
        RAISE EXCEPTION 'FORBIDDEN: Only an Administrator can see unpublished documents' USING ERRCODE = 'insufficient_privilege';
    END IF;

    RETURN COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                   'id', d.id, 'category', d.category, 'title', d.title, 'description', d.description, 'kind', d.kind,
                   'linkUrl', d.link_url, 'fileName', d.file_name, 'fileMime', d.file_mime,
                   'versionLabel', d.version_label, 'sortOrder', d.sort_order, 'isPublished', d.is_published,
                   'updatedAt', d.updated_at) ORDER BY d.category, d.sort_order, d.created_at)
        FROM public.library_documents d
        WHERE d.is_published OR COALESCE(p_include_unpublished, FALSE)), '[]'::jsonb);
END;
$$;
ALTER FUNCTION public.list_library_v1(JSONB, BOOLEAN) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.list_library_v1(JSONB, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_library_v1(JSONB, BOOLEAN) TO ipr_app;

-- ---------------------------------------------------------------------------
-- One document with its text (TEXT entries)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_library_document_v1(p_assertion JSONB, p_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_is_admin BOOLEAN;
    v_d RECORD;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_VIEW_LIBRARY');
    SELECT 'Administrator' = ANY(roles) INTO v_is_admin FROM public.portal_users WHERE id = v_actor_id AND status = 'ACTIVE';
    IF v_is_admin IS NULL THEN
        RAISE EXCEPTION 'FORBIDDEN: Not permitted to view the library' USING ERRCODE = 'insufficient_privilege';
    END IF;
    SELECT * INTO v_d FROM public.library_documents WHERE id = p_id AND (is_published OR v_is_admin);
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Document does not exist';
    END IF;
    RETURN jsonb_build_object('id', v_d.id, 'category', v_d.category, 'title', v_d.title, 'description', v_d.description, 'kind', v_d.kind,
                              'linkUrl', v_d.link_url, 'bodyText', v_d.body_text, 'fileName', v_d.file_name, 'fileMime', v_d.file_mime,
                              'versionLabel', v_d.version_label, 'sortOrder', v_d.sort_order, 'isPublished', v_d.is_published, 'updatedAt', v_d.updated_at);
END;
$$;
ALTER FUNCTION public.get_library_document_v1(JSONB, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.get_library_document_v1(JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_library_document_v1(JSONB, UUID) TO ipr_app;

-- ---------------------------------------------------------------------------
-- The uploaded file
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_library_file_v1(p_assertion JSONB, p_id UUID, OUT out_data BYTEA, OUT out_name VARCHAR, OUT out_mime VARCHAR)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_is_admin BOOLEAN;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_VIEW_LIBRARY');
    SELECT 'Administrator' = ANY(roles) INTO v_is_admin FROM public.portal_users WHERE id = v_actor_id AND status = 'ACTIVE';
    IF v_is_admin IS NULL THEN
        RAISE EXCEPTION 'FORBIDDEN: Not permitted to view the library' USING ERRCODE = 'insufficient_privilege';
    END IF;
    SELECT d.file_data, d.file_name, d.file_mime INTO out_data, out_name, out_mime
      FROM public.library_documents d WHERE d.id = p_id AND d.kind = 'FILE' AND d.file_data IS NOT NULL AND (d.is_published OR v_is_admin);
    IF out_data IS NULL THEN
        RAISE EXCEPTION 'NOT_FOUND: File does not exist';
    END IF;
END;
$$;
ALTER FUNCTION public.get_library_file_v1(JSONB, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.get_library_file_v1(JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_library_file_v1(JSONB, UUID) TO ipr_app;

-- ---------------------------------------------------------------------------
-- Administrator: save, attach file, delete
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.save_library_document_v1(
    p_assertion JSONB, p_id UUID, p_category TEXT, p_title TEXT, p_description TEXT, p_kind TEXT,
    p_link_url TEXT, p_body_text TEXT, p_version_label TEXT, p_sort_order INT, p_is_published BOOLEAN)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_id UUID;
    v_old RECORD;
    v_link TEXT := NULLIF(btrim(COALESCE(p_link_url, '')), '');
    v_body TEXT := NULLIF(btrim(COALESCE(p_body_text, '')), '');
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_MANAGE_LIBRARY');
    PERFORM auth_internal.verify_actor_role_context(v_actor_id, 'Administrator');
    IF p_category IS NULL OR p_category NOT IN ('RESOURCE', 'POLICY') THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: The category must be RESOURCE or POLICY';
    END IF;
    IF p_kind IS NULL OR p_kind NOT IN ('FILE', 'LINK', 'TEXT') THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: The type must be FILE, LINK or TEXT';
    END IF;
    IF btrim(COALESCE(p_title, '')) = '' OR char_length(p_title) > 200 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: A title of up to 200 characters is required';
    END IF;
    IF char_length(COALESCE(p_description, '')) > 2000 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: The description must be at most 2000 characters';
    END IF;
    IF char_length(COALESCE(p_version_label, '')) > 64 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: The version must be at most 64 characters';
    END IF;
    IF p_kind = 'LINK' AND (v_link IS NULL OR v_link !~ '^https?://[^[:space:]]+$') THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: A link must be a full http or https address';
    END IF;
    IF p_kind = 'TEXT' AND v_body IS NULL THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: The text of the document is required';
    END IF;
    IF v_body IS NOT NULL AND char_length(v_body) > 100000 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: The text must be at most 100000 characters';
    END IF;

    IF p_id IS NULL THEN
        IF p_kind = 'FILE' AND COALESCE(p_is_published, FALSE) THEN
            RAISE EXCEPTION 'VALIDATION_FAILED: Upload the file before publishing';
        END IF;
        INSERT INTO public.library_documents (category, title, description, kind, link_url, body_text, version_label, sort_order, is_published, created_by_id)
        VALUES (p_category, btrim(p_title), btrim(COALESCE(p_description, '')), p_kind,
                CASE WHEN p_kind = 'LINK' THEN v_link END, CASE WHEN p_kind = 'TEXT' THEN v_body END,
                btrim(COALESCE(p_version_label, '')), COALESCE(p_sort_order, 0), COALESCE(p_is_published, FALSE), v_actor_id)
        RETURNING id INTO v_id;
    ELSE
        SELECT * INTO v_old FROM public.library_documents WHERE id = p_id FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'NOT_FOUND: Document does not exist';
        END IF;
        IF p_kind = 'FILE' AND COALESCE(p_is_published, v_old.is_published) AND (v_old.kind <> 'FILE' OR v_old.file_data IS NULL) THEN
            RAISE EXCEPTION 'VALIDATION_FAILED: Upload the file before publishing';
        END IF;
        UPDATE public.library_documents
           SET category = p_category, title = btrim(p_title), description = btrim(COALESCE(p_description, '')), kind = p_kind,
               link_url = CASE WHEN p_kind = 'LINK' THEN v_link END, body_text = CASE WHEN p_kind = 'TEXT' THEN v_body END,
               file_data = CASE WHEN p_kind = 'FILE' THEN file_data END, file_name = CASE WHEN p_kind = 'FILE' THEN file_name END,
               file_mime = CASE WHEN p_kind = 'FILE' THEN file_mime END,
               version_label = btrim(COALESCE(p_version_label, '')), sort_order = COALESCE(p_sort_order, sort_order),
               is_published = COALESCE(p_is_published, is_published), updated_at = clock_timestamp()
         WHERE id = p_id RETURNING id INTO v_id;
    END IF;

    PERFORM auth_internal.write_audit_v1(v_actor_id, 'LIBRARY_DOCUMENT_SAVED', 'LIBRARY_DOCUMENT', v_id,
        jsonb_build_object('title', btrim(p_title), 'category', p_category, 'kind', p_kind, 'is_published', COALESCE(p_is_published, FALSE), 'created', p_id IS NULL));
    RETURN v_id;
END;
$$;
ALTER FUNCTION public.save_library_document_v1(JSONB, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INT, BOOLEAN) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.save_library_document_v1(JSONB, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INT, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_library_document_v1(JSONB, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INT, BOOLEAN) TO ipr_app;

CREATE OR REPLACE FUNCTION public.set_library_file_v1(p_assertion JSONB, p_id UUID, p_data BYTEA, p_name TEXT, p_mime TEXT)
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
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_MANAGE_LIBRARY');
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
    UPDATE public.library_documents
       SET kind = 'FILE', link_url = NULL, body_text = NULL, file_data = p_data, file_name = v_name, file_mime = p_mime, updated_at = clock_timestamp()
     WHERE id = p_id RETURNING title INTO v_title;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Document does not exist';
    END IF;
    PERFORM auth_internal.write_audit_v1(v_actor_id, 'LIBRARY_FILE_SET', 'LIBRARY_DOCUMENT', p_id,
        jsonb_build_object('title', v_title, 'file_name', v_name, 'bytes', octet_length(p_data)));
END;
$$;
ALTER FUNCTION public.set_library_file_v1(JSONB, UUID, BYTEA, TEXT, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.set_library_file_v1(JSONB, UUID, BYTEA, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_library_file_v1(JSONB, UUID, BYTEA, TEXT, TEXT) TO ipr_app;

CREATE OR REPLACE FUNCTION public.delete_library_document_v1(p_assertion JSONB, p_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_d RECORD;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_MANAGE_LIBRARY');
    PERFORM auth_internal.verify_actor_role_context(v_actor_id, 'Administrator');
    DELETE FROM public.library_documents WHERE id = p_id RETURNING title, category, kind INTO v_d;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Document does not exist';
    END IF;
    PERFORM auth_internal.write_audit_v1(v_actor_id, 'LIBRARY_DOCUMENT_DELETED', 'LIBRARY_DOCUMENT', p_id,
        jsonb_build_object('title', v_d.title, 'category', v_d.category, 'kind', v_d.kind));
END;
$$;
ALTER FUNCTION public.delete_library_document_v1(JSONB, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.delete_library_document_v1(JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_library_document_v1(JSONB, UUID) TO ipr_app;

COMMIT;
