'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { postJson } from '../workflow/api';

const FIELDS = [
  ['publicationNumber', 'Publication number', 'text', 128],
  ['publicationDate', 'Publication date', 'date', 10],
  ['grantNumber', 'Grant number', 'text', 128],
  ['grantDate', 'Grant date', 'date', 10],
  ['applicantName', 'Applicant name(s), as on the patent', 'text', 500],
  ['assigneeName', 'Assignee name(s) (institute at the time of application)', 'text', 500],
  ['sourceProofUrl', 'Source proof link (https://…)', 'url', 2000]
] as const;
type Key = (typeof FIELDS)[number][0];
type Details = Record<Key, string>;

const toDetails = (raw: Partial<Record<Key, string | null>>) =>
  Object.fromEntries(FIELDS.map(([key, , type]) => [key, (type === 'date' ? raw[key]?.slice(0, 10) : raw[key]) ?? ''])) as Details;

/** The official publication and grant facts of a case; the NAAC and NIRF reports print them. */
export function PublicationDetails({ patentId, csrfToken }: { patentId: string; csrfToken: string }) {
  const [details, setDetails] = useState<Details | null>(null);
  const [draft, setDraft] = useState<Details | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const path = `/patents/${encodeURIComponent(patentId)}/publication-details`;

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/bff${path}`, { credentials: 'include', cache: 'no-store' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.details) throw new Error(body.detail || body.message || 'The publication details could not be loaded.');
      setDetails(toDetails(body.details));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The publication details could not be loaded.');
    }
  }, [path]);
  useEffect(() => { void load(); }, [load]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await postJson(path, draft, csrfToken, 'The publication details could not be saved.');
      setDraft(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The publication details could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-canvas-line p-3 space-y-2" data-testid="publication-details">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold text-gray-800">Publication details <span className="font-normal text-gray-500">(used in NAAC and NIRF reports)</span></p>
        {details && !draft && <button type="button" onClick={() => { setError(''); setDraft(details); }} data-testid="publication-edit" className="px-2 py-1 text-brand font-semibold">Edit</button>}
      </div>
      {error && <p role="alert" data-testid="publication-error" className="text-rose-700">{error}</p>}
      {details && !draft && (
        <dl className="grid gap-x-4 gap-y-1 md:grid-cols-2" data-testid="publication-summary">
          {FIELDS.map(([key, label]) => (
            <div key={key} className="min-w-0"><dt className="inline text-gray-500">{label}: </dt><dd className="inline text-gray-800 break-words">{details[key] || <span className="text-amber-700">not recorded</span>}</dd></div>
          ))}
        </dl>
      )}
      {draft && (
        <form onSubmit={save} className="grid gap-3 md:grid-cols-2" data-testid="publication-form">
          {FIELDS.map(([key, label, type, max]) => (
            <label key={key} className="block"><span className="block font-semibold text-gray-700 mb-1">{label}</span>
              <input type={type} maxLength={max} className="w-full px-3 py-2 border border-gray-300 rounded-xl" value={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} data-testid={`publication-${key}`} /></label>
          ))}
          <div className="md:col-span-2 flex gap-2">
            <button type="submit" disabled={busy} data-testid="publication-save" className="px-4 py-2 bg-brand hover:bg-brand-hover disabled:opacity-50 text-white font-semibold rounded-xl">{busy ? 'Saving…' : 'Save'}</button>
            <button type="button" onClick={() => setDraft(null)} className="px-3 py-2 bg-gray-100 text-gray-700 font-semibold rounded-xl">Cancel</button>
          </div>
        </form>
      )}
    </div>
  );
}
