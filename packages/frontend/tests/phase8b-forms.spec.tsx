import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { PatentFormsPanel } from '../src/components/forms/PatentFormsPanel';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const flush = () => new Promise((r) => setTimeout(r, 30));
const settle = async () => { await act(async () => { await flush(); await flush(); }); };
const PATENT = 'b1111111-1111-4111-8111-111111111111';

const forms = (over: Record<number, string[]> = {}) => [1, 3, 5, 9, 18].map((n) => ({
  form: n,
  title: `Title of form ${n}`,
  missing: over[n] ?? [],
  manual: n === 1 ? ['Section 13: page counts, drawings and fee'] : []
}));

describe('Phase 8b UI: patent forms panel', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  let calls: Array<{ url: string; method: string; headers: Record<string, string>; body: unknown }> = [];
  const q = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const setValue = (el: HTMLInputElement, value: string) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const render = async () => { await act(async () => { root = createRoot(container); root.render(<PatentFormsPanel patentId={PATENT} csrfToken="csrf-legal" />); }); await settle(); };

  const stub = (listing: unknown, saveResponse?: Response) => {
    calls = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
      calls.push({ url: String(input), method: init.method || 'GET', headers: (init.headers ?? {}) as Record<string, string>, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined });
      if (String(input).endsWith('/filing-details')) return saveResponse ?? new Response(JSON.stringify({ success: true }));
      return new Response(JSON.stringify(listing.constructor === Object && 'status' in (listing as object) ? {} : listing), { status: (listing as { status?: number }).status ?? 200 });
    }));
  };

  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); });
  afterEach(() => { if (root) { act(() => root?.unmount()); root = null; } container.remove(); vi.unstubAllGlobals(); });

  const listing = (over: Record<number, string[]> = {}, info: Record<string, unknown> = {}) => ({
    success: true,
    case: { trackingNumber: 'IPR-T-0001', title: 'Test', applicationNumber: null, filingDate: null, ...info },
    forms: forms(over)
  });

  it('shows every form with its download link', async () => {
    stub(listing());
    await render();
    expect(calls[0].url).toBe(`/api/bff/patents/${PATENT}/forms`);
    for (const n of [1, 3, 5, 9, 18]) {
      expect(q(`form-row-${n}`)).not.toBeNull();
      expect(q(`form-download-${n}`)?.getAttribute('href')).toBe(`/api/bff/patents/${PATENT}/forms/${n}/download`);
      expect(q(`form-status-${n}`)?.textContent).toContain('All details present');
    }
  });

  it('says how much is missing and lists it on request', async () => {
    stub(listing({ 1: ['Inventor 2 (ASHA SHAH): address', 'Patent agent: signature image'] }));
    await render();
    expect(q('form-status-1')?.textContent).toContain('2 missing, left blank on the form');
    expect(q('form-missing-1')).toBeNull();
    await act(async () => { q('form-status-1')?.click(); });
    expect(q('form-missing-1')?.textContent).toContain('Inventor 2 (ASHA SHAH): address');
    expect(q('form-missing-1')?.textContent).toContain('Patent agent: signature image');
    // A form with everything present has no list to open.
    expect(q('form-status-3')?.textContent).toContain('All details present');
  });

  it('keeps the download available even when something is missing', async () => {
    stub(listing({ 9: ['Application number (record it in the case filing details)'] }));
    await render();
    expect(q('form-download-9')).not.toBeNull();
  });

  it('lists what is always completed by hand', async () => {
    stub(listing());
    await render();
    expect(q('form-manual-1')?.textContent).toContain('page counts');
  });

  it('shows the filing details as not recorded until they are', async () => {
    stub(listing());
    await render();
    expect(q('filing-summary')?.textContent).toContain('not recorded');
    stub(listing({}, { applicationNumber: '202626000001', filingDate: '2026-11-30' }));
    await act(async () => { root?.unmount(); });
    await render();
    expect(q('filing-summary')?.textContent).toContain('202626000001');
    expect(q('filing-summary')?.textContent).toContain('2026-11-30');
  });

  it('saves filing details with the CSRF token and reloads the readiness', async () => {
    stub(listing());
    await render();
    await act(async () => { q('filing-edit')?.click(); });
    await act(async () => {
      setValue(q('filing-number') as HTMLInputElement, '202626000001');
      setValue(q('filing-date') as HTMLInputElement, '2026-11-30');
    });
    await act(async () => { (q('filing-form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await settle();
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.url).toBe(`/api/bff/patents/${PATENT}/filing-details`);
    expect(post.headers['X-CSRF-Token']).toBe('csrf-legal');
    expect(post.body).toEqual({ applicationNumber: '202626000001', filingDate: '2026-11-30' });
    expect(calls.filter((c) => c.method === 'GET' && c.url.endsWith('/forms')).length).toBe(2);
  });

  it('shows the reason when the filing details are refused', async () => {
    stub(listing(), new Response(JSON.stringify({ detail: 'The filing date cannot be in the future' }), { status: 400 }));
    await render();
    await act(async () => { q('filing-edit')?.click(); });
    await act(async () => { (q('filing-form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await settle();
    expect(q('filing-error')?.textContent).toContain('cannot be in the future');
    expect(q('filing-form')).not.toBeNull();
  });

  it('shows an error instead of an empty panel when the forms cannot be loaded', async () => {
    calls = [];
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ detail: 'You are not authorized to access this case.' }), { status: 403 })));
    await render();
    expect(q('forms-error')?.textContent).toContain('not authorized');
    expect(q('form-row-1')).toBeNull();
  });
});
