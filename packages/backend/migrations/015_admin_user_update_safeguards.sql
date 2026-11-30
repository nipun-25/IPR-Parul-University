-- ==============================================================================
-- Migration 015: Administrator User Update Safeguards (Last-Admin & Audit Outcome)
-- ==============================================================================
-- Purpose:
--   1. Prevent removing or deactivating/suspending the last active Administrator
--      account in auth_internal.admin_update_user_v1 (FORBIDDEN_LAST_ADMIN).
--   2. Include explicit action_type and outcome fields in the ADMIN_USER_UPDATED
--      outbox audit event payload.
--   3. Preserve all existing SECURITY DEFINER, search_path, ownership, and
--      session invalidation guarantees from Migration 014.
-- ==============================================================================

BEGIN;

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
    v_other_active_admins INTEGER;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_ADMIN_MANAGE_USERS');
    PERFORM auth_internal.verify_actor_role_context(v_actor_id, 'Administrator');

    -- Serialize concurrent Administrator role/status updates to prevent TOCTOU races
    -- where two simultaneous requests could each see another active Administrator and disable both.
    PERFORM pg_advisory_xact_lock(hashtext('auth_internal.active_administrators'));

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

    -- Prevent removing or disabling the last active Administrator account
    IF ('Administrator' = ANY(v_target.roles) AND v_target.status = 'ACTIVE')
       AND (NOT ('Administrator' = ANY(v_new_roles)) OR v_new_status != 'ACTIVE') THEN
        SELECT COUNT(*) INTO v_other_active_admins
        FROM public.portal_users
        WHERE id != p_target_user_id
          AND status = 'ACTIVE'
          AND 'Administrator' = ANY(roles);

        IF v_other_active_admins = 0 THEN
            RAISE EXCEPTION 'FORBIDDEN_LAST_ADMIN: Cannot remove or deactivate the last active Administrator account'
                USING ERRCODE = 'insufficient_privilege';
        END IF;
    END IF;

    -- Prevent Administrator self-lockout / self-demotion when other active Administrators exist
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

    -- Immediately revoke active sessions if account deactivated/suspended or role/classification changed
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
            'action_type', 'ADMIN_USER_UPDATED',
            'outcome', 'SUCCESS',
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

COMMIT;
