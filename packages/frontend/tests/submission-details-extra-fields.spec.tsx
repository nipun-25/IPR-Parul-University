import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { InventionDetailsCard, InventorsCard } from '../src/components/disclosures/SubmissionDetails';
import { hydrateForm } from '../src/components/student/disclosure-form-model';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const INVENTOR = {
  id: '55555555-5555-4555-8555-555555555555', portalUserId: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11', isPrimary: true, inventorType: 'internal',
  firstName: 'Rahul', lastName: 'Patel', email: 'rahul@example.edu', mobile: '9876543210', institute: 'Test Institute',
  misId: 'MIS-1234', department: 'Computer Science'
};
const PROOF = { attachmentId: '77777777-7777-4777-8777-777777777777', fileName: 'mou-signed.pdf', fileSizeBytes: 100, mimeType: 'application/pdf', sha256Checksum: 'b'.repeat(64), category: 'Collaboration MOU Proof', scanStatus: 'CLEAN' };

describe('submission views show the extra form fields', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  const show = async (node: React.ReactElement) => { await act(async () => { root = createRoot(container); root.render(node); }); };

  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); });
  afterEach(() => { act(() => root?.unmount()); root = null; container.remove(); });

  it('shows the problem, research gap, collaborating institute with its MOU proof, MIS ID and department', async () => {
    const { form } = hydrateForm({
      title: 'T', inventors: [INVENTOR], problemAddressed: 'Fields are over-watered', researchGap: 'No low-cost schedule exists',
      collaboratingInstitute: 'yes', collaboratingInstituteName: 'Example University', mouProof: PROOF
    }, 'T');
    await show(<><InventionDetailsCard title="T" form={form} /><InventorsCard form={form} /></>);
    const text = container.textContent ?? '';
    expect(text).toContain('Fields are over-watered');
    expect(text).toContain('No low-cost schedule exists');
    expect(text).toContain('Yes — Example University');
    expect(text).toContain('mou-signed.pdf');
    expect(text).toContain('MIS ID: MIS-1234');
    expect(text).toContain('Department: Computer Science');
  });

  it('says "Not provided" for an older disclosure and invents nothing', async () => {
    const { form } = hydrateForm({ title: 'Old', inventors: [{ ...INVENTOR, misId: undefined, department: undefined }] }, 'Old');
    await show(<><InventionDetailsCard title="Old" form={form} /><InventorsCard form={form} /></>);
    const rows = Array.from(container.querySelectorAll('dt')).filter((dt) => ['Problem addressed', 'Research gap', 'Collaborating institute'].includes(dt.textContent ?? ''));
    expect(rows).toHaveLength(3);
    for (const dt of rows) expect(dt.nextElementSibling?.textContent).toBe('Not provided');
    expect(container.textContent).not.toContain('MIS ID:');
    expect(container.textContent).not.toContain('MOU proof');
  });

  it('shows "No" without asking for a proof when there is no collaborating institute', async () => {
    const { form } = hydrateForm({ title: 'T', inventors: [INVENTOR], collaboratingInstitute: 'no' }, 'T');
    await show(<InventionDetailsCard title="T" form={form} />);
    const dt = Array.from(container.querySelectorAll('dt')).find((d) => d.textContent === 'Collaborating institute');
    expect(dt?.nextElementSibling?.textContent).toBe('No');
    expect(container.textContent).not.toContain('MOU proof');
  });
});
