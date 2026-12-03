'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Trash2, Upload } from 'lucide-react';
import { PortalShell } from '../../../components/layout/PortalShell';
import { useAdminSession } from '../../../components/admin/useAdminSession';

interface AgentProfile {
  fullName: string | null;
  registrationNumber: string | null;
  mobile: string | null;
  email: string | null;
  addressForService: string | null;
  hasSignature: boolean;
  updatedAt: string | null;
}

const SIGNATURE_MAX_BYTES = 524288;
const SIGNATURE_TYPES = ['image/png', 'image/jpeg'];
const input = 'w-full px-3 py-2 border border-gray-300 rounded-xl bg-white text-xs';
const detail = (data: Record<string, unknown>, fallback: string) =>
  (typeof data.detail === 'string' && data.detail) || (typeof data.message === 'string' && data.message) || fallback;

/** What the forms still print blank because the profile does not hold it yet. */
function missingAgentFields(p: Pick<AgentProfile, 'fullName' | 'registrationNumber' | 'mobile' | 'email' | 'addressForService' | 'hasSignature'>): string[] {
  const out: string[] = [];
  if (!p.fullName) out.push('name');
  if (!p.registrationNumber) out.push('IN/PA number');
  if (!p.mobile) out.push('mobile');
  if (!p.email) out.push('email');
  if (!p.addressForService) out.push('address for service');
  if (!p.hasSignature) out.push('signature');
  return out;
}

/** Administrator: the registered patent agent printed on every patent form, with the signature image. */
export default function AdminAgentProfilePage() {
  const session = useAdminSession();
  const csrf = session.status === 'ready' ? session.csrfToken : '';
  const user = session.status === 'ready' ? { fullName: session.user.fullName, email: session.user.email } : null;

  const [profile, setProfile] = useState<AgentProfile | null>(null);
  const [form, setForm] = useState({ fullName: '', registrationNumber: '', mobile: '', email: '', addressForService: '' });
  const [signature, setSignature] = useState<{ mimeType: string; dataBase64: string } | null>(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoadError('');
    try {
      const res = await fetch('/api/bff/agent-profile', { credentials: 'include', cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.profile) throw new Error(detail(data, 'Unable to load the patent agent details.'));
      const p = data.profile as AgentProfile;
      setProfile(p);
      setForm({
        fullName: p.fullName ?? '', registrationNumber: p.registrationNumber ?? '', mobile: p.mobile ?? '',
        email: p.email ?? '', addressForService: p.addressForService ?? ''
      });
      if (p.hasSignature) {
        const sigRes = await fetch('/api/bff/agent-profile/signature', { credentials: 'include', cache: 'no-store' });
        const sigData = await sigRes.json().catch(() => ({}));
        setSignature(sigRes.ok && sigData.signature ? sigData.signature : null);
      } else {
        setSignature(null);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load the patent agent details.');
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const headers = (extra: Record<string, string> = {}) => ({ ...extra, ...(csrf ? { 'X-CSRF-Token': csrf } : {}) });
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch('/api/bff/agent-profile', {
        method: 'PUT', credentials: 'include', headers: headers({ 'Content-Type': 'application/json' }), body: JSON.stringify(form)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(detail(data, 'The agent details could not be saved.'));
      setMessage({ kind: 'ok', text: 'Agent details saved.' });
      await load();
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : 'The agent details could not be saved.' });
    } finally {
      setBusy(false);
    }
  }

  async function upload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (fileRef.current) fileRef.current.value = '';
    if (!file) return;
    if (!SIGNATURE_TYPES.includes(file.type)) { setMessage({ kind: 'error', text: 'The signature must be a PNG or JPEG image.' }); return; }
    if (file.size > SIGNATURE_MAX_BYTES) { setMessage({ kind: 'error', text: 'The signature must be 512 KB or smaller.' }); return; }
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch('/api/bff/agent-profile/signature', {
        method: 'POST', credentials: 'include', headers: headers({ 'Content-Type': file.type }), body: file
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(detail(data, 'The signature could not be saved.'));
      setMessage({ kind: 'ok', text: 'Signature saved.' });
      await load();
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : 'The signature could not be saved.' });
    } finally {
      setBusy(false);
    }
  }

  async function removeSignature() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch('/api/bff/agent-profile/signature', { method: 'DELETE', credentials: 'include', headers: headers() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(detail(data, 'The signature could not be removed.'));
      setMessage({ kind: 'ok', text: 'Signature removed.' });
      await load();
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : 'The signature could not be removed.' });
    } finally {
      setBusy(false);
    }
  }

  const missing = profile ? missingAgentFields(profile) : [];

  return (
    <PortalShell
      role="Administrator"
      currentPath="/admin/agent-profile"
      title="Patent Agent"
      subtitle="The registered patent agent printed on Forms 1, 3, 5, 9 and 18, with the signature image"
      isBackendConnected={session.status === 'ready'}
      user={user}
    >
      <div className="max-w-3xl space-y-5">
        {loadError && <p role="alert" className="flex items-center gap-2 text-xs text-rose-700"><AlertCircle className="w-4 h-4" />{loadError}</p>}
        {message && <p role="status" data-testid="agent-message" className={`flex items-center gap-2 text-xs ${message.kind === 'ok' ? 'text-emerald-700' : 'text-rose-700'}`}>{message.kind === 'ok' ? <Check className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}{message.text}</p>}
        {profile && missing.length > 0 && (
          <p data-testid="agent-missing" className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900">
            Still missing, so these stay blank on the forms: {missing.join(', ')}.
          </p>
        )}

        <form onSubmit={save} data-testid="agent-form" className="bg-white rounded-2xl border border-canvas-line shadow-sm p-5 space-y-4 text-xs">
          <label className="block space-y-1"><span className="font-semibold text-gray-700">Full name</span><input data-testid="agent-name" className={input} maxLength={200} value={form.fullName} onChange={(e) => set({ fullName: e.target.value })} /></label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block space-y-1"><span className="font-semibold text-gray-700">IN/PA registration number</span><input data-testid="agent-reg" className={input} maxLength={64} value={form.registrationNumber} onChange={(e) => set({ registrationNumber: e.target.value })} /></label>
            <label className="block space-y-1"><span className="font-semibold text-gray-700">Mobile</span><input data-testid="agent-mobile" className={input} inputMode="tel" value={form.mobile} onChange={(e) => set({ mobile: e.target.value })} /></label>
          </div>
          <label className="block space-y-1"><span className="font-semibold text-gray-700">Email</span><input data-testid="agent-email" className={input} type="email" maxLength={255} value={form.email} onChange={(e) => set({ email: e.target.value })} /></label>
          <label className="block space-y-1"><span className="font-semibold text-gray-700">Address for service in India</span><textarea data-testid="agent-address" className={input} rows={3} maxLength={1000} value={form.addressForService} onChange={(e) => set({ addressForService: e.target.value })} /></label>
          <button type="submit" disabled={busy || session.status !== 'ready'} className="px-4 py-2 bg-brand hover:bg-brand-hover text-white font-semibold rounded-xl disabled:opacity-50">Save details</button>
        </form>

        <section className="bg-white rounded-2xl border border-canvas-line shadow-sm p-5 space-y-3 text-xs">
          <h2 className="text-sm font-bold text-gray-900">Signature</h2>
          <p className="text-gray-500">PNG or JPEG, up to 512 KB. It is printed above the agent&apos;s name at the foot of each form.</p>
          {signature && <img data-testid="agent-signature-preview" alt="Agent signature" className="max-h-24 border border-gray-200 rounded-lg bg-white p-2" src={`data:${signature.mimeType};base64,${signature.dataBase64}`} />}
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 px-3 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 font-semibold rounded-xl cursor-pointer">
              <Upload className="w-3.5 h-3.5" />{profile?.hasSignature ? 'Replace signature' : 'Upload signature'}
              <input ref={fileRef} data-testid="agent-signature-file" type="file" accept="image/png,image/jpeg" className="sr-only" disabled={busy || session.status !== 'ready'} onChange={(e) => void upload(e)} />
            </label>
            {profile?.hasSignature && <button type="button" data-testid="agent-signature-remove" onClick={() => void removeSignature()} disabled={busy} className="inline-flex items-center gap-1.5 px-3 py-2 text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 font-semibold rounded-xl disabled:opacity-50"><Trash2 className="w-3.5 h-3.5" />Remove</button>}
          </div>
        </section>
      </div>
    </PortalShell>
  );
}
