-- ==============================================================================
-- Migration: 013_self_registration_student_faculty.sql
-- Description: Immediate self-registration for Student and Faculty roles
--              without mandatory email-verification gating.
-- ==============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION auth_internal.register_user_v1(
    p_email VARCHAR(255),
    p_full_name VARCHAR(255),
    p_password_hash TEXT,
    p_role VARCHAR(50)
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_user_id UUID;
    v_email VARCHAR(255);
BEGIN
    v_email := lower(btrim(p_email));

    IF v_email !~ '^[^@]+@paruluniversity[.]ac[.]in$' THEN
        RAISE EXCEPTION 'INVALID_STUDENT_EMAIL';
    END IF;

    IF btrim(p_full_name) = '' THEN
        RAISE EXCEPTION 'INVALID_FULL_NAME';
    END IF;

    IF p_password_hash IS NULL OR p_password_hash NOT LIKE '$argon2id$%' THEN
        RAISE EXCEPTION 'INVALID_PASSWORD_HASH';
    END IF;

    IF p_role IS NULL OR p_role NOT IN ('Student', 'Faculty') THEN
        RAISE EXCEPTION 'FORBIDDEN_ROLE: Public self-registration is restricted to Student or Faculty'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.portal_users
        WHERE lower(email) = v_email
    ) OR EXISTS (
        SELECT 1
        FROM auth_internal.pending_registrations
        WHERE lower(email) = v_email
    ) THEN
        RAISE EXCEPTION 'REGISTRATION_NOT_AVAILABLE';
    END IF;

    INSERT INTO public.portal_users (
        email,
        full_name,
        roles,
        status
    )
    VALUES (
        v_email,
        btrim(p_full_name),
        ARRAY[p_role]::TEXT[],
        'ACTIVE'
    )
    RETURNING id INTO v_user_id;

    INSERT INTO auth_internal.user_credentials (
        user_id,
        password_hash
    )
    VALUES (
        v_user_id,
        p_password_hash
    );

    RETURN v_user_id;
END;
$$;

ALTER FUNCTION auth_internal.register_user_v1(VARCHAR, VARCHAR, TEXT, VARCHAR) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.register_user_v1(VARCHAR, VARCHAR, TEXT, VARCHAR) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_internal.register_user_v1(VARCHAR, VARCHAR, TEXT, VARCHAR) TO ipr_app;

COMMIT;
