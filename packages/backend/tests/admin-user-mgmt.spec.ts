import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import argon2 from 'argon2';
import type { Pool } from 'pg';
import {
  InMemoryNonceStore,
  computeSha256,
  signCanonicalAssertion,
  buildCanonicalAssertionString,
  generateCsrfToken,
  LoginSchema
} from '@ipr/shared';
import { createApp } from '../src/app.js';
import type { EmailService } from '../src/services/email.service.js';
import { BackendEnv } from '../src/config/env.config.js';

describe('Migration 014 — Admin User Management, Legal Classification & First-Login Password Change', () => {
  const secretHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const csrfSecret = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
  let nonceStore: InMemoryNonceStore;
  let mockPool: { query: ReturnType<typeof vi.fn>; connect: ReturnType<typeof vi.fn> };
  let mockClient: { query: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn> };
  let sendEmail: ReturnType<typeof vi.fn>;
  let app: ReturnType<typeof createApp>;

  const testEnv: BackendEnv = {
    NODE_ENV: 'test',
    PORT: 4004,
    CORS_ORIGIN: 'http://localhost:3000',
    LOG_LEVEL: 'silent',
    BFF_SHARED_SECRET: secretHex,
    CSRF_SECRET: csrfSecret,
    DB_HOST: 'localhost',
    DB_PORT: 5432,
    DB_NAME: 'ipr_test',
    DB_USER: 'ipr_app',
    DB_PASSWORD: 'secret',
    DB_SSL: false,
    SMTP_HOST: 'smtp.gmail.com',
    SMTP_PORT: 587,
    SMTP_USER: 'test@example.com',
    SMTP_PASSWORD: 'test-password'
  };

  const adminId = '44444444-4444-4444-8444-444444444444';
  const legalId = '55555555-5555-4555-8555-555555555555';
  const studentId = '11111111-1111-4111-8111-111111111111';

  function signHeaders(params: {
    method: 'GET' | 'POST' | 'PATCH';
    path: string;
    queryParams?: string;
    scope: string;
    actorId: string;
    roles: string[];
    body?: unknown;
  }) {
    const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const nonce = 'adm_' + Math.random().toString(36).slice(2) + Date.now();
    const rawBody = params.body !== undefined ? JSON.stringify(params.body) : '';
    const bodyHash = computeSha256(rawBody);
    const canonical = buildCanonicalAssertionString({
      method: params.method,
      canonicalPath: params.path,
      queryParams: params.queryParams ?? '',
      operationScope: params.scope as never,
      actorId: params.actorId,
      roles: params.roles as never,
      timestamp,
      nonce,
      bodyHash
    });
    const signature = signCanonicalAssertion(canonical, secretHex);
    return {
      'X-BFF-Signature': signature,
      'X-BFF-Actor-ID': params.actorId,
      'X-BFF-Roles': params.roles.join(','),
      'X-BFF-Timestamp': timestamp,
      'X-BFF-Nonce': nonce,
      'X-BFF-Operation-Scope': params.scope,
      'X-BFF-Body-Hash': bodyHash
    };
  }

  beforeEach(() => {
    nonceStore = new InMemoryNonceStore();
    mockPool = { query: vi.fn(), connect: vi.fn() };
    // Provisioning runs on a dedicated client inside BEGIN/COMMIT; gateway calls on
    // that client are answered by mockPool.query so existing expectations still apply.
    mockClient = {
      query: vi.fn((sql: string, params?: unknown[]) =>
        /^(BEGIN|COMMIT|ROLLBACK)$/.test(sql) ? Promise.resolve({ rows: [] }) : mockPool.query(sql, params)),
      release: vi.fn()
    };
    mockPool.connect.mockResolvedValue(mockClient);
    sendEmail = vi.fn().mockResolvedValue(undefined);
    app = createApp(testEnv, {
      nonceStore,
      dbPool: mockPool as unknown as Pool,
      csrfSecret,
      emailService: { sendEmail } as unknown as EmailService
    });
  });

  it('Administrator can list users via GET /api/v1/admin/users', async () => {
    mockPool.query.mockResolvedValueOnce({
      rows: [
        {
          id: legalId,
          email: 'counsel@externalfirm.com',
          fullName: 'External Counsel',
          roles: ['Legal'],
          legalClassification: 'EXTERNAL',
          status: 'ACTIVE',
          mustChangePassword: true,
          createdAt: '2026-11-30T00:00:00Z',
          updatedAt: '2026-11-30T00:00:00Z',
          totalCount: '1'
        }
      ]
    });

    const headers = signHeaders({
      method: 'GET',
      path: '/api/v1/admin/users',
      scope: 'OP_ADMIN_MANAGE_USERS',
      actorId: adminId,
      roles: ['Administrator']
    });

    const res = await request(app).get('/api/v1/admin/users').set(headers);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.users).toHaveLength(1);
    expect(res.body.users[0].legalClassification).toBe('EXTERNAL');
    expect(res.body.users[0].mustChangePassword).toBe(true);
    expect(res.body.pagination.totalCount).toBe(1);
  });

  it('Administrator can filter users by legalClassification and rejects invalid classification (400)', async () => {
    mockPool.query.mockResolvedValueOnce({ rows: [] });

    const validHeaders = signHeaders({
      method: 'GET',
      path: '/api/v1/admin/users',
      queryParams: 'legalClassification=EXTERNAL&role=Legal',
      scope: 'OP_ADMIN_MANAGE_USERS',
      actorId: adminId,
      roles: ['Administrator']
    });

    const validRes = await request(app)
      .get('/api/v1/admin/users?role=Legal&legalClassification=EXTERNAL')
      .set(validHeaders);
    expect(validRes.status).toBe(200);
    expect(mockPool.query).toHaveBeenCalledWith(
      expect.stringContaining('auth_internal.list_portal_users_v1'),
      [expect.any(String), null, 'Legal', null, 50, 0, 'EXTERNAL']
    );

    const invalidHeaders = signHeaders({
      method: 'GET',
      path: '/api/v1/admin/users',
      queryParams: 'legalClassification=PARTNER',
      scope: 'OP_ADMIN_MANAGE_USERS',
      actorId: adminId,
      roles: ['Administrator']
    });

    const invalidRes = await request(app)
      .get('/api/v1/admin/users?legalClassification=PARTNER')
      .set(invalidHeaders);
    expect(invalidRes.status).toBe(400);
    expect(invalidRes.body.code).toBe('VALIDATION_FAILED');
  });

  it('Non-Administrator cannot list or provision users (403)', async () => {
    for (const role of ['Student', 'Faculty', 'Legal']) {
      const listHeaders = signHeaders({
        method: 'GET',
        path: '/api/v1/admin/users',
        scope: 'OP_ADMIN_MANAGE_USERS',
        actorId: studentId,
        roles: [role]
      });
      const listRes = await request(app).get('/api/v1/admin/users').set(listHeaders);
      expect(listRes.status).toBe(403);

      const postBody = {
        email: 'legal.internal@paruluniversity.ac.in',
        fullName: 'Internal Legal',
        roles: ['Legal'],
        legalClassification: 'INTERNAL'
      };
      const postHeaders = signHeaders({
        method: 'POST',
        path: '/api/v1/admin/users',
        scope: 'OP_ADMIN_MANAGE_USERS',
        actorId: studentId,
        roles: [role],
        body: postBody
      });
      const postRes = await request(app).post('/api/v1/admin/users').set(postHeaders).send(postBody);
      expect(postRes.status).toBe(403);
    }
    expect(mockPool.query).not.toHaveBeenCalled();
  });

  it('Administrator can provision Internal Legal and External Legal with Argon2id hash only', async () => {
    mockPool.query
      .mockResolvedValueOnce({ rows: [{ user_id: legalId }] })
      .mockResolvedValueOnce({ rows: [{ user_id: '66666666-6666-4666-8666-666666666666' }] });

    const internalBody = {
      email: 'internal.legal@paruluniversity.ac.in',
      fullName: 'Internal Legal Officer',
      roles: ['Legal'],
      legalClassification: 'INTERNAL'
    };
    const res1 = await request(app)
      .post('/api/v1/admin/users')
      .set(signHeaders({
        method: 'POST',
        path: '/api/v1/admin/users',
        scope: 'OP_ADMIN_MANAGE_USERS',
        actorId: adminId,
        roles: ['Administrator'],
        body: internalBody
      }))
      .send(internalBody);

    expect(res1.status).toBe(201);
    expect(res1.body.mustChangePassword).toBe(true);
    expect(res1.body.temporaryPasswordEmailed).toBe(true);
    const hashPassed1 = mockPool.query.mock.calls[0][1][3] as string;
    expect(hashPassed1.startsWith('$argon2id$')).toBe(true);

    // The generated password is emailed to the new officer and matches the stored hash.
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const [to1, subject1, text1] = sendEmail.mock.calls[0] as [string, string, string];
    expect(to1).toBe('internal.legal@paruluniversity.ac.in');
    expect(subject1).toContain('IPR Portal');
    expect(text1).toContain('Internal Legal officer');
    expect(text1).toContain('http://localhost:3000/login');
    const emailedPassword = /Temporary password: (\S+)/.exec(text1)?.[1] ?? '';
    expect(LoginSchema.safeParse({ email: to1, password: emailedPassword }).success).toBe(true);
    expect(await argon2.verify(hashPassed1, emailedPassword)).toBe(true);
    // ...but never returned to the Administrator.
    expect(JSON.stringify(res1.body)).not.toContain(emailedPassword);
    expect(mockClient.query.mock.calls.map((c) => c[0])).toEqual(['BEGIN', expect.stringContaining('admin_provision_user_v1'), 'COMMIT']);
    expect(mockClient.release).toHaveBeenCalled();

    const externalBody = {
      email: 'counsel@externalfirm.com',
      fullName: 'External Patent Counsel',
      roles: ['Legal'],
      legalClassification: 'EXTERNAL'
    };
    const res2 = await request(app)
      .post('/api/v1/admin/users')
      .set(signHeaders({
        method: 'POST',
        path: '/api/v1/admin/users',
        scope: 'OP_ADMIN_MANAGE_USERS',
        actorId: adminId,
        roles: ['Administrator'],
        body: externalBody
      }))
      .send(externalBody);

    expect(res2.status).toBe(201);
    expect(res2.body.mustChangePassword).toBe(true);
    const text2 = sendEmail.mock.calls[1][2] as string;
    expect(text2).toContain('External Legal officer');
    const password2 = /Temporary password: (\S+)/.exec(text2)?.[1] ?? '';
    expect(password2).not.toBe(/Temporary password: (\S+)/.exec(sendEmail.mock.calls[0][2] as string)?.[1]);
  });

  it('rolls back the new account when the welcome email cannot be sent (no account without a delivered password)', async () => {
    mockPool.query.mockResolvedValueOnce({ rows: [{ user_id: legalId }] });
    sendEmail.mockRejectedValueOnce(new Error('EMAIL_DELIVERY_FAILED'));
    const body = { email: 'counsel@externalfirm.com', fullName: 'External Patent Counsel', roles: ['Legal'], legalClassification: 'EXTERNAL' };
    const res = await request(app)
      .post('/api/v1/admin/users')
      .set(signHeaders({ method: 'POST', path: '/api/v1/admin/users', scope: 'OP_ADMIN_MANAGE_USERS', actorId: adminId, roles: ['Administrator'], body }))
      .send(body);
    expect(res.status).toBe(502);
    expect(res.body.code).toBe('EMAIL_DELIVERY_FAILED');
    const statements = mockClient.query.mock.calls.map((c) => c[0]);
    expect(statements).toContain('ROLLBACK');
    expect(statements).not.toContain('COMMIT');
    expect(mockClient.release).toHaveBeenCalled();
  });

  it('rejects an Administrator-supplied password (the server always generates it)', async () => {
    const body = { email: 'counsel@externalfirm.com', fullName: 'External Patent Counsel', roles: ['Legal'], legalClassification: 'EXTERNAL', temporaryPassword: 'TempPassword123!' };
    const res = await request(app)
      .post('/api/v1/admin/users')
      .set(signHeaders({ method: 'POST', path: '/api/v1/admin/users', scope: 'OP_ADMIN_MANAGE_USERS', actorId: adminId, roles: ['Administrator'], body }))
      .send(body);
    expect(res.status).toBe(400);
    expect(mockPool.connect).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('Rejects invalid role/classification combinations and internal non-university emails (400)', async () => {
    const invalidPayloads = [
      // Legal missing classification
      {
        email: 'legal@paruluniversity.ac.in',
        fullName: 'Legal Missing Class',
        roles: ['Legal']
      },
      // Faculty with classification
      {
        email: 'faculty@paruluniversity.ac.in',
        fullName: 'Faculty With Class',
        roles: ['Faculty'],
        legalClassification: 'INTERNAL'
      },
      // Internal Legal with non-parul email
      {
        email: 'internal@gmail.com',
        fullName: 'Internal Gmail',
        roles: ['Legal'],
        legalClassification: 'INTERNAL'
      },
      // Deprecated Reviewer role blocked in provisioning
      {
        email: 'rev@paruluniversity.ac.in',
        fullName: 'Deprecated Reviewer',
        roles: ['Reviewer']
      }
    ];

    for (const payload of invalidPayloads) {
      const res = await request(app)
        .post('/api/v1/admin/users')
        .set(signHeaders({
          method: 'POST',
          path: '/api/v1/admin/users',
          scope: 'OP_ADMIN_MANAGE_USERS',
          actorId: adminId,
          roles: ['Administrator'],
          body: payload
        }))
        .send(payload);
      expect(res.status).toBe(400);
    }
    expect(mockPool.query).not.toHaveBeenCalled();
  });

  it('Enforces PASSWORD_CHANGE_REQUIRED (403) when database gateway rejects temp-password user', async () => {
    mockPool.query.mockRejectedValueOnce(
      Object.assign(
        new Error('PASSWORD_CHANGE_REQUIRED: Temporary password must be changed before accessing protected operations'),
        { code: '42501' }
      )
    );

    const res = await request(app)
      .get('/api/v1/admin/users')
      .set(signHeaders({
        method: 'GET',
        path: '/api/v1/admin/users',
        scope: 'OP_ADMIN_MANAGE_USERS',
        actorId: adminId,
        roles: ['Administrator']
      }));

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
  });

  it('Password change succeeds with valid temp password, rejects wrong current password, and rejects reuse', async () => {
    const tempPass = 'TempPassword123!';
    const newPass = 'PermanentPass456!';
    const tempHash = await argon2.hash(tempPass, { type: argon2.argon2id });
    const sessionId = '77777777-7777-4777-8777-777777777777';
    const rawSessionToken = 'a'.repeat(64);
    const csrfToken = generateCsrfToken(sessionId, csrfSecret);

    // 1. Incorrect current password -> 401
    mockPool.query
      .mockResolvedValueOnce({
        rows: [{
          session_id: sessionId,
          user_id: legalId,
          email: 'counsel@externalfirm.com',
          full_name: 'External Counsel',
          roles: ['Legal'],
          legal_classification: 'EXTERNAL',
          must_change_password: true,
          expires_at: new Date(Date.now() + 60_000).toISOString()
        }]
      })
      .mockResolvedValueOnce({
        rows: [{
          user_id: legalId,
          email: 'counsel@externalfirm.com',
          full_name: 'External Counsel',
          roles: ['Legal'],
          legal_classification: 'EXTERNAL',
          account_status: 'ACTIVE',
          password_hash: tempHash
        }]
      });

    const wrongRes = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', `ipr_session=${rawSessionToken}`)
      .set('X-CSRF-Token', csrfToken)
      .send({ currentPassword: 'WrongPassword1!', newPassword: newPass });
    expect(wrongRes.status).toBe(401);
    expect(wrongRes.body.code).toBe('INVALID_CURRENT_PASSWORD');

    // 2. Reusing temporary password -> 400 PASSWORD_REUSE_FORBIDDEN
    mockPool.query
      .mockResolvedValueOnce({
        rows: [{
          session_id: sessionId,
          user_id: legalId,
          email: 'counsel@externalfirm.com',
          full_name: 'External Counsel',
          roles: ['Legal'],
          legal_classification: 'EXTERNAL',
          must_change_password: true,
          expires_at: new Date(Date.now() + 60_000).toISOString()
        }]
      })
      .mockResolvedValueOnce({
        rows: [{
          user_id: legalId,
          email: 'counsel@externalfirm.com',
          full_name: 'External Counsel',
          roles: ['Legal'],
          legal_classification: 'EXTERNAL',
          account_status: 'ACTIVE',
          password_hash: tempHash
        }]
      });

    const reuseRes = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', `ipr_session=${rawSessionToken}`)
      .set('X-CSRF-Token', csrfToken)
      .send({ currentPassword: tempPass, newPassword: tempPass });
    expect(reuseRes.status).toBe(400);
    expect(reuseRes.body.code).toBe('PASSWORD_REUSE_FORBIDDEN');

    // 3. Valid password change -> 200, clears mustChangePassword, rotates session cookie
    const newSessionId = '88888888-8888-4888-8888-888888888888';
    mockPool.query
      .mockResolvedValueOnce({
        rows: [{
          session_id: sessionId,
          user_id: legalId,
          email: 'counsel@externalfirm.com',
          full_name: 'External Counsel',
          roles: ['Legal'],
          legal_classification: 'EXTERNAL',
          must_change_password: true,
          expires_at: new Date(Date.now() + 60_000).toISOString()
        }]
      })
      .mockResolvedValueOnce({
        rows: [{
          user_id: legalId,
          email: 'counsel@externalfirm.com',
          full_name: 'External Counsel',
          roles: ['Legal'],
          legal_classification: 'EXTERNAL',
          account_status: 'ACTIVE',
          password_hash: tempHash
        }]
      })
      .mockResolvedValueOnce({ rows: [] }) // change_password_v1
      .mockResolvedValueOnce({ rows: [{ session_id: newSessionId }] }); // create_user_session_v1

    const okRes = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', `ipr_session=${rawSessionToken}`)
      .set('X-CSRF-Token', csrfToken)
      .send({ currentPassword: tempPass, newPassword: newPass });

    expect(okRes.status).toBe(200);
    expect(okRes.body.success).toBe(true);
    expect(okRes.body.user.mustChangePassword).toBe(false);
    expect(okRes.body.csrfToken).toBeDefined();
    expect(okRes.headers['set-cookie']?.[0]).toContain('ipr_session=');
  });

  it('Disclosure controller maps PASSWORD_CHANGE_REQUIRED to 403 PASSWORD_CHANGE_REQUIRED while preserving ordinary 42501 DISCLOSURE_ACCESS_DENIED', async () => {
    const disclosureId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

    mockPool.query.mockRejectedValueOnce(
      Object.assign(
        new Error('PASSWORD_CHANGE_REQUIRED: Temporary password must be changed before accessing protected operations'),
        { code: '42501' }
      )
    );
    const pwdRes = await request(app)
      .get(`/api/v1/disclosures/${disclosureId}`)
      .set(signHeaders({
        method: 'GET',
        path: `/api/v1/disclosures/${disclosureId}`,
        scope: 'OP_VIEW_DISCLOSURE',
        actorId: legalId,
        roles: ['Legal']
      }));
    expect(pwdRes.status).toBe(403);
    expect(pwdRes.body.code).toBe('PASSWORD_CHANGE_REQUIRED');

    mockPool.query.mockRejectedValueOnce(
      Object.assign(
        new Error('FORBIDDEN: Actor not authorized to read disclosure'),
        { code: '42501' }
      )
    );
    const permRes = await request(app)
      .get(`/api/v1/disclosures/${disclosureId}`)
      .set(signHeaders({
        method: 'GET',
        path: `/api/v1/disclosures/${disclosureId}`,
        scope: 'OP_VIEW_DISCLOSURE',
        actorId: legalId,
        roles: ['Legal']
      }));
    expect(permRes.status).toBe(403);
    expect(permRes.body.code).toBe('DISCLOSURE_ACCESS_DENIED');
  });

  it('Legal controller maps PASSWORD_CHANGE_REQUIRED to 403 PASSWORD_CHANGE_REQUIRED while preserving ordinary 42501 LEGAL_FORBIDDEN', async () => {
    const disclosureId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const body = { clearanceStatus: 'CLEARED', clearanceNotes: 'Verified clearance' };

    mockPool.query.mockRejectedValueOnce(
      Object.assign(
        new Error('PASSWORD_CHANGE_REQUIRED: Temporary password must be changed before accessing protected operations'),
        { code: '42501' }
      )
    );
    const pwdRes = await request(app)
      .post(`/api/v1/disclosures/${disclosureId}/legal-clearance`)
      .set(signHeaders({
        method: 'POST',
        path: `/api/v1/disclosures/${disclosureId}/legal-clearance`,
        scope: 'OP_LEGAL_CLEARANCE',
        actorId: legalId,
        roles: ['Legal'],
        body
      }))
      .send(body);
    expect(pwdRes.status).toBe(403);
    expect(pwdRes.body.code).toBe('PASSWORD_CHANGE_REQUIRED');

    mockPool.query.mockRejectedValueOnce(
      Object.assign(
        new Error('FORBIDDEN: Only Legal officers may record legal clearance'),
        { code: '42501' }
      )
    );
    const permRes = await request(app)
      .post(`/api/v1/disclosures/${disclosureId}/legal-clearance`)
      .set(signHeaders({
        method: 'POST',
        path: `/api/v1/disclosures/${disclosureId}/legal-clearance`,
        scope: 'OP_LEGAL_CLEARANCE',
        actorId: adminId,
        roles: ['Legal'],
        body
      }))
      .send(body);
    expect(permRes.status).toBe(403);
    expect(permRes.body.code).toBe('LEGAL_FORBIDDEN');
  });

  it('Administrator can update Legal classification and account status via PATCH /api/v1/admin/users/:id', async () => {
    const updateBody = {
      roles: ['Legal'],
      legalClassification: 'EXTERNAL',
      status: 'DEACTIVATED'
    };

    mockPool.query.mockResolvedValueOnce({
      rows: [
        {
          id: legalId,
          email: 'legal.internal@paruluniversity.ac.in',
          fullName: 'Internal Counsel',
          roles: ['Legal'],
          legalClassification: 'EXTERNAL',
          status: 'DEACTIVATED',
          updatedAt: '2026-11-30T10:30:00Z'
        }
      ]
    });

    const headers = signHeaders({
      method: 'PATCH',
      path: `/api/v1/admin/users/${legalId}`,
      scope: 'OP_ADMIN_MANAGE_USERS',
      actorId: adminId,
      roles: ['Administrator'],
      body: updateBody
    });

    const res = await request(app)
      .patch(`/api/v1/admin/users/${legalId}`)
      .set(headers)
      .send(updateBody);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.user.legalClassification).toBe('EXTERNAL');
    expect(res.body.user.status).toBe('DEACTIVATED');
    expect(mockPool.query).toHaveBeenCalledWith(
      expect.stringContaining('auth_internal.admin_update_user_v1'),
      [expect.any(String), legalId, ['Legal'], 'EXTERNAL', 'DEACTIVATED']
    );
  });

  it('PATCH /api/v1/admin/users/:id rejects invalid roles, non-Legal classification, non-Admin callers, and maps last-admin / self-deactivation to 403', async () => {
    // 1. Non-Administrator rejected
    const nonAdminBody = { status: 'SUSPENDED' };
    const nonAdminRes = await request(app)
      .patch(`/api/v1/admin/users/${legalId}`)
      .set(signHeaders({
        method: 'PATCH',
        path: `/api/v1/admin/users/${legalId}`,
        scope: 'OP_ADMIN_MANAGE_USERS',
        actorId: studentId,
        roles: ['Faculty'],
        body: nonAdminBody
      }))
      .send(nonAdminBody);
    expect(nonAdminRes.status).toBe(403);

    // 2. Unsupported role INTERNAL_LEGAL rejected (400)
    const badRoleBody = { roles: ['INTERNAL_LEGAL'] };
    const badRoleRes = await request(app)
      .patch(`/api/v1/admin/users/${legalId}`)
      .set(signHeaders({
        method: 'PATCH',
        path: `/api/v1/admin/users/${legalId}`,
        scope: 'OP_ADMIN_MANAGE_USERS',
        actorId: adminId,
        roles: ['Administrator'],
        body: badRoleBody
      }))
      .send(badRoleBody);
    expect(badRoleRes.status).toBe(400);

    // 3. Non-Legal account with legalClassification rejected (400)
    const nonLegalClassBody = { roles: ['Faculty'], legalClassification: 'INTERNAL' };
    const nonLegalClassRes = await request(app)
      .patch(`/api/v1/admin/users/${studentId}`)
      .set(signHeaders({
        method: 'PATCH',
        path: `/api/v1/admin/users/${studentId}`,
        scope: 'OP_ADMIN_MANAGE_USERS',
        actorId: adminId,
        roles: ['Administrator'],
        body: nonLegalClassBody
      }))
      .send(nonLegalClassBody);
    expect(nonLegalClassRes.status).toBe(400);

    // 4. FORBIDDEN_LAST_ADMIN mapped to 403 ADMIN_FORBIDDEN
    const lastAdminBody = { status: 'DEACTIVATED' };
    mockPool.query.mockRejectedValueOnce(
      Object.assign(new Error('FORBIDDEN_LAST_ADMIN: Cannot remove or deactivate the last active Administrator account'), {
        code: '42501'
      })
    );
    const lastAdminRes = await request(app)
      .patch(`/api/v1/admin/users/${adminId}`)
      .set(signHeaders({
        method: 'PATCH',
        path: `/api/v1/admin/users/${adminId}`,
        scope: 'OP_ADMIN_MANAGE_USERS',
        actorId: adminId,
        roles: ['Administrator'],
        body: lastAdminBody
      }))
      .send(lastAdminBody);
    expect(lastAdminRes.status).toBe(403);
    expect(lastAdminRes.body.code).toBe('ADMIN_FORBIDDEN');
  });
});
