import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { DossierLinks } from '../src/components/disclosures/DossierLinks';
import { InventionDetailsCard } from '../src/components/disclosures/SubmissionDetails';
import { hydrateForm } from '../src/components/student/disclosure-form-model';
import { summarizeAudit, AUDIT_ACTION_LABELS } from '../src/components/audit/summarize';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const ID = 'b1111111-1111-4111-8111-111111111111';

describe('Phase 8c UI: dossier downloads', () => {
  let container: HTMLDivElement;
  let root: Root;
  const q = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLAnchorElement | null;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('links to the PDF and the Word dossier', async () => {
    await act(async () => { root.render(<DossierLinks disclosureId={ID} />); });
    expect(q('dossier-pdf')?.getAttribute('href')).toBe(`/api/bff/disclosures/${ID}/dossier/pdf`);
    expect(q('dossier-docx')?.getAttribute('href')).toBe(`/api/bff/disclosures/${ID}/dossier/docx`);
  });

  it('shows the links on the invention card only when a disclosure id is given', async () => {
    const form = hydrateForm({}, 'T').form;
    await act(async () => { root.render(<InventionDetailsCard title="T" form={form} disclosureId={ID} />); });
    expect(q('dossier-links')).not.toBeNull();
    await act(async () => { root.render(<InventionDetailsCard title="T" form={form} />); });
    expect(q('dossier-links')).toBeNull();
  });

  it('labels the download in the audit trail', () => {
    expect(AUDIT_ACTION_LABELS.DOSSIER_DOWNLOADED).toBe('Disclosure dossier downloaded');
    expect(summarizeAudit({ action: 'DOSSIER_DOWNLOADED', details: { tracking_number: 'IPR-1', format: 'pdf' } } as never)).toBe('IPR-1 · PDF');
  });
});
