import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import AdminAgentProfilePage from '../src/app/admin/agent-profile/page';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/admin/agent-profile'
}));

const flush = () => new Promise((r) => setTimeout(r, 30));
const settle = async () => { await act(async () => { await flush(); await flush(); }); };
const admin = { id: 'u2', email: 'admin@paruluniversity.ac.in', fullName: 'Dr Admin', activeRoles: ['Administrator'], isActive: true };
const profile = (over: Record<string, unknown> = {}) => ({ fullName: null, registrationNumber: null, mobile: null, email: null, addressForService: null, hasSignature: false, updatedAt: null, ...over });

interface Call { url: string; method: string; headers: Record<string, string>; body: unknown }

describe('Admin Patent Agent page', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  let calls: Call[] = [];
  const render = async () => { await act(async () => { root = createRoot(container); root.render(<AdminAgentProfilePage />); }); await settle(); };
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
  const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); });
  afterEach(() => { if (root) { act(() => root?.unmount()); root = null; } container.remove(); vi.unstubAllGlobals(); });

  it('lists what is still missing, because those stay blank on the forms', async () => {
    stub((url) => (url === '/api/bff/agent-profile' ? ok({ success: true, profile: profile() }) : undefined));
    await render();
    expect(q('agent-missing')?.textContent).toContain('name, IN/PA number, mobile, email, address for service, signature');
  });

  it('shows saved details and the signature preview', async () => {
    stub((url) => {
      if (url === '/api/bff/agent-profile') return ok({ success: true, profile: profile({ fullName: 'Test Agent', registrationNumber: 'IN/PA-0000', mobile: '9876543210', email: 'a@example.org', addressForService: 'Addr', hasSignature: true }) });
      if (url === '/api/bff/agent-profile/signature') return ok({ success: true, signature: { mimeType: 'image/png', dataBase64: 'AAAA' } });
      return undefined;
    });
    await render();
    expect((q('agent-name') as HTMLInputElement).value).toBe('Test Agent');
    expect(q('agent-missing')).toBeNull();
    expect((q('agent-signature-preview') as HTMLImageElement).getAttribute('src')).toBe('data:image/png;base64,AAAA');
  });

  it('saves details with PUT and the CSRF token', async () => {
    stub((url, init) => {
      if (url === '/api/bff/agent-profile' && init.method === 'PUT') return ok({ success: true });
      if (url === '/api/bff/agent-profile') return ok({ success: true, profile: profile() });
      return undefined;
    });
    await render();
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
      if (url === '/api/bff/agent-profile/signature' && init.method === 'POST') return ok({ success: true });
      if (url === '/api/bff/agent-profile') return ok({ success: true, profile: profile() });
      return undefined;
    });
    await render();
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
      if (url === '/api/bff/agent-profile/signature' && init.method === 'POST') return ok({ detail: 'The antivirus scanner is not available right now, so the file was not accepted. Please try again shortly.' }, 503);
      if (url === '/api/bff/agent-profile') return ok({ success: true, profile: profile() });
      return undefined;
    });
    await render();
    const fileInput = q('agent-signature-file') as HTMLInputElement;
    Object.defineProperty(fileInput, 'files', { value: [new File([new Uint8Array([137, 80])], 's.png', { type: 'image/png' })], configurable: true });
    await act(async () => { fileInput.dispatchEvent(new Event('change', { bubbles: true })); });
    await settle();
    expect(q('agent-message')?.textContent).toContain('antivirus scanner is not available');
    expect(q('agent-signature-preview')).toBeNull();
  });

  it('removes the signature with DELETE', async () => {
    stub((url, init) => {
      if (url === '/api/bff/agent-profile/signature' && init.method === 'DELETE') return ok({ success: true });
      if (url === '/api/bff/agent-profile/signature') return ok({ success: true, signature: { mimeType: 'image/png', dataBase64: 'AAAA' } });
      if (url === '/api/bff/agent-profile') return ok({ success: true, profile: profile({ hasSignature: true }) });
      return undefined;
    });
    await render();
    await act(async () => { q('agent-signature-remove')?.click(); });
    await settle();
    expect(calls.find((c) => c.method === 'DELETE')?.headers['X-CSRF-Token']).toBe('csrf-admin');
  });
});
