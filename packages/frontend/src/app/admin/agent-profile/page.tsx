'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Check, RefreshCw, Trash2, Upload } from 'lucide-react';
import type { AgentProfileDto } from '@ipr/shared';
import { PortalShell } from '../../../components/layout/PortalShell';
import { useAdminSession } from '../../../components/admin/useAdminSession';

/** Mirrors the database limit (524288 bytes). */
const SIGNATURE_MAX_BYTES = 512 * 1024;
type Json = Record<string, unknown>;
const text = (d: Json, fallback: string) => (typeof d.detail === 'string' && d.detail) || (typeof d.message === 'string' && d.message) || fallback;
const input = 'w-full px-3 py-2 border border-gray-300 rounded-xl bg-white text-xs';

interface Form { fullName: string; registrationNumber: string; mobile: string; email: string; addressForService: string }
const EMPTY: Form = { fullName: '', registrationNumber: '', mobile: '', email: '', addressForService: '' };

/** Administrator: the patent agent whose details and signature are printed on the generated forms. */
export default function AdminAgentProfilePage() {
  const session = useAdminSession();
  const [form, setForm] = useState<Form>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [hasSignature, setHasSignature] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const csrf = session.status === 'ready' ? session.csrfToken : '';
  const user = session.status === 'ready' ? { fullName: session.user.fullName, email: session.user.email } : null;

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/bff/agent-profile', { credentials: 'include', cache: 'no-store' });
      const data = (await res.json().catch(() => ({}))) as Json;
      if (!res.ok || !data.profile) throw new Error(text(data, 'Unable to load the agent profile.'));
      const p = data.profile as AgentProfileDto;
      setForm({ fullName: p.fullName ?? '', registrationNumber: p.registrationNumber ?? '', mobile: p.mobile ?? '', email: p.email ?? '', addressForService: p.addressForService ?? '' });
      setHasSignature(p.hasSignature);
      if (p.hasSignature) {
        const sres = await fetch('/api/bff/agent-profile/signature', { credentials: 'include', cache: 'no-store' });
        const sdata = (await sres.json().catch(() => ({}))) as { signature?: { mimeType: string; dataBase64: string } | null };
        setPreview(sdata.signature ? `data:${sdata.signature.mimeType};base64,${sdata.signature.dataBase64}` : null);
      } else {
        setPreview(null);
      }
      setLoaded(true);
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Unable to load the agent profile.' });
    }
  }, []);

  useEffect(() => { if (session.status === 'ready') void load(); }, [session.status, load]);

  const headers = (extra: Record<string, string> = {}) => ({ ...extra, ...(csrf ? { 'X-CSRF-Token': csrf } : {}) });

  async function saveDetails(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch('/api/bff/agent-profile', { method: 'PUT', credentials: 'include', headers: headers({ 'Content-Type': 'application/json' }), body: JSON.stringify(form) });
      const data = (await res.json().catch(() => ({}))) as Json;
      if (!res.ok) throw new Error(text(data, 'The details could not be saved.'));
      setMessage({ kind: 'ok', text: 'Agent details saved.' });
      await load();
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : 'The details could not be saved.' });
    } finally {
      setBusy(false);
    }
  }

  async function uploadSignature(file: File | undefined) {
    if (!file) return;
    if (file.size > SIGNATURE_MAX_BYTES) { setMessage({ kind: 'error', text: 'The signature image must be 512 KB or smaller.' }); return; }
    if (!['image/png', 'image/jpeg'].includes(file.type)) { setMessage({ kind: 'error', text: 'The signature must be a PNG or JPEG image.' }); return; }
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch('/api/bff/agent-profile/signature', { method: 'POST', credentials: 'include', headers: headers({ 'Content-Type': file.type }), body: file });
      const data = (await res.json().catch(() => ({}))) as Json;
      if (!res.ok) throw new Error(text(data, 'The signature could not be uploaded.'));
      setMessage({ kind: 'ok', text: 'Signature saved.' });
      await load();
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : 'The signature could not be uploaded.' });
    } finally {
      setBusy(false);
    }
  }

  async function removeSignature() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch('/api/bff/agent-profile/signature', { method: 'DELETE', credentials: 'include', headers: headers() });
      const data = (await res.json().catch(() => ({}))) as Json;
      if (!res.ok) throw new Error(text(data, 'The signature could not be removed.'));
      setMessage({ kind: 'ok', text: 'Signature removed.' });
      await load();
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : 'The signature could not be removed.' });
    } finally {
      setBusy(false);
    }
  }

  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  const missing = [
    !form.fullName.trim() && 'name', !form.registrationNumber.trim() && 'IN/PA number', !form.mobile.trim() && 'mobile',
    !form.email.trim() && 'email', !form.addressForService.trim() && 'address for service', !hasSignature && 'signature'
  ].filter(Boolean) as string[];

  return (
    <PortalShell
      role="Administrator"
      currentPath="/admin/agent-profile"
      title="Patent Agent"
      subtitle="The agent's details and signature printed on Forms 1, 3, 5, 9 and 18. Anything left empty is left blank on the forms."
      isBackendConnected={session.status === 'ready'}
      user={user}
      actions={<button type="button" onClick={() => void load()} className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-semibold rounded-xl"><RefreshCw className="w-3.5 h-3.5" /> Refresh</button>}
    >
      {message && (
        <div role={message.kind === 'error' ? 'alert' : 'status'} data-testid="agent-message" className={`rounded-2xl border p-3 text-xs flex items-center gap-2 ${message.kind === 'error' ? 'bg-rose-50 border-rose-200 text-rose-700' : 'bg-emerald-50 border-emerald-200 text-emerald-700'}`}>
          {message.kind === 'error' ? <AlertCircle className="w-4 h-4 shrink-0" /> : <Check className="w-4 h-4 shrink-0" />}{message.text}
        </div>
      )}
      {loaded && missing.length > 0 && (
        <div data-testid="agent-missing" className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">Not filled in yet: {missing.join(', ')}. These stay blank on generated forms.</div>
      )}

      <form onSubmit={saveDetails} data-testid="agent-form" className="bg-white border border-gray-100 rounded-2xl p-4 shadow-sm grid gap-3 md:grid-cols-2 text-xs">
        <label className="block"><span className="block font-semibold text-gray-700 mb-1">Full name</span>
          <input className={input} maxLength={200} value={form.fullName} onChange={(e) => set({ fullName: e.target.value })} data-testid="agent-name" /></label>
        <label className="block"><span className="block font-semibold text-gray-700 mb-1">Registration number (IN/PA)</span>
          <input className={input} maxLength={64} value={form.registrationNumber} onChange={(e) => set({ registrationNumber: e.target.value })} data-testid="agent-number" /></label>
        <label className="block"><span className="block font-semibold text-gray-700 mb-1">Mobile</span>
          <input className={input} inputMode="tel" value={form.mobile} onChange={(e) => set({ mobile: e.target.value })} data-testid="agent-mobile" /></label>
        <label className="block"><span className="block font-semibold text-gray-700 mb-1">Email</span>
          <input className={input} type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} data-testid="agent-email" /></label>
        <label className="block md:col-span-2"><span className="block font-semibold text-gray-700 mb-1">Address for service in India</span>
          <textarea className={input} rows={3} maxLength={1000} value={form.addressForService} onChange={(e) => set({ addressForService: e.target.value })} data-testid="agent-address" /></label>
        <div className="md:col-span-2"><button type="submit" disabled={busy || !loaded} data-testid="agent-save" className="px-4 py-2 bg-brand hover:bg-brand-hover disabled:opacity-50 text-white font-semibold rounded-xl">{busy ? 'Saving…' : 'Save details'}</button></div>
      </form>

      <section className="bg-white border border-gray-100 rounded-2xl p-4 shadow-sm text-xs space-y-3" data-testid="agent-signature">
        <h2 className="text-sm font-bold text-gray-900">Signature</h2>
        {preview
          ? <img src={preview} alt="Agent signature" className="max-h-24 border border-canvas-line rounded-lg bg-white p-2" data-testid="agent-signature-preview" />
          : <p className="text-gray-500">No signature uploaded.</p>}
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 font-semibold rounded-xl cursor-pointer">
            <Upload className="w-3.5 h-3.5" /> {hasSignature ? 'Replace image' : 'Upload image'}
            <input type="file" accept="image/png,image/jpeg" className="sr-only" disabled={busy} data-testid="agent-signature-file" onChange={(e) => { void uploadSignature(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
          {hasSignature && <button type="button" disabled={busy} onClick={() => void removeSignature()} data-testid="agent-signature-remove" className="inline-flex items-center gap-1 text-rose-700 font-semibold disabled:opacity-40"><Trash2 className="w-3.5 h-3.5" /> Remove</button>}
          <span className="text-gray-500">PNG or JPEG, up to 512 KB. The file is virus-scanned before it is saved.</span>
        </div>
      </section>
    </PortalShell>
  );
}
