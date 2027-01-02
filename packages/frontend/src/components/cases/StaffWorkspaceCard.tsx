'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { FileText, StickyNote, Trash2, Upload } from 'lucide-react';

interface StaffDoc {
  id: string;
  fileName: string;
  fileMime: string;
  createdAt: string;
}

interface Props {
  patentId: string;
  csrfToken: string;
  canEditNote: boolean;
}

export function StaffWorkspaceCard({ patentId, csrfToken, canEditNote }: Props) {
  const [note, setNote] = useState('');
  const [noteUpdatedAt, setNoteUpdatedAt] = useState<string | null>(null);
  const [docs, setDocs] = useState<StaffDoc[]>([]);
  const [savingNote, setSavingNote] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [savedMsg, setSavedMsg] = useState('');
  const [form2Verify, setForm2Verify] = useState<{ status: string | null; remark: string | null } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/bff/patents/${encodeURIComponent(patentId)}/staff-workspace`, {
        credentials: 'include',
        cache: 'no-store'
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return;
      setError('');
      setNote(String(data.note ?? ''));
      setNoteUpdatedAt(data.noteUpdatedAt ?? null);
      setDocs(Array.isArray(data.documents) ? data.documents : []);
    } catch {
      // Ignore load errors
    }
    try {
      const vRes = await fetch(`/api/bff/patents/${encodeURIComponent(patentId)}/form2-verification`, { credentials: 'include', cache: 'no-store' });
      const vData = await vRes.json().catch(() => ({}));
      if (vRes.ok) setForm2Verify({ status: vData.status ?? null, remark: vData.remark ?? null });
    } catch {
      // Ignore
    }
  }, [patentId]);

  useEffect(() => {
    void load();
  }, [load]);

  const saveNote = async () => {
    setSavingNote(true);
    setError('');
    setSavedMsg('');
    try {
      const res = await fetch(`/api/bff/patents/${encodeURIComponent(patentId)}/staff-workspace/note`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}) },
        body: JSON.stringify({ note })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || data.message || 'Could not save note.');
      setNoteUpdatedAt(data.noteUpdatedAt ?? null);
      setSavedMsg('Note saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save note.');
    } finally {
      setSavingNote(false);
    }
  };

  const uploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    setError('');
    try {
      for (const file of Array.from(files)) {
        const res = await fetch(`/api/bff/patents/${encodeURIComponent(patentId)}/staff-workspace/documents?name=${encodeURIComponent(file.name)}`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-File-Name': file.name,
            'X-File-Mime': file.type || 'application/octet-stream',
            ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {})
          },
          body: file
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || data.message || `Could not upload ${file.name}.`);
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const removeDoc = async (docId: string) => {
    setError('');
    try {
      const res = await fetch(`/api/bff/patents/${encodeURIComponent(patentId)}/staff-workspace/documents/${encodeURIComponent(docId)}/delete`, {
        method: 'POST',
        credentials: 'include',
        headers: csrfToken ? { 'X-CSRF-Token': csrfToken } : {}
      });
      if (!res.ok) throw new Error('Could not remove document.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove document.');
    }
  };

  return (
    <section className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5 space-y-4 text-xs" data-testid="staff-workspace-card">
      <div className="flex items-center justify-between gap-2 border-b border-gray-100 pb-3">
        <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
          <StickyNote className="w-4 h-4 text-brand" />
          <span>Staff / Intern Notes &amp; Documents</span>
        </h2>
      </div>

      {error && <p className="text-rose-700 font-medium">{error}</p>}
      {savedMsg && <p className="text-emerald-700 font-medium">{savedMsg}</p>}
      {form2Verify?.status === 'CHANGES_REQUESTED' && form2Verify.remark && (
        <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800">
          <p className="font-bold text-[11px]">Inventor Requested Form 2 Changes:</p>
          <p className="mt-0.5 whitespace-pre-wrap">{form2Verify.remark}</p>
        </div>
      )}

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-gray-700">Note for Staff / Interns</span>
          {noteUpdatedAt && (
            <span className="text-[11px] text-gray-400">
              {new Date(noteUpdatedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
            </span>
          )}
        </div>
        {canEditNote ? (
          <div className="space-y-2">
            <textarea
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Add instructions or notes for Staff / Interns..."
              className="w-full px-3 py-2 border border-gray-300 rounded-xl text-xs"
            />
            <button
              type="button"
              disabled={savingNote}
              onClick={() => void saveNote()}
              className="px-3 py-1.5 bg-brand hover:bg-brand-hover disabled:opacity-50 text-white font-semibold rounded-lg"
            >
              {savingNote ? 'Saving…' : 'Save Note'}
            </button>
          </div>
        ) : (
          <p className="p-3 rounded-xl bg-gray-50 border border-gray-200 text-gray-800 whitespace-pre-wrap">
            {note || 'No notes added yet.'}
          </p>
        )}
      </div>

      <div className="pt-2 border-t border-gray-100 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-gray-700">Shared Documents ({docs.length})</span>
          <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-dashed border-gray-300 bg-gray-50 hover:border-brand cursor-pointer text-[11px] font-semibold text-gray-700">
            <Upload className="w-3.5 h-3.5 text-brand" />
            <span>{uploading ? 'Uploading…' : 'Upload Files'}</span>
            <input
              type="file"
              multiple
              disabled={uploading}
              className="hidden"
              onChange={(e) => {
                void uploadFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </label>
        </div>
        {docs.length === 0 ? (
          <p className="text-gray-400">No documents uploaded yet.</p>
        ) : (
          <ul className="space-y-1.5">
            {docs.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-gray-200 bg-gray-50/70">
                <a
                  href={`/api/bff/patents/${encodeURIComponent(patentId)}/staff-workspace/documents/${encodeURIComponent(d.id)}/download`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1.5 text-gray-800 hover:text-brand font-medium truncate"
                  title={d.fileName}
                >
                  <FileText className="w-3.5 h-3.5 text-brand shrink-0" />
                  <span className="truncate">{d.fileName}</span>
                </a>
                <button
                  type="button"
                  onClick={() => void removeDoc(d.id)}
                  title="Remove"
                  className="p-1 text-rose-600 hover:bg-rose-50 rounded"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
