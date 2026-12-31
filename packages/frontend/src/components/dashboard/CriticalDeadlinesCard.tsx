'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Clock, X } from 'lucide-react';

export interface DeadlineCaseItem {
  id: string;
  disclosureId?: string;
  trackingNumber?: string | null;
  title?: string;
  currentStage: string;
  updatedAt: string;
  hearingAt?: string | null;
}

interface Props {
  role: 'Administrator' | 'Legal' | 'Student' | 'Faculty';
  cases: DeadlineCaseItem[];
}

const STAGE_THRESHOLDS: Record<string, { days: number; label: string }> = {
  CELL_REVIEW: { days: 6, label: 'Cell Review' },
  DRAFTING: { days: 7, label: 'Drafting' },
  FILING: { days: 5, label: 'Filing' },
  FER: { days: 90, label: 'FER Reply' }
};

export function CriticalDeadlinesCard({ role, cases }: Props) {
  const [showAll, setShowAll] = useState(false);
  const now = Date.now();
  const items: Array<{
    key: string;
    tracking: string;
    stageLabel: string;
    badge: string;
    urgent: boolean;
    href: string;
  }> = [];

  for (const c of cases) {
    const href =
      role === 'Administrator'
        ? `/admin/disclosures/${encodeURIComponent(c.disclosureId || c.id)}`
        : role === 'Legal'
          ? `/legal/patents/${encodeURIComponent(c.id)}`
          : `/${role === 'Student' ? 'student' : 'faculty'}/tracking${c.trackingNumber ? `?tracking=${encodeURIComponent(c.trackingNumber)}` : ''}`;
    const tracking = c.trackingNumber || '—';

    if (role === 'Student' || role === 'Faculty') {
      if (c.currentStage === 'REVISION_REQUESTED') {
        items.push({
          key: `${c.id}-rev`,
          tracking,
          stageLabel: 'Revision Requested',
          badge: 'Action Required',
          urgent: true,
          href
        });
      } else if (c.currentStage === 'FER') {
        const daysElapsed = Math.floor((now - new Date(c.updatedAt).getTime()) / 86400000);
        if (daysElapsed >= 90) {
          items.push({
            key: `${c.id}-fer`,
            tracking,
            stageLabel: 'FER Stage',
            badge: `${daysElapsed}d in FER`,
            urgent: true,
            href
          });
        }
      } else if (c.currentStage === 'HEARING' && c.hearingAt) {
        const daysUntil = Math.ceil((new Date(c.hearingAt).getTime() - now) / 86400000);
        if (daysUntil >= 0 && daysUntil <= 7) {
          items.push({
            key: `${c.id}-hearing`,
            tracking,
            stageLabel: 'Hearing',
            badge: daysUntil === 0 ? 'Today' : `${daysUntil}d left`,
            urgent: daysUntil <= 1,
            href
          });
        }
      }
      continue;
    }

    if (c.currentStage === 'HEARING' && c.hearingAt) {
      const daysUntil = Math.ceil((new Date(c.hearingAt).getTime() - now) / 86400000);
      if (daysUntil >= 0 && daysUntil <= 7) {
        items.push({
          key: `${c.id}-hearing`,
          tracking,
          stageLabel: 'Hearing',
          badge: daysUntil === 0 ? 'Today' : `${daysUntil}d left`,
          urgent: daysUntil <= 1,
          href
        });
      }
      continue;
    }

    const rule = STAGE_THRESHOLDS[c.currentStage];
    if (!rule) continue;
    const daysElapsed = Math.floor((now - new Date(c.updatedAt).getTime()) / 86400000);
    if (daysElapsed >= rule.days) {
      items.push({
        key: `${c.id}-${c.currentStage}`,
        tracking,
        stageLabel: rule.label,
        badge: `${daysElapsed}d pending`,
        urgent: daysElapsed >= rule.days + 1,
        href
      });
    }
  }

  return (
    <section className="bg-white rounded-2xl border border-gray-200 shadow-sm p-6 space-y-4">
      <div className="flex items-center justify-between border-b border-gray-100 pb-3">
        <div className="flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-600" />
          <div>
            <h2 className="text-base font-bold text-gray-900">Critical Deadlines</h2>
            <p className="text-xs text-gray-500">Overdue stage reviews, FER replies, and upcoming hearings</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
            {items.length} Due
          </span>
          {items.length > 0 && (
            <button
              type="button"
              onClick={() => setShowAll(true)}
              className="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-gray-700 bg-gray-100 hover:bg-gray-200 transition"
            >
              View all
            </button>
          )}
        </div>
      </div>

      {items.length === 0 ? (
        <div className="py-4 text-center text-xs text-gray-400 flex items-center justify-center gap-1.5">
          <Clock className="w-3.5 h-3.5" /> No critical deadlines right now.
        </div>
      ) : (
        <div className="divide-y divide-gray-100">
          {items.slice(0, 3).map((item) => (
            <div key={item.key} className="py-2.5 flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="font-mono font-semibold text-gray-800 whitespace-nowrap">{item.tracking}</span>
                <span className="text-gray-500 truncate">{item.stageLabel}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                    item.urgent
                      ? 'bg-rose-50 text-rose-700 border border-rose-200'
                      : 'bg-amber-50 text-amber-700 border border-amber-200'
                  }`}
                >
                  {item.badge}
                </span>
                <Link
                  href={item.href}
                  className="px-2.5 py-1 font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg border border-rose-200 transition"
                >
                  View
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}

      {showAll && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setShowAll(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-gray-100 pb-2">
              <h3 className="text-sm font-bold text-gray-900">All Critical Deadlines ({items.length})</h3>
              <button
                type="button"
                onClick={() => setShowAll(false)}
                className="p-1 text-gray-400 hover:text-gray-600 rounded-lg"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="divide-y divide-gray-100 max-h-80 overflow-y-auto">
              {items.map((item) => (
                <div key={item.key} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="font-mono font-semibold text-gray-800 whitespace-nowrap">{item.tracking}</span>
                    <span className="text-gray-500 truncate">{item.stageLabel}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                        item.urgent
                          ? 'bg-rose-50 text-rose-700 border border-rose-200'
                          : 'bg-amber-50 text-amber-700 border border-amber-200'
                      }`}
                    >
                      {item.badge}
                    </span>
                    <Link
                      href={item.href}
                      onClick={() => setShowAll(false)}
                      className="px-2.5 py-1 font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg border border-rose-200 transition"
                    >
                      View
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
