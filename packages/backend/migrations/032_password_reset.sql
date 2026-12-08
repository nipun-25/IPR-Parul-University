-- Migration 032: forgot password (a one-time reset link sent by email).
--
-- Only the SHA-256 hash of a link's token is stored. A link works once, for 30 minutes, and stops working when a
-- newer one is requested or the password changes. Only ACTIVE accounts get one, at most one every 2 minutes.
-- The application role cannot read the table; it can only call the two gateway functions below.

BEGIN;

CREATE TABLE IF NOT EXISTS auth_internal.password_reset_tokens (
    id UUID PRIMARY KEY DEFAULT public.gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.portal_users(id) ON DELETE RESTRICT,
    token_hash VARCHAR(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user ON auth_internal.password_reset_tokens (user_id);
ALTER TABLE auth_internal.password_reset_tokens OWNER TO ipr_admin;
REVOKE ALL ON auth_internal.password_reset_tokens FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON auth_internal.password_reset_tokens TO ipr_definer;

GRANT CREATE ON SCHEMA auth_internal TO ipr_definer;

-- Returns the person to email, or no row (unknown or inactive account, or one was just sent). The caller must
-- answer the visitor the same way in every case.
CREATE OR REPLACE FUNCTION auth_internal.create_password_reset_v1(
    p_email VARCHAR,
    p_token_hash VARCHAR
)
RETURNS TABLE(out_email VARCHAR, out_full_name VARCHAR)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_user RECORD;
BEGIN
    -- Locking the credential row makes simultaneous requests for one account queue up.
    SELECT u.id, u.email, u.full_name INTO v_user
    FROM public.portal_users u
    JOIN auth_internal.user_credentials c ON c.user_id = u.id
    WHERE lower(u.email) = lower(btrim(p_email)) AND u.status = 'ACTIVE'
    FOR UPDATE OF c;

    IF NOT FOUND THEN
        RETURN;
    END IF;

    IF EXISTS (
        SELECT 1 FROM auth_internal.password_reset_tokens t
        WHERE t.user_id = v_user.id AND t.used_at IS NULL
          AND t.created_at > clock_timestamp() - INTERVAL '2 minutes'
    ) THEN
        RETURN;
    END IF;

    UPDATE auth_internal.password_reset_tokens t SET used_at = clock_timestamp()
    WHERE t.user_id = v_user.id AND t.used_at IS NULL;

    INSERT INTO auth_internal.password_reset_tokens (user_id, token_hash, expires_at)
    VALUES (v_user.id, p_token_hash, clock_timestamp() + INTERVAL '30 minutes');

    RETURN QUERY SELECT v_user.email::VARCHAR, v_user.full_name::VARCHAR;
END;
$$;
ALTER FUNCTION auth_internal.create_password_reset_v1(VARCHAR, VARCHAR) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.create_password_reset_v1(VARCHAR, VARCHAR) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_internal.create_password_reset_v1(VARCHAR, VARCHAR) TO ipr_app;

-- Sets the new password through change_password_v1, which also signs the account out everywhere.
CREATE OR REPLACE FUNCTION auth_internal.complete_password_reset_v1(
    p_token_hash VARCHAR,
    p_new_password_hash TEXT
)
RETURNS TABLE(out_user_id UUID, out_email VARCHAR)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_reset RECORD;
BEGIN
    -- FOR UPDATE: if the same link is submitted twice at once, only the first succeeds.
    SELECT t.user_id, u.email INTO v_reset
    FROM auth_internal.password_reset_tokens t
    JOIN public.portal_users u ON u.id = t.user_id
    JOIN auth_internal.user_credentials c ON c.user_id = t.user_id
    WHERE t.token_hash = p_token_hash
      AND t.used_at IS NULL
      AND t.expires_at > clock_timestamp()
      AND u.status = 'ACTIVE'
      AND c.password_changed_at <= t.created_at
    FOR UPDATE OF t;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'INVALID_RESET_TOKEN';
    END IF;

    PERFORM auth_internal.change_password_v1(v_reset.user_id, p_new_password_hash);

    UPDATE auth_internal.password_reset_tokens t SET used_at = clock_timestamp()
    WHERE t.user_id = v_reset.user_id AND t.used_at IS NULL;

    RETURN QUERY SELECT v_reset.user_id::UUID, v_reset.email::VARCHAR;
END;
$$;
ALTER FUNCTION auth_internal.complete_password_reset_v1(VARCHAR, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION auth_internal.complete_password_reset_v1(VARCHAR, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_internal.complete_password_reset_v1(VARCHAR, TEXT) TO ipr_app;

REVOKE CREATE ON SCHEMA auth_internal FROM ipr_definer;

COMMIT;
