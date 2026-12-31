'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, ExternalLink, FileText, Link2 } from 'lucide-react';
import type { LibraryDocumentDto } from '@ipr/shared';
import { PortalShell } from '../layout/PortalShell';
import { usePortalSession } from '../session/usePortalSession';

export type LibraryRole = 'Student' | 'Faculty' | 'Legal' | 'Administrator';
const SLUG: Record<LibraryRole, string> = { Student: 'student', Faculty: 'faculty', Legal: 'legal', Administrator: 'admin' };

/** One document: a file opens from the portal, a link opens the address, text is read in place. */
export function LibraryCard({ doc }: { doc: LibraryDocumentDto }) {
  const [body, setBody] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');

  async function toggle() {
    if (open) { setOpen(false); return; }
    setOpen(true);
    if (body !== null) return;
    try {
      const res = await fetch(`/api/bff/library/${encodeURIComponent(doc.id)}`, { credentials: 'include', cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.document) throw new Error(data.detail || data.message || 'The document could not be loaded.');
      setBody(String(data.document.bodyText ?? ''));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The document could not be loaded.');
    }
  }

  const link = 'inline-flex items-center gap-1.5 px-3 py-1.5 bg-brand hover:bg-brand-hover text-white font-semibold rounded-xl';
  return (
    <article data-testid={`library-doc-${doc.id}`} className="bg-white border border-canvas-line rounded-2xl shadow-sm p-4 space-y-2 text-xs">
      <h3 className="text-sm font-bold text-gray-900">{doc.title}{doc.versionLabel && <span className="ml-2 text-gray-500 font-normal">{doc.versionLabel}</span>}</h3>
      {doc.description && <p className="text-gray-600 whitespace-pre-line">{doc.description}</p>}
      {doc.kind === 'FILE' && (
        <>
          {doc.fileName && <p className="text-[11px] text-gray-500 truncate" title={doc.fileName}>{doc.fileName}</p>}
          <a href={`/api/bff/library/${encodeURIComponent(doc.id)}/file`} target="_blank" rel="noopener noreferrer" data-testid={`library-open-${doc.id}`} className={link}>
            <FileText className="w-3.5 h-3.5" />{doc.fileMime === 'application/pdf' ? 'Open PDF' : 'Open Document'}
          </a>
        </>
      )}
      {doc.kind === 'LINK' && doc.linkUrl && (
        <a href={doc.linkUrl} target="_blank" rel="noopener noreferrer" data-testid={`library-open-${doc.id}`} className={link}>
          <ExternalLink className="w-3.5 h-3.5" />Open link
        </a>
      )}
      {doc.kind === 'TEXT' && (
        <>
          <button type="button" onClick={() => void toggle()} aria-expanded={open} data-testid={`library-read-${doc.id}`} className={link}><Link2 className="w-3.5 h-3.5" />{open ? 'Hide' : 'Read'}</button>
          {open && error && <p role="alert" className="text-rose-700" data-testid={`library-error-${doc.id}`}>{error}</p>}
          {open && body !== null && <div className="border-t border-gray-100 pt-3 text-gray-800 whitespace-pre-wrap leading-relaxed" data-testid={`library-body-${doc.id}`}>{body}</div>}
        </>
      )}
    </article>
  );
}

/** Published resources and policy documents, for every signed-in role. Nothing is shown that the IPR Cell has not published. */
export function LibraryView({ role }: { role: LibraryRole }) {
  const session = usePortalSession(role);
  const [docs, setDocs] = useState<LibraryDocumentDto[] | null>(null);
  const [error, setError] = useState('');
  const user = session.status === 'ready' ? session.user : null;

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/bff/library', { credentials: 'include', cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !Array.isArray(data.documents)) throw new Error(data.detail || data.message || 'The documents could not be loaded.');
      setDocs(data.documents as LibraryDocumentDto[]);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The documents could not be loaded.');
    }
  }, []);
  useEffect(() => { if (session.status === 'ready') void load(); }, [session.status, load]);

  const section = (category: 'RESOURCE' | 'POLICY', title: string, empty: string) => {
    const items = (docs ?? []).filter((d) => d.category === category);
    return (
      <section className="space-y-3" data-testid={`library-${category.toLowerCase()}`}>
        <h2 className="text-base font-bold text-gray-900">{title}</h2>
        {items.length === 0
          ? <p className="text-xs text-gray-500" data-testid={`library-${category.toLowerCase()}-empty`}>{empty}</p>
          : <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{items.map((d) => <LibraryCard key={d.id} doc={d} />)}</div>}
      </section>
    );
  };

  return (
    <PortalShell role={role} currentPath={`/${SLUG[role]}/library`} title="Resources & Policies" subtitle="Guides and official documents published by the IPR Cell"
      isBackendConnected={session.status === 'ready'} user={user ? { fullName: user.fullName, email: user.email } : null}>
      {(session.status === 'error' || error) && (
        <div role="alert" data-testid="library-load-error" className="bg-rose-50 border border-rose-200 rounded-2xl p-4 text-xs text-rose-700 flex items-center gap-2"><AlertCircle className="w-4 h-4 shrink-0" />{session.status === 'error' ? session.message : error}</div>
      )}
      {!docs && !error && session.status !== 'error' && <p className="text-xs text-gray-500">Loading…</p>}
      {docs && (
        <div className="space-y-8">
          {section('RESOURCE', 'Resources', 'The IPR Cell has not published any resources yet.')}
          {section('POLICY', 'Policy documents', 'The IPR Cell has not published any policy documents yet.')}
        </div>
      )}
    </PortalShell>
  );
}
