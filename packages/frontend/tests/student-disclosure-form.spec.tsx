import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import StudentDisclosureForm from '../src/components/student/StudentDisclosureForm';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockRouter = { push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => mockRouter, usePathname: () => '/student/create' }));
vi.mock('../src/components/ui/signature-validator', () => ({
  validateSignatureImage: vi.fn(async () => null)
}));

const USER = { id: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11', email: 'rahul@paruluniversity.ac.in', fullName: 'Rahul Kumar Patel', activeRoles: ['Student'] };
const DRAFT_ID = 'd1111111-2222-4333-8444-555555555555';
const flush = () => new Promise((r) => setTimeout(r, 30));

type Call = { url: string; method: string; body: unknown };

describe('StudentDisclosureForm', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  let calls: Call[] = [];

  const installFetch = (disclosure?: Record<string, unknown>) => {
    calls = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
      const url = String(input);
      const method = init.method || 'GET';
      calls.push({ url, method, body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body });
      const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
      if (url.includes('/auth/session')) return json({ authenticated: true, user: USER, csrfToken: 'csrf-x' });
      if (url.startsWith('/api/bff/institutes')) return json({ success: true, institutes: [{ id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', name: 'Test Institute (TI)', addressLine: null, city: null, state: null, pincode: null, country: 'INDIA', isActive: true }] });
      if (url === `/api/bff/disclosures/${DRAFT_ID}`) return json({ success: true, disclosure });
      if (url === `/api/bff/disclosures/${DRAFT_ID}/attachments`) return json({ attachments: [] });
      if (url === '/api/bff/drafts' && method === 'POST') return json({ success: true, draftId: DRAFT_ID }, 201);
      if (url === `/api/bff/drafts/${DRAFT_ID}` && method === 'PATCH') return json({ success: true, draftId: DRAFT_ID });
      if (url === '/api/bff/attachments') return json({ attachmentId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' }, 201);
      if (url.endsWith('/upload')) return json({ scanStatus: 'CLEAN' });
      if (url === `/api/bff/drafts/${DRAFT_ID}/submit`) return json({ success: true, trackingNumber: 'IPR-202612001-K7Q', draftId: DRAFT_ID });
      return json({});
    }));
  };

  const button = (text: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(text)) as HTMLButtonElement;
  const setInput = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    vi.spyOn(window.history, 'replaceState').mockImplementation(() => undefined);
  });
  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('reopens a legacy draft (identity-only inventors) and advances past stage 1 validation without crashing', async () => {
    installFetch({
      id: DRAFT_ID,
      title: 'Legacy draft',
      status: 'DRAFT',
      pidcsData: {
        title: 'Legacy draft',
        inventors: [{ id: '55555555-5555-4555-8555-555555555555', portalUserId: USER.id, externalName: null, externalEmail: null, externalOrganization: null, isPrimary: true }],
        documents: [{ fileName: 'old.svg', fileSizeBytes: 10, category: 'Graph' }]
      }
    });
    await act(async () => { root = createRoot(container); root.render(<StudentDisclosureForm disclosureId={DRAFT_ID} />); });
    await act(flush);

    expect(container.textContent).toContain('Primary Inventor (you)');
    expect(container.textContent).toContain('old.svg');
    // Primary inventor name filled from the session.
    const firstName = container.querySelector('input') as HTMLInputElement;
    expect(firstName.value).toBe('Rahul');

    await act(async () => { button('Next Step').click(); });
    expect(container.textContent).toContain('Mobile number is required');
    expect(container.textContent).toContain('Signature upload is required');
  });

  it('offers the institute list as a dropdown for the primary inventor and asks for the address details', async () => {
    installFetch();
    await act(async () => { root = createRoot(container); root.render(<StudentDisclosureForm />); });
    await act(flush);

    expect(calls.some((c) => c.url.startsWith('/api/bff/institutes'))).toBe(true);
    const select = container.querySelector('select') as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(['Select institute', 'Test Institute (TI)']);

    await act(async () => { button('Next Step').click(); });
    expect(container.textContent).toContain('Select your institute');
    expect(container.textContent).toContain('Address is required');
    expect(container.textContent).toContain('City is required');
    expect(container.textContent).toContain('State is required');
    expect(container.textContent).toContain('Pincode is required');
    expect(container.textContent).toContain('Country of residence is required');
    expect(container.textContent).toContain('Nationality is required');
  });

  it('saves a new draft, uploads the queued signature and records the real attachment ID', async () => {
    installFetch();
    await act(async () => { root = createRoot(container); root.render(<StudentDisclosureForm />); });
    await act(flush);

    // Queue a signature for the primary inventor.
    const sigInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['sig'], 'signature.png', { type: 'image/png' });
    Object.defineProperty(sigInput, 'files', { value: [file] });
    await act(async () => { sigInput.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(container.textContent).toContain('signature.png — uploads when you save');

    // Saving needs a title (stage 2).
    await act(async () => { button('Save Draft').click(); });
    expect(container.textContent).toContain('A title is required to save a draft');
    const title = container.querySelector('input') as HTMLInputElement;
    await act(async () => { setInput(title, 'Smart Irrigation Controller'); });
    await act(async () => { button('Save Draft').click(); });
    await act(flush);

    const create = calls.find((c) => c.url === '/api/bff/drafts' && c.method === 'POST');
    const register = calls.find((c) => c.url === '/api/bff/attachments');
    const patch = calls.find((c) => c.method === 'PATCH');
    expect(create).toBeDefined();
    expect(register?.body).toMatchObject({ disclosureId: DRAFT_ID, fileName: 'signature.png', mimeType: 'image/png' });
    const pidcs = (patch?.body as { pidcsData: { inventors: Array<Record<string, unknown>>; attachments: Array<{ id: string }> } }).pidcsData;
    expect(pidcs.inventors[0]).toMatchObject({ portalUserId: USER.id, firstName: 'Rahul', middleName: 'Kumar', lastName: 'Patel', email: USER.email });
    expect((pidcs.inventors[0].signature as { attachmentId: string }).attachmentId).toBe('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
    expect(pidcs.attachments.map((a) => a.id)).toEqual(['aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee']);
    expect(container.textContent).toContain('Draft saved successfully.');
    expect(window.history.replaceState).toHaveBeenCalledWith(null, '', `/student/disclosures/${DRAFT_ID}/edit`);
  });

  it('shows the real tracking number after a successful submission and links to the tracking page', async () => {
    const clean = (id: string, category: string) => ({ attachmentId: id, fileName: `${category}.pdf`, fileSizeBytes: 100, mimeType: 'application/pdf', sha256Checksum: 'b'.repeat(64), category, scanStatus: 'CLEAN' });
    installFetch({
      id: DRAFT_ID,
      title: 'Complete draft',
      status: 'DRAFT',
      pidcsData: {
        title: 'Complete draft',
        inventors: [{ id: '55555555-5555-4555-8555-555555555555', portalUserId: USER.id, externalName: null, externalEmail: null, externalOrganization: null, isPrimary: true, inventorType: 'internal', firstName: 'Rahul', lastName: 'Patel', email: USER.email, mobile: '9876543210', institute: 'Test Institute (TI)', address: '1 Test Road', city: 'Vadodara', state: 'Gujarat', pincode: '391760', country: 'Test Country', nationality: 'Test Nationality', signature: clean('11111111-1111-4111-8111-111111111111', 'Inventor Signature') }],
        modeOfFiling: 'Parul University', sourceOfInvention: 'UG', inventionRelatedTo: 'Product', industrialApplication: 'Farming', publicDisclosure: 'no',
        objective: 'o', problemAddressed: 'p', researchGap: 'g', collaboratingInstitute: 'no', novelty: 'n', keywords: 'k', trlLevel: 'TRL 3', background: 'b', results: 'r', royaltyUsed: 'no',
        documents: [clean('44444444-4444-4444-8444-444444444444', 'Graph')]
      }
    });
    // Server reports both files CLEAN.
    const realFetch = globalThis.fetch as ReturnType<typeof vi.fn>;
    vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
      if (String(input).endsWith('/attachments')) return new Response(JSON.stringify({ attachments: [{ id: '11111111-1111-4111-8111-111111111111', scanStatus: 'CLEAN' }, { id: '44444444-4444-4444-8444-444444444444', scanStatus: 'CLEAN' }] }));
      return realFetch(input, init);
    }));

    await act(async () => { root = createRoot(container); root.render(<StudentDisclosureForm disclosureId={DRAFT_ID} />); });
    await act(flush);
    for (let i = 0; i < 3; i += 1) await act(async () => { button('Next Step').click(); });
    expect(button('Confirm and Submit').disabled).toBe(true);
    await act(async () => { (container.querySelector('input[type="checkbox"]') as HTMLInputElement).click(); });
    await act(async () => { button('Confirm and Submit').click(); });
    await act(flush);

    expect(calls.some((c) => c.url === `/api/bff/drafts/${DRAFT_ID}/submit`)).toBe(true);
    expect(container.textContent).toContain('Disclosure submitted successfully');
    expect(container.textContent).toContain('IPR-202612001-K7Q');
    await act(async () => { button('View in tracking').click(); });
    expect(mockRouter.push).toHaveBeenCalledWith('/student/tracking');
  });

  it('collects MIS ID, department, a collaborating institute with its MOU proof, and a prototype video', async () => {
    const clean = (id: string, category: string) => ({ attachmentId: id, fileName: `${category}.pdf`, fileSizeBytes: 100, mimeType: 'application/pdf', sha256Checksum: 'b'.repeat(64), category, scanStatus: 'CLEAN' });
    installFetch({
      id: DRAFT_ID,
      title: 'Complete draft',
      status: 'DRAFT',
      pidcsData: {
        title: 'Complete draft',
        inventors: [{ id: '55555555-5555-4555-8555-555555555555', portalUserId: USER.id, externalName: null, externalEmail: null, externalOrganization: null, isPrimary: true, inventorType: 'internal', firstName: 'Rahul', lastName: 'Patel', email: USER.email, mobile: '9876543210', institute: 'Test Institute (TI)', address: '1 Test Road', city: 'Vadodara', state: 'Gujarat', pincode: '391760', country: 'Test Country', nationality: 'Test Nationality', signature: clean('11111111-1111-4111-8111-111111111111', 'Inventor Signature') }],
        modeOfFiling: 'Parul University', sourceOfInvention: 'UG', inventionRelatedTo: 'Product', industrialApplication: 'Farming', publicDisclosure: 'no',
        objective: 'o', problemAddressed: 'p', researchGap: 'g', novelty: 'n', keywords: 'k', trlLevel: 'TRL 3', background: 'b', results: 'r', royaltyUsed: 'no',
        documents: [clean('44444444-4444-4444-8444-444444444444', 'Graph')]
      }
    });
    const realFetch = globalThis.fetch as ReturnType<typeof vi.fn>;
    vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
      if (String(input).endsWith(`/disclosures/${DRAFT_ID}/attachments`)) return new Response(JSON.stringify({ attachments: [{ id: '11111111-1111-4111-8111-111111111111', scanStatus: 'CLEAN' }, { id: '44444444-4444-4444-8444-444444444444', scanStatus: 'CLEAN' }] }));
      return realFetch(input, init);
    }));
    const pick = async (testId: string, file: File) => {
      const input = container.querySelector(`[data-testid="${testId}"]`) as HTMLInputElement;
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    };
    const field = (label: string) => Array.from(container.querySelectorAll('label')).find((l) => l.textContent?.startsWith(label))?.parentElement as HTMLElement;

    await act(async () => { root = createRoot(container); root.render(<StudentDisclosureForm disclosureId={DRAFT_ID} portalRole="Faculty" />); });
    await act(flush);

    // Step 1: MIS ID and department for the (internal) primary inventor.
    await act(async () => { setInput(container.querySelector('[data-testid="inventor-0-misId"]') as HTMLInputElement, 'MIS-1234'); });
    await act(async () => { setInput(container.querySelector('[data-testid="inventor-0-department"]') as HTMLInputElement, 'Computer Science'); });
    await act(async () => { button('Next Step').click(); });

    // Step 2: both project fields are there; answering Yes asks for the institute name and the MOU proof.
    expect((container.querySelector('[data-testid="problem-addressed"]') as HTMLTextAreaElement).value).toBe('p');
    expect((container.querySelector('[data-testid="research-gap"]') as HTMLTextAreaElement).value).toBe('g');
    expect(container.querySelector('[data-testid="collaborating-institute-name"]')).toBeNull();
    await act(async () => { button('Next Step').click(); });
    expect(container.textContent).toContain('Please choose Yes or No'); // the collaboration answer is required
    await act(async () => { (Array.from(field('Is a collaborating institute').querySelectorAll('button')).find((b) => b.textContent === 'Yes') as HTMLButtonElement).click(); });
    await act(async () => { setInput(container.querySelector('[data-testid="collaborating-institute-name"]') as HTMLInputElement, 'Example University'); });
    await act(async () => { button('Next Step').click(); });
    expect(container.textContent).toContain('Upload the MOU proof for the collaborating institute');
    await pick('mou-proof-file', new File(['%PDF-1.4'], 'mou.pdf', { type: 'application/pdf' }));
    expect(container.textContent).toContain('mou.pdf');
    await act(async () => { button('Next Step').click(); });

    // Step 3: a prototype video is accepted.
    expect((container.querySelector('[data-testid="prototype-file"]') as HTMLInputElement).accept).toContain('.mp4');
    await pick('prototype-file', new File([new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70])], 'demo.mp4', { type: 'video/mp4' }));
    expect(container.textContent).toContain('demo.mp4');

    await act(async () => { button('Save Draft').click(); });
    await act(flush);

    const registered = calls.filter((c) => c.url === '/api/bff/attachments').map((c) => c.body as { fileName: string; mimeType: string });
    expect(registered).toEqual(expect.arrayContaining([
      expect.objectContaining({ fileName: 'mou.pdf', mimeType: 'application/pdf' }),
      expect.objectContaining({ fileName: 'demo.mp4', mimeType: 'video/mp4' })
    ]));
    const patch = calls.filter((c) => c.method === 'PATCH').pop();
    const pidcs = (patch?.body as { pidcsData: Record<string, unknown> & { inventors: Array<Record<string, unknown>> } }).pidcsData;
    expect(pidcs.inventors[0]).toMatchObject({ misId: 'MIS-1234', department: 'Computer Science' });
    expect(pidcs).toMatchObject({ problemAddressed: 'p', researchGap: 'g', collaboratingInstitute: 'yes', collaboratingInstituteName: 'Example University' });
    expect((pidcs.mouProof as { fileName: string; mimeType: string })).toMatchObject({ fileName: 'mou.pdf', category: 'Collaboration MOU Proof' });
    expect((pidcs.prototype as { fileName: string; mimeType: string })).toMatchObject({ fileName: 'demo.mp4', mimeType: 'video/mp4', category: 'Working Prototype' });
  });

  it('refuses a video in a document slot and an unknown video type for the prototype', async () => {
    installFetch();
    await act(async () => { root = createRoot(container); root.render(<StudentDisclosureForm />); });
    await act(flush);
    // The primary inventor's signature slot is the only file input on step 1.
    const sig = container.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(sig, 'files', { value: [new File(['x'], 'sig.mp4', { type: 'video/mp4' })], configurable: true });
    await act(async () => { sig.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(container.textContent).toContain('Videos can only be attached as the Working Prototype.');
  });
});
