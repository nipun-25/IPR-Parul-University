import { describe, it, expect } from 'vitest';
import {
  OPERATION_SCOPES,
  validateScopeAuthorization,
  NotificationListQuerySchema,
  AuditLogQuerySchema,
  AUDIT_ACTIONS,
  CreateAttachmentSchema
} from '../src/index.js';

describe('platform operation scopes (migration 019)', () => {
  it('registers the four new scopes', () => {
    for (const scope of ['OP_VIEW_NOTIFICATIONS', 'OP_MANAGE_NOTIFICATIONS', 'OP_VIEW_AUDIT_LOG', 'OP_DOWNLOAD_ATTACHMENT']) {
      expect(OPERATION_SCOPES).toContain(scope);
    }
  });

  it('every portal role may read and manage its own notifications; Reviewer has no access', () => {
    for (const role of ['Student', 'Faculty', 'Legal', 'Administrator']) {
      expect(validateScopeAuthorization('OP_VIEW_NOTIFICATIONS', 'GET', [role]).valid).toBe(true);
      expect(validateScopeAuthorization('OP_MANAGE_NOTIFICATIONS', 'POST', [role]).valid).toBe(true);
      expect(validateScopeAuthorization('OP_MANAGE_NOTIFICATIONS', 'DELETE', [role]).valid).toBe(true);
    }
    expect(validateScopeAuthorization('OP_VIEW_NOTIFICATIONS', 'GET', ['Reviewer']).valid).toBe(false);
  });

  it('only the Administrator may view the audit log', () => {
    expect(validateScopeAuthorization('OP_VIEW_AUDIT_LOG', 'GET', ['Administrator']).valid).toBe(true);
    for (const role of ['Student', 'Faculty', 'Legal']) {
      expect(validateScopeAuthorization('OP_VIEW_AUDIT_LOG', 'GET', [role]).valid).toBe(false);
    }
    expect(validateScopeAuthorization('OP_VIEW_AUDIT_LOG', 'POST', ['Administrator']).valid).toBe(false);
  });

  it('downloads are GET-only for the four portal roles', () => {
    expect(validateScopeAuthorization('OP_DOWNLOAD_ATTACHMENT', 'GET', ['Legal']).valid).toBe(true);
    expect(validateScopeAuthorization('OP_DOWNLOAD_ATTACHMENT', 'POST', ['Legal']).valid).toBe(false);
  });
});

describe('platform schemas', () => {
  it('applies defaults and limits to the notification query', () => {
    expect(NotificationListQuerySchema.parse({})).toEqual({ limit: 20, offset: 0, unreadOnly: false });
    expect(NotificationListQuerySchema.parse({ limit: '5', offset: '10', unreadOnly: 'true' })).toEqual({ limit: 5, offset: 10, unreadOnly: true });
    expect(NotificationListQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
    expect(NotificationListQuerySchema.safeParse({ unreadOnly: 'yes' }).success).toBe(false);
    expect(NotificationListQuerySchema.safeParse({ extra: '1' }).success).toBe(false);
  });

  it('accepts only known audit actions and ISO dates', () => {
    expect(AuditLogQuerySchema.parse({ action: 'PATENT_STAGE_CHANGED' }).limit).toBe(50);
    expect(AUDIT_ACTIONS).toContain('ATTACHMENT_DOWNLOADED');
    expect(AuditLogQuerySchema.safeParse({ action: 'DROP_TABLE' }).success).toBe(false);
    expect(AuditLogQuerySchema.safeParse({ from: 'yesterday' }).success).toBe(false);
    expect(AuditLogQuerySchema.safeParse({ from: '2026-12-01T00:00:00Z', to: '2026-12-02T00:00:00+05:30' }).success).toBe(true);
  });

  it('the attachment registration no longer requires a client storage path', () => {
    const base = { disclosureId: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11', fileName: 'a.pdf', fileSizeBytes: 10, mimeType: 'application/pdf', sha256Hash: 'a'.repeat(64) };
    expect(CreateAttachmentSchema.safeParse(base).success).toBe(true);
    expect(CreateAttachmentSchema.safeParse({ ...base, storagePath: 'ignored/by/server' }).success).toBe(true);
  });
});
