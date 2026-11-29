-- ==============================================================================
-- Migration 012: Authorization-Order & UUID Existence-Oracle Remediation
--
-- Scope:
-- 1. Replaces public.submit_initial_disclosure_v3 to enforce primary_inventor_id
--    ownership BEFORE checking DRAFT workflow state (prevents leaking whether
--    a foreign disclosure UUID is SUBMITTED vs DRAFT).
-- 2. Replaces public.get_disclosure_v1, public.get_disclosure_consents_v1, and
--    public.get_disclosure_attachments_v1 so non-Administrator actors receive
--    the same FORBIDDEN (42501) error for nonexistent UUIDs and unauthorized
--    foreign UUIDs, while Administrator actors retain NOT_FOUND (404).
-- 3. Preserves SECURITY DEFINER, ipr_definer ownership, pinned search_path,
--    and least-privilege EXECUTE grants (ipr_app only).
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. Submission Gateway (Ownership Check Before Workflow-State Check)
-- ------------------------------------------------------------------------------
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
    v_total_basis_points INTEGER;
    v_unverified_count INTEGER;
    v_unclean_attachments INTEGER;
    v_spec_attachment_count INTEGER;
    v_period_key VARCHAR(6);
    v_allocated_seq INTEGER;
    v_tracking_number VARCHAR(64);
    v_suffix VARCHAR(3);
    v_actor_roles TEXT[];
    v_bytes BYTEA;
    v_charset CONSTANT TEXT := '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    v_byte_val INTEGER;
BEGIN
    -- 1. Cryptographically verify request assertion and consume nonce
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_SUBMIT_DISCLOSURE');

    -- Authoritative role verification: only Student or Faculty inventors submit disclosures
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Student', 'Faculty']);

    SELECT roles INTO v_actor_roles
    FROM public.portal_users
    WHERE id = v_actor_id;

    -- 2. Fetch and Lock Disclosure Row
    SELECT * INTO v_disclosure
    FROM public.disclosures
    WHERE id = p_disclosure_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Disclosure "%" does not exist', p_disclosure_id;
    END IF;

    -- Least Privilege: Check ownership BEFORE workflow state to avoid leaking SUBMITTED vs DRAFT state
    IF v_disclosure.primary_inventor_id IS DISTINCT FROM v_actor_id THEN
        RAISE EXCEPTION 'FORBIDDEN: Only the primary inventor may submit this disclosure'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF v_disclosure.status != 'DRAFT' THEN
        RAISE EXCEPTION 'INVALID_STATE: Disclosure is in status "%", expected "DRAFT"', v_disclosure.status;
    END IF;

    -- 3. Validate Inventor Consents and 10,000 Basis Points Distribution
    SELECT COALESCE(SUM(share_basis_points), 0),
           COUNT(*) FILTER (WHERE status != 'VERIFIED')
    INTO v_total_basis_points, v_unverified_count
    FROM public.inventor_consents
    WHERE disclosure_id = p_disclosure_id
      AND status IN ('PENDING', 'VERIFIED');

    IF v_total_basis_points != 10000 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: Total inventor share must equal exactly 10,000 basis points (100%%), found %', v_total_basis_points;
    END IF;

    IF v_unverified_count > 0 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: All inventor consents must be institutional VERIFIED before submission (% unverified)', v_unverified_count;
    END IF;

    -- 4. Validate Attachments and Antivirus Scan Cleanliness (Excludes ABANDONED)
    -- Must have at least one specification attachment; consent evidence attachments and ABANDONED attachments do NOT satisfy this requirement
    SELECT COUNT(*),
           COUNT(*) FILTER (WHERE a.scan_status != 'CLEAN')
    INTO v_spec_attachment_count, v_unclean_attachments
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

    -- Ensure ALL non-abandoned attachments belonging to this disclosure (specification and evidence) are clean
    IF EXISTS (
        SELECT 1 FROM public.attachments
        WHERE disclosure_id = p_disclosure_id
          AND scan_status != 'ABANDONED'
          AND scan_status != 'CLEAN'
    ) THEN
        RAISE EXCEPTION 'SECURITY_VIOLATION: Cannot submit disclosure with pending, infected, or unscanned attachments';
    END IF;

    -- 5. Atomic Transactional Monthly Counter Allocation
    -- Generate tracking period key strictly in UTC
    v_period_key := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYYMM');

    -- Ensure monthly counter row exists
    INSERT INTO public.tracking_number_counters (period_key, current_seq, updated_at)
    VALUES (v_period_key, 0, clock_timestamp())
    ON CONFLICT (period_key) DO NOTHING;

    -- Lock and increment atomically
    UPDATE public.tracking_number_counters
    SET current_seq = current_seq + 1,
        updated_at = clock_timestamp()
    WHERE period_key = v_period_key
    RETURNING current_seq INTO v_allocated_seq;

    -- Cryptographically secure 3-character uppercase alphanumeric suffix [0-9A-Z] using gen_random_bytes
    v_bytes := public.gen_random_bytes(16);
    v_suffix := '';
    FOR i IN 0..15 LOOP
        v_byte_val := get_byte(v_bytes, i);
        -- Rejection sampling (252 = 7 * 36) to guarantee uniform distribution without modulo bias
        IF v_byte_val < 252 THEN
            v_suffix := v_suffix || substr(v_charset, (v_byte_val % 36) + 1, 1);
            IF length(v_suffix) = 3 THEN
                EXIT;
            END IF;
        END IF;
    END LOOP;

    -- Safeguard for the astronomically improbable case that < 3 bytes were below 252
    IF length(v_suffix) < 3 THEN
        v_bytes := public.gen_random_bytes(6);
        FOR i IN 0..5 LOOP
            v_byte_val := get_byte(v_bytes, i);
            v_suffix := v_suffix || substr(v_charset, (v_byte_val % 36) + 1, 1);
            IF length(v_suffix) = 3 THEN
                EXIT;
            END IF;
        END LOOP;
    END IF;

    -- Exact canonical format: IPR-YYYYMMNNN-XXX
    v_tracking_number := 'IPR-' || v_period_key || lpad(v_allocated_seq::text, 3, '0') || '-' || v_suffix;

    -- 6. Transition Disclosure State
    UPDATE public.disclosures
    SET status = 'SUBMITTED',
        tracking_number = v_tracking_number,
        submission_timestamp = clock_timestamp(),
        updated_at = clock_timestamp()
    WHERE id = p_disclosure_id;

    -- 7. Emit Transactional Outbox Event
    INSERT INTO public.outbox_messages (
        event_type,
        aggregate_type,
        aggregate_id,
        payload,
        created_at
    ) VALUES (
        'DISCLOSURE_SUBMITTED',
        'DISCLOSURE',
        p_disclosure_id,
        jsonb_build_object(
            'disclosure_id', p_disclosure_id,
            'tracking_number', v_tracking_number,
            'primary_inventor_id', v_disclosure.primary_inventor_id,
            'submitted_by', v_actor_id,
            'submission_timestamp', clock_timestamp()
        ),
        clock_timestamp()
    );

    RETURN v_tracking_number;
END;
$$;

ALTER FUNCTION public.submit_initial_disclosure_v3(JSONB, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.submit_initial_disclosure_v3(JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_initial_disclosure_v3(JSONB, UUID) TO ipr_app;

-- ------------------------------------------------------------------------------
-- 2. Disclosure Read Gateway (Eliminates Non-Admin UUID Existence Oracle)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_disclosure_v1(
    p_assertion JSONB,
    p_disclosure_id UUID
)
RETURNS TABLE (
    out_id UUID,
    out_tracking_number VARCHAR,
    out_title VARCHAR,
    out_status VARCHAR,
    out_primary_inventor_id UUID,
    out_assigned_reviewer_id UUID,
    out_review_status VARCHAR,
    out_legal_clearance_status VARCHAR,
    out_pidcs_data JSONB,
    out_submission_timestamp TIMESTAMPTZ,
    out_created_at TIMESTAMPTZ,
    out_updated_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_roles TEXT[];
    v_user_status VARCHAR(50);
    v_row RECORD;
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

    SELECT * INTO v_row
    FROM public.disclosures
    WHERE id = p_disclosure_id;

    IF NOT FOUND THEN
        IF 'Administrator' = ANY(v_roles) THEN
            RAISE EXCEPTION 'NOT_FOUND: Disclosure "%" does not exist', p_disclosure_id;
        END IF;
        RAISE EXCEPTION 'FORBIDDEN: Actor not authorized to read disclosure "%"', p_disclosure_id
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    -- Authorization matrix:
    -- 1. Administrator can view any disclosure
    -- 2. Primary inventor can view
    -- 3. Active/verified consenting co-inventors can view
    -- 4. Assigned reviewer can view
    -- 5. Legal Officer assigned to a patent application for this disclosure can view
    IF 'Administrator' = ANY(v_roles) THEN
        v_is_authorized := TRUE;
    ELSIF v_row.primary_inventor_id = v_actor_id THEN
        v_is_authorized := TRUE;
    ELSIF v_row.assigned_reviewer_id = v_actor_id THEN
        v_is_authorized := TRUE;
    ELSIF EXISTS (
        SELECT 1 FROM public.inventor_consents
        WHERE disclosure_id = p_disclosure_id
          AND user_id = v_actor_id
          AND status IN ('PENDING', 'VERIFIED')
    ) THEN
        v_is_authorized := TRUE;
    ELSIF EXISTS (
        SELECT 1 FROM public.patent_applications
        WHERE disclosure_id = p_disclosure_id AND assigned_legal_officer_id = v_actor_id
    ) THEN
        v_is_authorized := TRUE;
    END IF;

    IF NOT v_is_authorized THEN
        RAISE EXCEPTION 'FORBIDDEN: Actor not authorized to read disclosure "%"', p_disclosure_id
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    RETURN QUERY SELECT
        v_row.id,
        v_row.tracking_number,
        v_row.title,
        v_row.status,
        v_row.primary_inventor_id,
        v_row.assigned_reviewer_id,
        v_row.review_status,
        v_row.legal_clearance_status,
        v_row.pidcs_data,
        v_row.submission_timestamp,
        v_row.created_at,
        v_row.updated_at;
END;
$$;

ALTER FUNCTION public.get_disclosure_v1(JSONB, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.get_disclosure_v1(JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_disclosure_v1(JSONB, UUID) TO ipr_app;

-- ------------------------------------------------------------------------------
-- 3. Disclosure Consents Read Gateway (Eliminates Non-Admin UUID Oracle)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_disclosure_consents_v1(
    p_assertion JSONB,
    p_disclosure_id UUID
)
RETURNS TABLE (
    out_id UUID,
    out_disclosure_id UUID,
    out_user_id UUID,
    out_is_external BOOLEAN,
    out_external_name VARCHAR(255),
    out_external_email VARCHAR(255),
    out_external_organization VARCHAR(255),
    out_share_basis_points INTEGER,
    out_status VARCHAR(50),
    out_signature_evidence_id UUID,
    out_created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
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
        RAISE EXCEPTION 'FORBIDDEN: Actor not authorized to view consents for disclosure "%"', p_disclosure_id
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
    ELSIF EXISTS (
        SELECT 1 FROM public.patent_applications pa
        WHERE pa.disclosure_id = p_disclosure_id
          AND pa.assigned_legal_officer_id = v_actor_id
    ) THEN
        v_is_authorized := TRUE;
    END IF;

    IF NOT v_is_authorized THEN
        RAISE EXCEPTION 'FORBIDDEN: Actor not authorized to view consents for disclosure "%"', p_disclosure_id
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    RETURN QUERY
    SELECT
        ic.id,
        ic.disclosure_id,
        ic.user_id,
        ic.is_external,
        ic.external_name,
        ic.external_email,
        ic.external_organization,
        ic.share_basis_points,
        ic.status,
        ic.signature_evidence_id,
        ic.created_at
    FROM public.inventor_consents ic
    WHERE ic.disclosure_id = p_disclosure_id
    ORDER BY ic.created_at ASC;
END;
$$;

ALTER FUNCTION public.get_disclosure_consents_v1(JSONB, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.get_disclosure_consents_v1(JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_disclosure_consents_v1(JSONB, UUID) TO ipr_app;

-- ------------------------------------------------------------------------------
-- 4. Disclosure Attachments Read Gateway (Eliminates Non-Admin UUID Oracle)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_disclosure_attachments_v1(
    p_assertion JSONB,
    p_disclosure_id UUID
)
RETURNS TABLE (
    out_id UUID,
    out_disclosure_id UUID,
    out_file_name VARCHAR(255),
    out_file_size_bytes BIGINT,
    out_mime_type VARCHAR(128),
    out_sha256_hash VARCHAR(64),
    out_scan_status VARCHAR(50),
    out_created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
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
    ELSIF EXISTS (
        SELECT 1 FROM public.patent_applications pa
        WHERE pa.disclosure_id = p_disclosure_id
          AND pa.assigned_legal_officer_id = v_actor_id
    ) THEN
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

ALTER FUNCTION public.get_disclosure_attachments_v1(JSONB, UUID) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.get_disclosure_attachments_v1(JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_disclosure_attachments_v1(JSONB, UUID) TO ipr_app;

COMMIT;
