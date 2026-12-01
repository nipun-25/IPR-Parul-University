-- Migration 017: Student Disclosure Form no longer collects inventor ownership shares.
-- This file is intentionally prepared but NOT applied by this change.
-- Security invariants retained: assertion verification, Student/Faculty role checks,
-- primary-inventor ownership, draft-state checks, attachment ownership, AV scanning,
-- tracking-number allocation, and outbox auditing.

BEGIN;

ALTER TABLE public.inventor_consents
  ALTER COLUMN share_basis_points DROP NOT NULL;

ALTER TABLE public.inventor_consents
  DROP CONSTRAINT IF EXISTS chk_inventor_consents_share;

CREATE OR REPLACE FUNCTION public.submit_initial_disclosure_v3(
    p_assertion JSONB,
    p_disclosure_id UUID
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_disclosure RECORD;
    v_spec_attachment_count INTEGER;
    v_period_key VARCHAR(6);
    v_allocated_seq INTEGER;
    v_tracking_number VARCHAR(64);
    v_suffix VARCHAR(3);
    v_bytes BYTEA;
    v_charset CONSTANT TEXT := '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    v_byte_val INTEGER;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_SUBMIT_DISCLOSURE');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Student', 'Faculty']);

    SELECT * INTO v_disclosure
    FROM public.disclosures
    WHERE id = p_disclosure_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Disclosure "%" does not exist', p_disclosure_id;
    END IF;

    IF v_disclosure.primary_inventor_id IS DISTINCT FROM v_actor_id THEN
        RAISE EXCEPTION 'FORBIDDEN: Only the primary inventor may submit this disclosure'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF v_disclosure.status != 'DRAFT' THEN
        RAISE EXCEPTION 'INVALID_STATE: Disclosure is in status "%", expected "DRAFT"', v_disclosure.status;
    END IF;

    -- Inventor identity is carried by the disclosure snapshot. Ownership shares and
    -- consent rows are not submission prerequisites for the approved Student workflow.
    SELECT COUNT(*)
    INTO v_spec_attachment_count
    FROM public.attachments a
    WHERE a.disclosure_id = p_disclosure_id
      AND a.scan_status != 'ABANDONED'
      AND NOT EXISTS (
          SELECT 1 FROM public.inventor_consents ic
          WHERE ic.signature_evidence_id = a.id
      );

    IF v_spec_attachment_count = 0 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: At least one specification attachment is required for disclosure submission; consent evidence does not satisfy this requirement';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.attachments
        WHERE disclosure_id = p_disclosure_id
          AND scan_status != 'ABANDONED'
          AND scan_status != 'CLEAN'
    ) THEN
        RAISE EXCEPTION 'SECURITY_VIOLATION: Cannot submit disclosure with pending, infected, or unscanned attachments';
    END IF;

    v_period_key := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYYMM');
    INSERT INTO public.tracking_number_counters (period_key, current_seq, updated_at)
    VALUES (v_period_key, 0, clock_timestamp())
    ON CONFLICT (period_key) DO NOTHING;

    UPDATE public.tracking_number_counters
    SET current_seq = current_seq + 1, updated_at = clock_timestamp()
    WHERE period_key = v_period_key
    RETURNING current_seq INTO v_allocated_seq;

    v_bytes := public.gen_random_bytes(16);
    v_suffix := '';
    FOR i IN 0..15 LOOP
        v_byte_val := get_byte(v_bytes, i);
        IF v_byte_val < 252 THEN
            v_suffix := v_suffix || substr(v_charset, (v_byte_val % 36) + 1, 1);
            IF length(v_suffix) = 3 THEN EXIT; END IF;
        END IF;
    END LOOP;

    IF length(v_suffix) < 3 THEN
        v_bytes := public.gen_random_bytes(6);
        FOR i IN 0..5 LOOP
            v_byte_val := get_byte(v_bytes, i);
            v_suffix := v_suffix || substr(v_charset, (v_byte_val % 36) + 1, 1);
            IF length(v_suffix) = 3 THEN EXIT; END IF;
        END LOOP;
    END IF;

    v_tracking_number := 'IPR-' || v_period_key || lpad(v_allocated_seq::text, 3, '0') || '-' || v_suffix;

    UPDATE public.disclosures
    SET status = 'SUBMITTED', tracking_number = v_tracking_number,
        submission_timestamp = clock_timestamp(), updated_at = clock_timestamp()
    WHERE id = p_disclosure_id;

    INSERT INTO public.outbox_messages (event_type, aggregate_type, aggregate_id, payload, created_at)
    VALUES (
        'DISCLOSURE_SUBMITTED', 'DISCLOSURE', p_disclosure_id,
        jsonb_build_object(
            'disclosure_id', p_disclosure_id,
            'tracking_number', v_tracking_number,
            'primary_inventor_id', v_disclosure.primary_inventor_id,
            'submitted_by', v_actor_id,
            'submission_timestamp', clock_timestamp()
        ), clock_timestamp()
    );

    RETURN v_tracking_number;
END;
$$;

ALTER FUNCTION public.submit_initial_disclosure_v3(JSONB, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.submit_initial_disclosure_v3(JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_initial_disclosure_v3(JSONB, UUID) TO ipr_app;

-- Keep the legacy consent endpoint callable for existing Faculty/Admin workflows,
-- but make the ownership-share argument optional and persist NULL when omitted.
CREATE OR REPLACE FUNCTION public.create_inventor_consent_request_v1(
    p_assertion JSONB,
    p_disclosure_id UUID,
    p_share_basis_points INTEGER DEFAULT NULL,
    p_user_id UUID DEFAULT NULL,
    p_is_external BOOLEAN DEFAULT FALSE,
    p_external_name TEXT DEFAULT NULL,
    p_external_email TEXT DEFAULT NULL,
    p_external_organization TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_disclosure RECORD;
    v_consent_id UUID;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_CREATE_CONSENT');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Student', 'Faculty']);

    SELECT * INTO v_disclosure FROM public.disclosures WHERE id = p_disclosure_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND: Disclosure "%" does not exist', p_disclosure_id; END IF;
    IF v_disclosure.status != 'DRAFT' THEN RAISE EXCEPTION 'INVALID_STATE: Consents can only be requested on DRAFT disclosures'; END IF;
    IF v_disclosure.primary_inventor_id != v_actor_id THEN
        RAISE EXCEPTION 'FORBIDDEN: Only the primary inventor may create consent requests' USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF p_share_basis_points IS NOT NULL AND (p_share_basis_points <= 0 OR p_share_basis_points > 10000) THEN
        RAISE EXCEPTION 'INVALID_ARGUMENT: Share basis points must be between 1 and 10,000';
    END IF;

    IF p_is_external THEN
        IF p_external_name IS NULL OR btrim(p_external_name) = '' OR p_external_email IS NULL OR btrim(p_external_email) = '' THEN
            RAISE EXCEPTION 'INVALID_ARGUMENT: External inventors require valid name and email';
        END IF;
        IF EXISTS (SELECT 1 FROM public.inventor_consents WHERE disclosure_id = p_disclosure_id AND is_external = TRUE AND lower(external_email) = lower(p_external_email) AND status IN ('PENDING', 'VERIFIED')) THEN
            RAISE EXCEPTION 'CONFLICT: An active consent record already exists for external inventor "%"', p_external_email;
        END IF;
    ELSE
        IF p_user_id IS NULL THEN RAISE EXCEPTION 'INVALID_ARGUMENT: Internal institutional inventors require valid user_id'; END IF;
        IF NOT EXISTS (SELECT 1 FROM public.portal_users WHERE id = p_user_id AND status = 'ACTIVE') THEN
            RAISE EXCEPTION 'NOT_FOUND: Institutional inventor user "%" does not exist or is not active', p_user_id;
        END IF;
        IF EXISTS (SELECT 1 FROM public.inventor_consents WHERE disclosure_id = p_disclosure_id AND is_external = FALSE AND user_id = p_user_id AND status IN ('PENDING', 'VERIFIED')) THEN
            RAISE EXCEPTION 'CONFLICT: An active consent record already exists for internal inventor "%"', p_user_id;
        END IF;
    END IF;

    INSERT INTO public.inventor_consents (disclosure_id, user_id, is_external, external_name, external_email, external_organization, share_basis_points, status, created_at, updated_at)
    VALUES (p_disclosure_id, p_user_id, p_is_external, p_external_name, p_external_email, p_external_organization, p_share_basis_points, 'PENDING', clock_timestamp(), clock_timestamp())
    RETURNING id INTO v_consent_id;
    RETURN v_consent_id;
END;
$$;

ALTER FUNCTION public.create_inventor_consent_request_v1(JSONB, UUID, INTEGER, UUID, BOOLEAN, TEXT, TEXT, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.create_inventor_consent_request_v1(JSONB, UUID, INTEGER, UUID, BOOLEAN, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_inventor_consent_request_v1(JSONB, UUID, INTEGER, UUID, BOOLEAN, TEXT, TEXT, TEXT) TO ipr_app;

COMMIT;
