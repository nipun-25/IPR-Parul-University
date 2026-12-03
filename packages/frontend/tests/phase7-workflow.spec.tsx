import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { PatentWorkflowDto } from '@ipr/shared';
import { describeCountdown } from '../src/components/workflow/countdown';
import { HearingCard } from '../src/components/workflow/HearingCard';
import { CellReviewPanel } from '../src/components/workflow/CellReviewPanel';
import { StageChat } from '../src/components/workflow/StageChat';
import { RevisionBanner } from '../src/components/workflow/RevisionBanner';
import { AUDIT_ACTION_LABELS, summarizeAudit } from '../src/components/audit/summarize';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams()
}));

const flush = () => new Promise((r) => setTimeout(r, 20));
const settle = async () => { await act(async () => { await flush(); await flush(); }); };

const wf = (over: Partial<PatentWorkflowDto> = {}): PatentWorkflowDto => ({
  capacity: 'LEGAL', currentStage: 'CELL_REVIEW', disclosureStatus: 'SUBMITTED', hearingAt: null, hearingNotes: null,
  hearingSetAt: null, revision: null, revisionCount: 0, decisions: [], ...over
});

describe('describeCountdown', () => {
  const now = Date.parse('2030-01-01T00:00:00Z');
  it('counts days and hours', () => {
    const c = describeCountdown('2030-01-04T05:30:00Z', now);
    expect(c).toMatchObject({ state: 'upcoming', days: 3, hours: 5, label: '3 days 5 hours left' });
  });
  it('uses singular units and switches to hours/minutes on the day', () => {
    expect(describeCountdown('2030-01-02T01:00:00Z', now).label).toBe('1 day 1 hour left');
    expect(describeCountdown('2030-01-01T02:15:00Z', now)).toMatchObject({ state: 'today', label: '2 hours 15 minutes left' });
    expect(describeCountdown('2030-01-01T00:05:00Z', now).label).toBe('5 minutes left');
  });
  it('reads past or invalid dates as passed instead of inventing a time', () => {
    expect(describeCountdown('2029-12-31T00:00:00Z', now).state).toBe('past');
    expect(describeCountdown('not-a-date', now).state).toBe('past');
  });
});

describe('audit labels for Phase 7 actions', () => {
  it('summarises the new actions', () => {
    expect(AUDIT_ACTION_LABELS.CELL_REVIEW_DECIDED).toBeTruthy();
    expect(summarizeAudit({ action: 'CELL_REVIEW_DECIDED', details: { tracking_number: 'IPR-1', decision: 'REVISION_REQUESTED', remark: 'Add claims' } })).toBe('IPR-1 · Revision requested · Remark: Add claims');
    expect(summarizeAudit({ action: 'DISCLOSURE_RESUBMITTED', details: { tracking_number: 'IPR-1', title: 'T', revision: 2 } })).toBe('IPR-1 · T · Revision 2');
    expect(summarizeAudit({ action: 'HEARING_DATE_SET', details: { tracking_number: 'IPR-1', hearing_at: '2030-01-01T10:00:00Z' } })).toContain('IPR-1');
  });
});

describe('Phase 7 workflow components', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  const render = async (el: React.ReactElement) => {
    await act(async () => { root = createRoot(container); root.render(el); });
    await settle();
  };
  const q = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const type = async (el: HTMLElement, value: string) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    await act(async () => {
      Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const click = async (el: HTMLElement | null) => { await act(async () => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); await settle(); };
  const submit = async (el: HTMLElement | null) => { await act(async () => { el!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); }); await settle(); };

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
  });
  afterEach(() => {
    if (root) { act(() => root?.unmount()); root = null; }
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('HearingCard', () => {
    it('shows nothing to an inventor when no date is set', async () => {
      await render(<HearingCard patentId="p1" workflow={wf({ currentStage: 'HEARING' })} csrfToken="c" canSet={false} onChanged={() => undefined} />);
      expect(q('hearing-card')).toBeNull();
    });

    it('shows the date, a countdown and notes to an inventor, without edit controls', async () => {
      const at = new Date(Date.now() + 3 * 86400000 + 3600000).toISOString();
      await render(<HearingCard patentId="p1" workflow={wf({ currentStage: 'HEARING', hearingAt: at, hearingNotes: 'Room 4' })} csrfToken="c" canSet={false} onChanged={() => undefined} />);
      expect(q('hearing-countdown')?.textContent).toMatch(/^3 days/);
      expect(q('hearing-notes')?.textContent).toBe('Room 4');
      expect(q('hearing-edit')).toBeNull();
    });

    it('lets Legal set the date at the Hearing stage and posts it', async () => {
      const onChanged = vi.fn();
      const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);
      await render(<HearingCard patentId="p1" workflow={wf({ currentStage: 'HEARING' })} csrfToken="tok" canSet onChanged={onChanged} />);
      expect(q('hearing-none')).not.toBeNull();
      await click(q('hearing-edit'));
      await type(q('hearing-input')!, '2099-05-04T10:30');
      await submit(q('hearing-form'));
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe('/api/bff/patents/p1/hearing');
      expect((init.headers as Record<string, string>)['X-CSRF-Token']).toBe('tok');
      expect(JSON.parse(String(init.body)).hearingAt).toMatch(/^2099-05-0[34]T/);
      expect(onChanged).toHaveBeenCalled();
    });

    it('does not offer date entry outside the FER and Hearing stages', async () => {
      await render(<HearingCard patentId="p1" workflow={wf({ currentStage: 'DRAFTING' })} csrfToken="c" canSet onChanged={() => undefined} />);
      expect(q('hearing-card')).toBeNull();
    });
  });

  describe('CellReviewPanel', () => {
    it('requires a remark for a revision request, then posts the decision', async () => {
      const onDecided = vi.fn();
      const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);
      await render(<CellReviewPanel patentId="p1" workflow={wf()} csrfToken="tok" onDecided={onDecided} />);
      await click(q('decision-REVISION_REQUESTED'));
      await submit(q('cell-review-form'));
      expect(q('decision-error')?.textContent).toMatch(/remark is required/i);
      expect(fetchMock).not.toHaveBeenCalled();

      await type(q('decision-remark')!, 'Please add prior art');
      await submit(q('cell-review-form'));
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe('/api/bff/patents/p1/cell-review');
      expect(JSON.parse(String(init.body))).toEqual({ decision: 'REVISION_REQUESTED', remark: 'Please add prior art' });
      expect(onDecided).toHaveBeenCalledWith(expect.stringMatching(/revision requested/i));
    });

    it('accepts without a remark', async () => {
      const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);
      const onDecided = vi.fn();
      await render(<CellReviewPanel patentId="p1" workflow={wf()} csrfToken="tok" onDecided={onDecided} />);
      await click(q('decision-ACCEPTED'));
      await submit(q('cell-review-form'));
      expect(JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({ decision: 'ACCEPTED' });
      expect(onDecided).toHaveBeenCalledWith(expect.stringMatching(/Drafting/));
    });

    it('shows the server error when the decision is refused', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ detail: 'Case is not at Cell Review.' }), { status: 409 })));
      await render(<CellReviewPanel patentId="p1" workflow={wf()} csrfToken="tok" onDecided={() => undefined} />);
      await click(q('decision-ACCEPTED'));
      await submit(q('cell-review-form'));
      expect(q('decision-error')?.textContent).toBe('Case is not at Cell Review.');
    });

    it('waits for the inventor while a revision is open and keeps the history', async () => {
      await render(<CellReviewPanel patentId="p1" csrfToken="c" onDecided={() => undefined}
        workflow={wf({ disclosureStatus: 'DRAFT', revision: { requestedAt: '2030-01-01T00:00:00Z', remark: 'More detail' },
          decisions: [{ id: 'd1', decision: 'REVISION_REQUESTED', remark: 'More detail', decidedAt: '2030-01-01T00:00:00Z', decidedBy: 'Legal One' }] })} />);
      expect(q('cell-review-waiting')).not.toBeNull();
      expect(q('cell-review-form')).toBeNull();
      expect(q('decision-history')?.textContent).toContain('Revision requested');
    });

    it('renders nothing once past Cell Review with no history', async () => {
      await render(<CellReviewPanel patentId="p1" workflow={wf({ currentStage: 'DRAFTING' })} csrfToken="c" onDecided={() => undefined} />);
      expect(q('cell-review-panel')).toBeNull();
    });
  });

  describe('StageChat', () => {
    const thread = (over: Record<string, unknown> = {}) => ({
      thread: {
        patentApplicationId: 'p1', currentStage: 'DRAFTING', canPost: true, blockedReason: null,
        messages: [
          { id: 'm1', stage: 'CELL_REVIEW', body: 'Welcome', senderName: 'Legal One', senderRole: 'Legal', mine: false, createdAt: '2030-01-01T10:00:00Z', attachments: [] },
          { id: 'm2', stage: 'DRAFTING', body: 'Draft attached', senderName: 'Me', senderRole: 'Student', mine: true, createdAt: '2030-01-02T10:00:00Z',
            attachments: [{ id: 'a1', fileName: 'draft.pdf', fileSizeBytes: 2048, scanStatus: 'CLEAN' }, { id: 'a2', fileName: 'bad.zip', fileSizeBytes: 10, scanStatus: 'INFECTED' }] }
        ],
        ...over
      }
    });

    it('groups messages by stage and links only clean files', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(thread()), { status: 200 })));
      await render(<StageChat disclosureId="d1" csrfToken="c" pollSeconds={3600} />);
      const headings = Array.from(container.querySelectorAll('[data-testid="chat-stage-heading"]')).map((h) => h.textContent);
      expect(headings).toEqual(['Cell Review', 'Drafting']);
      expect(q('chat-file-a1')?.getAttribute('href')).toBe('/api/bff/attachments/a1/download');
      expect(q('chat-file-a2')).toBeNull();
      expect(container.textContent).toContain('bad.zip (not available)');
    });

    it('shows why posting is blocked and hides the composer', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(thread({ canPost: false, blockedReason: 'Chat is closed for inventors at this stage.', messages: [] })), { status: 200 })));
      await render(<StageChat disclosureId="d1" csrfToken="c" pollSeconds={3600} />);
      expect(q('chat-blocked')?.textContent).toBe('Chat is closed for inventors at this stage.');
      expect(q('chat-form')).toBeNull();
      expect(q('chat-empty')).not.toBeNull();
    });

    it('sends a message and refreshes the thread', async () => {
      const calls: Array<{ url: string; method: string; body?: string }> = [];
      vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, method: init?.method ?? 'GET', body: init?.body as string | undefined });
        return new Response(JSON.stringify(init?.method === 'POST' ? { messageId: 'm9' } : thread()), { status: 200 });
      }));
      await render(<StageChat disclosureId="d1" csrfToken="tok" pollSeconds={3600} />);
      await type(q('chat-input')!, '  Hello team  ');
      await submit(q('chat-form'));
      const post = calls.find((c) => c.method === 'POST')!;
      expect(post.url).toBe('/api/bff/disclosures/d1/chat');
      expect(JSON.parse(post.body!)).toEqual({ body: 'Hello team', attachmentIds: [] });
      expect(calls.filter((c) => c.method === 'GET').length).toBeGreaterThanOrEqual(2);
      expect((q('chat-input') as HTMLTextAreaElement).value).toBe('');
    });

    it('does not send an empty message', async () => {
      const fetchMock = vi.fn(async () => new Response(JSON.stringify(thread()), { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);
      await render(<StageChat disclosureId="d1" csrfToken="tok" pollSeconds={3600} />);
      const before = fetchMock.mock.calls.length;
      await submit(q('chat-form'));
      expect(fetchMock.mock.calls.length).toBe(before);
      expect((q('chat-send') as HTMLButtonElement).disabled).toBe(true);
    });

    it('surfaces a server refusal', async () => {
      vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: RequestInit) =>
        init?.method === 'POST'
          ? new Response(JSON.stringify({ detail: 'You cannot post at this stage.' }), { status: 403 })
          : new Response(JSON.stringify(thread()), { status: 200 })));
      await render(<StageChat disclosureId="d1" csrfToken="tok" pollSeconds={3600} />);
      await type(q('chat-input')!, 'Hi');
      await submit(q('chat-form'));
      expect(q('chat-send-error')?.textContent).toBe('You cannot post at this stage.');
      expect((q('chat-input') as HTMLTextAreaElement).value).toBe('Hi');
    });

    it('rejects an unsupported file type before uploading anything', async () => {
      const fetchMock = vi.fn(async () => new Response(JSON.stringify(thread()), { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);
      await render(<StageChat disclosureId="d1" csrfToken="tok" pollSeconds={3600} />);
      const input = q('chat-file-input') as HTMLInputElement;
      const file = new File(['x'], 'macro.exe', { type: 'application/octet-stream' });
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
      await type(q('chat-input')!, 'see file');
      await submit(q('chat-form'));
      expect(q('chat-send-error')?.textContent).toMatch(/not a permitted type/i);
      expect(fetchMock.mock.calls.every((c) => !(c as unknown as [string, RequestInit])[1]?.method)).toBe(true);
    });
  });

  describe('RevisionBanner', () => {
    it('lists open revision requests with a link into the disclosure', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ revisions: [
        { disclosureId: 'd1', trackingNumber: 'IPR-9', title: 'Solar cell', requestedAt: '2030-01-01T00:00:00Z', remark: 'Clarify claim 2', revisionCount: 1 }
      ] }), { status: 200 })));
      await render(<RevisionBanner enabled />);
      expect(q('revision-d1')?.textContent).toContain('Clarify claim 2');
      expect(q('revision-open-d1')?.getAttribute('href')).toBe('/student/disclosures/d1/edit');
    });

    it('renders nothing when there are none or when disabled', async () => {
      const fetchMock = vi.fn(async () => new Response(JSON.stringify({ revisions: [] }), { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);
      await render(<RevisionBanner enabled={false} />);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(q('revision-banner')).toBeNull();
    });

    it('stays quiet if the request fails', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
      await render(<RevisionBanner enabled />);
      expect(q('revision-banner')).toBeNull();
    });
  });
});
