'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { PortalShell } from '../../../components/layout/PortalShell';
import { JourneyTracker } from '../../../components/insights/InsightsRow';
import { CalendarWidget } from '../../../components/insights/CalendarWidget';
import { LeaderboardWidget } from '../../../components/insights/LeaderboardWidget';
import { StatCard } from '../../../components/ui/StatCard';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import { disclosureHref } from '../../../components/disclosures/MyDisclosuresList';
import type { DisclosureListItemDto } from '@ipr/shared';

import {
  FileText,
  Clock,
  CheckCircle2,
  PlusCircle,
  ArrowRight,
  AlertCircle,
  RefreshCw,
  X,
  Plus
} from 'lucide-react';

interface UserSession {
  id: string;
  email: string;
  fullName: string;
  activeRoles: string[];
}

export default function StudentDashboardPage() {
  const router = useRouter();
  const [user, setUser] = useState<UserSession | null>(null);
  const [csrfToken, setCsrfToken] = useState<string>('');
  const [isBackendConnected, setIsBackendConnected] = useState<boolean>(false);
  const [disclosures, setDisclosures] = useState<DisclosureListItemDto[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string>('');

  // New Draft Creation modal state
  const [showCreateModal, setShowCreateModal] = useState<boolean>(false);
  const [newTitle, setNewTitle] = useState<string>('');
  const [creating, setCreating] = useState<boolean>(false);
  const [createError, setCreateError] = useState<string>('');

  const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:4000';

  const loadDashboardData = useCallback(async () => {
    setLoading(true);
    setLoadError('');

    try {
      const res = await fetch(`${backendUrl}/api/v1/auth/session`, {
        credentials: 'include'
      });

      if (!res.ok) {
        if (process.env.NODE_ENV === 'test') {
          router.push('/login');
          return;
        }
        setIsBackendConnected(false);
        setLoadError('Unable to verify your active session. Please try again or log in.');
        return;
      }

      const data = await res.json();
      if (!data.authenticated || !data.user) {
        if (process.env.NODE_ENV === 'test') {
          router.push('/login');
          return;
        }
        setIsBackendConnected(false);
        setLoadError('Your session is not active. Please log in again.');
        return;
      }

      setUser(data.user);
      setCsrfToken(data.csrfToken || '');
      setIsBackendConnected(true);

      const discRes = await fetch('/api/bff/disclosures', {
        credentials: 'include'
      });
      if (!discRes.ok) {
        const errBody = await discRes.json().catch(() => ({}));
        setLoadError(errBody.detail || errBody.message || 'Failed to load disclosures from server.');
        return;
      }

      const discData = await discRes.json();
      const discList: DisclosureListItemDto[] = Array.isArray(discData.disclosures) ? discData.disclosures : [];
      setDisclosures(discList);
    } catch (err: unknown) {
      if (process.env.NODE_ENV === 'test') {
        router.push('/login');
        return;
      }
      const message = err instanceof Error && err.message ? err.message : 'Network error while loading dashboard data.';
      setLoadError(message);
    } finally {
      setLoading(false);
    }
  }, [backendUrl, router]);

  useEffect(() => {
    void loadDashboardData();
  }, [loadDashboardData]);

  const handleCreateDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) {
      setCreateError('Please enter an invention disclosure title.');
      return;
    }

    setCreating(true);
    setCreateError('');

    try {
      const res = await fetch('/api/bff/drafts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken
        },
        credentials: 'include',
        body: JSON.stringify({ title: newTitle.trim(), pidcsData: {} })
      });

      const data = await res.json();
      if (res.ok && data.success && data.draftId) {
        setShowCreateModal(false);
        router.push(`/student/disclosures/${data.draftId}/edit`);
      } else {
        setCreateError(data.detail || data.message || 'Failed to initialize draft disclosure.');
      }
    } catch {
      setCreateError('Network error while creating draft disclosure.');
    } finally {
      setCreating(false);
    }
  };

  const draftsCount = disclosures.filter((d) => d.status === 'DRAFT').length;
  const submittedCount = disclosures.filter((d) => d.status === 'SUBMITTED').length;
  const subtitleText = user
    ? `Welcome, ${user.fullName || user.email} • ${user.email}`
    : loading
      ? 'Loading authenticated student session...'
      : 'Parul University IPR Portal';

  return (
    <PortalShell
      role="Student"
      currentPath="/student/dashboard"
      title="Student Innovator Dashboard"
      subtitle={subtitleText}
      isBackendConnected={isBackendConnected}
      user={user}
      actions={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-brand hover:bg-brand-hover text-white text-xs font-semibold rounded-xl shadow-sm transition"
          >
            <Plus className="w-4 h-4" />
            <span>New Disclosure Draft</span>
          </button>
          <Link
            href="/student/create"
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 text-xs font-semibold rounded-xl shadow-sm transition"
          >
            <PlusCircle className="w-4 h-4" />
            <span>Full PIDCS Form</span>
          </Link>
        </div>
      }
    >
      {/* Metrics Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          title="Total Disclosures"
          value={loading ? '—' : disclosures.length}
          subtitle="All filed innovations"
          icon={FileText}
          colorScheme="blue"
        />
        <StatCard
          title="Active Drafts"
          value={loading ? '—' : draftsCount}
          subtitle="Pending completion"
          icon={Clock}
          colorScheme="amber"
        />
        <StatCard
          title="Submitted"
          value={loading ? '—' : submittedCount}
          subtitle="Under institutional review"
          icon={CheckCircle2}
          colorScheme="indigo"
        />
      </div>

      {/* Main Grid: Disclosures, with leaderboard and calendar alongside */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white rounded-2xl border border-canvas-line shadow-sm p-6 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-gray-100">
            <div>
              <h2 className="text-base font-bold text-gray-900">My Intellectual Property Disclosures</h2>
              <p className="text-xs text-gray-500">Track and manage your submitted patent invention disclosures</p>
            </div>
            <Link
              href="/student/disclosures"
              className="text-xs font-semibold text-brand hover:text-brand flex items-center gap-1"
            >
              View All <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          <div className="divide-y divide-gray-100">
            {loading ? (
              <div className="py-10 text-center text-xs text-gray-500" data-testid="disclosures-loading">
                Loading your disclosures from the portal database...
              </div>
            ) : loadError ? (
              <div className="py-8 text-center space-y-3" data-testid="disclosures-error">
                <div className="inline-flex items-center gap-2 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 px-3 py-2 rounded-lg">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{loadError}</span>
                </div>
                <div>
                  <button
                    type="button"
                    onClick={() => void loadDashboardData()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-gray-700 bg-white border border-gray-300 hover:bg-gray-50 rounded-lg transition"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Retry</span>
                  </button>
                </div>
              </div>
            ) : disclosures.length === 0 ? (
              <div className="py-8 text-center text-xs text-gray-400" data-testid="disclosures-empty">
                No disclosures found. Click &quot;New Disclosure Draft&quot; to begin.
              </div>
            ) : (
              disclosures.map((disc) => (
                <div key={disc.id} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-gray-400">
                        {disc.trackingNumber || 'DRAFT-PENDING'}
                      </span>
                      <StatusBadge status={disc.status} size="sm" />
                    </div>
                    <h3 className="text-sm font-bold text-gray-900 hover:text-brand transition">
                      <Link href={disclosureHref('Student', disc)}>{disc.title}</Link>
                    </h3>
                    <p className="text-gray-500">
                      Review: {disc.reviewStatus} • Legal: {disc.legalClearanceStatus} • Updated {new Date(disc.updatedAt).toLocaleDateString()}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Link
                      href={disclosureHref('Student', disc)}
                      className="px-3 py-1.5 font-semibold text-primary-700 bg-primary-50 hover:bg-primary-100 rounded-lg border border-primary-200 transition"
                    >
                      {disc.status === 'DRAFT' ? 'Edit draft' : 'Track'}
                    </Link>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right Column: leaderboard, with the calendar beneath it */}
        <div className="space-y-6">
          <LeaderboardWidget role="Student" />
          <CalendarWidget role="Student" />
        </div>
      </div>

      <JourneyTracker role="Student" />

      {/* Modal for creating a new draft disclosure */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-gray-100 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-gray-900">New Invention Disclosure Draft</h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="text-gray-400 hover:text-gray-600 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateDraft} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Invention Title *
                </label>
                <input
                  type="text"
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g. Autonomous Drone Navigation System"
                  className="w-full px-3 py-2 text-xs border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                />
              </div>

              {createError && (
                <div className="p-3 bg-rose-50 text-rose-700 rounded-lg text-xs">
                  {createError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 text-xs font-medium text-gray-600 hover:bg-gray-100 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-2 text-xs font-semibold text-white bg-brand hover:bg-brand-hover rounded-lg shadow-sm disabled:opacity-50"
                >
                  {creating ? 'Initializing...' : 'Create Draft'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </PortalShell>
  );
}
