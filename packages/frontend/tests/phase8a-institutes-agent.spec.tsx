import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import AdminInstitutesPage from '../src/app/admin/institutes/page';
import AdminAgentProfilePage from '../src/app/admin/agent-profile/page';
import { InstituteSelect } from '../src/components/institutes/InstituteSelect';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/admin/institutes'
}));

const flush = () => new Promise((r) => setTimeout(r, 30));
const settle = async () => { await act(async () => { await flush(); await flush(); }); };
const admin = { id: 'u2', email: 'admin@paruluniversity.ac.in', fullName: 'Dr Admin', activeRoles: ['Administrator'], isActive: true };

const inst = (id: string, name: string, over: Record<string, unknown> = {}) => ({ id, name, addressLine: null, city: null, state: null, pincode: null, country: 'INDIA', isActive: true, ...over });

interface Call { url: string; method: string; headers: Record<string, string>; body: unknown }

describe('Phase 8a UI: institutes and the patent agent profile', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  let calls: Call[] = [];
  const render = async (el: React.ReactElement) => { await act(async () => { root = createRoot(container); root.render(el); }); await settle(); };
  const q = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const setValue = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };

  const stub = (handler: (url: string, init: RequestInit) => Response | undefined) => {
    calls = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
      const url = String(input);
      calls.push({ url, method: init.method || 'GET', headers: (init.headers ?? {}) as Record<string, string>, body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body });
      if (url.includes('/auth/session')) return new Response(JSON.stringify({ authenticated: true, user: admin, csrfToken: 'csrf-admin' }));
      return handler(url, init) ?? new Response(JSON.stringify({}));
    }));
  };

  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); });
  afterEach(() => { if (root) { act(() => root?.unmount()); root = null; } container.remove(); vi.unstubAllGlobals(); });

  describe('InstituteSelect', () => {
    const list = { kind: 'ready' as const, institutes: [inst('1', 'Alpha Institute (AI)'), inst('2', 'Beta Institute (BI)')] };

    it('offers every institute and reports the chosen name', async () => {
      const onChange = vi.fn();
      await render(<InstituteSelect value="" onChange={onChange} state={list} />);
      const select = container.querySelector('select') as HTMLSelectElement;
      expect(Array.from(select.options).map((o) => o.textContent)).toEqual(['Select institute', 'Alpha Institute (AI)', 'Beta Institute (BI)']);
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'Beta Institute (BI)');
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
      expect(onChange).toHaveBeenCalledWith('Beta Institute (BI)');
    });

    it('keeps a saved value that is no longer in the list instead of dropping it', async () => {
      await render(<InstituteSelect value="Old Name (ON)" onChange={() => undefined} state={list} />);
      const select = container.querySelector('select') as HTMLSelectElement;
      expect(select.value).toBe('Old Name (ON)');
      expect(select.options.length).toBe(4);
    });

    it('shows the error with a retry instead of an empty list', async () => {
      const retry = vi.fn();
      await render(<InstituteSelect value="" onChange={() => undefined} state={{ kind: 'error', message: 'Unable to load the institute list.' }} onRetry={retry} />);
      expect(container.textContent).toContain('Unable to load the institute list.');
      await act(async () => { (container.querySelector('button') as HTMLButtonElement).click(); });
      expect(retry).toHaveBeenCalled();
    });
  });

  describe('Admin Institutes page', () => {
    const institutes = [inst('i1', 'Alpha Institute (AI)', { addressLine: '1 Road', city: 'Vadodara', state: 'Gujarat', pincode: '391760' }), inst('i2', 'Beta Institute (BI)'), inst('i3', 'Gamma (GI)', { isActive: false })];

    it('lists everything including inactive ones, and flags missing addresses', async () => {
      stub((url) => (url.startsWith('/api/bff/institutes') ? new Response(JSON.stringify({ success: true, institutes })) : undefined));
      await render(<AdminInstitutesPage />);
      expect(calls.some((c) => c.url === '/api/bff/institutes?includeInactive=true')).toBe(true);
      expect(q('institute-row-i1')?.textContent).toContain('1 Road, Vadodara, Gujarat, 391760');
      expect(q('institute-row-i2')?.textContent).toContain('Not filled in');
      expect(q('institute-row-i3')?.textContent).toContain('Inactive');
      expect(q('institute-missing')?.textContent).toContain('1 active without an address');
    });

    it('adds an institute with the CSRF token and reloads the list', async () => {
      stub((url, init) => {
        if (url === '/api/bff/institutes' && init.method === 'POST') return new Response(JSON.stringify({ success: true, institute: { id: 'new' } }), { status: 201 });
        if (url.startsWith('/api/bff/institutes')) return new Response(JSON.stringify({ success: true, institutes }));
        return undefined;
      });
      await render(<AdminInstitutesPage />);
      await act(async () => { q('institute-add')?.click(); });
      await act(async () => {
        setValue(q('institute-name') as HTMLInputElement, 'Delta Institute (DI)');
        setValue(q('institute-address') as HTMLInputElement, '9 Test Lane');
        setValue(q('institute-pincode') as HTMLInputElement, '39a17b60');
      });
      expect((q('institute-pincode') as HTMLInputElement).value).toBe('391760');
      await act(async () => { (q('institute-form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
      await settle();
      const post = calls.find((c) => c.method === 'POST')!;
      expect(post.headers['X-CSRF-Token']).toBe('csrf-admin');
      expect(post.body).toMatchObject({ id: null, name: 'Delta Institute (DI)', addressLine: '9 Test Lane', pincode: '391760', isActive: true });
      expect(q('institute-message')?.textContent).toContain('Institute added');
      expect(calls.filter((c) => c.url.startsWith('/api/bff/institutes') && c.method === 'GET').length).toBeGreaterThanOrEqual(2);
    });

    it('deactivates with one click, sending the rest of the record unchanged', async () => {
      stub((url, init) => {
        if (url === '/api/bff/institutes' && init.method === 'POST') return new Response(JSON.stringify({ success: true }));
        if (url.startsWith('/api/bff/institutes')) return new Response(JSON.stringify({ success: true, institutes }));
        return undefined;
      });
      await render(<AdminInstitutesPage />);
      await act(async () => { q('institute-toggle-i1')?.click(); });
      await settle();
      expect(calls.find((c) => c.method === 'POST')!.body).toMatchObject({ id: 'i1', name: 'Alpha Institute (AI)', addressLine: '1 Road', city: 'Vadodara', isActive: false });
    });

    it('shows the server reason when a save is refused', async () => {
      stub((url, init) => {
        if (url === '/api/bff/institutes' && init.method === 'POST') return new Response(JSON.stringify({ detail: 'An institute with this name already exists' }), { status: 400 });
        if (url.startsWith('/api/bff/institutes')) return new Response(JSON.stringify({ success: true, institutes }));
        return undefined;
      });
      await render(<AdminInstitutesPage />);
      await act(async () => { q('institute-edit-i2')?.click(); });
      await act(async () => { (q('institute-form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
      await settle();
      expect(q('institute-message')?.textContent).toContain('An institute with this name already exists');
    });

    it('filters by search text', async () => {
      stub((url) => (url.startsWith('/api/bff/institutes') ? new Response(JSON.stringify({ success: true, institutes })) : undefined));
      await render(<AdminInstitutesPage />);
      await act(async () => { setValue(q('institute-search') as HTMLInputElement, 'beta'); });
      expect(q('institute-row-i2')).not.toBeNull();
      expect(q('institute-row-i1')).toBeNull();
    });
  });

  describe('Admin Patent Agent page', () => {
    const profile = (over: Record<string, unknown> = {}) => ({ fullName: null, registrationNumber: null, mobile: null, email: null, addressForService: null, hasSignature: false, updatedAt: '2026-12-02T00:00:00Z', ...over });

    it('lists what is still missing, because those stay blank on the forms', async () => {
      stub((url) => (url === '/api/bff/agent-profile' ? new Response(JSON.stringify({ success: true, profile: profile() })) : undefined));
      await render(<AdminAgentProfilePage />);
      expect(q('agent-missing')?.textContent).toContain('name, IN/PA number, mobile, email, address for service, signature');
    });

    it('shows saved details and the signature preview', async () => {
      stub((url) => {
        if (url === '/api/bff/agent-profile') return new Response(JSON.stringify({ success: true, profile: profile({ fullName: 'Test Agent', registrationNumber: 'IN/PA-0000', mobile: '9876543210', email: 'a@example.org', addressForService: 'Addr', hasSignature: true }) }));
        if (url === '/api/bff/agent-profile/signature') return new Response(JSON.stringify({ success: true, signature: { mimeType: 'image/png', dataBase64: 'AAAA' } }));
        return undefined;
      });
      await render(<AdminAgentProfilePage />);
      expect((q('agent-name') as HTMLInputElement).value).toBe('Test Agent');
      expect(q('agent-missing')).toBeNull();
      expect((q('agent-signature-preview') as HTMLImageElement).getAttribute('src')).toBe('data:image/png;base64,AAAA');
    });

    it('saves details with PUT and the CSRF token', async () => {
      stub((url, init) => {
        if (url === '/api/bff/agent-profile' && init.method === 'PUT') return new Response(JSON.stringify({ success: true }));
        if (url === '/api/bff/agent-profile') return new Response(JSON.stringify({ success: true, profile: profile() }));
        return undefined;
      });
      await render(<AdminAgentProfilePage />);
      await act(async () => { setValue(q('agent-name') as HTMLInputElement, 'Test Agent'); setValue(q('agent-email') as HTMLInputElement, 'a@example.org'); });
      await act(async () => { (q('agent-form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
      await settle();
      const put = calls.find((c) => c.method === 'PUT')!;
      expect(put.headers['X-CSRF-Token']).toBe('csrf-admin');
      expect(put.body).toMatchObject({ fullName: 'Test Agent', email: 'a@example.org', mobile: '' });
      expect(q('agent-message')?.textContent).toContain('Agent details saved');
    });

    it('uploads a PNG as raw bytes with its type, and refuses other files in the browser', async () => {
      stub((url, init) => {
        if (url === '/api/bff/agent-profile/signature' && init.method === 'POST') return new Response(JSON.stringify({ success: true }));
        if (url === '/api/bff/agent-profile') return new Response(JSON.stringify({ success: true, profile: profile() }));
        return undefined;
      });
      await render(<AdminAgentProfilePage />);
      const fileInput = q('agent-signature-file') as HTMLInputElement;
      const choose = async (file: File) => {
        Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });
        await act(async () => { fileInput.dispatchEvent(new Event('change', { bubbles: true })); });
        await settle();
      };
      await choose(new File(['%PDF'], 'sig.pdf', { type: 'application/pdf' }));
      expect(calls.some((c) => c.method === 'POST')).toBe(false);
      expect(q('agent-message')?.textContent).toContain('PNG or JPEG');
      await choose(new File([new Uint8Array(524289)], 'big.png', { type: 'image/png' }));
      expect(calls.some((c) => c.method === 'POST')).toBe(false);
      expect(q('agent-message')?.textContent).toContain('512 KB');
      await choose(new File([new Uint8Array([137, 80, 78, 71])], 'sig.png', { type: 'image/png' }));
      const post = calls.find((c) => c.method === 'POST')!;
      expect(post.headers['Content-Type']).toBe('image/png');
      expect(post.headers['X-CSRF-Token']).toBe('csrf-admin');
      expect(q('agent-message')?.textContent).toContain('Signature saved');
    });

    it('shows the scanner message and keeps the old state when the upload is refused', async () => {
      stub((url, init) => {
        if (url === '/api/bff/agent-profile/signature' && init.method === 'POST') return new Response(JSON.stringify({ detail: 'The antivirus scanner is not available right now, so the file was not accepted. Please try again shortly.' }), { status: 503 });
        if (url === '/api/bff/agent-profile') return new Response(JSON.stringify({ success: true, profile: profile() }));
        return undefined;
      });
      await render(<AdminAgentProfilePage />);
      const fileInput = q('agent-signature-file') as HTMLInputElement;
      Object.defineProperty(fileInput, 'files', { value: [new File([new Uint8Array([137, 80])], 's.png', { type: 'image/png' })], configurable: true });
      await act(async () => { fileInput.dispatchEvent(new Event('change', { bubbles: true })); });
      await settle();
      expect(q('agent-message')?.textContent).toContain('antivirus scanner is not available');
      expect(q('agent-signature-preview')).toBeNull();
    });

    it('removes the signature with DELETE', async () => {
      stub((url, init) => {
        if (url === '/api/bff/agent-profile/signature' && init.method === 'DELETE') return new Response(JSON.stringify({ success: true }));
        if (url === '/api/bff/agent-profile/signature') return new Response(JSON.stringify({ success: true, signature: { mimeType: 'image/png', dataBase64: 'AAAA' } }));
        if (url === '/api/bff/agent-profile') return new Response(JSON.stringify({ success: true, profile: profile({ hasSignature: true }) }));
        return undefined;
      });
      await render(<AdminAgentProfilePage />);
      await act(async () => { q('agent-signature-remove')?.click(); });
      await settle();
      expect(calls.find((c) => c.method === 'DELETE')?.headers['X-CSRF-Token']).toBe('csrf-admin');
    });
  });
});
