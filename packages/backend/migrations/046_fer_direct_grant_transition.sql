-- Allow direct transition from FER to GRANTED (skipping Hearing when not required)
BEGIN;

INSERT INTO public.patent_stage_allowed_transitions (from_stage, to_stage)
VALUES ('FER', 'GRANTED')
ON CONFLICT DO NOTHING;

COMMIT;
