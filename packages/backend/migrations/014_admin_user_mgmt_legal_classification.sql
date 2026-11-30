-- ==============================================================================
-- Migration: 014_admin_user_mgmt_legal_classification.sql
-- Description: Administrator user management, Legal classification (INTERNAL/EXTERNAL),
--              temporary password provisioning, and mandatory first-login password change.
-- Database: PostgreSQL 14+
-- ==============================================================================

BEGIN;

-- Temporary schema CREATE privilege so ipr_definer ownership transfer succeeds cleanly
GRANT CREATE ON SCHEMA auth_internal TO ipr_definer;

-- Required table privileges for ipr_definer gateways
GRANT SELECT, INSERT, UPDATE ON public.portal_users TO ipr_definer;
GRANT SELECT, INSERT, UPDATE ON auth_internal.user_credentials TO ipr_definer;
GRANT SELECT, INSERT, UPDATE ON auth_internal.user_sessions TO ipr_definer;
GRANT INSERT ON public.outbox_messages TO ipr_definer;

-- ------------------------------------------------------------------------------
-- 1. Schema Changes: portal_users.legal_classification & user_credentials flags
-- ------------------------------------------------------------------------------
ALTER TABLE public.portal_users
    ADD COLUMN IF NOT EXISTS legal_classification VARCHAR(20) NULL;

-- Preserve any existing Legal accounts by defaulting NULL classification to INTERNAL
UPDATE public.portal_users
SET legal_classification = 'INTERNAL'
WHERE 'Legal' = ANY(roles)
  AND legal_classification IS NULL;

ALTER TABLE public.portal_users
    DROP CONSTRAINT IF EXISTS chk_portal_users_legal_classification;

ALTER TABLE public.portal_users
    ADD CONSTRAINT chk_portal_users_legal_classification
    CHECK (
        (
            'Legal' = ANY(roles)
            AND legal_classification IS NOT NULL
            AND legal_classification IN ('INTERNAL', 'EXTERNAL')
        )
        OR (
            NOT ('Legal' = ANY(roles))
            AND legal_classification IS NULL
        )
    );

ALTER TABLE auth_internal.user_credentials
    ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS temp_password_issued_at TIMESTAMPTZ NULL;

-- ------------------------------------------------------------------------------
-- 2. Update Login & Session Gateways to Expose Classification & Password Flag
-- ------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS auth_internal.get_login_credentials_v1(VARCHAR);

CREATE OR REPLACE FUNCTION auth_internal.get_login_credentials_v1(
    p_email VARCHAR(255)
)
RETURNS TABLE (
    user_id UUID,
    email VARCHAR(255),
    full_name VARCHAR(255),
    roles TEXT[],
    legal_classification VARCHAR(20),
    account_status VARCHAR(50),
    password_hash TEXT,
    failed_login_attempts INTEGER,
    locked_until TIMESTAMPTZ,
    must_change_password BOOLEAN
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
    SELECT
        u.id,
        u.email,
        u.full_name,
        u.roles,
        u.legal_classification,
        u.status,
        c.password_hash,
        c.failed_login_attempts,
        c.locked_until,
        c.must_change_password
    FROM public.portal_users u
    JOIN auth_internal.user_credentials c
        ON c.user_id = u.id
    WHERE lower(u.email) = lower(btrim(p_email))
    LIMIT 1;
$$;

ALTER FUNCTION auth_internal.get_login_credentials_v1(VARCHAR) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.get_login_credentials_v1(VARCHAR) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_internal.get_login_credentials_v1(VARCHAR) TO ipr_app;

DROP FUNCTION IF EXISTS auth_internal.validate_user_session_v1(VARCHAR);

CREATE OR REPLACE FUNCTION auth_internal.validate_user_session_v1(
    p_session_token_hash VARCHAR(64)
)
RETURNS TABLE (
    session_id UUID,
    user_id UUID,
    email VARCHAR(255),
    full_name VARCHAR(255),
    roles TEXT[],
    legal_classification VARCHAR(20),
    must_change_password BOOLEAN,
    expires_at TIMESTAMPTZ
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
    UPDATE auth_internal.user_sessions s
    SET last_seen_at = clock_timestamp()
    FROM public.portal_users u
    JOIN auth_internal.user_credentials c ON c.user_id = u.id
    WHERE s.user_id = u.id
      AND s.session_token_hash = p_session_token_hash
      AND s.revoked_at IS NULL
      AND s.expires_at > clock_timestamp()
      AND u.status = 'ACTIVE'
    RETURNING
        s.id,
        u.id,
        u.email,
        u.full_name,
        u.roles,
        u.legal_classification,
        c.must_change_password,
        s.expires_at;
$$;

ALTER FUNCTION auth_internal.validate_user_session_v1(VARCHAR) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.validate_user_session_v1(VARCHAR) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_internal.validate_user_session_v1(VARCHAR) TO ipr_app;

-- ------------------------------------------------------------------------------
-- 3. Enforce must_change_password inside BFF Request Assertion Verification
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION auth_internal.verify_and_consume_request_assertion_v1(
    p_assertion JSONB,
    p_expected_scope TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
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

    RETURN v_actor_id;
END;
$$;

ALTER FUNCTION auth_internal.verify_and_consume_request_assertion_v1(JSONB, TEXT) OWNER TO ipr_definer;

-- ------------------------------------------------------------------------------
-- 4. Administrator User Management Gateways
-- ------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS auth_internal.list_portal_users_v1(JSONB, TEXT, VARCHAR, VARCHAR, INTEGER, INTEGER);
DROP FUNCTION IF EXISTS auth_internal.list_portal_users_v1(JSONB, TEXT, VARCHAR, VARCHAR, INTEGER, INTEGER, VARCHAR);

CREATE OR REPLACE FUNCTION auth_internal.list_portal_users_v1(
    p_assertion JSONB,
    p_search TEXT DEFAULT NULL,
    p_role VARCHAR(50) DEFAULT NULL,
    p_status VARCHAR(50) DEFAULT NULL,
    p_limit INTEGER DEFAULT 50,
    p_offset INTEGER DEFAULT 0,
    p_legal_classification VARCHAR(20) DEFAULT NULL
)
RETURNS TABLE (
    out_id UUID,
    out_email VARCHAR(255),
    out_full_name VARCHAR(255),
    out_roles TEXT[],
    out_legal_classification VARCHAR(20),
    out_status VARCHAR(50),
    out_must_change_password BOOLEAN,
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
    v_search TEXT;
    v_limit INTEGER;
    v_offset INTEGER;
    v_classification VARCHAR(20);
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_ADMIN_MANAGE_USERS');
    PERFORM auth_internal.verify_actor_role_context(v_actor_id, 'Administrator');

    v_search := NULLIF(btrim(p_search), '');
    v_limit := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);
    v_offset := GREATEST(COALESCE(p_offset, 0), 0);
    v_classification := NULLIF(upper(btrim(COALESCE(p_legal_classification, ''))), '');

    IF v_classification IS NOT NULL AND v_classification NOT IN ('INTERNAL', 'EXTERNAL') THEN
        RAISE EXCEPTION 'INVALID_LEGAL_CLASSIFICATION: Classification filter must be INTERNAL or EXTERNAL';
    END IF;

    RETURN QUERY
    SELECT
        u.id,
        u.email,
        u.full_name,
        u.roles,
        u.legal_classification,
        u.status,
        COALESCE(c.must_change_password, FALSE),
        u.created_at,
        u.updated_at,
        COUNT(*) OVER() AS total_count
    FROM public.portal_users u
    LEFT JOIN auth_internal.user_credentials c ON c.user_id = u.id
    WHERE (v_search IS NULL OR u.email ILIKE '%' || v_search || '%' OR u.full_name ILIKE '%' || v_search || '%')
      AND (p_role IS NULL OR btrim(p_role) = '' OR p_role = ANY(u.roles))
      AND (p_status IS NULL OR btrim(p_status) = '' OR u.status = p_status)
      AND (v_classification IS NULL OR u.legal_classification = v_classification)
    ORDER BY u.created_at DESC
    LIMIT v_limit
    OFFSET v_offset;
END;
$$;

ALTER FUNCTION auth_internal.list_portal_users_v1(JSONB, TEXT, VARCHAR, VARCHAR, INTEGER, INTEGER, VARCHAR) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.list_portal_users_v1(JSONB, TEXT, VARCHAR, VARCHAR, INTEGER, INTEGER, VARCHAR) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_internal.list_portal_users_v1(JSONB, TEXT, VARCHAR, VARCHAR, INTEGER, INTEGER, VARCHAR) TO ipr_app;

CREATE OR REPLACE FUNCTION auth_internal.admin_provision_user_v1(
    p_assertion JSONB,
    p_email VARCHAR(255),
    p_full_name VARCHAR(255),
    p_password_hash TEXT,
    p_roles TEXT[],
    p_legal_classification VARCHAR(20) DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_user_id UUID;
    v_email VARCHAR(255);
    v_full_name VARCHAR(255);
    v_roles TEXT[];
    v_classification VARCHAR(20);
    v_is_legal BOOLEAN;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_ADMIN_MANAGE_USERS');
    PERFORM auth_internal.verify_actor_role_context(v_actor_id, 'Administrator');

    v_email := lower(btrim(COALESCE(p_email, '')));
    v_full_name := btrim(COALESCE(p_full_name, ''));
    v_classification := NULLIF(upper(btrim(COALESCE(p_legal_classification, ''))), '');

    IF v_email = '' OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
        RAISE EXCEPTION 'INVALID_EMAIL: A valid email address is required';
    END IF;

    IF v_full_name = '' THEN
        RAISE EXCEPTION 'INVALID_FULL_NAME: Full name is required';
    END IF;

    IF p_password_hash IS NULL OR p_password_hash NOT LIKE '$argon2id$%' THEN
        RAISE EXCEPTION 'INVALID_PASSWORD_HASH: Password must be hashed with Argon2id';
    END IF;

    SELECT ARRAY(SELECT DISTINCT r FROM unnest(COALESCE(p_roles, ARRAY[]::TEXT[])) AS r ORDER BY r)
    INTO v_roles;

    IF array_length(v_roles, 1) IS NULL OR array_length(v_roles, 1) = 0 THEN
        RAISE EXCEPTION 'INVALID_ROLES: At least one institutional role is required';
    END IF;

    IF NOT (v_roles <@ ARRAY['Student', 'Faculty', 'Legal', 'Administrator']::TEXT[]) THEN
        RAISE EXCEPTION 'INVALID_ROLES: Unsupported role in provisioning request';
    END IF;

    v_is_legal := 'Legal' = ANY(v_roles);

    IF v_is_legal THEN
        IF v_classification IS NULL OR v_classification NOT IN ('INTERNAL', 'EXTERNAL') THEN
            RAISE EXCEPTION 'INVALID_LEGAL_CLASSIFICATION: Legal accounts require INTERNAL or EXTERNAL classification';
        END IF;
    ELSE
        IF v_classification IS NOT NULL THEN
            RAISE EXCEPTION 'INVALID_LEGAL_CLASSIFICATION: Non-Legal accounts must not have a legal classification';
        END IF;
    END IF;

    -- Institutional email enforcement for non-external accounts
    IF NOT (v_is_legal AND v_classification = 'EXTERNAL') THEN
        IF v_email !~ '^[^@]+@paruluniversity[.]ac[.]in$' THEN
            RAISE EXCEPTION 'INVALID_INSTITUTIONAL_EMAIL: Internal accounts require @paruluniversity.ac.in email';
        END IF;
    END IF;

    IF EXISTS (SELECT 1 FROM public.portal_users WHERE lower(email) = v_email)
       OR EXISTS (SELECT 1 FROM auth_internal.pending_registrations WHERE lower(email) = v_email) THEN
        RAISE EXCEPTION 'EMAIL_ALREADY_EXISTS: An account with this email already exists';
    END IF;

    INSERT INTO public.portal_users (
        email,
        full_name,
        roles,
        legal_classification,
        status
    )
    VALUES (
        v_email,
        v_full_name,
        v_roles,
        v_classification,
        'ACTIVE'
    )
    RETURNING id INTO v_user_id;

    INSERT INTO auth_internal.user_credentials (
        user_id,
        password_hash,
        must_change_password,
        temp_password_issued_at
    )
    VALUES (
        v_user_id,
        p_password_hash,
        TRUE,
        clock_timestamp()
    );

    INSERT INTO public.outbox_messages (
        event_type,
        aggregate_type,
        aggregate_id,
        payload,
        created_at
    )
    VALUES (
        'ADMIN_USER_PROVISIONED',
        'PORTAL_USER',
        v_user_id,
        jsonb_build_object(
            'user_id', v_user_id,
            'email', v_email,
            'roles', v_roles,
            'legal_classification', v_classification,
            'provisioned_by', v_actor_id,
            'must_change_password', TRUE,
            'provisioned_at', clock_timestamp()
        ),
        clock_timestamp()
    );

    RETURN v_user_id;
END;
$$;

ALTER FUNCTION auth_internal.admin_provision_user_v1(JSONB, VARCHAR, VARCHAR, TEXT, TEXT[], VARCHAR) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.admin_provision_user_v1(JSONB, VARCHAR, VARCHAR, TEXT, TEXT[], VARCHAR) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_internal.admin_provision_user_v1(JSONB, VARCHAR, VARCHAR, TEXT, TEXT[], VARCHAR) TO ipr_app;

CREATE OR REPLACE FUNCTION auth_internal.admin_update_user_v1(
    p_assertion JSONB,
    p_target_user_id UUID,
    p_roles TEXT[] DEFAULT NULL,
    p_legal_classification VARCHAR(20) DEFAULT NULL,
    p_status VARCHAR(50) DEFAULT NULL
)
RETURNS TABLE (
    out_id UUID,
    out_email VARCHAR(255),
    out_full_name VARCHAR(255),
    out_roles TEXT[],
    out_legal_classification VARCHAR(20),
    out_status VARCHAR(50),
    out_updated_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_target RECORD;
    v_new_roles TEXT[];
    v_new_classification VARCHAR(20);
    v_new_status VARCHAR(50);
    v_updated RECORD;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_ADMIN_MANAGE_USERS');
    PERFORM auth_internal.verify_actor_role_context(v_actor_id, 'Administrator');

    SELECT * INTO v_target
    FROM public.portal_users
    WHERE id = p_target_user_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Target user "%" does not exist', p_target_user_id;
    END IF;

    IF p_roles IS NOT NULL THEN
        SELECT ARRAY(SELECT DISTINCT r FROM unnest(p_roles) AS r ORDER BY r)
        INTO v_new_roles;

        IF array_length(v_new_roles, 1) IS NULL OR array_length(v_new_roles, 1) = 0 THEN
            RAISE EXCEPTION 'INVALID_ROLES: User must retain at least one institutional role';
        END IF;

        IF NOT (v_new_roles <@ ARRAY['Student', 'Faculty', 'Legal', 'Administrator']::TEXT[]) THEN
            RAISE EXCEPTION 'INVALID_ROLES: Unsupported role in update request';
        END IF;
    ELSE
        v_new_roles := v_target.roles;
    END IF;

    IF 'Legal' = ANY(v_new_roles) THEN
        v_new_classification := COALESCE(
            NULLIF(upper(btrim(COALESCE(p_legal_classification, ''))), ''),
            v_target.legal_classification
        );
        IF v_new_classification IS NULL OR v_new_classification NOT IN ('INTERNAL', 'EXTERNAL') THEN
            RAISE EXCEPTION 'INVALID_LEGAL_CLASSIFICATION: Legal accounts require INTERNAL or EXTERNAL classification';
        END IF;
    ELSE
        IF p_legal_classification IS NOT NULL AND btrim(p_legal_classification) != '' THEN
            RAISE EXCEPTION 'INVALID_LEGAL_CLASSIFICATION: Non-Legal accounts must not have a legal classification';
        END IF;
        v_new_classification := NULL;
    END IF;

    IF p_status IS NOT NULL AND btrim(p_status) != '' THEN
        v_new_status := upper(btrim(p_status));
        IF v_new_status NOT IN ('ACTIVE', 'SUSPENDED', 'DEACTIVATED') THEN
            RAISE EXCEPTION 'INVALID_STATUS: Status must be ACTIVE, SUSPENDED, or DEACTIVATED';
        END IF;
    ELSE
        v_new_status := v_target.status;
    END IF;

    -- Prevent Administrator self-lockout / self-demotion
    IF p_target_user_id = v_actor_id THEN
        IF NOT ('Administrator' = ANY(v_new_roles)) THEN
            RAISE EXCEPTION 'FORBIDDEN_SELF_DEMOTION: Administrator cannot remove their own Administrator role'
                USING ERRCODE = 'insufficient_privilege';
        END IF;
        IF v_new_status != 'ACTIVE' THEN
            RAISE EXCEPTION 'FORBIDDEN_SELF_DEACTIVATION: Administrator cannot deactivate or suspend their own account'
                USING ERRCODE = 'insufficient_privilege';
        END IF;
    END IF;

    UPDATE public.portal_users
    SET roles = v_new_roles,
        legal_classification = v_new_classification,
        status = v_new_status,
        updated_at = clock_timestamp()
    WHERE id = p_target_user_id
    RETURNING id, email, full_name, roles, legal_classification, status, updated_at
    INTO v_updated;

    -- Immediately revoke active sessions if account deactivated/suspended or privileged roles revoked
    IF v_new_status != 'ACTIVE'
       OR (v_target.roles IS DISTINCT FROM v_new_roles)
       OR (v_target.legal_classification IS DISTINCT FROM v_new_classification) THEN
        UPDATE auth_internal.user_sessions
        SET revoked_at = clock_timestamp()
        WHERE user_id = p_target_user_id
          AND revoked_at IS NULL;
    END IF;

    INSERT INTO public.outbox_messages (
        event_type,
        aggregate_type,
        aggregate_id,
        payload,
        created_at
    )
    VALUES (
        'ADMIN_USER_UPDATED',
        'PORTAL_USER',
        p_target_user_id,
        jsonb_build_object(
            'user_id', p_target_user_id,
            'previous_roles', v_target.roles,
            'new_roles', v_new_roles,
            'previous_legal_classification', v_target.legal_classification,
            'new_legal_classification', v_new_classification,
            'previous_status', v_target.status,
            'new_status', v_new_status,
            'updated_by', v_actor_id,
            'updated_at', clock_timestamp()
        ),
        clock_timestamp()
    );

    RETURN QUERY SELECT
        v_updated.id,
        v_updated.email,
        v_updated.full_name,
        v_updated.roles,
        v_updated.legal_classification,
        v_updated.status,
        v_updated.updated_at;
END;
$$;

ALTER FUNCTION auth_internal.admin_update_user_v1(JSONB, UUID, TEXT[], VARCHAR, VARCHAR) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.admin_update_user_v1(JSONB, UUID, TEXT[], VARCHAR, VARCHAR) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_internal.admin_update_user_v1(JSONB, UUID, TEXT[], VARCHAR, VARCHAR) TO ipr_app;

-- ------------------------------------------------------------------------------
-- 5. Mandatory First-Login / Authenticated Password Change Gateway
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION auth_internal.change_password_v1(
    p_user_id UUID,
    p_new_password_hash TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
BEGIN
    IF p_new_password_hash IS NULL OR p_new_password_hash NOT LIKE '$argon2id$%' THEN
        RAISE EXCEPTION 'INVALID_PASSWORD_HASH: New password must be hashed with Argon2id';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.portal_users
        WHERE id = p_user_id
          AND status = 'ACTIVE'
    ) THEN
        RAISE EXCEPTION 'USER_NOT_ACTIVE';
    END IF;

    UPDATE auth_internal.user_credentials
    SET password_hash = p_new_password_hash,
        must_change_password = FALSE,
        password_changed_at = clock_timestamp(),
        failed_login_attempts = 0,
        locked_until = NULL
    WHERE user_id = p_user_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'CREDENTIALS_NOT_FOUND';
    END IF;

    -- Revoke all existing sessions to prevent stale or concurrent sessions from persisting
    UPDATE auth_internal.user_sessions
    SET revoked_at = clock_timestamp()
    WHERE user_id = p_user_id
      AND revoked_at IS NULL;

    INSERT INTO public.outbox_messages (
        event_type,
        aggregate_type,
        aggregate_id,
        payload,
        created_at
    )
    VALUES (
        'USER_PASSWORD_CHANGED',
        'PORTAL_USER',
        p_user_id,
        jsonb_build_object(
            'user_id', p_user_id,
            'changed_at', clock_timestamp()
        ),
        clock_timestamp()
    );
END;
$$;

ALTER FUNCTION auth_internal.change_password_v1(UUID, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.change_password_v1(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_internal.change_password_v1(UUID, TEXT) TO ipr_app;

-- Revoke temporary schema CREATE privilege
REVOKE CREATE ON SCHEMA auth_internal FROM ipr_definer;

COMMIT;
