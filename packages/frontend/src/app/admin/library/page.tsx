'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Check } from 'lucide-react';
import type { LibraryDocumentDto } from '@ipr/shared';
import { PortalShell } from '../../../components/layout/PortalShell';
import { useAdminSession } from '../../../components/admin/useAdminSession';
import { postJson } from '../../../components/workflow/api';

const input = 'w-full px-3 py-2 border border-gray-300 rounded-xl bg-white text-xs';
const MAX_BYTES = 15 * 1024 * 1024;
interface Draft { id: string | null; category: 'RESOURCE' | 'POLICY'; title: string; description: string; kind: 'FILE' | 'LINK' | 'TEXT'; linkUrl: string; bodyText: string; versionLabel: string; sortOrder: number; isPublished: boolean }
const EMPTY: Draft = { id: null, category: 'RESOURCE', title: '', description: '', kind: 'FILE', linkUrl: '', bodyText: '', versionLabel: '', sortOrder: 0, isPublished: false };
const toDraft = (d: LibraryDocumentDto, bodyText = ''): Draft => ({ id: d.id, category: d.category, title: d.title, description: d.description, kind: d.kind, linkUrl: d.linkUrl ?? '', bodyText, versionLabel: d.versionLabel, sortOrder: d.sortOrder, isPublished: d.isPublished });
const KIND_LABEL = { FILE: 'File', LINK: 'Link', TEXT: 'Text' } as const;

/** Administrator: publish the IPR Cell's real resources and policy documents (PDF/Word files, links or text). */
export default function AdminLibraryPage() {
  const session = useAdminSession();
  const [docs, setDocs] = useState<LibraryDocumentDto[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const csrf = session.status === 'ready' ? session.csrfToken : '';
  const user = session.status === 'ready' ? { fullName: session.user.fullName, email: session.user.email } : null;

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/bff/library?includeUnpublished=true', { credentials: 'include', cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !Array.isArray(data.documents)) throw new Error(data.detail || data.message || 'The documents could not be loaded.');
      setDocs(data.documents as LibraryDocumentDto[]);
      setLoadError('');
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'The documents could not be loaded.');
    }
  }, []);
  useEffect(() => { if (session.status === 'ready') void load(); }, [session.status, load]);

  const payload = (d: Draft) => ({ id: d.id, category: d.category, title: d.title, description: d.description, kind: d.kind, linkUrl: d.kind === 'LINK' ? d.linkUrl : '', bodyText: d.kind === 'TEXT' ? d.bodyText : '', versionLabel: d.versionLabel, sortOrder: d.sortOrder, isPublished: d.isPublished });

  async function act(fn: () => Promise<void>, ok: string) {
    setBusy(true);
    setNotice(null);
    try {
      await fn();
      setNotice({ kind: 'ok', text: ok });
      await load();
    } catch (err) {
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'That could not be completed.' });
    } finally {
      setBusy(false);
    }
  }

  async function sendFile(id: string, file: File) {
    const res = await fetch(`/api/bff/library/${encodeURIComponent(id)}/file?name=${encodeURIComponent(file.name)}`, {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/octet-stream', ...(csrf ? { 'X-CSRF-Token': csrf } : {}) }, body: file
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || data.message || 'The file could not be uploaded.');
  }

  /** A file chosen in the form is uploaded right after the entry is saved; a published entry is published once its file is in. */
  const save = (d: Draft) => act(async () => {
    const files = d.kind === 'FILE' ? pendingFiles : [];
    for (const file of files) {
      if (file.size > MAX_BYTES) throw new Error(`"${file.name}" must be 15 MB or smaller.`);
    }
    if (!d.id && d.kind === 'FILE' && files.length > 1) {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const baseName = file.name.replace(/\.[^.]+$/, '');
        const itemDraft: Draft = { ...d, title: files.length > 1 ? baseName : d.title, sortOrder: d.sortOrder + i };
        const saved = await postJson('/library', payload({ ...itemDraft, isPublished: false }), csrf, `Could not save "${file.name}".`);
        const id = saved.id as string | undefined;
        if (!id) throw new Error(`"${file.name}" was saved but its id was not returned.`);
        await sendFile(id, file);
        if (d.isPublished) await postJson('/library', payload(itemDraft), csrf, `Uploaded "${file.name}" but could not publish.`);
      }
      setDraft(null); setPendingFiles([]);
      return;
    }
    const file = files[0] ?? null;
    const saved = await postJson('/library', payload(file ? { ...d, isPublished: false } : d), csrf, 'The document could not be saved.');
    const id = d.id ?? (saved.id as string | undefined);
    if (file) {
      if (!id) throw new Error('The document was saved but its id was not returned, so the file was not uploaded.');
      try {
        await sendFile(id, file);
      } catch (err) {
        setDraft(null); setPendingFiles([]);
        throw new Error(`The document was saved, but its file was not uploaded: ${err instanceof Error ? err.message : 'upload failed'} Use “Upload file” on the document to try again.`);
      }
      if (d.isPublished) await postJson('/library', payload(d), csrf, 'The file was uploaded but the document could not be published.');
    }
    setDraft(null); setPendingFiles([]);
  }, 'Document saved.');

  /** The list carries no text, so a TEXT entry's body is fetched before it is edited or re-saved (never overwritten blank). */
  async function fullDraft(d: LibraryDocumentDto): Promise<Draft> {
    if (d.kind !== 'TEXT') return toDraft(d);
    const res = await fetch(`/api/bff/library/${encodeURIComponent(d.id)}`, { credentials: 'include', cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || typeof data.document?.bodyText !== 'string') throw new Error(data.detail || data.message || 'The text of this document could not be loaded.');
    return toDraft(d, data.document.bodyText);
  }

  async function edit(d: LibraryDocumentDto) {
    setNotice(null);
    setPendingFiles([]);
    try { setDraft(await fullDraft(d)); } catch (err) { setNotice({ kind: 'error', text: err instanceof Error ? err.message : 'The document could not be loaded.' }); }
  }

  const togglePublished = (d: LibraryDocumentDto) => act(async () => {
    const full = await fullDraft(d);
    await postJson('/library', payload({ ...full, isPublished: !d.isPublished }), csrf, 'The document could not be saved.');
  }, d.isPublished ? 'Document unpublished.' : 'Document published.');

  async function upload(d: LibraryDocumentDto, file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_BYTES) { setNotice({ kind: 'error', text: 'The file must be 15 MB or smaller.' }); return; }
    await act(() => sendFile(d.id, file), 'File uploaded.');
  }

  const remove = (d: LibraryDocumentDto) => {
    if (!window.confirm(`Delete “${d.title}” permanently? This cannot be undone.`)) return Promise.resolve();
    return act(async () => {
      const res = await fetch(`/api/bff/library/${encodeURIComponent(d.id)}`, { method: 'DELETE', credentials: 'include', headers: csrf ? { 'X-CSRF-Token': csrf } : {} });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || data.message || 'The document could not be deleted.');
    }, 'Document deleted.');
  };

  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  return (
    <PortalShell role="Administrator" currentPath="/admin/library" title="Resources & Policies" subtitle="Publish the IPR Cell's official guides and policy documents" isBackendConnected={session.status === 'ready'} user={user}
      actions={<button type="button" onClick={() => { setNotice(null); setPendingFiles([]); setDraft({ ...EMPTY }); }} data-testid="library-add" className="px-3.5 py-2 bg-brand hover:bg-brand-hover text-white text-xs font-semibold rounded-xl">Add document</button>}>
      {(session.status === 'error' || loadError) && (
        <div role="alert" data-testid="library-admin-error" className="bg-rose-50 border border-rose-200 rounded-2xl p-4 text-xs text-rose-700 flex items-center gap-2"><AlertCircle className="w-4 h-4 shrink-0" />{session.status === 'error' ? session.message : loadError}</div>
      )}
      {notice && (
        <div role={notice.kind === 'error' ? 'alert' : 'status'} data-testid="library-admin-notice" className={`rounded-2xl border p-3 text-xs flex items-center gap-2 ${notice.kind === 'error' ? 'bg-rose-50 border-rose-200 text-rose-700' : 'bg-emerald-50 border-emerald-200 text-emerald-700'}`}>
          {notice.kind === 'error' ? <AlertCircle className="w-4 h-4 shrink-0" /> : <Check className="w-4 h-4 shrink-0" />}{notice.text}
        </div>
      )}

      {draft && (
        <form data-testid="library-form" onSubmit={(e) => { e.preventDefault(); void save(draft); }} className="bg-white border border-canvas-line rounded-2xl p-4 grid gap-3 md:grid-cols-2 text-xs">
          <h2 className="md:col-span-2 text-sm font-bold text-gray-900">{draft.id ? 'Edit document' : 'Add document'}</h2>
          <label className="block"><span className="block font-semibold text-gray-700 mb-1">Section</span>
            <select className={input} value={draft.category} onChange={(e) => set({ category: e.target.value as Draft['category'] })} data-testid="library-category"><option value="RESOURCE">Resource</option><option value="POLICY">Policy document</option></select></label>
          <label className="block"><span className="block font-semibold text-gray-700 mb-1">Type</span>
            <select className={input} value={draft.kind} onChange={(e) => set({ kind: e.target.value as Draft['kind'] })} data-testid="library-kind"><option value="FILE">PDF or Word file</option><option value="LINK">Link</option><option value="TEXT">Text</option></select></label>
          <label className="md:col-span-2 block"><span className="block font-semibold text-gray-700 mb-1">Title *</span>
            <input className={input} required maxLength={200} value={draft.title} onChange={(e) => set({ title: e.target.value })} data-testid="library-title" /></label>
          <label className="md:col-span-2 block"><span className="block font-semibold text-gray-700 mb-1">Short description</span>
            <textarea className={input} rows={2} maxLength={2000} value={draft.description} onChange={(e) => set({ description: e.target.value })} data-testid="library-description" /></label>
          {draft.kind === 'LINK' && <label className="md:col-span-2 block"><span className="block font-semibold text-gray-700 mb-1">Address (https://…) *</span>
            <input className={input} type="url" required value={draft.linkUrl} onChange={(e) => set({ linkUrl: e.target.value })} data-testid="library-link" /></label>}
          {draft.kind === 'TEXT' && <label className="md:col-span-2 block"><span className="block font-semibold text-gray-700 mb-1">Text *</span>
            <textarea className={input} rows={8} required maxLength={100000} value={draft.bodyText} onChange={(e) => set({ bodyText: e.target.value })} data-testid="library-body" /></label>}
          {draft.kind === 'FILE' && (
            <label className="md:col-span-2 block"><span className="block font-semibold text-gray-700 mb-1">PDF or Word file{!draft.id ? 's' : ''} (up to 15 MB each){draft.id ? ' — leave empty to keep the current file' : ' *'}</span>
              <input type="file" multiple={!draft.id} className={input} required={!draft.id} accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={(e) => setPendingFiles(Array.from(e.target.files ?? []))} data-testid="library-file" />
              {pendingFiles.length > 0 && <span className="block mt-1 text-gray-500">{pendingFiles.map((f) => f.name).join(', ')}</span>}</label>
          )}
          <label className="block"><span className="block font-semibold text-gray-700 mb-1">Version (as stated on the document)</span>
            <input className={input} maxLength={64} value={draft.versionLabel} onChange={(e) => set({ versionLabel: e.target.value })} data-testid="library-version" /></label>
          <label className="block"><span className="block font-semibold text-gray-700 mb-1">Order (smaller shows first)</span>
            <input className={input} type="number" value={draft.sortOrder} onChange={(e) => set({ sortOrder: Number.parseInt(e.target.value || '0', 10) || 0 })} data-testid="library-order" /></label>
          <label className="md:col-span-2 flex items-center gap-2"><input type="checkbox" checked={draft.isPublished} onChange={(e) => set({ isPublished: e.target.checked })} data-testid="library-published" />Published (visible to every signed-in user)</label>
          <div className="md:col-span-2 flex gap-2">
            <button type="submit" disabled={busy} data-testid="library-save" className="px-4 py-2 bg-brand hover:bg-brand-hover disabled:opacity-50 text-white font-semibold rounded-xl">{busy ? 'Saving…' : 'Save'}</button>
            <button type="button" onClick={() => { setDraft(null); setPendingFiles([]); }} className="px-3 py-2 bg-gray-100 hover:bg-gray-200 rounded-xl font-semibold">Cancel</button>
          </div>
        </form>
      )}

      {!docs && !loadError && session.status !== 'error' && <p className="text-xs text-gray-500">Loading…</p>}
      {docs && docs.length === 0 && <p className="text-xs text-gray-500" data-testid="library-admin-empty">No documents yet. Add the IPR Cell&apos;s real files, links or text.</p>}
      {docs && docs.length > 0 && (
        <section className="space-y-3 text-xs" data-testid="library-admin-list">
          {docs.map((d) => (
            <article key={d.id} data-testid={`admin-doc-${d.id}`} className="bg-white border border-canvas-line rounded-2xl p-4 space-y-1">
              <p className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-gray-900">{d.title}{d.versionLabel && <span className="ml-2 font-normal text-gray-500">{d.versionLabel}</span>}</span>
                <span className={d.isPublished ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>{d.isPublished ? 'Published' : 'Not published'}</span>
              </p>
              <p className="text-gray-500">{d.category === 'POLICY' ? 'Policy document' : 'Resource'} · {KIND_LABEL[d.kind]}{d.kind === 'FILE' ? (d.fileName ? ` · ${d.fileName}` : ' · no file uploaded yet') : ''}</p>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button type="button" onClick={() => void edit(d)} data-testid={`doc-edit-${d.id}`} className="text-brand font-semibold">Edit</button>
                <button type="button" disabled={busy || (!d.isPublished && d.kind === 'FILE' && !d.fileName)} onClick={() => void togglePublished(d)} data-testid={`doc-toggle-${d.id}`} className="text-gray-700 font-semibold disabled:opacity-40">{d.isPublished ? 'Unpublish' : 'Publish'}</button>
                {d.kind === 'FILE' && d.fileName && (
                  <a href={`/api/bff/library/${encodeURIComponent(d.id)}/file`} target="_blank" rel="noopener noreferrer" data-testid={`doc-view-${d.id}`} className="text-brand font-semibold">
                    {d.fileName.toLowerCase().endsWith('.pdf') ? 'View' : 'Download'}
                  </a>
                )}
                {d.kind === 'FILE' && (
                  <label className="text-brand font-semibold cursor-pointer">{d.fileName ? 'Replace file' : 'Upload file'}
                    <input type="file" className="sr-only" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" disabled={busy} data-testid={`doc-file-${d.id}`} onChange={(e) => { void upload(d, e.target.files?.[0]); e.target.value = ''; }} />
                  </label>
                )}
                <button type="button" disabled={busy} onClick={() => void remove(d)} data-testid={`doc-delete-${d.id}`} className="text-rose-700 font-semibold">Delete</button>
              </div>
            </article>
          ))}
        </section>
      )}
    </PortalShell>
  );
}
