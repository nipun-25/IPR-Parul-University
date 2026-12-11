'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Check } from 'lucide-react';
import type { AdminSupportMessageDto, AnnouncementDto, FaqItemDto, SupportAdminDto } from '@ipr/shared';
import { ANNOUNCEMENT_AUDIENCES } from '@ipr/shared/support';
import { PortalShell } from '../../../components/layout/PortalShell';
import { useAdminSession } from '../../../components/admin/useAdminSession';
import { fmtWhen } from '../../../components/support/SupportView';
import { postJson } from '../../../components/workflow/api';

const input = 'w-full px-3 py-2 border border-gray-300 rounded-xl bg-white text-xs';
type Tab = 'messages' | 'announcements' | 'faq';
const FILE_MAX_BYTES = 15 * 1024 * 1024;
const fileLinkLabel = (name: string) => (name.toLowerCase().endsWith('.pdf') ? 'View' : 'Download');
interface AnnDraft { id: string | null; fileName?: string | null; title: string; body: string; audience: string[]; expiresAt: string; isActive: boolean }
interface FaqDraft { id: string | null; category: string; question: string; answer: string; sortOrder: number; isActive: boolean }
const EMPTY_ANN: AnnDraft = { id: null, title: '', body: '', audience: [], expiresAt: '', isActive: true };
const EMPTY_FAQ: FaqDraft = { id: null, category: '', question: '', answer: '', sortOrder: 0, isActive: true };
const toLocalInput = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() - new Date(iso).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');

/** Administrator: read and answer messages to the IPR Cell, post announcements and maintain the FAQ. */
export default function AdminSupportPage() {
  const session = useAdminSession();
  const [data, setData] = useState<SupportAdminDto | null>(null);
  const [loadError, setLoadError] = useState('');
  const [tab, setTab] = useState<Tab>('messages');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [ann, setAnn] = useState<AnnDraft | null>(null);
  const [annFile, setAnnFile] = useState<File | null>(null);
  const [faq, setFaq] = useState<FaqDraft | null>(null);

  const csrf = session.status === 'ready' ? session.csrfToken : '';
  const user = session.status === 'ready' ? { fullName: session.user.fullName, email: session.user.email } : null;

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/bff/support/admin', { credentials: 'include', cache: 'no-store' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.support) throw new Error(body.detail || body.message || 'The support data could not be loaded.');
      setData(body.support as SupportAdminDto);
      setLoadError('');
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'The support data could not be loaded.');
    }
  }, []);
  useEffect(() => { if (session.status === 'ready') void load(); }, [session.status, load]);

  async function run(path: string, body: unknown, okText: string, after?: () => void) {
    setBusy(true);
    setNotice(null);
    try {
      await postJson(path, body, csrf, 'That could not be saved.');
      setNotice({ kind: 'ok', text: okText });
      after?.();
      await load();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'That could not be saved.' });
    } finally {
      setBusy(false);
    }
  }

  /** Saves the announcement, then uploads the chosen file (if any) to it. */
  async function saveAnnouncement(d: AnnDraft) {
    if (annFile && annFile.size > FILE_MAX_BYTES) { setNotice({ kind: 'error', text: 'The file must be 15 MB or smaller.' }); return; }
    setBusy(true);
    setNotice(null);
    try {
      const saved = await postJson('/support/announcements', { id: d.id, title: d.title, body: d.body, audience: d.audience, expiresAt: d.expiresAt ? new Date(d.expiresAt).toISOString() : null, isActive: d.isActive }, csrf, 'That could not be saved.');
      const id = d.id ?? (saved.id as string | undefined);
      if (annFile) {
        if (!id) throw new Error('The announcement was saved but its id was not returned, so the file was not attached.');
        const res = await fetch(`/api/bff/support/announcements/${encodeURIComponent(id)}/file?name=${encodeURIComponent(annFile.name)}`, {
          method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/octet-stream', ...(csrf ? { 'X-CSRF-Token': csrf } : {}) }, body: annFile
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          setAnn(null); setAnnFile(null);
          await load();
          throw new Error(`The announcement was saved, but its file was not attached: ${body.detail || body.message || 'upload failed.'} Edit the announcement to try again.`);
        }
      }
      setNotice({ kind: 'ok', text: 'Announcement saved.' });
      setAnn(null); setAnnFile(null);
      await load();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'That could not be saved.' });
    } finally {
      setBusy(false);
    }
  }

  const open = data ? data.messages.filter((m) => m.status === 'OPEN').length : 0;
  const tabBtn = (t: Tab, label: string) => (
    <button type="button" onClick={() => setTab(t)} data-testid={`support-tab-${t}`} aria-pressed={tab === t}
      className={`px-4 py-2 rounded-xl font-semibold ${tab === t ? 'bg-brand text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}>{label}</button>
  );

  return (
    <PortalShell role="Administrator" currentPath="/admin/support" title="Support" subtitle="Messages to the IPR Cell, announcements and the FAQ" isBackendConnected={session.status === 'ready'} user={user}>
      {(session.status === 'error' || loadError) && (
        <div role="alert" data-testid="support-admin-error" className="bg-rose-50 border border-rose-200 rounded-2xl p-4 text-xs text-rose-700 flex items-center gap-2"><AlertCircle className="w-4 h-4 shrink-0" />{session.status === 'error' ? session.message : loadError}</div>
      )}
      {notice && (
        <div role={notice.kind === 'error' ? 'alert' : 'status'} data-testid="support-admin-notice" className={`rounded-2xl border p-3 text-xs flex items-center gap-2 ${notice.kind === 'error' ? 'bg-rose-50 border-rose-200 text-rose-700' : 'bg-emerald-50 border-emerald-200 text-emerald-700'}`}>
          {notice.kind === 'error' ? <AlertCircle className="w-4 h-4 shrink-0" /> : <Check className="w-4 h-4 shrink-0" />}{notice.text}
        </div>
      )}
      {!data && !loadError && session.status !== 'error' && <p className="text-xs text-gray-500">Loading…</p>}

      {data && (
        <div className="space-y-4 text-xs">
          <div className="flex flex-wrap gap-2">
            {tabBtn('messages', `Messages${open ? ` (${open} open)` : ''}`)}{tabBtn('announcements', 'Announcements')}{tabBtn('faq', 'FAQ')}
          </div>

          {tab === 'messages' && (
            <section className="space-y-3" data-testid="support-messages">
              {data.messages.length === 0 && <p className="text-gray-500" data-testid="support-messages-empty">No messages yet.</p>}
              {data.messages.map((m: AdminSupportMessageDto) => (
                <article key={m.id} data-testid={`admin-message-${m.id}`} className="bg-white border border-canvas-line rounded-2xl shadow-sm p-4 space-y-2">
                  <p className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-gray-900">{m.topic}</span>
                    <span className={`px-2 py-0.5 rounded-full font-semibold ${m.status === 'ANSWERED' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>{m.status === 'ANSWERED' ? 'Answered' : 'Open'}</span>
                  </p>
                  <p className="text-gray-500 [overflow-wrap:anywhere]">{m.senderName} · <a className="text-brand" href={`mailto:${m.senderEmail}`}>{m.senderEmail}</a> · {m.senderRoles.join(', ')} · {fmtWhen(m.createdAt)}{m.trackingNumber ? ` · ${m.trackingNumber}` : ''}</p>
                  <p className="text-gray-800 whitespace-pre-line [overflow-wrap:anywhere]">{m.message}</p>
                  {m.reply && <p className="bg-emerald-50 border border-emerald-200 rounded-lg p-2 text-emerald-900 whitespace-pre-line [overflow-wrap:anywhere]"><span className="font-semibold">Reply · {fmtWhen(m.repliedAt)}: </span>{m.reply}</p>}
                  <div className="flex gap-2">
                    <textarea className={input} rows={2} placeholder={m.reply ? 'Write a new reply' : 'Write a reply'} value={replies[m.id] ?? ''} onChange={(e) => setReplies((r) => ({ ...r, [m.id]: e.target.value }))} data-testid={`reply-text-${m.id}`} />
                    <button type="button" disabled={busy || !(replies[m.id] ?? '').trim()} data-testid={`reply-send-${m.id}`}
                      onClick={() => void run(`/support/messages/${m.id}/reply`, { reply: replies[m.id] }, 'Reply sent. The sender has been notified in the portal.', () => setReplies((r) => ({ ...r, [m.id]: '' })))}
                      className="px-4 py-2 bg-brand hover:bg-brand-hover disabled:opacity-50 text-white font-semibold rounded-xl self-start">Reply</button>
                  </div>
                </article>
              ))}
            </section>
          )}

          {tab === 'announcements' && (
            <section className="space-y-3" data-testid="support-announcements-admin">
              <button type="button" onClick={() => { setNotice(null); setAnnFile(null); setAnn({ ...EMPTY_ANN }); }} data-testid="announcement-add" className="px-4 py-2 bg-brand hover:bg-brand-hover text-white font-semibold rounded-xl">New announcement</button>
              {ann && (
                <form data-testid="announcement-form" className="bg-white border border-canvas-line rounded-2xl p-4 space-y-3"
                  onSubmit={(e) => { e.preventDefault(); void saveAnnouncement(ann); }}>
                  <label className="block"><span className="block font-semibold text-gray-700 mb-1">Title *</span><input className={input} required maxLength={200} value={ann.title} onChange={(e) => setAnn({ ...ann, title: e.target.value })} data-testid="announcement-title" /></label>
                  <label className="block"><span className="block font-semibold text-gray-700 mb-1">Message *</span><textarea className={input} rows={4} required maxLength={5000} value={ann.body} onChange={(e) => setAnn({ ...ann, body: e.target.value })} data-testid="announcement-body" /></label>
                  <label className="block"><span className="block font-semibold text-gray-700 mb-1">Attach a PDF or Word file (optional, up to 15 MB){ann.fileName ? ` — current: ${ann.fileName}; choose another to replace it` : ''}</span>
                    <input type="file" className={input} accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={(e) => setAnnFile(e.target.files?.[0] ?? null)} data-testid="announcement-file" /></label>
                  <fieldset className="flex flex-wrap items-center gap-3"><legend className="font-semibold text-gray-700 mb-1">Shown to (none ticked = everyone)</legend>
                    {ANNOUNCEMENT_AUDIENCES.map((a) => (
                      <label key={a} className="flex items-center gap-1"><input type="checkbox" checked={ann.audience.includes(a)} data-testid={`announcement-aud-${a}`}
                        onChange={(e) => setAnn({ ...ann, audience: e.target.checked ? [...ann.audience, a] : ann.audience.filter((x) => x !== a) })} />{a}</label>
                    ))}
                  </fieldset>
                  <label className="block"><span className="block font-semibold text-gray-700 mb-1">Hide after (optional)</span><input type="datetime-local" className={input} value={ann.expiresAt} onChange={(e) => setAnn({ ...ann, expiresAt: e.target.value })} data-testid="announcement-expiry" /></label>
                  <label className="flex items-center gap-2"><input type="checkbox" checked={ann.isActive} onChange={(e) => setAnn({ ...ann, isActive: e.target.checked })} />Visible</label>
                  <div className="flex gap-2"><button type="submit" disabled={busy} data-testid="announcement-save" className="px-4 py-2 bg-brand hover:bg-brand-hover disabled:opacity-50 text-white font-semibold rounded-xl">Save</button>
                    <button type="button" onClick={() => { setAnn(null); setAnnFile(null); }} className="px-3 py-2 bg-gray-100 hover:bg-gray-200 rounded-xl font-semibold">Cancel</button></div>
                </form>
              )}
              {data.announcements.length === 0 && <p className="text-gray-500" data-testid="announcements-empty">No announcements yet.</p>}
              {data.announcements.map((a: AnnouncementDto) => (
                <article key={a.id} data-testid={`admin-announcement-${a.id}`} className="bg-white border border-canvas-line rounded-2xl p-4 space-y-1">
                  <p className="flex items-center justify-between gap-2"><span className="font-bold text-gray-900">{a.title}</span><span className={a.isActive ? 'text-emerald-700 font-semibold' : 'text-gray-500'}>{a.isActive ? 'Visible' : 'Hidden'}</span></p>
                  <p className="text-gray-700 whitespace-pre-line [overflow-wrap:anywhere]">{a.body}</p>
                  {a.fileName && <p><a href={`/api/bff/support/announcements/${encodeURIComponent(a.id)}/file`} target="_blank" rel="noopener noreferrer" data-testid={`announcement-file-${a.id}`} className="text-brand font-semibold">{fileLinkLabel(a.fileName)} {a.fileName}</a></p>}
                  <p className="text-gray-500">For {a.audience && a.audience.length ? a.audience.join(', ') : 'everyone'}{a.expiresAt ? ` · hides ${fmtWhen(a.expiresAt)}` : ''}</p>
                  <button type="button" className="text-brand font-semibold mr-3" data-testid={`announcement-edit-${a.id}`} onClick={() => { setNotice(null); setAnnFile(null); setAnn({ id: a.id, fileName: a.fileName, title: a.title, body: a.body, audience: a.audience ?? [], expiresAt: toLocalInput(a.expiresAt), isActive: a.isActive ?? true }); }}>Edit</button>
                  <button type="button" disabled={busy} className="text-gray-600 font-semibold" data-testid={`announcement-toggle-${a.id}`}
                    onClick={() => void run('/support/announcements', { id: a.id, title: a.title, body: a.body, audience: a.audience ?? [], expiresAt: a.expiresAt, isActive: !a.isActive }, a.isActive ? 'Announcement hidden.' : 'Announcement visible.')}>{a.isActive ? 'Hide' : 'Show'}</button>
                </article>
              ))}
            </section>
          )}

          {tab === 'faq' && (
            <section className="space-y-3" data-testid="support-faq-admin">
              <button type="button" onClick={() => { setNotice(null); setFaq({ ...EMPTY_FAQ }); }} data-testid="faq-add" className="px-4 py-2 bg-brand hover:bg-brand-hover text-white font-semibold rounded-xl">New FAQ entry</button>
              {faq && (
                <form data-testid="faq-form" className="bg-white border border-canvas-line rounded-2xl p-4 space-y-3"
                  onSubmit={(e) => { e.preventDefault(); void run('/support/faq', { ...faq }, 'FAQ entry saved.', () => setFaq(null)); }}>
                  <label className="block"><span className="block font-semibold text-gray-700 mb-1">Category *</span><input className={input} required maxLength={120} value={faq.category} onChange={(e) => setFaq({ ...faq, category: e.target.value })} data-testid="faq-category" /></label>
                  <label className="block"><span className="block font-semibold text-gray-700 mb-1">Question *</span><input className={input} required maxLength={500} value={faq.question} onChange={(e) => setFaq({ ...faq, question: e.target.value })} data-testid="faq-question" /></label>
                  <label className="block"><span className="block font-semibold text-gray-700 mb-1">Answer *</span><textarea className={input} rows={4} required maxLength={5000} value={faq.answer} onChange={(e) => setFaq({ ...faq, answer: e.target.value })} data-testid="faq-answer" /></label>
                  <label className="block"><span className="block font-semibold text-gray-700 mb-1">Order (smaller shows first)</span><input type="number" className={input} value={faq.sortOrder} onChange={(e) => setFaq({ ...faq, sortOrder: Number.parseInt(e.target.value || '0', 10) || 0 })} data-testid="faq-order" /></label>
                  <label className="flex items-center gap-2"><input type="checkbox" checked={faq.isActive} onChange={(e) => setFaq({ ...faq, isActive: e.target.checked })} />Visible</label>
                  <div className="flex gap-2"><button type="submit" disabled={busy} data-testid="faq-save" className="px-4 py-2 bg-brand hover:bg-brand-hover disabled:opacity-50 text-white font-semibold rounded-xl">Save</button>
                    <button type="button" onClick={() => setFaq(null)} className="px-3 py-2 bg-gray-100 hover:bg-gray-200 rounded-xl font-semibold">Cancel</button></div>
                </form>
              )}
              {data.faq.map((f: FaqItemDto) => (
                <article key={f.id} data-testid={`admin-faq-${f.id}`} className="bg-white border border-canvas-line rounded-2xl p-4 space-y-1">
                  <p className="text-gray-500">{f.category} · order {f.sortOrder} · {f.isActive ? 'Visible' : 'Hidden'}</p>
                  <p className="font-bold text-gray-900">{f.question}</p>
                  <p className="text-gray-700 whitespace-pre-line [overflow-wrap:anywhere]">{f.answer}</p>
                  <button type="button" className="text-brand font-semibold mr-3" data-testid={`faq-edit-${f.id}`} onClick={() => { setNotice(null); setFaq({ id: f.id, category: f.category, question: f.question, answer: f.answer, sortOrder: f.sortOrder ?? 0, isActive: f.isActive ?? true }); }}>Edit</button>
                  <button type="button" disabled={busy} className="text-gray-600 font-semibold" data-testid={`faq-toggle-${f.id}`}
                    onClick={() => void run('/support/faq', { id: f.id, category: f.category, question: f.question, answer: f.answer, sortOrder: f.sortOrder ?? 0, isActive: !f.isActive }, f.isActive ? 'FAQ entry hidden.' : 'FAQ entry visible.')}>{f.isActive ? 'Hide' : 'Show'}</button>
                </article>
              ))}
            </section>
          )}
        </div>
      )}
    </PortalShell>
  );
}
