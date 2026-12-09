import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { AttachmentsCard } from '../src/components/disclosures/SubmissionDetails';
import { securityHeaders } from '../security-headers.mjs';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const att = (id: string, mimeType: string, scanStatus = 'CLEAN') => ({ id, fileName: `${id}.file`, fileSizeBytes: 2048, mimeType, sha256Hash: 'a'.repeat(64), scanStatus, createdAt: '2026-11-20T10:00:00Z' });

describe('Viewing uploaded files', () => {
  let root: Root | null = null;
  let container: HTMLDivElement;

  afterEach(() => {
    if (root) act(() => root?.unmount());
    root = null;
    container?.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const render = async (attachments: unknown[]) => {
    container = document.createElement('div');
    document.body.appendChild(container);
    await act(async () => { root = createRoot(container); root.render(<AttachmentsCard attachments={attachments as never} />); });
  };
  const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const click = async (id: string) => {
    await act(async () => { q(id)!.click(); await new Promise((r) => setTimeout(r, 0)); });
  };

  it('offers View for clean pictures, videos and PDFs, but not for ZIP or unscanned files', async () => {
    await render([att('png', 'image/png'), att('jpg', 'image/jpeg'), att('mp4', 'video/mp4'), att('pdf', 'application/pdf'), att('zip', 'application/zip'), att('wait', 'image/png', 'PENDING_SCAN'), att('bad', 'image/png', 'INFECTED')]);
    for (const id of ['png', 'jpg', 'mp4', 'pdf']) expect(q(`attachment-view-${id}`)).not.toBeNull();
    for (const id of ['zip', 'wait', 'bad']) expect(q(`attachment-view-${id}`)).toBeNull();
    expect(q('attachment-download-zip')).not.toBeNull();
  });

  it.each([['image/png', 'img'], ['video/mp4', 'video'], ['application/pdf', 'iframe']])('shows %s in the page from the protected download route, then releases it', async (mime, tag) => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) });
    vi.stubGlobal('fetch', fetchMock);
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    await render([att('one', mime)]);
    expect(fetchMock).not.toHaveBeenCalled();

    await click('attachment-view-one');
    expect(fetchMock.mock.calls[0][0]).toBe('/api/bff/attachments/one/download');
    expect((create.mock.calls[0][0] as Blob).type).toBe(mime);
    expect(q('file-viewer')!.querySelector(tag)!.getAttribute('src')).toBe('blob:test');

    await click('file-viewer-close');
    expect(q('file-viewer')).toBeNull();
    expect(revoke).toHaveBeenCalledWith('blob:test');
  });

  it('shows the server reason when the file may not be opened', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, json: async () => ({ detail: 'You are not assigned to this case.' }) }));
    await render([att('no', 'image/png')]);
    await click('attachment-view-no');
    expect(q('file-viewer-error')!.textContent).toBe('You are not assigned to this case.');
  });

  it('allows the page to frame only itself and in-memory files', () => {
    const csp = securityHeaders({ production: true }).find((h) => h.key === 'Content-Security-Policy')!.value;
    expect(csp).toContain("frame-src 'self' blob:");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
  });
});
