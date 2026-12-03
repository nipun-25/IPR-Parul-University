import { describe, it, expect, vi, afterEach } from 'vitest';
import { CreateDraftDisclosureSchema, UpdateDraftDisclosureSchema, ProvisionalPIDCSDraftSnapshotSchema } from '@ipr/shared';
import {
  applyUpload,
  buildDraftPayload,
  checkFile,
  emptyInventor,
  hydrateForm,
  initialFormState,
  reconcileAttachments,
  resolveMimeType,
  uncleanFiles,
  uploadAttachment,
  validateForDraft,
  validateForSubmit,
  validateStep,
  MODE_OF_FILING_OPTIONS,
  PayloadError,
  type FormState,
  type UploadedFile
} from '../src/components/student/disclosure-form-model';

const USER_ID = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
const SHA = 'a'.repeat(64);
const upload = (id: string, category = 'Graph', scanStatus = 'CLEAN'): UploadedFile => ({
  attachmentId: id,
  fileName: `${category}.pdf`,
  fileSizeBytes: 2048,
  mimeType: 'application/pdf',
  sha256Checksum: SHA,
  category,
  scanStatus
});

function completeForm(): FormState {
  const f = initialFormState();
  const primary = {
    ...f.inventors[0],
    portalUserId: USER_ID,
    enrollmentNumber: '2203031050001',
    firstName: 'Rahul',
    middleName: 'K',
    lastName: 'Patel',
    institute: 'PIET',
    email: 'rahul@paruluniversity.ac.in',
    mobile: '9876543210',
    address: '12 Test Road', city: 'Vadodara', state: 'Gujarat', pincode: '391760', country: 'Test Country', nationality: 'Test Nationality',
    signature: upload('11111111-1111-4111-8111-111111111111', 'Inventor Signature')
  };
  const internalCo = { ...emptyInventor('internal'), enrollmentNumber: '2203031050002', firstName: 'Asha', lastName: 'Shah', email: 'asha@paruluniversity.ac.in', mobile: '9876500000', institute: 'PIT', address: '12 Test Road', city: 'Vadodara', state: 'Gujarat', pincode: '391760', country: 'Test Country', nationality: 'Test Nationality', signature: upload('22222222-2222-4222-8222-222222222222', 'Inventor Signature') };
  const external = { ...emptyInventor('external'), firstName: 'John', lastName: 'Doe', email: 'john@example.org', mobile: '+44 7700 900000', institute: 'Example Labs', designation: 'Scientist', address: '1 Test Lane', city: 'London', state: 'England', pincode: '123456', country: 'Test Country', nationality: 'Test Nationality', activeMou: 'yes' as const, signature: upload('33333333-3333-4333-8333-333333333333', 'Inventor Signature') };
  return {
    ...f,
    inventors: [primary, internalCo, external],
    title: 'Smart Irrigation Controller',
    modeOfFiling: 'Parul University',
    sourceOfInvention: 'UG',
    inventionRelatedTo: 'Product',
    industrialApplication: 'Agriculture',
    publicDisclosure: 'no',
    objective: 'Save water',
    problemAddressed: 'Fields are over-watered',
    researchGap: 'No low-cost soil-adaptive schedule exists',
    collaboratingInstitute: 'no',
    novelty: 'Adaptive soil model',
    keywords: 'irrigation, IoT',
    trlLevel: 'TRL 4',
    background: 'Farms waste water',
    results: '30% less water',
    priorArt: { Patent: 'US123' },
    documents: [upload('44444444-4444-4444-8444-444444444444', 'Specification / Write-up')],
    royaltyUsed: 'no'
  };
}

describe('buildDraftPayload', () => {
  it('passes the shared create, update and draft-snapshot schemas with internal and external co-inventors', () => {
    const payload = buildDraftPayload(completeForm(), 'Student');
    expect(CreateDraftDisclosureSchema.safeParse(payload).success).toBe(true);
    expect(UpdateDraftDisclosureSchema.safeParse(payload).success).toBe(true);
    const snapshot = ProvisionalPIDCSDraftSnapshotSchema.safeParse(payload.pidcsData);
    expect(snapshot.success, JSON.stringify(snapshot.success ? null : snapshot.error.issues)).toBe(true);
  });

  it('persists every inventor detail, not just identity fields', () => {
    const inventors = buildDraftPayload(completeForm(), 'Student').pidcsData.inventors as Array<Record<string, unknown>>;
    expect(inventors[0]).toMatchObject({ portalUserId: USER_ID, isPrimary: true, externalName: null, enrollmentNumber: '2203031050001', firstName: 'Rahul', middleName: 'K', lastName: 'Patel', mobile: '9876543210', institute: 'PIET', address: '12 Test Road', city: 'Vadodara', state: 'Gujarat', pincode: '391760', country: 'Test Country', nationality: 'Test Nationality', cityState: 'Vadodara, Gujarat', inventorType: 'internal' });
    expect((inventors[0].signature as UploadedFile).attachmentId).toBe('11111111-1111-4111-8111-111111111111');
    expect(inventors[1]).toMatchObject({ portalUserId: null, externalName: 'Asha Shah', externalOrganization: 'PIT', inventorType: 'internal', enrollmentNumber: '2203031050002' });
    expect(inventors[2]).toMatchObject({ portalUserId: null, externalName: 'John Doe', externalOrganization: 'Example Labs', inventorType: 'external', designation: 'Scientist', activeMou: 'yes' });
  });

  it('drops the enrollment number for Faculty', () => {
    const inventors = buildDraftPayload(completeForm(), 'Faculty').pidcsData.inventors as Array<Record<string, unknown>>;
    expect(inventors.every((i) => i.enrollmentNumber === '')).toBe(true);
  });

  it('lists every uploaded file (documents and signatures) as PIDCS attachments', () => {
    const attachments = buildDraftPayload(completeForm(), 'Student').pidcsData.attachments as Array<{ id: string }>;
    expect(attachments.map((a) => a.id).sort()).toEqual([
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
      '33333333-3333-4333-8333-333333333333',
      '44444444-4444-4444-8444-444444444444'
    ]);
  });

  it('produces a valid payload for a partial draft (title only)', () => {
    const f = initialFormState();
    f.inventors[0].portalUserId = USER_ID;
    f.title = 'Early idea';
    const payload = buildDraftPayload(f, 'Faculty');
    expect(CreateDraftDisclosureSchema.safeParse(payload).success).toBe(true);
    expect(payload.pidcsData).not.toHaveProperty('abstract');
  });

  it('refuses to build a payload without a session user for the primary inventor', () => {
    const f = completeForm();
    f.inventors[0].portalUserId = '';
    expect(() => buildDraftPayload(f, 'Student')).toThrow(PayloadError);
  });

  it('refuses a co-inventor with no name or email instead of sending an all-null inventor', () => {
    const f = completeForm();
    f.inventors.push(emptyInventor('internal'));
    expect(() => buildDraftPayload(f, 'Student')).toThrow(/Inventor 4/);
  });
});

describe('hydrateForm', () => {
  it('round-trips a saved payload without losing data', () => {
    const original = completeForm();
    const { pidcsData, title } = buildDraftPayload(original, 'Student');
    const { form, droppedFileNames } = hydrateForm(JSON.parse(JSON.stringify(pidcsData)), title);
    expect(droppedFileNames).toEqual([]);
    expect(form.inventors.map((i) => ({ ...i }))).toEqual(original.inventors.map((i, idx) => ({ ...i, designation: idx === 2 ? i.designation : '', activeMou: idx === 2 ? i.activeMou : '' })));
    expect(form.priorArt).toEqual(original.priorArt);
    expect(form.documents).toEqual(original.documents);
    // Re-saving the rehydrated form still passes the schema.
    expect(CreateDraftDisclosureSchema.safeParse(buildDraftPayload(form, 'Student')).success).toBe(true);
  });

  it('splits a legacy combined City, State value when rehydrating', () => {
    const { pidcsData, title } = buildDraftPayload(completeForm(), 'Student');
    const raw = JSON.parse(JSON.stringify(pidcsData));
    delete raw.inventors[0].city;
    delete raw.inventors[0].state;
    raw.inventors[0].cityState = 'Vadodara, Gujarat';
    const { form } = hydrateForm(raw, title);
    expect(form.inventors[0]).toMatchObject({ city: 'Vadodara', state: 'Gujarat' });
  });

  it('rehydrates a legacy snapshot (identity-only inventors, filename-only files) without throwing', () => {
    const legacy = {
      title: 'Old draft',
      objective: 'Obj',
      inventors: [
        { id: '55555555-5555-4555-8555-555555555555', portalUserId: USER_ID, externalName: null, externalEmail: null, externalOrganization: null, isPrimary: true },
        { id: '66666666-6666-4666-8666-666666666666', portalUserId: null, externalName: 'Jane Q Public', externalEmail: 'jane@example.org', externalOrganization: 'ACME', isPrimary: false }
      ],
      documents: [{ fileName: 'diagram.svg', fileSizeBytes: 10, category: 'Graph' }],
      priorArt: { Blog: 'x' }
    };
    const { form, droppedFileNames } = hydrateForm(legacy, 'Old draft');
    expect(droppedFileNames).toEqual(['diagram.svg']);
    expect(form.documents).toEqual([]);
    expect(form.inventors[0]).toMatchObject({ type: 'internal', portalUserId: USER_ID, firstName: '', email: '' });
    expect(form.inventors[1]).toMatchObject({ type: 'external', firstName: 'Jane', middleName: 'Q', lastName: 'Public', email: 'jane@example.org', institute: 'ACME' });
    expect(() => validateStep(form, 1)).not.toThrow();
    expect(form.priorArt).toEqual({ Blog: 'x' });
  });

  it('puts the primary inventor first', () => {
    const { form } = hydrateForm({ inventors: [
      { id: '66666666-6666-4666-8666-666666666666', portalUserId: null, externalName: 'A B', externalEmail: 'a@b.co', externalOrganization: 'X', isPrimary: false },
      { id: '55555555-5555-4555-8555-555555555555', portalUserId: USER_ID, externalName: null, externalEmail: null, externalOrganization: null, isPrimary: true }
    ] }, 't');
    expect(form.inventors[0].portalUserId).toBe(USER_ID);
  });
});

describe('reconcileAttachments', () => {
  it('applies server scan status and drops abandoned or unknown files', () => {
    const f = completeForm();
    f.documents.push(upload('77777777-7777-4777-8777-777777777777'));
    const next = reconcileAttachments(f, [
      { id: '11111111-1111-4111-8111-111111111111', scanStatus: 'CLEAN' },
      { id: '22222222-2222-4222-8222-222222222222', scanStatus: 'PENDING_SCAN' },
      { id: '44444444-4444-4444-8444-444444444444', scanStatus: 'ABANDONED' },
      { id: '77777777-7777-4777-8777-777777777777', scanStatus: 'INFECTED' }
    ]);
    expect(next.documents.map((d) => d.attachmentId)).toEqual(['77777777-7777-4777-8777-777777777777']);
    expect(next.inventors[1].signature?.scanStatus).toBe('PENDING_SCAN');
    expect(next.inventors[2].signature).toBeNull();
    expect(uncleanFiles(next).map((u) => u.attachmentId).sort()).toEqual(['22222222-2222-4222-8222-222222222222', '77777777-7777-4777-8777-777777777777']);
  });
});

describe('validation', () => {
  it('accepts a complete form for submission only once confirmed', () => {
    expect(validateForSubmit(completeForm(), false)).toMatchObject({ step: 4 });
    expect(validateForSubmit(completeForm(), true)).toBeNull();
  });

  it('checks every stage on submit, not just stage 2', () => {
    const f = completeForm();
    f.inventors[1].mobile = '';
    expect(validateForSubmit(f, true)).toMatchObject({ step: 1 });
    const g = completeForm();
    g.background = '';
    expect(validateForSubmit(g, true)).toMatchObject({ step: 3 });
  });

  it('requires a supporting document and inventor signatures, counting queued files', () => {
    const f = completeForm();
    f.documents = [];
    f.inventors[0].signature = null;
    expect(validateStep(f, 3).documents).toBeDefined();
    expect(validateStep(f, 1)['inventor-0-signature']).toBeDefined();
    const file = new File(['x'], 'spec.pdf', { type: 'application/pdf' });
    const pending = [
      { key: 'a', file, target: { kind: 'document' as const, category: 'Graph' } },
      { key: 'b', file, target: { kind: 'signature' as const, inventorId: f.inventors[0].id } }
    ];
    expect(validateStep(f, 3, pending).documents).toBeUndefined();
    expect(validateStep(f, 1, pending)['inventor-0-signature']).toBeUndefined();
  });

  it('rejects duplicate inventor emails', () => {
    const f = completeForm();
    f.inventors[2].email = f.inventors[1].email.toUpperCase();
    expect(validateStep(f, 1).inventors).toBeDefined();
  });

  it('requires address, city, state, pincode and nationality for every inventor, and an institute for Parul inventors', () => {
    const f = completeForm();
    f.inventors[1] = { ...f.inventors[1], address: '', city: '', state: '', pincode: '12', country: '', nationality: '', institute: '' };
    const e = validateStep(f, 1);
    expect(e['inventor-1-address']).toBeDefined();
    expect(e['inventor-1-city']).toBeDefined();
    expect(e['inventor-1-state']).toBeDefined();
    expect(e['inventor-1-pincode']).toMatch(/6 digits/);
    expect(e['inventor-1-nationality']).toBeDefined();
    expect(e['inventor-1-country']).toBeDefined();
    expect(e['inventor-1-institute']).toBeDefined();
    expect(e['inventor-0-address']).toBeUndefined();
  });

  it('keeps the institute optional wording off external inventors but still requires it', () => {
    const f = completeForm();
    f.inventors[2] = { ...f.inventors[2], institute: '' };
    expect(validateStep(f, 1)['inventor-2-institute']).toBe('Institute is required');
  });

  it('needs only a title and identifiable co-inventors to save a draft', () => {
    const f = initialFormState();
    expect(validateForDraft(f).title).toBeDefined();
    f.title = 'x';
    expect(validateForDraft(f)).toEqual({});
  });
});

describe('file rules', () => {
  it('match the backend whitelist and 25 MB limit', () => {
    expect(resolveMimeType('a.ZIP')).toBe('application/zip');
    expect(resolveMimeType('a.svg')).toBeNull();
    expect(checkFile({ name: 'clip.mkv', size: 10 }, { kind: 'prototype' })).toMatch(/not a permitted type/);
    expect(checkFile({ name: 'a.pdf', size: 26214401 }, { kind: 'document', category: 'Graph' })).toMatch(/25 MB/);
    expect(checkFile({ name: 'a.zip', size: 10 }, { kind: 'signature', inventorId: 'x' })).toMatch(/signature/i);
    expect(checkFile({ name: 'a.jpeg', size: 10 }, { kind: 'signature', inventorId: 'x' })).toBeNull();
  });
});

describe('prototype video (feature 4)', () => {
  it('accepts MP4, WebM and MOV for the Working Prototype only, within the 25 MB limit', () => {
    expect(resolveMimeType('demo.mp4')).toBe('video/mp4');
    expect(resolveMimeType('demo.WEBM')).toBe('video/webm');
    expect(resolveMimeType('demo.mov')).toBe('video/quicktime');
    for (const name of ['demo.mp4', 'demo.webm', 'demo.mov']) {
      expect(checkFile({ name, size: 1000 }, { kind: 'prototype' })).toBeNull();
      expect(checkFile({ name, size: 1000 }, { kind: 'document', category: 'Graph' })).toMatch(/Working Prototype/);
      expect(checkFile({ name, size: 1000 }, { kind: 'signature', inventorId: 'x' })).toMatch(/Working Prototype/);
      expect(checkFile({ name, size: 1000 }, { kind: 'mou' })).toMatch(/Working Prototype/);
    }
    expect(checkFile({ name: 'big.mp4', size: 26214401 }, { kind: 'prototype' })).toMatch(/25 MB/);
  });

  it('registers and uploads a video with its real MIME type', async () => {
    const calls: Array<{ url: string; type: string | null }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      calls.push({ url, type: headers['Content-Type'] });
      return new Response(JSON.stringify(url.endsWith('/attachments') ? { attachmentId: '55555555-5555-4555-8555-555555555555' } : { scanStatus: 'CLEAN' }), { status: 200 });
    }));
    const file = new File([new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70])], 'demo.mp4', { type: 'video/mp4' });
    const done = await uploadAttachment(file, '66666666-6666-4666-8666-666666666666', 'Working Prototype', 'csrf');
    expect(done).toMatchObject({ fileName: 'demo.mp4', mimeType: 'video/mp4', scanStatus: 'CLEAN' });
    expect(calls.map((c) => c.type)).toEqual(['application/json', 'video/mp4']);
    vi.unstubAllGlobals();
  });
});

describe('extra form fields (feature 3)', () => {
  it('requires the problem addressed, the research gap and the collaboration answer', () => {
    const f = completeForm();
    f.problemAddressed = ' ';
    f.researchGap = '';
    f.collaboratingInstitute = '';
    expect(validateStep(f, 2)).toMatchObject({
      problemAddressed: expect.any(String),
      researchGap: expect.any(String),
      collaboratingInstitute: expect.any(String)
    });
    expect(validateStep(completeForm(), 2)).toEqual({});
  });

  it('needs the institute name and the MOU proof when a collaborating institute is involved', () => {
    const f = completeForm();
    f.collaboratingInstitute = 'yes';
    expect(validateStep(f, 2)).toMatchObject({ collaboratingInstituteName: expect.any(String), mouProof: expect.any(String) });
    f.collaboratingInstituteName = 'Example University';
    // A queued file counts as the proof; an uploaded one does too.
    expect(validateStep(f, 2, [{ key: 'k', file: new File(['x'], 'mou.pdf'), target: { kind: 'mou' } }])).toEqual({});
    f.mouProof = upload('77777777-7777-4777-8777-777777777777', 'Collaboration MOU Proof');
    expect(validateStep(f, 2)).toEqual({});
  });

  it('saves the new fields and their MOU proof, and reads them back', () => {
    const f = completeForm();
    f.collaboratingInstitute = 'yes';
    f.collaboratingInstituteName = ' Example University ';
    f.mouProof = upload('77777777-7777-4777-8777-777777777777', 'Collaboration MOU Proof');
    f.inventors[0].misId = ' MIS-1234 ';
    f.inventors[0].department = ' Computer Science ';
    f.inventors[2].misId = 'should-not-be-kept'; // external inventors have no MIS ID or department
    f.inventors[2].department = 'nor-this';
    const payload = buildDraftPayload(f, 'Faculty');
    const data = payload.pidcsData as Record<string, unknown> & { inventors: Array<Record<string, unknown>>; attachments: Array<{ id: string }> };
    expect(data).toMatchObject({ problemAddressed: 'Fields are over-watered', researchGap: 'No low-cost soil-adaptive schedule exists', collaboratingInstitute: 'yes', collaboratingInstituteName: 'Example University' });
    expect(data.inventors[0]).toMatchObject({ misId: 'MIS-1234', department: 'Computer Science' });
    expect(data.inventors[2]).toMatchObject({ misId: '', department: '' });
    expect(data.attachments.map((a) => a.id)).toContain('77777777-7777-4777-8777-777777777777');
    expect(ProvisionalPIDCSDraftSnapshotSchema.safeParse(data).success).toBe(true);

    const back = hydrateForm(JSON.parse(JSON.stringify(data)), f.title).form;
    expect(back).toMatchObject({ problemAddressed: 'Fields are over-watered', researchGap: 'No low-cost soil-adaptive schedule exists', collaboratingInstitute: 'yes', collaboratingInstituteName: 'Example University' });
    expect(back.mouProof?.attachmentId).toBe('77777777-7777-4777-8777-777777777777');
    expect(back.inventors[0]).toMatchObject({ misId: 'MIS-1234', department: 'Computer Science' });
  });

  it('keeps the MIS ID for faculty only, and the enrollment number for students only', () => {
    const f = completeForm();
    f.inventors[0].misId = 'MIS-1234';
    f.inventors[0].enrollmentNumber = 'EN-77';
    const student = buildDraftPayload(f, 'Student').pidcsData as { inventors: Array<Record<string, unknown>> };
    expect(student.inventors[0]).toMatchObject({ misId: '', enrollmentNumber: 'EN-77' });
    const faculty = buildDraftPayload(f, 'Faculty').pidcsData as { inventors: Array<Record<string, unknown>> };
    expect(faculty.inventors[0]).toMatchObject({ misId: 'MIS-1234', enrollmentNumber: '' });
  });

  it('accepts only the three modes of filing', () => {
    expect(MODE_OF_FILING_OPTIONS).toEqual(['Parul University', 'SSIP', 'Personal']);
    const f = completeForm();
    f.modeOfFiling = 'Complete Patent';
    expect(validateStep(f, 2).modeOfFiling).toBeTruthy();
    f.modeOfFiling = 'SSIP';
    expect(validateStep(f, 2).modeOfFiling).toBeUndefined();
    expect(hydrateForm({ title: 'x', modeOfFiling: 'Copyright' }, 'x').form.modeOfFiling).toBe('');
    expect(hydrateForm({ title: 'x', modeOfFiling: 'Personal' }, 'x').form.modeOfFiling).toBe('Personal');
  });

  it('drops the institute name and proof when the answer is No (the proof key is cleared for the merge patch)', () => {
    const f = completeForm();
    f.collaboratingInstitute = 'no';
    f.collaboratingInstituteName = 'Leftover';
    f.mouProof = upload('77777777-7777-4777-8777-777777777777', 'Collaboration MOU Proof');
    const data = buildDraftPayload(f, 'Student').pidcsData as Record<string, unknown>;
    expect(data.collaboratingInstituteName).toBe('');
    expect(data.mouProof).toBeNull();
  });

  it('puts an uploaded MOU proof in its slot and removes it when the server says it was abandoned', () => {
    const proof = upload('77777777-7777-4777-8777-777777777777', 'Collaboration MOU Proof');
    const placed = applyUpload(completeForm(), { kind: 'mou' }, proof);
    expect(placed.mouProof?.attachmentId).toBe(proof.attachmentId);
    expect(reconcileAttachments(placed, [{ id: proof.attachmentId, scanStatus: 'ABANDONED' }]).mouProof).toBeNull();
    expect(reconcileAttachments(placed, [{ id: proof.attachmentId, scanStatus: 'CLEAN' }]).mouProof?.scanStatus).toBe('CLEAN');
  });

  it('leaves older drafts without the new fields blank', () => {
    const { form } = hydrateForm({ title: 'Old draft' }, 'Old draft');
    expect(form).toMatchObject({ problemAddressed: '', researchGap: '', collaboratingInstitute: '', collaboratingInstituteName: '', mouProof: null });
  });
});

describe('uploadAttachment', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('registers metadata, uploads the bytes and returns the server attachment ID and scan status', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (url === '/api/bff/attachments') return new Response(JSON.stringify({ attachmentId: '88888888-8888-4888-8888-888888888888' }), { status: 201 });
      return new Response(JSON.stringify({ scanStatus: 'CLEAN' }), { status: 200 });
    }));
    const file = new File(['hello'], 'spec.zip', { type: 'application/x-zip-compressed' });
    const result = await uploadAttachment(file, '99999999-9999-4999-8999-999999999999', 'Graph', 'csrf-1');

    expect(result).toMatchObject({ attachmentId: '88888888-8888-4888-8888-888888888888', mimeType: 'application/zip', scanStatus: 'CLEAN', category: 'Graph' });
    expect(result.sha256Checksum).toBe('2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
    const reg = JSON.parse(String(calls[0].init.body));
    expect(reg).toMatchObject({ disclosureId: '99999999-9999-4999-8999-999999999999', fileName: 'spec.zip', fileSizeBytes: 5, mimeType: 'application/zip', sha256Hash: result.sha256Checksum });
    expect(calls[1].url).toBe('/api/bff/attachments/88888888-8888-4888-8888-888888888888/upload');
    expect((calls[1].init.headers as Record<string, string>)['Content-Type']).toBe('application/zip');
    expect((calls[1].init.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-1');
  });

  it('surfaces the server error and never invents an attachment ID', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ detail: 'Only primary inventor may upload attachments' }), { status: 403 })));
    const file = new File(['x'], 'a.pdf');
    await expect(uploadAttachment(file, '99999999-9999-4999-8999-999999999999', 'Graph', '')).rejects.toThrow('Only primary inventor');
  });

  it('releases the registration when the upload is refused, so no invisible pending file blocks submission', async () => {
    const id = '88888888-8888-4888-8888-888888888888';
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(url);
      if (url === '/api/bff/attachments') return new Response(JSON.stringify({ attachmentId: id }), { status: 201 });
      if (url === `/api/bff/attachments/${id}/upload`) return new Response(JSON.stringify({ detail: 'The antivirus scanner is not available right now, so the file was not accepted. Please try again shortly.' }), { status: 503 });
      return new Response('{}', { status: 200 });
    }));
    await expect(uploadAttachment(new File(['x'], 'a.pdf'), '99999999-9999-4999-8999-999999999999', 'Graph', 'csrf')).rejects.toThrow('antivirus scanner');
    expect(calls).toContain(`/api/bff/attachments/${id}/abandon`);
  });

  it('releases the registration when the upload request itself fails', async () => {
    const id = '88888888-8888-4888-8888-888888888888';
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(url);
      if (url === '/api/bff/attachments') return new Response(JSON.stringify({ attachmentId: id }), { status: 201 });
      if (url === `/api/bff/attachments/${id}/upload`) throw new TypeError('network down');
      return new Response('{}', { status: 200 });
    }));
    await expect(uploadAttachment(new File(['x'], 'a.pdf'), '99999999-9999-4999-8999-999999999999', 'Graph', 'csrf')).rejects.toThrow('network down');
    expect(calls).toContain(`/api/bff/attachments/${id}/abandon`);
  });

  it('applyUpload places signatures on the right inventor', () => {
    const f = completeForm();
    const next = applyUpload(f, { kind: 'signature', inventorId: f.inventors[1].id }, upload('99999999-9999-4999-8999-999999999999', 'Inventor Signature'));
    expect(next.inventors[1].signature?.attachmentId).toBe('99999999-9999-4999-8999-999999999999');
    expect(next.inventors[0].signature?.attachmentId).toBe('11111111-1111-4111-8111-111111111111');
  });
});
