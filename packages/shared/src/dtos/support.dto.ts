import { z } from 'zod';
import { SUPPORT_TOPICS, ANNOUNCEMENT_AUDIENCES } from '../constants/support.constants.js';

/** Phase 10b: support messages, announcements and the FAQ (migration 027). */

export const SendSupportMessageSchema = z.object({
  topic: z.enum(SUPPORT_TOPICS),
  message: z.string().trim().min(10, 'Write at least 10 characters').max(4000),
  trackingNumber: z.string().trim().max(64).optional().default('')
}).strict();
export type SendSupportMessageDto = z.infer<typeof SendSupportMessageSchema>;

export const ReplySupportMessageSchema = z.object({
  reply: z.string().trim().min(1, 'A reply is required').max(4000)
}).strict();

export const SaveAnnouncementSchema = z.object({
  id: z.string().guid().nullable().optional(),
  title: z.string().trim().min(1, 'A title is required').max(200),
  body: z.string().trim().min(1, 'A message is required').max(5000),
  audience: z.array(z.enum(ANNOUNCEMENT_AUDIENCES)).default([]),
  expiresAt: z.string().datetime({ offset: true }).nullable().optional(),
  isActive: z.boolean().default(true)
}).strict();
export type SaveAnnouncementDto = z.infer<typeof SaveAnnouncementSchema>;

export const SaveFaqItemSchema = z.object({
  id: z.string().guid().nullable().optional(),
  category: z.string().trim().min(1, 'A category is required').max(120),
  question: z.string().trim().min(1, 'A question is required').max(500),
  answer: z.string().trim().min(1, 'An answer is required').max(5000),
  sortOrder: z.number().int().min(-100000).max(100000).default(0),
  isActive: z.boolean().default(true)
}).strict();
export type SaveFaqItemDto = z.infer<typeof SaveFaqItemSchema>;

export interface FaqItemDto { id: string; category: string; question: string; answer: string; sortOrder?: number; isActive?: boolean }
export interface AnnouncementDto { id: string; title: string; body: string; createdAt: string; expiresAt: string | null; audience?: string[]; isActive?: boolean; fileName?: string | null }
export interface MySupportMessageDto { id: string; topic: string; message: string; trackingNumber: string | null; status: 'OPEN' | 'ANSWERED'; reply: string | null; repliedAt: string | null; createdAt: string }
export interface SupportContentDto { faq: FaqItemDto[]; announcements: AnnouncementDto[]; myMessages: MySupportMessageDto[] }
export interface AdminSupportMessageDto extends MySupportMessageDto { senderName: string; senderEmail: string; senderRoles: string[] }
export interface SupportAdminDto { messages: AdminSupportMessageDto[]; announcements: AnnouncementDto[]; faq: FaqItemDto[] }
