-- Expand patent_stage_documents.doc_type to support all 7 lifecycle stages
BEGIN;

ALTER TABLE public.patent_stage_documents
  DROP CONSTRAINT IF EXISTS patent_stage_documents_doc_type_check;

ALTER TABLE public.patent_stage_documents
  ADD CONSTRAINT patent_stage_documents_doc_type_check
  CHECK (doc_type IN (
    'PATSEER_REPORT',
    'DRAFTED_FORM2',
    'PAYMENT_RECEIPT',
    'PUBLISHED_PATENT',
    'FER_REPORT',
    'FER_REPLY',
    'HEARING_DOCUMENT',
    'GRANTED_DOCUMENT'
  ));

COMMIT;
