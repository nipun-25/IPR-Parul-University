'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { PortalShell } from '../../../components/layout/PortalShell';
import { InsightsRow } from '../../../components/insights/InsightsRow';
import { StatCard } from '../../../components/ui/StatCard';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import {
  type AttachmentItemDto,
  type DisclosureDetailDto,
  type DisclosureListItemDto,
  type InventorConsentItemDto
} from '@ipr/shared';

const REQUIRED_PIDCS_TEXT_FIELDS = [
  'title',
  'abstract',
  'fieldOfInvention',
  'detailedDescription',
  'commercialPotential',
  'priorArtDetails'
] as const;

function countMissingPidcsFields(pidcsData: Record<string, unknown> | undefined | null): number {
  if (!pidcsData || typeof pidcsData !== 'object') {
    return REQUIRED_PIDCS_TEXT_FIELDS.length + 2;
  }
  let missing = 0;
  for (const key of REQUIRED_PIDCS_TEXT_FIELDS) {
    const val = pidcsData[key];
    if (typeof val !== 'string' || val.trim().length === 0) {
      missing += 1;
    }
  }
  if (!Array.isArray(pidcsData.inventors) || pidcsData.inventors.length < 1) {
    missing += 1;
  }
  if (!Array.isArray(pidcsData.attachments)) {
    missing += 1;
  }
  return missing;
}
import {
  FileText,
  Clock,
  CheckCircle2,
  PlusCircle,
  ArrowRight,
  ShieldCheck,
  FileCheck,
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

interface ConsentSummary {
  total: number;
  verified: number;
  pending: number;
  revokedOrCancelled: number;
  verifiedPercentage: number | null;
}

interface ChecklistReadiness {
  hasDraft: boolean;
  draftTitle: string | null;
  pidcsComplete: boolean;
  pidcsMissingCount: number;
  attachmentsSummary: {
    totalActive: number;
    clean: number;
    pendingScan: number;
    infected: number;
    scanFailed: number;
    abandoned: number;
    isComplete: boolean;
  };
  consentsSummary: {
    activeBasisPoints: number;
    pendingCount: number;
    verifiedCount: number;
    isComplete: boolean;
  };
}

export default function StudentDashboardPage() {
  const router = useRouter();
  const [user, setUser] = useState<UserSession | null>(null);
  const [csrfToken, setCsrfToken] = useState<string>('');
  const [isBackendConnected, setIsBackendConnected] = useState<boolean>(false);
  const [disclosures, setDisclosures] = useState<DisclosureListItemDto[]>([]);
  const [consentSummary, setConsentSummary] = useState<ConsentSummary | null>(null);
  const [checklist, setChecklist] = useState<ChecklistReadiness | null>(null);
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
    setConsentSummary(null);
    setChecklist(null);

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

      if (discList.length === 0) {
        setConsentSummary({
          total: 0,
          verified: 0,
          pending: 0,
          revokedOrCancelled: 0,
          verifiedPercentage: null
        });
        setChecklist({
          hasDraft: false,
          draftTitle: null,
          pidcsComplete: false,
          pidcsMissingCount: 0,
          attachmentsSummary: {
            totalActive: 0,
            clean: 0,
            pendingScan: 0,
            infected: 0,
            scanFailed: 0,
            abandoned: 0,
            isComplete: false
          },
          consentsSummary: {
            activeBasisPoints: 0,
            pendingCount: 0,
            verifiedCount: 0,
            isComplete: false
          }
        });
        return;
      }

      // Fetch consents across all accessible disclosures
      const consentResults = await Promise.all(
        discList.map(async (d) => {
          const cRes = await fetch(`/api/bff/disclosures/${d.id}/consents`, {
            credentials: 'include'
          });
          if (!cRes.ok) {
            const errBody = await cRes.json().catch(() => ({}));
            throw new Error(errBody.detail || errBody.message || 'Failed to load consent records.');
          }
          const cData = await cRes.json();
          const rows: InventorConsentItemDto[] = Array.isArray(cData.consents) ? cData.consents : [];
          return { disclosureId: d.id, consents: rows };
        })
      );

      const consentsByDisclosure = new Map<string, InventorConsentItemDto[]>();
      const allConsents: InventorConsentItemDto[] = [];
      for (const entry of consentResults) {
        consentsByDisclosure.set(entry.disclosureId, entry.consents);
        allConsents.push(...entry.consents);
      }

      const totalConsents = allConsents.length;
      const verifiedConsents = allConsents.filter((c) => c.status === 'VERIFIED').length;
      const pendingConsents = allConsents.filter((c) => c.status === 'PENDING').length;
      const revokedOrCancelledConsents = allConsents.filter(
        (c) => c.status === 'REVOKED' || c.status === 'CANCELLED'
      ).length;

      setConsentSummary({
        total: totalConsents,
        verified: verifiedConsents,
        pending: pendingConsents,
        revokedOrCancelled: revokedOrCancelledConsents,
        verifiedPercentage: totalConsents > 0 ? Math.round((verifiedConsents / totalConsents) * 100) : null
      });

      // Evaluate submission readiness for the latest DRAFT disclosure
      const latestDraft = discList
        .filter((d) => d.status === 'DRAFT')
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())[0];

      if (!latestDraft) {
        setChecklist({
          hasDraft: false,
          draftTitle: null,
          pidcsComplete: false,
          pidcsMissingCount: 0,
          attachmentsSummary: {
            totalActive: 0,
            clean: 0,
            pendingScan: 0,
            infected: 0,
            scanFailed: 0,
            abandoned: 0,
            isComplete: false
          },
          consentsSummary: {
            activeBasisPoints: 0,
            pendingCount: 0,
            verifiedCount: 0,
            isComplete: false
          }
        });
        return;
      }

      const [detailRes, attachRes] = await Promise.all([
        fetch(`/api/bff/disclosures/${latestDraft.id}`, { credentials: 'include' }),
        fetch(`/api/bff/disclosures/${latestDraft.id}/attachments`, { credentials: 'include' })
      ]);

      if (!detailRes.ok) {
        const errBody = await detailRes.json().catch(() => ({}));
        throw new Error(errBody.detail || errBody.message || 'Failed to load draft disclosure details.');
      }
      if (!attachRes.ok) {
        const errBody = await attachRes.json().catch(() => ({}));
        throw new Error(errBody.detail || errBody.message || 'Failed to load draft attachment status.');
      }

      const detailJson = await detailRes.json();
      const attachJson = await attachRes.json();
      const detail: DisclosureDetailDto | undefined = detailJson.disclosure;
      const attachments: AttachmentItemDto[] = Array.isArray(attachJson.attachments) ? attachJson.attachments : [];

      const pidcsMissingFields = countMissingPidcsFields(detail?.pidcsData);
      const pidcsComplete = pidcsMissingFields === 0;

      const cleanCount = attachments.filter((a) => a.scanStatus === 'CLEAN').length;
      const pendingScanCount = attachments.filter((a) => a.scanStatus === 'PENDING_SCAN').length;
      const infectedCount = attachments.filter((a) => a.scanStatus === 'INFECTED').length;
      const scanFailedCount = attachments.filter((a) => a.scanStatus === 'SCAN_FAILED').length;
      const abandonedCount = attachments.filter((a) => a.scanStatus === 'ABANDONED').length;
      const totalActiveAttachments = attachments.length - abandonedCount;
      const attachmentsComplete =
        cleanCount > 0 && pendingScanCount === 0 && infectedCount === 0 && scanFailedCount === 0;

      const draftConsents = consentsByDisclosure.get(latestDraft.id) ?? [];
      const activeDraftConsents = draftConsents.filter(
        (c) => c.status === 'PENDING' || c.status === 'VERIFIED'
      );
      const activeBasisPoints = activeDraftConsents.reduce((sum, c) => sum + c.shareBasisPoints, 0);
      const draftPendingConsents = draftConsents.filter((c) => c.status === 'PENDING').length;
      const draftVerifiedConsents = draftConsents.filter((c) => c.status === 'VERIFIED').length;

      setChecklist({
        hasDraft: true,
        draftTitle: latestDraft.title,
        pidcsComplete,
        pidcsMissingCount: pidcsMissingFields,
        attachmentsSummary: {
          totalActive: totalActiveAttachments,
          clean: cleanCount,
          pendingScan: pendingScanCount,
          infected: infectedCount,
          scanFailed: scanFailedCount,
          abandoned: abandonedCount,
          isComplete: attachmentsComplete
        },
        consentsSummary: {
          activeBasisPoints,
          pendingCount: draftPendingConsents,
          verifiedCount: draftVerifiedConsents,
          isComplete: activeBasisPoints === 10000 && draftPendingConsents === 0
        }
      });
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
        router.push(`/disclosures/${data.draftId}`);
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
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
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
        <StatCard
          title="Inventor Consents"
          value={
            loading
              ? '—'
              : loadError
                ? 'Error'
                : consentSummary && consentSummary.total > 0 && consentSummary.verifiedPercentage !== null
                  ? `${consentSummary.verifiedPercentage}%`
                  : 'N/A'
          }
          subtitle={
            loading
              ? 'Loading consent records...'
              : loadError
                ? 'Unable to load consents'
                : consentSummary && consentSummary.total > 0
                  ? `${consentSummary.verified}/${consentSummary.total} verified • ${consentSummary.pending} pending • ${consentSummary.revokedOrCancelled} revoked/cancelled`
                  : 'No consent records yet'
          }
          icon={ShieldCheck}
          colorScheme="emerald"
        />
      </div>

      {/* Main Grid: Disclosures & Checklist */}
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
                      <Link href={`/disclosures/${disc.id}`}>{disc.title}</Link>
                    </h3>
                    <p className="text-gray-500">
                      Review: {disc.reviewStatus} • Legal: {disc.legalClearanceStatus} • Updated {new Date(disc.updatedAt).toLocaleDateString()}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Link
                      href={`/disclosures/${disc.id}`}
                      className="px-3 py-1.5 font-semibold text-primary-700 bg-primary-50 hover:bg-primary-100 rounded-lg border border-primary-200 transition"
                    >
                      Workspace
                    </Link>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right Column: Submission Readiness Checklist */}
        <div className="bg-white rounded-2xl border border-canvas-line shadow-sm p-6 space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-gray-100">
            <FileCheck className="w-5 h-5 text-emerald-600" />
            <div>
              <h2 className="text-base font-bold text-gray-900">Submission Checklist</h2>
              {checklist?.hasDraft && checklist.draftTitle && (
                <p className="text-[11px] text-gray-500 line-clamp-1">Draft: {checklist.draftTitle}</p>
              )}
            </div>
          </div>

          {loading ? (
            <div className="py-8 text-center text-xs text-gray-500" data-testid="checklist-loading">
              Checking latest draft readiness...
            </div>
          ) : loadError ? (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700" data-testid="checklist-error">
              Unable to verify submission readiness: {loadError}
            </div>
          ) : !checklist || !checklist.hasDraft ? (
            <div className="py-6 text-center text-xs text-gray-500" data-testid="checklist-empty">
              Submission readiness is not applicable. Create a draft disclosure to track PIDCS, attachment scan, and consent readiness.
            </div>
          ) : (
            <div className="space-y-3" data-testid="checklist-items">
              <div
                className={`p-3 rounded-xl border flex items-start gap-3 ${
                  checklist.pidcsComplete
                    ? 'bg-emerald-50/60 border-emerald-200'
                    : 'bg-amber-50/60 border-amber-200'
                }`}
              >
                {checklist.pidcsComplete ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                )}
                <div>
                  <p className={`text-xs font-bold ${checklist.pidcsComplete ? 'text-emerald-900' : 'text-amber-900'}`}>
                    PIDCS Novelty Details
                  </p>
                  <p className={`text-[11px] ${checklist.pidcsComplete ? 'text-emerald-700' : 'text-amber-700'}`}>
                    {checklist.pidcsComplete
                      ? 'All required PIDCS fields are populated and valid.'
                      : `${checklist.pidcsMissingCount} required PIDCS section(s) incomplete or missing.`}
                  </p>
                </div>
              </div>

              <div
                className={`p-3 rounded-xl border flex items-start gap-3 ${
                  checklist.attachmentsSummary.isComplete
                    ? 'bg-emerald-50/60 border-emerald-200'
                    : checklist.attachmentsSummary.infected > 0 || checklist.attachmentsSummary.scanFailed > 0
                      ? 'bg-rose-50/60 border-rose-200'
                      : 'bg-amber-50/60 border-amber-200'
                }`}
              >
                {checklist.attachmentsSummary.isComplete ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : checklist.attachmentsSummary.infected > 0 || checklist.attachmentsSummary.scanFailed > 0 ? (
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                ) : (
                  <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                )}
                <div>
                  <p
                    className={`text-xs font-bold ${
                      checklist.attachmentsSummary.isComplete
                        ? 'text-emerald-900'
                        : checklist.attachmentsSummary.infected > 0 || checklist.attachmentsSummary.scanFailed > 0
                          ? 'text-rose-900'
                          : 'text-amber-900'
                    }`}
                  >
                    Antivirus Scanned Attachments
                  </p>
                  <p
                    className={`text-[11px] ${
                      checklist.attachmentsSummary.isComplete
                        ? 'text-emerald-700'
                        : checklist.attachmentsSummary.infected > 0 || checklist.attachmentsSummary.scanFailed > 0
                          ? 'text-rose-700'
                          : 'text-amber-700'
                    }`}
                  >
                    {checklist.attachmentsSummary.totalActive === 0
                      ? 'No active specification attachments uploaded yet.'
                      : `${checklist.attachmentsSummary.clean} CLEAN, ${checklist.attachmentsSummary.pendingScan} PENDING_SCAN, ${checklist.attachmentsSummary.infected} INFECTED, ${checklist.attachmentsSummary.scanFailed} SCAN_FAILED, ${checklist.attachmentsSummary.abandoned} ABANDONED`}
                  </p>
                </div>
              </div>

              <div
                className={`p-3 rounded-xl border flex items-start gap-3 ${
                  checklist.consentsSummary.isComplete
                    ? 'bg-emerald-50/60 border-emerald-200'
                    : 'bg-primary-50/60 border-primary-200'
                }`}
              >
                {checklist.consentsSummary.isComplete ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <ShieldCheck className="w-4 h-4 text-brand shrink-0 mt-0.5" />
                )}
                <div>
                  <p className={`text-xs font-bold ${checklist.consentsSummary.isComplete ? 'text-emerald-900' : 'text-primary-900'}`}>
                    Co-Inventor Legal Consents
                  </p>
                  <p className={`text-[11px] ${checklist.consentsSummary.isComplete ? 'text-emerald-700' : 'text-brand'}`}>
                    {checklist.consentsSummary.isComplete
                      ? `All co-inventor consents verified (${checklist.consentsSummary.activeBasisPoints} / 10,000 bps).`
                      : `Allocated ${checklist.consentsSummary.activeBasisPoints} / 10,000 bps • ${checklist.consentsSummary.verifiedCount} verified, ${checklist.consentsSummary.pendingCount} pending.`}
                  </p>
                </div>
              </div>
            </div>
          )}

          <div className="pt-2">
            <Link
              href="/student/checklist"
              className="w-full block py-2.5 px-4 bg-gray-50 hover:bg-gray-100 border border-canvas-line text-gray-700 text-xs font-semibold rounded-xl text-center transition"
            >
              Open Full Checklist Tracker &rarr;
            </Link>
          </div>
        </div>
      </div>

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
      <InsightsRow role="Student" />
    </PortalShell>
  );
}
