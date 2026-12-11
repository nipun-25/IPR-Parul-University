import { z } from 'zod';

/** NAAC and NIRF patent reports (migration 035). */

export const PATENT_REPORT_FORMATS = ['NAAC', 'NIRF'] as const;
export type PatentReportFormat = (typeof PATENT_REPORT_FORMATS)[number];

const optionalDate = z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/, 'Use the format YYYY-MM-DD').optional().default('');
const optionalText = (max: number) => z.string().trim().max(max).optional().default('');

export const SetPublicationDetailsSchema = z.object({
  publicationNumber: optionalText(128),
  publicationDate: optionalDate,
  grantNumber: optionalText(128),
  grantDate: optionalDate,
  applicantName: optionalText(500),
  assigneeName: optionalText(500),
  sourceProofUrl: optionalText(2000).refine((v) => v === '' || /^https?:\/\/\S+$/.test(v), 'The source proof must be a full http or https address')
}).strict();
export type SetPublicationDetailsDto = z.infer<typeof SetPublicationDetailsSchema>;

export const ExportPatentReportSchema = z.object({
  format: z.enum(PATENT_REPORT_FORMATS),
  ids: z.array(z.string().guid()).min(1, 'Select at least one case').max(2000),
  /** NIRF only: the report covers this calendar year and the two before it. */
  endYear: z.number().int().min(2000).max(2100).optional(),
  disciplineName: optionalText(64),
  instituteId: optionalText(32)
}).strict();
export type ExportPatentReportDto = z.infer<typeof ExportPatentReportSchema>;

export interface PatentReportRowDto {
  id: string;
  trackingNumber: string | null;
  title: string;
  currentStage: string;
  applicationNumber: string | null;
  filingDate: string | null;
  publicationNumber: string | null;
  publicationDate: string | null;
  grantNumber: string | null;
  grantDate: string | null;
  applicantName: string | null;
  assigneeName: string | null;
  sourceProofUrl: string | null;
  inventors: string[];
  institutes: string[];
  filedStageOn: string | null;
  publishedStageOn: string | null;
}
