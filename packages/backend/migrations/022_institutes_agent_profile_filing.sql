-- Migration 022: Phase 8a — data foundations for the patent forms.
--
-- 1. institutes: the Administrator-managed list of Parul University institutes (name + address). It feeds
--    every institute selection (Student and Faculty disclosure form). Seeded with the university's
--    institute names; the address columns start blank and are filled in by the Administrator.
--    Gateways: list_institutes_v1 (every signed-in role; scope OP_VIEW_INSTITUTES),
--    save_institute_v1 (Administrator; scope OP_MANAGE_INSTITUTES).
-- 2. agent_profile: a single row holding the patent agent's details printed on the forms (name, IN/PA
--    number, mobile, email, address for service) and the signature image. Nothing is stored in code.
--    Gateways: get_agent_profile_v1 / get_agent_signature_v1 (Legal, Administrator; OP_VIEW_AGENT_PROFILE),
--    save_agent_profile_v1 / set_agent_signature_v1 (Administrator; OP_MANAGE_AGENT_PROFILE).
-- 3. set_patent_filing_details_v1: application number and filing date of a case (Legal handling the case,
--    or Administrator; OP_SET_FILING_DETAILS). Forms leave these blank until they are recorded.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Institutes
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.institutes (
    id UUID PRIMARY KEY DEFAULT public.gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    address_line VARCHAR(500) NULL,
    city VARCHAR(120) NULL,
    state VARCHAR(120) NULL,
    pincode VARCHAR(6) NULL,
    country VARCHAR(80) NOT NULL DEFAULT 'INDIA',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT institutes_name_not_blank CHECK (btrim(name) <> ''),
    CONSTRAINT institutes_pincode_format CHECK (pincode IS NULL OR pincode ~ '^[0-9]{6}$')
);
ALTER TABLE public.institutes OWNER TO ipr_admin;
CREATE UNIQUE INDEX IF NOT EXISTS uq_institutes_name_ci ON public.institutes (lower(btrim(name)));
GRANT SELECT, INSERT, UPDATE ON TABLE public.institutes TO ipr_definer;

INSERT INTO public.institutes (name) VALUES
    ('Parul Institute of Engineering & Technology (PIET)'),
    ('Parul Institute of Engineering & Technology - Diploma'),
    ('Parul Institute of Technology (PIT)'),
    ('Parul Polytechnic Institute (PPI)'),
    ('Parul Institute of Pharmacy (PIP)'),
    ('Parul Institute of Pharmacy & Research (PIPR)'),
    ('Parul Institute of Pharmaceutical Education & Research (PIPER)'),
    ('Institute of Pharmaceutical Sciences (IPS)'),
    ('School of Pharmacy (SOP)'),
    ('Parul College of Pharmacy and Research (PCPR)'),
    ('Parul Institute of Medical Sciences & Research (PIMSR)'),
    ('Parul Institute of Ayurved (PIA)'),
    ('Parul Institute of Ayurved & Research (PIAYR)'),
    ('Parul Institute of Homoeopathy & Research (PIHR)'),
    ('Jawaharlal Nehru Homoeopathic Medical College (JNHMC)'),
    ('Ahmedabad Homoeopathic Medical College (AHMC)'),
    ('Rajkot Homoeopathic Medical College (RHMC)'),
    ('Parul Institute of Physiotherapy (PIPT)'),
    ('Parul Institute of Physiotherapy and Research (PIPTR)'),
    ('Ahmedabad Physiotherapy College (APC)'),
    ('Parul Institute of Nursing (PIN)'),
    ('Parul Institute of Nursing & Research (PINR)'),
    ('Parul Institute of Allied & Healthcare Sciences (PIAHS)'),
    ('Parul Institute of Public Health (PIPH)'),
    ('Parul Institute of Applied Sciences (PIAS)'),
    ('Parul Institute of Applied Sciences & Research, Ahmedabad (PIASR)'),
    ('College of Agriculture (COA) / Parul Institute of Agriculture'),
    ('Parul Institute of Computer Application (PICA)'),
    ('Parul Institute of Management & Research (PIMR)'),
    ('Parul Institute of Management (PIM)'),
    ('Parul Institute of Business Administration (PIBA)'),
    ('Parul Institute of Commerce (PIC)'),
    ('Parul Institute of Hotel Management and Catering Technology (PIHMCT)'),
    ('Parul Institute of Architecture & Research (PIAR)'),
    ('Parul Institute of Design (PID)'),
    ('Parul Institute of Law (PIL)'),
    ('Parul Institute of Fine Arts (PIFA)'),
    ('Parul Institute of Performing Arts'),
    ('Parul Institute of Arts (PI-ARTS) / Faculty of Liberal Arts'),
    ('Parul Institute of Social Work (PISW)'),
    ('Parul Institute of Library & Information Science (PILIS)'),
    ('Parul University - GOA')
ON CONFLICT DO NOTHING;

-- Every signed-in role reads the active list; the Administrator can also see deactivated ones.
CREATE OR REPLACE FUNCTION public.list_institutes_v1(p_assertion JSONB, p_include_inactive BOOLEAN DEFAULT FALSE)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_all BOOLEAN := FALSE;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_VIEW_INSTITUTES');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Student', 'Faculty', 'Legal', 'Administrator']);
    IF COALESCE(p_include_inactive, FALSE) THEN
        PERFORM auth_internal.verify_actor_role_context(v_actor_id, 'Administrator');
        v_all := TRUE;
    END IF;

    RETURN COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
            'id', i.id, 'name', i.name, 'addressLine', i.address_line, 'city', i.city, 'state', i.state,
            'pincode', i.pincode, 'country', i.country, 'isActive', i.is_active
        ) ORDER BY i.name)
        FROM public.institutes i
        WHERE v_all OR i.is_active
    ), '[]'::jsonb);
END;
$$;
ALTER FUNCTION public.list_institutes_v1(JSONB, BOOLEAN) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.list_institutes_v1(JSONB, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_institutes_v1(JSONB, BOOLEAN) TO ipr_app;

-- Add (p_id NULL) or update an institute. Deactivating hides it from new selections only;
-- disclosures that already carry the name are unchanged.
CREATE OR REPLACE FUNCTION public.save_institute_v1(
    p_assertion JSONB,
    p_id UUID,
    p_name TEXT,
    p_address_line TEXT,
    p_city TEXT,
    p_state TEXT,
    p_pincode TEXT,
    p_is_active BOOLEAN DEFAULT TRUE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_name TEXT := btrim(COALESCE(p_name, ''));
    v_address TEXT := NULLIF(btrim(COALESCE(p_address_line, '')), '');
    v_city TEXT := NULLIF(btrim(COALESCE(p_city, '')), '');
    v_state TEXT := NULLIF(btrim(COALESCE(p_state, '')), '');
    v_pin TEXT := NULLIF(btrim(COALESCE(p_pincode, '')), '');
    v_id UUID;
    v_action TEXT;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_MANAGE_INSTITUTES');
    PERFORM auth_internal.verify_actor_role_context(v_actor_id, 'Administrator');

    IF v_name = '' OR char_length(v_name) > 255 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: The institute name is required (at most 255 characters)';
    END IF;
    IF v_address IS NOT NULL AND char_length(v_address) > 500 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: The address must be at most 500 characters';
    END IF;
    IF (v_city IS NOT NULL AND char_length(v_city) > 120) OR (v_state IS NOT NULL AND char_length(v_state) > 120) THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: City and state must be at most 120 characters';
    END IF;
    IF v_pin IS NOT NULL AND v_pin !~ '^[0-9]{6}$' THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: The pincode must be 6 digits';
    END IF;

    IF EXISTS (SELECT 1 FROM public.institutes WHERE lower(btrim(name)) = lower(v_name) AND id IS DISTINCT FROM p_id) THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: An institute with this name already exists';
    END IF;

    IF p_id IS NULL THEN
        INSERT INTO public.institutes (name, address_line, city, state, pincode, is_active)
        VALUES (v_name, v_address, v_city, v_state, v_pin, COALESCE(p_is_active, TRUE))
        RETURNING id INTO v_id;
        v_action := 'INSTITUTE_CREATED';
    ELSE
        UPDATE public.institutes
        SET name = v_name, address_line = v_address, city = v_city, state = v_state, pincode = v_pin,
            is_active = COALESCE(p_is_active, TRUE), updated_at = clock_timestamp()
        WHERE id = p_id
        RETURNING id INTO v_id;
        IF v_id IS NULL THEN
            RAISE EXCEPTION 'NOT_FOUND: Institute "%" does not exist', p_id;
        END IF;
        v_action := 'INSTITUTE_UPDATED';
    END IF;

    PERFORM auth_internal.write_audit_v1(v_actor_id, v_action, 'INSTITUTE', v_id,
        jsonb_build_object('name', v_name, 'isActive', COALESCE(p_is_active, TRUE)));

    RETURN jsonb_build_object('id', v_id, 'name', v_name, 'addressLine', v_address, 'city', v_city,
                              'state', v_state, 'pincode', v_pin, 'country', 'INDIA', 'isActive', COALESCE(p_is_active, TRUE));
END;
$$;
ALTER FUNCTION public.save_institute_v1(JSONB, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.save_institute_v1(JSONB, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_institute_v1(JSONB, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN) TO ipr_app;

-- ---------------------------------------------------------------------------
-- 2. Agent profile (single row)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.agent_profile (
    singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    entity_id UUID NOT NULL DEFAULT public.gen_random_uuid(),
    full_name VARCHAR(200) NULL,
    registration_number VARCHAR(64) NULL,
    mobile VARCHAR(32) NULL,
    email VARCHAR(255) NULL,
    address_for_service TEXT NULL,
    signature_image BYTEA NULL,
    signature_mime VARCHAR(32) NULL,
    updated_by_id UUID NULL REFERENCES public.portal_users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT agent_signature_pair CHECK ((signature_image IS NULL) = (signature_mime IS NULL)),
    CONSTRAINT agent_signature_mime CHECK (signature_mime IS NULL OR signature_mime IN ('image/png', 'image/jpeg')),
    CONSTRAINT agent_signature_size CHECK (signature_image IS NULL OR octet_length(signature_image) <= 524288)
);
ALTER TABLE public.agent_profile OWNER TO ipr_admin;
GRANT SELECT, INSERT, UPDATE ON TABLE public.agent_profile TO ipr_definer;
INSERT INTO public.agent_profile (singleton) VALUES (TRUE) ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.get_agent_profile_v1(p_assertion JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_p RECORD;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_VIEW_AGENT_PROFILE');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Legal', 'Administrator']);
    SELECT * INTO v_p FROM public.agent_profile WHERE singleton;
    RETURN jsonb_build_object(
        'fullName', v_p.full_name,
        'registrationNumber', v_p.registration_number,
        'mobile', v_p.mobile,
        'email', v_p.email,
        'addressForService', v_p.address_for_service,
        'hasSignature', v_p.signature_image IS NOT NULL,
        'updatedAt', v_p.updated_at
    );
END;
$$;
ALTER FUNCTION public.get_agent_profile_v1(JSONB) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.get_agent_profile_v1(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_agent_profile_v1(JSONB) TO ipr_app;

CREATE OR REPLACE FUNCTION public.save_agent_profile_v1(
    p_assertion JSONB,
    p_full_name TEXT,
    p_registration_number TEXT,
    p_mobile TEXT,
    p_email TEXT,
    p_address_for_service TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_name TEXT := NULLIF(btrim(COALESCE(p_full_name, '')), '');
    v_reg TEXT := NULLIF(btrim(COALESCE(p_registration_number, '')), '');
    v_mobile TEXT := NULLIF(btrim(COALESCE(p_mobile, '')), '');
    v_email TEXT := NULLIF(btrim(COALESCE(p_email, '')), '');
    v_addr TEXT := NULLIF(btrim(COALESCE(p_address_for_service, '')), '');
    v_entity UUID;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_MANAGE_AGENT_PROFILE');
    PERFORM auth_internal.verify_actor_role_context(v_actor_id, 'Administrator');

    IF v_name IS NOT NULL AND char_length(v_name) > 200 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: The name must be at most 200 characters';
    END IF;
    IF v_reg IS NOT NULL AND char_length(v_reg) > 64 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: The registration number must be at most 64 characters';
    END IF;
    IF v_mobile IS NOT NULL AND v_mobile !~ '^\+?[0-9][0-9 -]{6,30}$' THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: Enter a valid mobile number';
    END IF;
    IF v_email IS NOT NULL AND (char_length(v_email) > 255 OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: Enter a valid email address';
    END IF;
    IF v_addr IS NOT NULL AND char_length(v_addr) > 1000 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: The address for service must be at most 1000 characters';
    END IF;

    UPDATE public.agent_profile
    SET full_name = v_name, registration_number = v_reg, mobile = v_mobile, email = v_email,
        address_for_service = v_addr, updated_by_id = v_actor_id, updated_at = clock_timestamp()
    WHERE singleton
    RETURNING entity_id INTO v_entity;

    PERFORM auth_internal.write_audit_v1(v_actor_id, 'AGENT_PROFILE_UPDATED', 'AGENT_PROFILE', v_entity, '{}'::jsonb);
END;
$$;
ALTER FUNCTION public.save_agent_profile_v1(JSONB, TEXT, TEXT, TEXT, TEXT, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.save_agent_profile_v1(JSONB, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_agent_profile_v1(JSONB, TEXT, TEXT, TEXT, TEXT, TEXT) TO ipr_app;

-- p_image NULL removes the signature. The backend has already checked the file type and scanned it.
CREATE OR REPLACE FUNCTION public.set_agent_signature_v1(p_assertion JSONB, p_image BYTEA, p_mime TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_entity UUID;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_MANAGE_AGENT_PROFILE');
    PERFORM auth_internal.verify_actor_role_context(v_actor_id, 'Administrator');

    IF p_image IS NOT NULL THEN
        IF p_mime IS NULL OR p_mime NOT IN ('image/png', 'image/jpeg') THEN
            RAISE EXCEPTION 'VALIDATION_FAILED: The signature must be a PNG or JPEG image';
        END IF;
        IF octet_length(p_image) > 524288 THEN
            RAISE EXCEPTION 'VALIDATION_FAILED: The signature image must be 512 KB or smaller';
        END IF;
    END IF;

    UPDATE public.agent_profile
    SET signature_image = p_image, signature_mime = CASE WHEN p_image IS NULL THEN NULL ELSE p_mime END,
        updated_by_id = v_actor_id, updated_at = clock_timestamp()
    WHERE singleton
    RETURNING entity_id INTO v_entity;

    PERFORM auth_internal.write_audit_v1(v_actor_id,
        CASE WHEN p_image IS NULL THEN 'AGENT_SIGNATURE_REMOVED' ELSE 'AGENT_SIGNATURE_SET' END,
        'AGENT_PROFILE', v_entity, '{}'::jsonb);
END;
$$;
ALTER FUNCTION public.set_agent_signature_v1(JSONB, BYTEA, TEXT) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.set_agent_signature_v1(JSONB, BYTEA, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_agent_signature_v1(JSONB, BYTEA, TEXT) TO ipr_app;

CREATE OR REPLACE FUNCTION public.get_agent_signature_v1(p_assertion JSONB, OUT out_image BYTEA, OUT out_mime VARCHAR)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_VIEW_AGENT_PROFILE');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Legal', 'Administrator']);
    SELECT signature_image, signature_mime INTO out_image, out_mime FROM public.agent_profile WHERE singleton;
END;
$$;
ALTER FUNCTION public.get_agent_signature_v1(JSONB) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.get_agent_signature_v1(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_agent_signature_v1(JSONB) TO ipr_app;

-- ---------------------------------------------------------------------------
-- 3. Filing details of a case
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_patent_filing_details_v1(
    p_assertion JSONB,
    p_patent_application_id UUID,
    p_application_number TEXT,
    p_filing_date DATE
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, auth_internal, public, pg_temp
AS $$
DECLARE
    v_actor_id UUID;
    v_app RECORD;
    v_capacity TEXT;
    v_number TEXT := NULLIF(btrim(COALESCE(p_application_number, '')), '');
BEGIN
    v_actor_id := auth_internal.verify_and_consume_request_assertion_v1(p_assertion, 'OP_SET_FILING_DETAILS');
    PERFORM auth_internal.verify_actor_any_role_context(v_actor_id, ARRAY['Legal', 'Administrator']);

    IF v_number IS NOT NULL AND char_length(v_number) > 128 THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: The application number must be at most 128 characters';
    END IF;
    IF p_filing_date IS NOT NULL AND p_filing_date > CURRENT_DATE THEN
        RAISE EXCEPTION 'VALIDATION_FAILED: The filing date cannot be in the future';
    END IF;

    SELECT * INTO v_app FROM public.patent_applications WHERE id = p_patent_application_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Patent application "%" does not exist', p_patent_application_id;
    END IF;
    v_capacity := auth_internal.case_capacity_v1(v_actor_id, v_app.disclosure_id, v_app.assigned_legal_officer_id);
    IF v_capacity IS NULL OR v_capacity = 'INVENTOR' THEN
        RAISE EXCEPTION 'FORBIDDEN: Not permitted to record filing details for this case' USING ERRCODE = 'insufficient_privilege';
    END IF;

    UPDATE public.patent_applications
    SET application_number = v_number, filing_date = p_filing_date, updated_at = clock_timestamp()
    WHERE id = p_patent_application_id;

    PERFORM auth_internal.write_audit_v1(v_actor_id, 'FILING_DETAILS_SET', 'PATENT_APPLICATION', p_patent_application_id,
        jsonb_build_object('applicationNumber', v_number, 'filingDate', p_filing_date));
END;
$$;
ALTER FUNCTION public.set_patent_filing_details_v1(JSONB, UUID, TEXT, DATE) OWNER TO ipr_definer;
REVOKE ALL ON FUNCTION public.set_patent_filing_details_v1(JSONB, UUID, TEXT, DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_patent_filing_details_v1(JSONB, UUID, TEXT, DATE) TO ipr_app;

COMMIT;
