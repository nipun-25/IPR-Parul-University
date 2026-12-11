'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { PortalShell } from '../../../components/layout/PortalShell';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import type { AdminUserListItemDto, LegalClassification } from '@ipr/shared';
import { Scale, AlertCircle, RefreshCw, ArrowRight } from 'lucide-react';

interface AdminSessionUser {
  id: string;
  email: string;
  fullName: string;
  activeRoles: string[];
}

export default function AdminLegalPage() {
  const router = useRouter();
  const [sessionUser, setSessionUser] = useState<AdminSessionUser | null>(null);
  const [isBackendConnected, setIsBackendConnected] = useState(false);
  const [classificationFilter, setClassificationFilter] = useState<'' | LegalClassification>('');
  const [officers, setOfficers] = useState<AdminUserListItemDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:4000';

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const sessRes = await fetch(`${backendUrl}/api/v1/auth/session`, { credentials: 'include' });
      if (!sessRes.ok) {
        router.push('/login');
        return;
      }
      const sessData = await sessRes.json();
      if (!sessData.authenticated || !sessData.user) {
        router.push('/login');
        return;
      }
      const roles: string[] = Array.isArray(sessData.user.activeRoles) ? sessData.user.activeRoles : [];
      if (!roles.includes('Administrator')) {
        router.push('/unauthorized');
        return;
      }
      setSessionUser(sessData.user);
      setIsBackendConnected(true);

      const params = new URLSearchParams({ role: 'Legal', limit: '50', offset: '0' });
      if (classificationFilter) params.set('legalClassification', classificationFilter);

      const res = await fetch(`/api/bff/admin/users?${params.toString()}`, { credentials: 'include' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.detail || data.message || 'Failed to load authorized signatories.');
      }
      setOfficers(Array.isArray(data.users) ? data.users : []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load authorized signatories.');
    } finally {
      setLoading(false);
    }
  }, [backendUrl, classificationFilter, router]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  return (
    <PortalShell
      role="Administrator"
      isBackendConnected={isBackendConnected}
      currentPath="/admin/legal"
      title="Authorized Signatories & Classification Oversight"
      subtitle="Internal University Legal Cell and External IP Counsel accounts eligible for case assignments"
      actions={
        <Link
          href="/admin/patents"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-brand hover:bg-brand-hover text-white text-xs font-semibold rounded-xl transition"
        >
          <Scale className="w-4 h-4" />
          <span>Legal &amp; Patent Oversight</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      }
    >
      <div className="bg-white border border-gray-100 rounded-2xl p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs">
          <label htmlFor="legal-class-filter" className="font-semibold text-gray-700">
            Classification:
          </label>
          <select
            id="legal-class-filter"
            data-testid="admin-legal-classification-filter"
            value={classificationFilter}
            onChange={(e) => setClassificationFilter(e.target.value as '' | LegalClassification)}
            className="px-3 py-1.5 border border-gray-300 rounded-lg bg-white text-xs focus:outline-none focus:ring-2 focus:ring-rose-500"
          >
            <option value="">All Authorized Signatories</option>
            <option value="INTERNAL">INTERNAL</option>
            <option value="EXTERNAL">EXTERNAL</option>
          </select>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg transition"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="p-4 bg-rose-50 border border-rose-200 rounded-2xl text-xs text-rose-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="bg-white border border-gray-100 rounded-2xl shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-12 text-center text-xs text-gray-500">Loading authorized signatories...</div>
        ) : officers.length === 0 ? (
          <div className="py-12 text-center text-xs text-gray-500">No authorized signatories matched the selected filter.</div>
        ) : (
          <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-gray-50 border-b border-canvas-line text-gray-500 uppercase tracking-wider text-[11px]">
                <th className="px-4 py-3 font-semibold">Counsel</th>
                <th className="px-4 py-3 font-semibold">Email</th>
                <th className="px-4 py-3 font-semibold">Classification</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">Access Scope</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {officers.map((u) => (
                <tr key={u.id} className="hover:bg-gray-50/60">
                  <td className="px-4 py-3 font-bold text-gray-900">{u.fullName}</td>
                  <td className="px-4 py-3 font-mono text-gray-600">{u.email}</td>
                  <td className="px-4 py-3">
                    <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 font-semibold border border-amber-200">
                      {u.legalClassification || 'UNSPECIFIED'}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={u.status} size="sm" />
                  </td>
                  <td className="px-4 py-3 text-gray-500">Assigned disclosures &amp; dockets only</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </div>
    </PortalShell>
  );
}
