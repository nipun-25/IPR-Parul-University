'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { PortalShell } from '../../../components/layout/PortalShell';
import { StatCard } from '../../../components/ui/StatCard';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import type { ReportingSummaryDto } from '@ipr/shared';
import {
  Users,
  User,
  Building,
  Scale,
  FileText,
  UserCheck,
  History,
  ArrowRight,
  AlertCircle,
  RefreshCw,
  Clock,
  Info
} from 'lucide-react';

interface AdminSessionUser {
  id: string;
  email: string;
  fullName: string;
  activeRoles: string[];
}

interface AdminDashboardMetrics {
  totalUsers: number;
  totalStudents: number;
  totalFaculty: number;
  totalLegalOfficers: number;
  summary: ReportingSummaryDto;
}

async function fetchUserRoleCount(role?: string): Promise<number> {
  const qs = role ? `?role=${encodeURIComponent(role)}&limit=1&offset=0` : '?limit=1&offset=0';
  const res = await fetch(`/api/bff/admin/users${qs}`, { credentials: 'include' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body.detail || body.message || `Failed to load user metrics (${res.status}).`);
  }
  return Number(body?.pagination?.totalCount ?? 0);
}

export default function AdminDashboardPage() {
  const router = useRouter();
  const [user, setUser] = useState<AdminSessionUser | null>(null);
  const [isBackendConnected, setIsBackendConnected] = useState<boolean>(false);
  const [metrics, setMetrics] = useState<AdminDashboardMetrics | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string>('');

  const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:4000';

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setLoadError('');

    try {
      const sessRes = await fetch(`${backendUrl}/api/v1/auth/session`, {
        credentials: 'include'
      });

      if (!sessRes.ok) {
        if (sessRes.status === 401 || process.env.NODE_ENV === 'test') {
          router.push('/login');
          return;
        }
        setIsBackendConnected(false);
        setLoadError('Unable to verify your active Administrator session.');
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

      setUser(sessData.user);
      setIsBackendConnected(true);

      const [totalUsers, totalStudents, totalFaculty, totalLegalOfficers, summaryRes] = await Promise.all([
        fetchUserRoleCount(),
        fetchUserRoleCount('Student'),
        fetchUserRoleCount('Faculty'),
        fetchUserRoleCount('Legal'),
        fetch('/api/bff/reports/summary', { credentials: 'include' })
      ]);

      const summaryBody = await summaryRes.json().catch(() => ({}));
      if (!summaryRes.ok || !summaryBody.summary) {
        throw new Error(summaryBody.detail || summaryBody.message || 'Failed to load disclosure summary.');
      }

      setMetrics({
        totalUsers,
        totalStudents,
        totalFaculty,
        totalLegalOfficers,
        summary: summaryBody.summary as ReportingSummaryDto
      });
    } catch (err: unknown) {
      const message = err instanceof Error && err.message ? err.message : 'Unable to load administrator dashboard data.';
      setLoadError(message);
      setMetrics(null);
    } finally {
      setLoading(false);
    }
  }, [backendUrl, router]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const unassignedReviews = metrics?.summary.byReviewStatus?.UNASSIGNED ?? 0;
  const pendingLegalClearance = metrics?.summary.byLegalClearanceStatus?.PENDING ?? 0;
  const recentActivity = metrics?.summary.recentActivity ?? [];

  const subtitleText = user
    ? `Administrator Portal / Overview / Dashboard • Welcome, ${user.fullName || user.email}`
    : loading
      ? 'Administrator Portal / Overview / Dashboard • Loading session...'
      : 'Administrator Portal / Overview / Dashboard';

  return (
    <PortalShell
      role="Administrator"
      currentPath="/admin"
      title="Administrator Dashboard"
      subtitle={subtitleText}
      isBackendConnected={isBackendConnected}
      user={user}
      actions={
        <Link
          href="/admin/assignments"
          className="inline-flex items-center gap-1.5 px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold rounded-xl shadow-sm transition focus:outline-none focus:ring-2 focus:ring-rose-500"
        >
          <UserCheck className="w-4 h-4" />
          <span>Reviewer Assignments</span>
        </Link>
      }
    >
      {/* Welcome & Responsibilities Overview */}
      <section className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-rose-600">
              Institutional IPR Governance
            </p>
            <h2 className="text-base sm:text-lg font-bold text-gray-900 mt-0.5">
              {user ? `Welcome back, ${user.fullName || user.email}` : 'Parul University IPR Administration'}
            </h2>
            <p className="text-xs text-gray-600 mt-1 max-w-2xl">
              Oversee institutional user accounts, disclosure lifecycle status, reviewer assignments, and compliance reporting across the university.
            </p>
          </div>
          <Link
            href="/admin/reports"
            className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-gray-700 bg-gray-50 hover:bg-gray-100 border border-gray-200 rounded-xl transition focus:outline-none focus:ring-2 focus:ring-rose-500"
          >
            <span>Open Reports</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </section>

      {/* Error State */}
      {loadError && (
        <div
          role="alert"
          data-testid="admin-dashboard-error"
          className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-rose-800"
        >
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadDashboard()}
            className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-rose-800 bg-white border border-rose-300 hover:bg-rose-100 rounded-lg transition focus:outline-none focus:ring-2 focus:ring-rose-500"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* Real Backend Statistics Cards */}
      <section aria-label="Institutional statistics">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
          <StatCard
            title="Total Users"
            value={loading ? '—' : loadError ? 'Error' : metrics?.totalUsers ?? 0}
            subtitle="Registered portal accounts"
            icon={Users}
            colorScheme="rose"
          />
          <StatCard
            title="Students"
            value={loading ? '—' : loadError ? 'Error' : metrics?.totalStudents ?? 0}
            subtitle="Student innovator accounts"
            icon={User}
            colorScheme="blue"
          />
          <StatCard
            title="Faculty"
            value={loading ? '—' : loadError ? 'Error' : metrics?.totalFaculty ?? 0}
            subtitle="Faculty researcher accounts"
            icon={Building}
            colorScheme="emerald"
          />
          <StatCard
            title="Legal Officers"
            value={loading ? '—' : loadError ? 'Error' : metrics?.totalLegalOfficers ?? 0}
            subtitle="Internal & External Legal"
            icon={Scale}
            colorScheme="amber"
          />
          <StatCard
            title="Total Disclosures"
            value={loading ? '—' : loadError ? 'Error' : metrics?.summary.totalDisclosures ?? 0}
            subtitle="Accessible institutional filings"
            icon={FileText}
            colorScheme="indigo"
          />
        </div>
      </section>

      {/* Operational Overview */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Recent Disclosure Activity */}
        <section className="lg:col-span-2 bg-white rounded-2xl border border-gray-200 shadow-sm p-6 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-gray-100">
            <div>
              <h2 className="text-base font-bold text-gray-900">Recent Disclosure Activity</h2>
              <p className="text-xs text-gray-500">Latest institutional disclosure records from PostgreSQL</p>
            </div>
            <Link
              href="/admin/disclosures"
              className="text-xs font-semibold text-rose-600 hover:text-rose-800 flex items-center gap-1 focus:outline-none focus:ring-2 focus:ring-rose-500 rounded"
            >
              <span>View Disclosures</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {loading ? (
            <div className="py-10 text-center text-xs text-gray-500" data-testid="admin-disclosures-loading">
              Loading disclosure activity...
            </div>
          ) : loadError ? (
            <div className="py-8 text-center text-xs text-rose-700">
              Unable to load recent disclosures.
            </div>
          ) : recentActivity.length === 0 ? (
            <div className="py-8 text-center text-xs text-gray-400" data-testid="admin-disclosures-empty">
              No institutional disclosures have been created yet.
            </div>
          ) : (
            <div className="divide-y divide-gray-100">
              {recentActivity.slice(0, 5).map((disc) => (
                <div
                  key={disc.id}
                  className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-gray-400 font-semibold">
                        {disc.trackingNumber || 'DRAFT-PENDING'}
                      </span>
                      <StatusBadge status={disc.status} size="sm" />
                    </div>
                    <p className="font-bold text-gray-900 text-sm truncate">{disc.title}</p>
                    <p className="text-gray-500">
                      Review: {disc.reviewStatus} &bull; Legal Clearance: {disc.legalClearanceStatus}
                    </p>
                  </div>
                  <div className="shrink-0">
                    <Link
                      href="/admin/assignments"
                      className="inline-block px-3 py-1.5 font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg border border-rose-200 transition"
                    >
                      Review Queue
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Pending Administrative Actions & Unavailable Monitoring */}
        <div className="space-y-6">
          <section className="bg-white rounded-2xl border border-gray-200 shadow-sm p-6 space-y-4 text-xs">
            <div className="flex items-center gap-2 pb-3 border-b border-gray-100">
              <Clock className="w-4 h-4 text-rose-600" />
              <h2 className="text-base font-bold text-gray-900">Pending Actions</h2>
            </div>

            {loading ? (
              <p className="text-gray-500 py-4 text-center">Checking pending items...</p>
            ) : loadError ? (
              <p className="text-rose-700 py-4 text-center">Pending metrics unavailable.</p>
            ) : (
              <div className="space-y-3">
                <div className="p-3 bg-slate-50 border border-gray-200 rounded-xl flex items-center justify-between">
                  <span className="font-semibold text-gray-700">Unassigned Reviews</span>
                  <span className="font-bold text-gray-900">{unassignedReviews}</span>
                </div>
                <div className="p-3 bg-slate-50 border border-gray-200 rounded-xl flex items-center justify-between">
                  <span className="font-semibold text-gray-700">Pending Legal Clearance</span>
                  <span className="font-bold text-gray-900">{pendingLegalClearance}</span>
                </div>
              </div>
            )}
          </section>

          <section className="bg-white rounded-2xl border border-gray-200 shadow-sm p-6 space-y-3 text-xs">
            <div className="flex items-center gap-2 pb-3 border-b border-gray-100">
              <History className="w-4 h-4 text-gray-500" />
              <h2 className="text-base font-bold text-gray-900">System Events &amp; Additional Metrics</h2>
            </div>
            <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-xl flex items-start gap-2.5 text-amber-900">
              <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                Audit log stream, pending consent counts, and active patent application totals are not yet exposed by backend endpoints and are omitted until their gateways are implemented.
              </p>
            </div>
          </section>
        </div>
      </div>
    </PortalShell>
  );
}
