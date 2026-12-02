import React from 'react';
import { Download } from 'lucide-react';

/** Downloads of the full disclosure dossier as PDF or Word. Each download is recorded in the audit log. */
export function DossierLinks({ disclosureId, testId = 'dossier-links' }: { disclosureId: string; testId?: string }) {
  const href = (format: 'pdf' | 'docx') => `/api/bff/disclosures/${encodeURIComponent(disclosureId)}/dossier/${format}`;
  const cls = 'inline-flex items-center gap-1.5 px-3 py-1.5 bg-brand hover:bg-brand-hover text-white text-xs font-semibold rounded-lg';
  return (
    <span className="inline-flex items-center gap-2" data-testid={testId}>
      <span className="text-gray-500 text-xs font-semibold">Dossier</span>
      <a href={href('pdf')} className={cls} data-testid="dossier-pdf"><Download className="w-3 h-3" /> PDF</a>
      <a href={href('docx')} className={cls} data-testid="dossier-docx"><Download className="w-3 h-3" /> Word</a>
    </span>
  );
}
