import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import StudentLibraryPage from '../src/app/student/library/page';
import AdminLibraryPage from '../src/app/admin/library/page';
import { AUDIT_ACTION_LABELS, summarizeAudit } from '../src/components/audit/summarize';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/student/library'
}));

const flush = () => new Promise((r) => setTimeout(r, 30));
const settle = async () => { await act(async () => { await flush(); await flush(); }); };
const student = { id: 's1', email: 'asha@paruluniversity.ac.in', fullName: 'Asha Shah', activeRoles: ['Student'] };
const admin = { id: 'a1', email: 'admin@paruluniversity.ac.in', fullName: 'Dr Admin', activeRoles: ['Administrator'] };
const base = { description: '', linkUrl: null, fileName: null, fileMime: null, versionLabel: '', sortOrder: 0, isPublished: true, updatedAt: '2030-01-01T00:00:00Z' };
const docs = [
  { ...base, id: 'p1', category: 'POLICY', title: 'IPR Policy', description: 'Official policy', kind: 'FILE', fileName: 'ipr.pdf', fileMime: 'application/pdf', versionLabel: 'v2' },
  { ...base, id: 'p2', category: 'POLICY', title: 'Revenue policy (Word)', kind: 'FILE', fileName: 'rev.docx', fileMime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  { ...base, id: 'r1', category: 'RESOURCE', title: 'IPO forms', kind: 'LINK', linkUrl: 'https://example.test/forms' },
  { ...base, id: 'r2', category: 'RESOURCE', title: 'TRL guide', kind: 'TEXT' }
];

describe('Phase 10b-2 UI: resources and policies', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  let calls: { url: string; method: string; body: unknown; headers: Record<string, string> }[] = [];
  const q = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const render = async (el: React.ReactElement) => { await act(async () => { root = createRoot(container); root.render(el); }); await settle(); };
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
  const stub = (user: unknown, routes: Record<string, (init?: RequestInit) => Response>) => {
    calls = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? 'GET', body: init?.body, headers: (init?.headers ?? {}) as Record<string, string> });
      if (url.includes('/auth/session')) return json({ authenticated: true, user, csrfToken: 'c' });
      const key = Object.keys(routes).find((k) => url.includes(k));
      return key ? routes[key](init) : json({});
    }));
  };
  const type = async (el: HTMLElement | null, value: string) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    await act(async () => { Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value); el!.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })); });
  };
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); });
  afterEach(() => { if (root) { act(() => root?.unmount()); root = null; } container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  describe('user page', () => {
    it('shows resources and policies with the right action for each kind', async () => {
      stub(student, { '/api/bff/library/r2': () => json({ document: { id: 'r2', bodyText: 'TRL 1 to 9' } }), '/api/bff/library': () => json({ documents: docs }) });
      await render(<StudentLibraryPage />);
      expect(q('library-open-p1')?.textContent).toContain('Open PDF');
      expect(q('library-open-p1')?.getAttribute('href')).toBe('/api/bff/library/p1/file');
      expect(q('library-open-p2')?.textContent).toContain('Download Word file');
      expect(q('library-open-r1')?.getAttribute('href')).toBe('https://example.test/forms');
      expect(q('library-open-r1')?.getAttribute('rel')).toContain('noopener');
      expect(q('library-doc-p1')?.textContent).toContain('v2');
      expect(q('library-body-r2')).toBeNull();
      await act(async () => { q('library-read-r2')?.click(); });
      await settle();
      expect(q('library-body-r2')?.textContent).toBe('TRL 1 to 9');
    });

    it('says plainly when nothing is published, and shows no sample documents', async () => {
      stub(student, { '/api/bff/library': () => json({ documents: [] }) });
      await render(<StudentLibraryPage />);
      expect(q('library-resource-empty')?.textContent).toContain('not published any resources');
      expect(q('library-policy-empty')?.textContent).toContain('not published any policy documents');
    });

    it('shows the reason when the documents cannot load', async () => {
      stub(student, { '/api/bff/library': () => json({ detail: 'Backend unavailable' }, 503) });
      await render(<StudentLibraryPage />);
      expect(q('library-load-error')?.textContent).toContain('Backend unavailable');
    });
  });

  describe('administrator page', () => {
    const unpublished = { ...base, id: 'u1', category: 'RESOURCE', title: 'Draft guide', kind: 'FILE', isPublished: false };
    const textDoc = { ...base, id: 'r2', category: 'RESOURCE', title: 'TRL guide', kind: 'TEXT', isPublished: true };
    const routes = (list: unknown[] = [unpublished, textDoc]) => ({
      '/api/bff/library/r2': () => json({ document: { ...textDoc, bodyText: 'The real text' } }),
      '/api/bff/library/u1/file': () => json({ success: true }),
      '/api/bff/library?includeUnpublished=true': () => json({ documents: list }),
      '/api/bff/library': () => json({ success: true, id: 'x' }, 201)
    });

    it('asks for unpublished documents too and shows what is missing for a file entry', async () => {
      stub(admin, routes());
      await render(<AdminLibraryPage />);
      expect(calls.some((c) => c.url === '/api/bff/library?includeUnpublished=true')).toBe(true);
      expect(q('admin-doc-u1')?.textContent).toContain('no file uploaded yet');
      expect(q('admin-doc-u1')?.textContent).toContain('Not published');
      expect((q('doc-toggle-u1') as HTMLButtonElement).disabled).toBe(true);
    });

    it('says plainly when the library is empty', async () => {
      stub(admin, routes([]));
      await render(<AdminLibraryPage />);
      expect(q('library-admin-empty')).not.toBeNull();
    });

    it('adds a link document, unpublished by default', async () => {
      stub(admin, routes());
      await render(<AdminLibraryPage />);
      await act(async () => { q('library-add')?.click(); });
      await type(q('library-category'), 'POLICY');
      await type(q('library-kind'), 'LINK');
      await type(q('library-title'), 'IPR Policy');
      await type(q('library-link'), 'https://example.test/policy');
      await act(async () => { q('library-form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
      await settle();
      const post = calls.find((c) => c.method === 'POST' && c.url === '/api/bff/library');
      expect(JSON.parse(String(post!.body))).toMatchObject({ id: null, category: 'POLICY', title: 'IPR Policy', kind: 'LINK', linkUrl: 'https://example.test/policy', bodyText: '', isPublished: false });
      expect(post!.headers['X-CSRF-Token']).toBe('c');
      expect(q('library-admin-notice')?.textContent).toContain('Document saved');
    });

    it('uploads a file with its own name in the query and the CSRF token', async () => {
      stub(admin, routes());
      await render(<AdminLibraryPage />);
      const file = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])], 'IPR Policy.pdf', { type: 'application/pdf' });
      const inp = q('doc-file-u1') as HTMLInputElement;
      Object.defineProperty(inp, 'files', { value: [file], configurable: true });
      await act(async () => { inp.dispatchEvent(new Event('change', { bubbles: true })); });
      await settle();
      const post = calls.find((c) => c.method === 'POST');
      expect(post?.url).toBe('/api/bff/library/u1/file?name=IPR%20Policy.pdf');
      expect(post?.body).toBe(file);
      expect(post?.headers['X-CSRF-Token']).toBe('c');
      expect(q('library-admin-notice')?.textContent).toContain('File uploaded');
    });

    it('refuses a file over 15 MB without sending it', async () => {
      stub(admin, routes());
      await render(<AdminLibraryPage />);
      const big = new File([new Uint8Array(1)], 'big.pdf', { type: 'application/pdf' });
      Object.defineProperty(big, 'size', { value: 16 * 1024 * 1024 });
      const inp = q('doc-file-u1') as HTMLInputElement;
      Object.defineProperty(inp, 'files', { value: [big], configurable: true });
      await act(async () => { inp.dispatchEvent(new Event('change', { bubbles: true })); });
      await settle();
      expect(q('library-admin-notice')?.textContent).toContain('15 MB');
      expect(calls.some((c) => c.method === 'POST')).toBe(false);
    });

    it('re-saves a text document with its real text when published or unpublished, never blank', async () => {
      stub(admin, routes());
      await render(<AdminLibraryPage />);
      await act(async () => { q('doc-toggle-r2')?.click(); });
      await settle();
      const post = calls.find((c) => c.method === 'POST' && c.url === '/api/bff/library');
      expect(JSON.parse(String(post!.body))).toMatchObject({ id: 'r2', kind: 'TEXT', bodyText: 'The real text', isPublished: false });
    });

    it('does not save a text document whose text could not be loaded', async () => {
      stub(admin, { ...routes(), '/api/bff/library/r2': () => json({ detail: 'nope' }, 500) });
      await render(<AdminLibraryPage />);
      await act(async () => { q('doc-toggle-r2')?.click(); });
      await settle();
      expect(calls.some((c) => c.method === 'POST')).toBe(false);
      expect(q('library-admin-notice')?.textContent).toContain('nope');
    });

    it('deletes only after confirmation', async () => {
      stub(admin, routes());
      const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
      await render(<AdminLibraryPage />);
      await act(async () => { q('doc-delete-u1')?.click(); });
      await settle();
      expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
      await act(async () => { q('doc-delete-u1')?.click(); });
      await settle();
      expect(calls.find((c) => c.method === 'DELETE')?.url).toBe('/api/bff/library/u1');
      expect(confirm).toHaveBeenCalledTimes(2);
      expect(q('library-admin-notice')?.textContent).toContain('Document deleted');
    });
  });

  it('labels and summarises the library audit actions', () => {
    expect(AUDIT_ACTION_LABELS.LIBRARY_FILE_SET).toBe('Library file uploaded');
    expect(summarizeAudit({ action: 'LIBRARY_DOCUMENT_SAVED', details: { title: 'IPR Policy', category: 'POLICY', is_published: false } } as never)).toBe('IPR Policy · Policy · Not published');
    expect(summarizeAudit({ action: 'LIBRARY_FILE_SET', details: { title: 'IPR Policy', file_name: 'a.pdf' } } as never)).toBe('IPR Policy · a.pdf');
  });
});
