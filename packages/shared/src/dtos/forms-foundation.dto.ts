import { z } from 'zod';

/** Phase 8a: institutes, patent-agent profile and case filing details (migration 022). */

export interface InstituteDto {
  id: string;
  name: string;
  addressLine: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  country: string;
  isActive: boolean;
}

const optionalText = (max: number) => z.string().trim().max(max).optional().default('');

export const SaveInstituteSchema = z.object({
  id: z.string().uuid().nullable().optional(),
  name: z.string().trim().min(1, 'The institute name is required').max(255),
  addressLine: optionalText(500),
  city: optionalText(120),
  state: optionalText(120),
  pincode: z.string().trim().regex(/^([0-9]{6})?$/, 'The pincode must be 6 digits').optional().default(''),
  isActive: z.boolean().default(true)
}).strict();
export type SaveInstituteDto = z.infer<typeof SaveInstituteSchema>;

export interface AgentProfileDto {
  fullName: string | null;
  registrationNumber: string | null;
  mobile: string | null;
  email: string | null;
  addressForService: string | null;
  hasSignature: boolean;
  updatedAt: string;
}

export const SaveAgentProfileSchema = z.object({
  fullName: optionalText(200),
  registrationNumber: optionalText(64),
  mobile: z.string().trim().regex(/^(\+?[0-9][0-9 -]{6,30})?$/, 'Enter a valid mobile number').optional().default(''),
  email: z.string().trim().max(255).email('Enter a valid email address').or(z.literal('')).optional().default(''),
  addressForService: optionalText(1000)
}).strict();
export type SaveAgentProfileDto = z.infer<typeof SaveAgentProfileSchema>;

export const SetFilingDetailsSchema = z.object({
  applicationNumber: optionalText(128),
  /** YYYY-MM-DD, or empty to clear. */
  filingDate: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/, 'Use the format YYYY-MM-DD').optional().default('')
}).strict();
export type SetFilingDetailsDto = z.infer<typeof SetFilingDetailsSchema>;

export const SIGNATURE_MAX_BYTES = 524288;
