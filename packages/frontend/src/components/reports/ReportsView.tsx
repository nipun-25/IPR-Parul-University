'use client';

import React, { useEffect, useState } from 'react';
import { PortalShell } from '../layout/PortalShell';
import { StatCard } from '../ui/StatCard';
import {
  BarChart3,
  Download,
  TrendingUp,
  Users,
  Scale,
  FileText,
  Award,
  Database,
  AlertCircle,
  Loader2,
  Printer
} from 'lucide-react';
import type { ReportingSummaryDto } from '@ipr/shared';
import { PatentReportPanel } from './PatentReportPanel';

type ReportRole = 'Administrator' | 'Legal';

const REPORT_CONFIG: Record<ReportRole, {
  currentPath: string;
  title: string;
  subtitle: string;
  csvFilename: string;
  csvLabel: string;
  bannerBg: string;
  bannerIconColor: string;
  bannerBadge: string;
  liveBadgeText: string;
  unit: string;
  liveText: (count: number) => string;
  demoText: string;
  distributionTitle: string;
  complianceTitle: string;
}> = {
  Administrator: {
    currentPath: '/admin/reports',
    title: 'Institutional R&D Analytics & IPR Reports',
    subtitle: 'Executive intelligence for the Directorate of Research, Board of Trustees, and Accreditation bodies',
    csvFilename: 'parul-ipr-disclosures.csv',
    csvLabel: 'Export Authoritative CSV',
    bannerBg: 'bg-rose-50 border-rose-200 text-rose-900',
    bannerIconColor: 'text-rose-700',
    bannerBadge: 'bg-rose-100 text-rose-800',
    liveBadgeText: 'LIVE DATABASE METRICS',
    unit: 'filings',
    liveText: (n) => `Live Institutional Analytics Connected: Authoritative summary computed across ${n} database disclosure records.`,
    demoText: 'UI Demonstration Analytics: Sign in with Administrator session to inspect live institutional R&D summaries.',
    distributionTitle: 'Institutional Status Distribution',
    complianceTitle: 'Accreditation & Statutory Compliance Summary'
  },
  Legal: {
    currentPath: '/legal/reports',
    title: 'Institutional IP Analytics & Reports',
    subtitle: 'Statutory filing analytics, patent grants, department distributions, and commercial licensing reports',
    csvFilename: 'parul-ipr-legal-disclosures.csv',
    csvLabel: 'Export Legal CSV',
    bannerBg: 'bg-amber-50 border-amber-200 text-amber-900',
    bannerIconColor: 'text-amber-700',
    bannerBadge: 'bg-amber-100 text-amber-800',
    liveBadgeText: 'LIVE GATEWAY DATA',
    unit: 'cases',
    liveText: (n) => `Live Legal Analytics Connected: Displaying authoritative statutory summary for ${n} case(s).`,
    demoText: 'Sign in with Legal Officer session to load live legal docket metrics.',
    distributionTitle: 'Statutory Legal Clearance Status',
    complianceTitle: 'Statutory Reporting & Export Guidelines'
  }
};

export function ReportsView({ role }: { role: ReportRole }) {
  const cfg = REPORT_CONFIG[role];
  const [summary, setSummary] = useState<ReportingSummaryDto | null>(null);
  const [isBackendConnected, setIsBackendConnected] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<boolean>(false);

  const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:4000';

  useEffect(() => {
    async function loadSummary() {
      try {
        const sessRes = await fetch(`${backendUrl}/api/v1/auth/session`, { credentials: 'include' });
        if (sessRes.ok) {
          const sessData = await sessRes.json();
          if (sessData.authenticated && sessData.user) {
            setIsBackendConnected(true);
            const sumRes = await fetch('/api/bff/reports/summary', { credentials: 'include' });
            if (sumRes.ok) {
              const sumData = await sumRes.json();
              if (sumData.success && sumData.summary) {
                setSummary(sumData.summary);
              }
            }
          }
        }
      } catch {
        // Unauthenticated or unavailable
      }
    }
    void loadSummary();
  }, [backendUrl]);

  const handleExportCsv = async () => {
    setIsExporting(true);
    try {
      const res = await fetch('/api/bff/reports/export/disclosures.csv', { credentials: 'include' });
      if (res.ok) {
        const blob = await res.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = cfg.csvFilename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(url);
      }
    } finally {
      setIsExporting(false);
    }
  };

  const totalInventions = summary ? summary.totalDisclosures : 0;
  const approvedCount = summary ? (summary.byStatus['APPROVED'] || 0) : 0;
  const submittedCount = summary ? (summary.byStatus['SUBMITTED'] || 0) : 0;
  const draftCount = summary ? (summary.byStatus['DRAFT'] || 0) : 0;
  const clearedCount = summary ? (summary.byLegalClearanceStatus['CLEARED'] || 0) : 0;
  const pendingClearanceCount = summary ? (summary.byLegalClearanceStatus['PENDING'] || 0) : 0;
  const rejectedClearanceCount = summary ? (summary.byLegalClearanceStatus['REJECTED'] || 0) : 0;

  return (
    <PortalShell
      role={role}
      currentPath={cfg.currentPath}
      title={cfg.title}
      subtitle={cfg.subtitle}
      actions={
        <div className="flex items-center gap-2">
          <button
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 text-xs font-semibold rounded-xl shadow-sm transition"
          >
            <Printer className="w-4 h-4 text-gray-500" />
            <span>Print Report (PDF)</span>
          </button>
          <button
            onClick={() => void handleExportCsv()}
            disabled={isExporting}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-brand hover:bg-brand-hover disabled:opacity-50 text-white text-xs font-semibold rounded-xl shadow-sm transition"
          >
            {isExporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            <span>{cfg.csvLabel}</span>
          </button>
        </div>
      }
    >
      <div className="space-y-6">
        {isBackendConnected && summary ? (
          <div className={`flex flex-wrap items-center justify-between gap-2 p-3.5 border rounded-2xl text-xs ${cfg.bannerBg}`}>
            <div className="flex min-w-[14rem] flex-1 items-center gap-2">
              <Database className={`w-4 h-4 shrink-0 ${cfg.bannerIconColor}`} />
              <span>{cfg.liveText(summary.totalDisclosures)}</span>
            </div>
            <span className={`whitespace-nowrap px-2 py-0.5 rounded font-mono text-[10px] font-bold ${cfg.bannerBadge}`}>
              {cfg.liveBadgeText}
            </span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 p-3.5 bg-gray-50 border border-canvas-line rounded-2xl text-xs text-gray-700">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-gray-500 shrink-0" />
              <span>{cfg.demoText}</span>
            </div>
            <span className="px-2 py-0.5 bg-gray-200 text-gray-700 rounded font-mono text-[10px] font-bold">
              DEMO METRICS
            </span>
          </div>
        )}

        {role === 'Administrator' ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard title="Total Disclosures" value={totalInventions} subtitle="Campus Portfolio" icon={FileText} colorScheme="rose" />
            <StatCard title="Approved Filings" value={approvedCount} subtitle="Technical Clearance" icon={Scale} colorScheme="amber" />
            <StatCard title="Cleared for IPO" value={clearedCount} subtitle="Form 1/2 Ready" icon={TrendingUp} colorScheme="emerald" />
            <StatCard title="In-Review & Drafts" value={submittedCount + draftCount} subtitle="Pipeline Inventions" icon={Users} colorScheme="blue" />
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard title="Total Inventions" value={totalInventions} subtitle="Accessible Portfolio" icon={Scale} colorScheme="amber" />
            <StatCard title="Cleared for Filing" value={clearedCount} subtitle="Form 1/2 Eligible" icon={Award} colorScheme="emerald" />
            <StatCard title="Pending Clearance" value={pendingClearanceCount} subtitle="Prior Art Assessment" icon={BarChart3} colorScheme="purple" />
            <StatCard title="Clearance Objections" value={rejectedClearanceCount} subtitle="Non-patentable Subject" icon={TrendingUp} colorScheme="blue" />
          </div>
        )}

        {role === 'Administrator' && <PatentReportPanel />}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="bg-white rounded-2xl border border-canvas-line shadow-sm p-6 space-y-4 text-xs">
            <h3 className="text-sm font-bold text-gray-900 border-b border-gray-100 pb-2">
              {cfg.distributionTitle}
            </h3>
            <div className="space-y-3 text-gray-700">
              {(role === 'Administrator'
                ? [
                    { label: 'Approved Disclosures', count: approvedCount, color: 'bg-emerald-600' },
                    { label: 'Submitted (Under Evaluation)', count: submittedCount, color: 'bg-blue-600' },
                    { label: 'In-Progress Drafts', count: draftCount, color: 'bg-amber-600' }
                  ]
                : [
                    { label: 'Cleared for Indian Patent Office Docketing', count: clearedCount, color: 'bg-emerald-600' },
                    { label: 'Assessment & Examination Pending', count: pendingClearanceCount, color: 'bg-purple-600' }
                  ]
              ).map((bar) => (
                <div key={bar.label}>
                  <div className="flex justify-between font-semibold mb-1">
                    <span>{bar.label}</span>
                    <span>{bar.count} {cfg.unit}</span>
                  </div>
                  <div className="w-full bg-gray-100 h-2.5 rounded-full overflow-hidden">
                    <div
                      className={`${bar.color} h-full rounded-full transition-all duration-500`}
                      style={{ width: `${totalInventions > 0 ? (bar.count / totalInventions) * 100 : 0}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-canvas-line shadow-sm p-6 space-y-4 text-xs">
            <h3 className="text-sm font-bold text-gray-900 border-b border-gray-100 pb-2">
              {cfg.complianceTitle}
            </h3>
            <div className="space-y-2 text-gray-600 leading-relaxed">
              <p>&bull; <strong>Authoritative Data:</strong> Metrics computed via <code>public.list_disclosures_v1</code> under PostgreSQL least privilege.</p>
              <p>&bull; <strong>Access Isolation:</strong> Export generates RFC 4180 CSV restricted to authorized roles and assignments.</p>
              <p>&bull; <strong>Confidentiality Protection:</strong> Storage paths, quarantine UUIDs, and nonces are stripped from reports.</p>
            </div>
          </div>
        </div>
      </div>
    </PortalShell>
  );
}
