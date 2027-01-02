-- Migration 056: Saved Primary Inventor Profile (auto-save & auto-fill across disclosures)
BEGIN;

ALTER TABLE public.portal_users
  ADD COLUMN IF NOT EXISTS inventor_profile JSONB;

CREATE OR REPLACE FUNCTION public.get_my_inventor_profile_v1(p_assertion JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_profile JSONB;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_VIEW_DISCLOSURE');
    SELECT inventor_profile INTO v_profile FROM public.portal_users WHERE id = v_actor_id;
    RETURN COALESCE(v_profile, '{}'::jsonb);
END;
$$;

ALTER FUNCTION public.get_my_inventor_profile_v1(JSONB) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.get_my_inventor_profile_v1(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_inventor_profile_v1(JSONB) TO ipr_app;

CREATE OR REPLACE FUNCTION public.save_my_inventor_profile_v1(p_assertion JSONB, p_profile JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_CREATE_DRAFT');
    UPDATE public.portal_users
    SET inventor_profile = COALESCE(p_profile, '{}'::jsonb),
        updated_at = clock_timestamp()
    WHERE id = v_actor_id;
    RETURN COALESCE(p_profile, '{}'::jsonb);
END;
$$;

ALTER FUNCTION public.save_my_inventor_profile_v1(JSONB, JSONB) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.save_my_inventor_profile_v1(JSONB, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_my_inventor_profile_v1(JSONB, JSONB) TO ipr_app;

COMMIT;
