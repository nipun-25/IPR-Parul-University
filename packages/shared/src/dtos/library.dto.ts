import { z } from 'zod';

/** Phase 10b-2: resources and policy documents (migration 028). */

export const LIBRARY_FILE_MAX_BYTES = 15 * 1024 * 1024;
export const LIBRARY_FILE_TYPES = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
} as const;

export const SaveLibraryDocumentSchema = z.object({
  id: z.string().uuid().nullable().optional(),
  category: z.enum(['RESOURCE', 'POLICY']),
  title: z.string().trim().min(1, 'A title is required').max(200),
  description: z.string().trim().max(2000).optional().default(''),
  kind: z.enum(['FILE', 'LINK', 'TEXT']),
  linkUrl: z.string().trim().max(2000).optional().default(''),
  bodyText: z.string().max(100000).optional().default(''),
  versionLabel: z.string().trim().max(64).optional().default(''),
  sortOrder: z.number().int().min(-100000).max(100000).default(0),
  isPublished: z.boolean().default(false)
}).strict().superRefine((d, ctx) => {
  if (d.kind === 'LINK' && !/^https?:\/\/\S+$/.test(d.linkUrl)) ctx.addIssue({ code: 'custom', path: ['linkUrl'], message: 'A link must be a full http or https address' });
  if (d.kind === 'TEXT' && d.bodyText.trim() === '') ctx.addIssue({ code: 'custom', path: ['bodyText'], message: 'The text of the document is required' });
});
export type SaveLibraryDocumentDto = z.infer<typeof SaveLibraryDocumentSchema>;

export interface LibraryDocumentDto {
  id: string;
  category: 'RESOURCE' | 'POLICY';
  title: string;
  description: string;
  kind: 'FILE' | 'LINK' | 'TEXT';
  linkUrl: string | null;
  bodyText?: string | null;
  fileName: string | null;
  fileMime: string | null;
  versionLabel: string;
  sortOrder: number;
  isPublished: boolean;
  updatedAt: string;
}
