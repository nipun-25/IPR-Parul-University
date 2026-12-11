'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MessageSquare, Paperclip, X } from 'lucide-react';
import type { ChatMessageDto, ChatThreadDto } from '@ipr/shared';
import { PATENT_STAGE_LABELS, isPatentStage } from '@ipr/shared/stages';
import { DetailCard } from '../disclosures/SubmissionDetails';
import { ViewFileButton } from '../attachments/ViewFileButton';
import { resolveMimeType } from '../student/disclosure-form-model';
import { postJson } from './api';

const MAX_FILES = 5;
const MAX_BYTES = 25 * 1024 * 1024;

const stageLabel = (s: string) => (isPatentStage(s) ? PATENT_STAGE_LABELS[s] : s);
const size = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.ceil(b / 1024))} KB`);
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Register, upload (checksum + antivirus) and return the attachment id of one chat file. */
async function uploadChatFile(file: File, disclosureId: string, csrf: string): Promise<string> {
  const mimeType = resolveMimeType(file.name);
  if (!mimeType) throw new Error(`"${file.name}" is not a permitted type (PDF, PNG, JPEG or ZIP).`);
  if (file.size > MAX_BYTES) throw new Error(`"${file.name}" is larger than 25 MB.`);
  const bytes = await file.arrayBuffer();
  const sha256Hash = await sha256Hex(bytes);
  const reg = await postJson(`/disclosures/${encodeURIComponent(disclosureId)}/chat/attachments`, { fileName: file.name, fileSizeBytes: file.size, mimeType, sha256Hash }, csrf, `Could not register "${file.name}".`);
  const attachmentId = String(reg.attachmentId ?? '');
  if (!attachmentId) throw new Error(`Could not register "${file.name}".`);

  const up = await fetch(`/api/bff/chat-attachments/${attachmentId}/upload`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': mimeType, ...(csrf ? { 'X-CSRF-Token': csrf } : {}) },
    body: bytes
  });
  const data = (await up.json().catch(() => ({}))) as Record<string, unknown>;
  if (!up.ok) throw new Error(String(data.detail || data.message || `Could not upload "${file.name}".`));
  if (data.scanStatus !== 'CLEAN') throw new Error(`"${file.name}" was not accepted by the virus scan (${String(data.scanStatus ?? 'unknown')}).`);
  return attachmentId;
}

interface Props {
  disclosureId: string;
  csrfToken: string;
  /** Seconds between refreshes. */
  pollSeconds?: number;
  /** Administrator and Legal case pages: offer to view pictures and PDFs in the page. */
  allowView?: boolean;
}

/** Chat for one case, grouped by the stage each message was written in. Who may write is decided by the database. */
export function StageChat({ disclosureId, csrfToken, pollSeconds = 15, allowView = false }: Props) {
  const [thread, setThread] = useState<ChatThreadDto | null>(null);
  const [loadError, setLoadError] = useState('');
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [sendError, setSendError] = useState('');
  const fileInput = useRef<HTMLInputElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const lastCount = useRef(0);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/bff/disclosures/${encodeURIComponent(disclosureId)}/chat`, { credentials: 'include', cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.thread) { setLoadError(data.detail || data.message || 'Unable to load the chat.'); return; }
      setThread(data.thread as ChatThreadDto);
      setLoadError('');
    } catch {
      setLoadError('Network error while loading the chat.');
    }
  }, [disclosureId]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), pollSeconds * 1000);
    return () => clearInterval(t);
  }, [load, pollSeconds]);

  useEffect(() => {
    const n = thread?.messages.length ?? 0;
    if (n > lastCount.current) endRef.current?.scrollIntoView?.({ block: 'nearest' });
    lastCount.current = n;
  }, [thread]);

  const pick = (list: FileList | null) => {
    if (!list) return;
    setSendError('');
    const next = [...files, ...Array.from(list)];
    if (next.length > MAX_FILES) { setSendError(`At most ${MAX_FILES} files per message.`); return; }
    setFiles(next);
    if (fileInput.current) fileInput.current.value = '';
  };

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || (!text.trim() && files.length === 0)) return;
    setBusy(true);
    setSendError('');
    try {
      const ids: string[] = [];
      for (const f of files) ids.push(await uploadChatFile(f, disclosureId, csrfToken));
      await postJson(`/disclosures/${encodeURIComponent(disclosureId)}/chat`, { body: text.trim(), attachmentIds: ids }, csrfToken, 'Could not send the message.');
      setText('');
      setFiles([]);
      await load();
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Could not send the message.');
    } finally {
      setBusy(false);
    }
  };

  // Group consecutive messages by the stage they were written in.
  const groups: Array<{ stage: string; messages: ChatMessageDto[] }> = [];
  for (const m of thread?.messages ?? []) {
    const last = groups[groups.length - 1];
    if (last && last.stage === m.stage) last.messages.push(m);
    else groups.push({ stage: m.stage, messages: [m] });
  }

  return (
    <DetailCard title="Case chat" icon={<MessageSquare className="w-4 h-4 text-brand" />} testId="stage-chat">
      {loadError && <p role="alert" data-testid="chat-load-error" className="mb-2 text-rose-700">{loadError}</p>}

      <div className="max-h-96 overflow-y-auto space-y-4 pr-1" data-testid="chat-thread">
        {thread && groups.length === 0 && <p className="text-gray-500" data-testid="chat-empty">No messages yet.</p>}
        {!thread && !loadError && <p className="text-gray-500">Loading chat…</p>}
        {groups.map((g, gi) => (
          <section key={`${g.stage}-${gi}`}>
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-2" data-testid="chat-stage-heading">{stageLabel(g.stage)}</h4>
            <ul className="space-y-2">
              {g.messages.map((m) => (
                <li key={m.id} data-testid={`chat-message-${m.id}`} className={`flex ${m.mine ? 'justify-end' : 'justify-start'}`}>
                  <div className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 ${m.mine ? 'bg-primary-50 border border-primary-100' : 'bg-gray-50 border border-canvas-line'}`}>
                    <p className="text-[11px] text-gray-500"><span className="font-semibold text-gray-700">{m.senderName}</span> · {m.senderRole} · {when(m.createdAt)}</p>
                    {m.body && <p className="mt-0.5 text-gray-900 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{m.body}</p>}
                    {m.attachments.length > 0 && (
                      <ul className="mt-1.5 space-y-1">
                        {m.attachments.map((a) => (
                          <li key={a.id}>
                            {a.scanStatus === 'CLEAN' ? (
                              <span className="inline-flex flex-wrap items-center gap-2">
                                <a href={`/api/bff/attachments/${a.id}/download`} download={a.fileName} data-testid={`chat-file-${a.id}`} className="inline-flex items-center gap-1 text-brand font-semibold hover:underline">
                                  <Paperclip className="w-3 h-3" />{a.fileName} <span className="font-normal text-gray-500">({size(a.fileSizeBytes)})</span>
                                </a>
                                {allowView && <ViewFileButton id={a.id} fileName={a.fileName} mimeType={a.mimeType} className="inline-flex items-center gap-1 font-semibold text-gray-700 hover:text-brand" />}
                              </span>
                            ) : (
                              <span className="text-gray-500">{a.fileName} (not available)</span>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
        <div ref={endRef} />
      </div>

      {thread && !thread.canPost && (
        <p className="mt-3 p-3 rounded-xl bg-gray-50 border border-canvas-line text-gray-600" data-testid="chat-blocked">{thread.blockedReason}</p>
      )}

      {thread?.canPost && (
        <form onSubmit={send} className="mt-3 space-y-2" data-testid="chat-form">
          <textarea
            value={text}
            rows={2}
            maxLength={2000}
            onChange={(e) => setText(e.target.value)}
            placeholder="Write a message…"
            aria-label="Message"
            data-testid="chat-input"
            className="w-full px-3 py-2 border border-gray-300 rounded-xl"
          />
          {files.length > 0 && (
            <ul className="flex flex-wrap gap-1.5" data-testid="chat-pending-files">
              {files.map((f, i) => (
                <li key={`${f.name}-${i}`} className="inline-flex items-center gap-1 px-2 py-1 bg-gray-100 rounded-lg">
                  {f.name}
                  <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}><X className="w-3 h-3" /></button>
                </li>
              ))}
            </ul>
          )}
          {sendError && <p role="alert" data-testid="chat-send-error" className="text-rose-700">{sendError}</p>}
          <div className="flex items-center justify-between">
            <label className="inline-flex items-center gap-1.5 px-3 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 font-semibold rounded-xl cursor-pointer">
              <Paperclip className="w-3.5 h-3.5" /> Attach files
              <input ref={fileInput} type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.zip" className="sr-only" data-testid="chat-file-input" onChange={(e) => pick(e.target.files)} />
            </label>
            <button type="submit" disabled={busy || (!text.trim() && files.length === 0)} data-testid="chat-send" className="px-4 py-2 bg-brand hover:bg-brand-hover disabled:opacity-50 text-white font-semibold rounded-xl">
              {busy ? (files.length ? 'Scanning & sending…' : 'Sending…') : 'Send'}
            </button>
          </div>
        </form>
      )}
    </DetailCard>
  );
}
