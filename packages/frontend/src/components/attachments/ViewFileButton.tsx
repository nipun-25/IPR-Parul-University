'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Eye, X } from 'lucide-react';

type PreviewKind = 'image' | 'video' | 'pdf';

const PREVIEWABLE: Record<string, PreviewKind> = {
  'image/png': 'image',
  'image/jpeg': 'image',
  'application/pdf': 'pdf',
  'video/mp4': 'video',
  'video/webm': 'video',
  'video/quicktime': 'video'
};

/** What the browser can show in the page; null (for example ZIP) means the file can only be downloaded. */
export const previewKind = (mimeType: string): PreviewKind | null => PREVIEWABLE[mimeType] ?? null;

interface ViewFileProps {
  id: string;
  fileName: string;
  mimeType: string;
  className?: string;
}

/**
 * "View" for an uploaded file. The file comes from the same permission-checked, audit-logged download route;
 * it is fetched once and shown from memory, so video seeking works and nothing is cached on disk.
 */
export function ViewFileButton({ id, fileName, mimeType, className }: ViewFileProps) {
  const [open, setOpen] = useState(false);
  const kind = previewKind(mimeType);
  if (!kind) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} data-testid={`attachment-view-${id}`} aria-label={`View ${fileName}`} className={className}>
        <Eye aria-hidden="true" className="w-3.5 h-3.5" /> View
      </button>
      {open && <Viewer id={id} fileName={fileName} mimeType={mimeType} kind={kind} onClose={() => setOpen(false)} />}
    </>
  );
}

function Viewer({ id, fileName, mimeType, kind, onClose }: ViewFileProps & { kind: PreviewKind; onClose: () => void }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const downloadUrl = `/api/bff/attachments/${encodeURIComponent(id)}/download`;

  useEffect(() => {
    const abort = new AbortController();
    let objectUrl = '';
    void (async () => {
      try {
        const res = await fetch(downloadUrl, { credentials: 'include', cache: 'no-store', signal: abort.signal });
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { detail?: string };
          setError(data.detail || 'The file could not be opened.');
          return;
        }
        const bytes = await res.arrayBuffer();
        if (abort.signal.aborted) return;
        objectUrl = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
        setUrl(objectUrl);
      } catch {
        if (!abort.signal.aborted) setError('Network error while opening the file.');
      }
    })();
    return () => {
      abort.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [downloadUrl, mimeType]);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      opener?.focus?.();
    };
    // The viewer is mounted once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const unplayable = () => setError('This browser cannot play or show this file. Download it to open it.');

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-gray-900/80 p-3 sm:p-6" onClick={onClose} data-testid="file-viewer-backdrop">
      <div role="dialog" aria-modal="true" aria-label={fileName} data-testid="file-viewer" onClick={(e) => e.stopPropagation()} className="flex max-h-full w-full max-w-4xl flex-col rounded-2xl bg-white shadow-xl text-xs">
        <div className="flex items-center justify-between gap-3 border-b border-gray-100 px-4 py-3">
          <p className="min-w-0 truncate font-bold text-gray-900">{fileName}</p>
          <span className="flex shrink-0 items-center gap-3">
            <a href={downloadUrl} download={fileName} className="font-semibold text-brand hover:underline">Download</a>
            <button ref={closeRef} type="button" onClick={onClose} aria-label="Close viewer" data-testid="file-viewer-close" className="rounded-lg p-1.5 text-gray-600 hover:bg-gray-100">
              <X className="h-4 w-4" />
            </button>
          </span>
        </div>
        <div className="flex min-h-[40vh] items-center justify-center overflow-auto bg-gray-50 p-3">
          {error ? (
            <p role="alert" data-testid="file-viewer-error" className="text-rose-700">{error}</p>
          ) : !url ? (
            <p className="text-gray-500">Opening…</p>
          ) : kind === 'image' ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={url} alt={fileName} onError={unplayable} className="max-h-[75vh] max-w-full object-contain" />
          ) : kind === 'video' ? (
            <video src={url} controls autoPlay playsInline onError={unplayable} className="max-h-[75vh] max-w-full" />
          ) : (
            <iframe src={url} title={fileName} className="h-[75vh] w-full border-0" />
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
