import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { PatentReportPanel } from '../src/components/reports/PatentReportPanel';

vi.mock('../src/components/admin/useAdminSession', () => ({ useAdminSession: () => ({ status: 'ready', csrfToken: 'csrf-admin', user: { fullName: 'A', email: 'a@x' } }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const base = { applicationNumber: null, publicationNumber: null, grantNumber: null, grantDate: null, applicantName: null, assigneeName: null, sourceProofUrl: null, inventors: [], institutes: [], filedStageOn: null, publishedStageOn: null };
const cases = [
  { ...base, id: 'f1', trackingNumber: 'P-1', title: 'Filed one', currentStage: 'FILING', filingDate: '2025-03-01', publicationDate: null },
  { ...base, id: 'p1', trackingNumber: 'P-2', title: 'Published one', currentStage: 'FER', filingDate: '2024-01-01', publicationDate: '2025-06-01' }
];

describe('NAAC and NIRF report panel', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  let posts: Array<{ url: string; body: unknown; csrf?: string }> = [];
  const q = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLInputElement | null;
  const click = async (id: string) => { await act(async () => { q(id)?.click(); }); await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

  beforeEach(async () => {
    posts = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
      if (init.method !== 'POST') return new Response(JSON.stringify({ success: true, cases }));
      posts.push({ url, body: JSON.parse(String(init.body)), csrf: (init.headers as Record<string, string>)['X-CSRF-Token'] });
      return new Response(JSON.stringify({ detail: 'stop here' }), { status: 422 });
    }));
    container = document.createElement('div'); document.body.appendChild(container);
    await act(async () => { root = createRoot(container); root.render(<PatentReportPanel />); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  });
  afterEach(() => { act(() => root?.unmount()); root = null; container.remove(); vi.unstubAllGlobals(); });

  it('filters by stage, selects all and sends the chosen format', async () => {
    expect(q('report-download')?.disabled).toBe(true);
    await click('report-stage-filing');
    expect(q('report-case-f1')).toBeNull();
    await click('report-select-all');
    await click('report-download');
    expect(posts[0]).toEqual({ url: '/api/bff/reports/patents/export', body: { format: 'NAAC', ids: ['p1'] }, csrf: 'csrf-admin' });
    expect(q('patent-report-error')?.textContent).toContain('stop here');
  });

  it('warns that NIRF leaves filed cases out', async () => {
    await click('report-select-all');
    await click('report-format-NIRF');
    expect(q('report-nirf-note')?.textContent).toContain('1 selected case will be left out');
  });
});
