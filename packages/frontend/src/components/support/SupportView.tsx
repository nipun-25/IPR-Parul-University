'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Check, ChevronDown, Megaphone, Send } from 'lucide-react';
import type { SupportContentDto } from '@ipr/shared';
import { SUPPORT_TOPICS } from '@ipr/shared/support';
import { PortalShell } from '../layout/PortalShell';
import { usePortalSession } from '../session/usePortalSession';
import { postJson } from '../workflow/api';
import { ContactDetailsCard } from './ContactDetailsCard';

export type SupportRole = 'Student' | 'Faculty' | 'Legal' | 'Administrator';
const SLUG: Record<SupportRole, string> = { Student: 'student', Faculty: 'faculty', Legal: 'legal', Administrator: 'admin' };
const input = 'w-full px-3 py-2 border border-gray-300 rounded-xl bg-white text-xs';

export const fmtWhen = (iso: string | null): string => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
};

/** Help for every signed-in user: announcements, FAQ by category, and a form that writes to the IPR Cell. */
export function SupportView({ role }: { role: SupportRole }) {
  const session = usePortalSession(role);
  const [content, setContent] = useState<SupportContentDto | null>(null);
  const [loadError, setLoadError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [topic, setTopic] = useState('');
  const [message, setMessage] = useState('');
  const [tracking, setTracking] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const csrf = session.status === 'ready' ? session.csrfToken : '';
  const user = session.status === 'ready' ? session.user : null;

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/bff/support', { credentials: 'include', cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.support) throw new Error(data.detail || data.message || 'The support information could not be loaded.');
      setContent(data.support as SupportContentDto);
      setLoadError('');
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'The support information could not be loaded.');
    }
  }, []);
  useEffect(() => { if (session.status === 'ready') void load(); }, [session.status, load]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      await postJson('/support/messages', { topic, message, trackingNumber: tracking }, csrf, 'Your message could not be sent.');
      setNotice({ kind: 'ok', text: 'Your message was sent to the IPR Cell. A confirmation has been e-mailed to you, and replies appear below.' });
      setTopic(''); setMessage(''); setTracking('');
      void load();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Your message could not be sent.' });
    } finally {
      setBusy(false);
    }
  }

  const categories = content ? Array.from(new Set(content.faq.map((f) => f.category))) : [];

  return (
    <PortalShell role={role} currentPath={`/${SLUG[role]}/support`} title="Help & Support" subtitle="Answers, announcements and a way to reach the IPR Cell"
      isBackendConnected={session.status === 'ready'} user={user ? { fullName: user.fullName, email: user.email } : null}>
      {(session.status === 'error' || loadError) && (
        <div role="alert" data-testid="support-error" className="bg-rose-50 border border-rose-200 rounded-2xl p-4 text-xs text-rose-700 flex items-center gap-2"><AlertCircle className="w-4 h-4 shrink-0" />{session.status === 'error' ? session.message : loadError}</div>
      )}
      {!content && !loadError && session.status !== 'error' && <p className="text-xs text-gray-500" data-testid="support-loading">Loading…</p>}

      {content && content.announcements.length > 0 && (
        <section className="space-y-3" data-testid="support-announcements">
          {content.announcements.map((a) => (
            <article key={a.id} data-testid={`announcement-${a.id}`} className="bg-primary-50 border border-primary-200 rounded-2xl p-4 text-xs">
              <h2 className="font-bold text-primary-900 flex items-center gap-2"><Megaphone className="w-4 h-4" />{a.title}</h2>
              <p className="mt-1 text-primary-900 whitespace-pre-line">{a.body}</p>
              {a.fileName && <p className="mt-2"><a href={`/api/bff/support/announcements/${encodeURIComponent(a.id)}/file`} target="_blank" rel="noopener noreferrer" data-testid={`announcement-file-${a.id}`} className="text-brand font-semibold underline">{a.fileName.toLowerCase().endsWith('.pdf') ? 'View' : 'Download'} {a.fileName}</a></p>}
              <p className="mt-2 text-brand">Posted {fmtWhen(a.createdAt)}{a.expiresAt ? ` · until ${fmtWhen(a.expiresAt)}` : ''}</p>
            </article>
          ))}
        </section>
      )}

      {content && (
        <div className="grid grid-cols-1 xl:grid-cols-5 gap-6 text-xs">
          <section className="xl:col-span-3 space-y-4" data-testid="support-faq">
            <h2 className="text-base font-bold text-gray-900">Frequently asked questions</h2>
            {content.faq.length === 0 && <p className="text-gray-500" data-testid="support-faq-empty">No questions have been published yet. Use the form to write to the IPR Cell.</p>}
            {categories.map((cat) => (
              <div key={cat} className="bg-white rounded-2xl border border-canvas-line shadow-sm overflow-hidden">
                <h3 className="px-4 py-2 bg-gray-50 border-b border-canvas-line font-bold text-gray-700 uppercase tracking-wider text-[11px]">{cat}</h3>
                {content.faq.filter((f) => f.category === cat).map((f) => (
                  <div key={f.id} className="border-b last:border-b-0 border-gray-100">
                    <button type="button" aria-expanded={open === f.id} onClick={() => setOpen(open === f.id ? null : f.id)} data-testid={`faq-q-${f.id}`}
                      className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left font-semibold text-gray-900 hover:bg-gray-50">
                      {f.question}<ChevronDown className={`w-4 h-4 shrink-0 transition-transform ${open === f.id ? 'rotate-180' : ''}`} />
                    </button>
                    {open === f.id && <p className="px-4 pb-4 text-gray-700 whitespace-pre-line" data-testid={`faq-a-${f.id}`}>{f.answer}</p>}
                  </div>
                ))}
              </div>
            ))}
          </section>

          <section className="xl:col-span-2 space-y-6">
            <ContactDetailsCard />
            <form onSubmit={(e) => void send(e)} data-testid="support-form" className="bg-white rounded-2xl border border-canvas-line shadow-sm p-5 space-y-3">
              <h2 className="text-base font-bold text-gray-900">Contact the IPR Cell</h2>
              <p className="text-gray-500 [overflow-wrap:anywhere]">Your name and e-mail are taken from your account{user ? ` (${user.fullName}, ${user.email})` : ''}.</p>
              <label className="block"><span className="block font-semibold text-gray-700 mb-1">Topic <span className="text-rose-600">*</span></span>
                <select className={input} required value={topic} onChange={(e) => setTopic(e.target.value)} data-testid="support-topic">
                  <option value="">Choose a topic</option>
                  {SUPPORT_TOPICS.map((t) => <option key={t} value={t}>{t}</option>)}
                </select></label>
              <label className="block"><span className="block font-semibold text-gray-700 mb-1">Tracking number (if your question is about a disclosure)</span>
                <input className={input} maxLength={64} value={tracking} onChange={(e) => setTracking(e.target.value)} data-testid="support-tracking" /></label>
              <label className="block"><span className="block font-semibold text-gray-700 mb-1">Message <span className="text-rose-600">*</span></span>
                <textarea className={input} rows={5} required minLength={10} maxLength={4000} value={message} onChange={(e) => setMessage(e.target.value)} data-testid="support-message" /></label>
              {notice && (
                <div role={notice.kind === 'error' ? 'alert' : 'status'} data-testid="support-notice" className={`rounded-xl border p-3 flex items-start gap-2 ${notice.kind === 'error' ? 'bg-rose-50 border-rose-200 text-rose-700' : 'bg-emerald-50 border-emerald-200 text-emerald-700'}`}>
                  {notice.kind === 'error' ? <AlertCircle className="w-4 h-4 shrink-0" /> : <Check className="w-4 h-4 shrink-0" />}{notice.text}
                </div>
              )}
              <button type="submit" disabled={busy || !topic || message.trim().length < 10} data-testid="support-send" className="inline-flex items-center gap-1.5 px-4 py-2 bg-brand hover:bg-brand-hover disabled:opacity-50 text-white font-semibold rounded-xl"><Send className="w-3.5 h-3.5" />{busy ? 'Sending…' : 'Send message'}</button>
            </form>

            <div className="bg-white rounded-2xl border border-canvas-line shadow-sm p-5 space-y-3 [overflow-wrap:anywhere]" data-testid="support-mine">
              <h2 className="text-base font-bold text-gray-900">My messages</h2>
              {content.myMessages.length === 0 && <p className="text-gray-500" data-testid="support-mine-empty">You have not written to the IPR Cell yet.</p>}
              {content.myMessages.map((m) => (
                <article key={m.id} data-testid={`my-message-${m.id}`} className="border border-gray-100 rounded-xl p-3 space-y-1">
                  <p className="flex items-center justify-between gap-2"><span className="font-semibold text-gray-900">{m.topic}</span>
                    <span className={`px-2 py-0.5 rounded-full font-semibold ${m.status === 'ANSWERED' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>{m.status === 'ANSWERED' ? 'Answered' : 'Waiting'}</span></p>
                  <p className="text-gray-500">{fmtWhen(m.createdAt)}{m.trackingNumber ? ` · ${m.trackingNumber}` : ''}</p>
                  <p className="text-gray-700 whitespace-pre-line">{m.message}</p>
                  {m.reply && <p className="bg-emerald-50 border border-emerald-200 rounded-lg p-2 text-emerald-900 whitespace-pre-line" data-testid={`my-reply-${m.id}`}><span className="font-semibold">IPR Cell{m.repliedAt ? ` · ${fmtWhen(m.repliedAt)}` : ''}: </span>{m.reply}</p>}
                </article>
              ))}
            </div>
          </section>
        </div>
      )}
    </PortalShell>
  );
}
