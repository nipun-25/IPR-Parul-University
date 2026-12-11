'use client';

import React from 'react';
import Link from 'next/link';
import { AlertCircle, Building, Key, Mail, Shield, User } from 'lucide-react';
import { PortalShell } from '../layout/PortalShell';
import { usePortalSession } from '../session/usePortalSession';

export type ProfileRole = 'Student' | 'Faculty' | 'Legal' | 'Administrator';

const SLUG: Record<ProfileRole, string> = { Student: 'student', Faculty: 'faculty', Legal: 'legal', Administrator: 'admin' };
const CLASSIFICATION: Record<string, string> = { INTERNAL: 'Internal Legal officer', EXTERNAL: 'External Legal counsel' };

/**
 * The signed-in user's real account details. Name and e-mail come from the account the Administrator or the
 * registration created, so they are shown read-only; the one thing a user changes here is their password.
 */
export function ProfileView({ role }: { role: ProfileRole }) {
  const session = usePortalSession(role);
  const user = session.status === 'ready' ? session.user : null;
  const initials = user ? user.fullName.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('') : '';

  return (
    <PortalShell role={role} currentPath={`/${SLUG[role]}/profile`} title="My Profile" subtitle="Your account details and password"
      isBackendConnected={session.status === 'ready'} user={user ? { fullName: user.fullName, email: user.email } : null}>
      {session.status === 'error' && (
        <div role="alert" data-testid="profile-error" className="bg-rose-50 border border-rose-200 rounded-2xl p-4 text-xs text-rose-700 flex items-center gap-2"><AlertCircle className="w-4 h-4 shrink-0" />{session.message}</div>
      )}
      {session.status === 'loading' && <p className="text-xs text-gray-500" data-testid="profile-loading">Loading…</p>}
      {user && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 text-xs">
          <section className="bg-white rounded-2xl border border-canvas-line shadow-sm p-6 text-center space-y-2" data-testid="profile-card">
            <div className="w-20 h-20 rounded-full bg-gradient-to-br from-brand to-brand-deeper text-white font-bold flex items-center justify-center text-2xl mx-auto shadow-md">{initials || <User className="w-8 h-8" />}</div>
            <h2 className="text-lg font-bold text-gray-900" data-testid="profile-name">{user.fullName}</h2>
            <div className="flex flex-wrap justify-center gap-1.5">
              {user.activeRoles.map((r) => <span key={r} className="px-3 py-1 bg-primary-100 text-primary-800 font-semibold rounded-full" data-testid="profile-role">{r}</span>)}
            </div>
          </section>

          <section className="xl:col-span-2 space-y-6">
            <div className="bg-white rounded-2xl border border-canvas-line shadow-sm p-6 space-y-3" data-testid="profile-details">
              <h3 className="text-base font-bold text-gray-900">Account details</h3>
              <dl className="space-y-3">
                <div className="flex items-center gap-2"><Mail className="w-4 h-4 text-gray-400" /><dt className="w-16 shrink-0 text-gray-500 sm:w-28">E-mail</dt><dd className="min-w-0 font-semibold text-gray-900 [overflow-wrap:anywhere]" data-testid="profile-email">{user.email}</dd></div>
                <div className="flex items-center gap-2"><User className="w-4 h-4 text-gray-400" /><dt className="w-16 shrink-0 text-gray-500 sm:w-28">Name</dt><dd className="font-semibold text-gray-900">{user.fullName}</dd></div>
                {role === 'Legal' && user.legalClassification && (
                  <div className="flex items-center gap-2"><Building className="w-4 h-4 text-gray-400" /><dt className="w-16 shrink-0 text-gray-500 sm:w-28">Legal type</dt><dd className="font-semibold text-gray-900" data-testid="profile-legal-type">{CLASSIFICATION[user.legalClassification] ?? user.legalClassification}</dd></div>
                )}
              </dl>
              <p className="text-gray-500">Name and e-mail are part of your account. Ask an Administrator if either needs correcting.</p>
            </div>

            <div className="bg-white rounded-2xl border border-canvas-line shadow-sm p-6 space-y-3" data-testid="profile-security">
              <h3 className="text-base font-bold text-gray-900 flex items-center gap-2"><Shield className="w-4 h-4 text-emerald-600" />Password</h3>
              <p className="text-gray-600">Passwords are stored hashed (Argon2id) and are never shown. Change yours any time; you will need your current password.</p>
              <Link href="/change-password" data-testid="profile-change-password" className="inline-flex items-center gap-1.5 px-4 py-2 bg-brand hover:bg-brand-hover text-white font-semibold rounded-xl"><Key className="w-3.5 h-3.5" /> Change password</Link>
            </div>
          </section>
        </div>
      )}
    </PortalShell>
  );
}
