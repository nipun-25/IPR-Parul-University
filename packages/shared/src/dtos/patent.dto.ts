import { z } from 'zod';
import { PatentStage } from '../constants/stages.constants.js';

export interface PatentStageHistoryDto {
  id: string;
  patentApplicationId: string;
  stage: PatentStage;
  transitionedBy: string;
  comments: string;
  createdAt: string;
}

export interface PatentApplicationDto {
  id: string;
  disclosureId: string;
  assignedLegalOfficerId: string | null;
  applicationNumber: string | null;
  currentStage: PatentStage;
  currentStageHistoryId: string | null;
  filingDate?: string | null;
  createdAt: string;
  updatedAt: string;
}

export const CreatePatentApplicationSchema = z.object({
  disclosureId: z.string().uuid(),
  assignedLegalOfficerId: z.string().uuid().optional()
}).strict();

export type CreatePatentApplicationDto = z.infer<typeof CreatePatentApplicationSchema>;

export const RecordPatentStageTransitionSchema = z.object({
  toStage: z.string().min(1).max(50),
  transitionReason: z.string().min(1).max(2000)
}).strict();

export type RecordPatentStageTransitionInputDto = z.infer<typeof RecordPatentStageTransitionSchema>;

export interface TransitionPatentStageDto {
  newStage: PatentStage;
  comments: string;
}

export const LEGAL_ASSIGNMENT_TYPES = ['INTERNAL_LEGAL', 'EXTERNAL_LEGAL', 'ADMIN_TAKEOVER'] as const;
export type LegalAssignmentType = (typeof LEGAL_ASSIGNMENT_TYPES)[number];

export const LEGAL_ASSIGNMENT_STATUSES = ['ACTIVE', 'ENDED'] as const;
export type LegalAssignmentStatus = (typeof LEGAL_ASSIGNMENT_STATUSES)[number];

export const AssignDisclosureLegalSchema = z.object({
  assignedUserId: z.string().uuid('Target Legal officer ID must be a valid UUID'),
  assignmentType: z.enum(['INTERNAL_LEGAL', 'EXTERNAL_LEGAL']),
  notes: z.string().trim().max(1000, 'Assignment notes cannot exceed 1000 characters').optional()
}).strict();

export type AssignDisclosureLegalDto = z.infer<typeof AssignDisclosureLegalSchema>;

export const AdminLegalTakeoverSchema = z.object({
  notes: z.string().trim().max(1000, 'Takeover notes cannot exceed 1000 characters').optional()
}).strict();

export type AdminLegalTakeoverDto = z.infer<typeof AdminLegalTakeoverSchema>;

export const AssignPatentLegalOfficerSchema = z.object({
  legalOfficerId: z.string().uuid('Legal officer ID must be a valid UUID').nullable()
}).strict();

export type AssignPatentLegalOfficerDto = z.infer<typeof AssignPatentLegalOfficerSchema>;

export interface DisclosureLegalAssignmentDto {
  id: string;
  disclosureId: string;
  assignedUserId: string;
  assignedUserEmail: string;
  assignedUserName: string;
  assignmentType: LegalAssignmentType;
  status: LegalAssignmentStatus;
  assignedById: string;
  assignedByEmail: string;
  assignedAt: string;
  endedById: string | null;
  endedAt: string | null;
  notes: string | null;
}

export interface PatentApplicationListItemDto extends PatentApplicationDto {
  disclosureTitle: string;
  disclosureTrackingNumber: string | null;
  assignedLegalOfficerName: string | null;
  assignedLegalOfficerClassification: string | null;
}
