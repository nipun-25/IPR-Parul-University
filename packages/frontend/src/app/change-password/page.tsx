
'use client';

import React, { FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

type PortalUser = {
  id: string;
  email: string;
  fullName: string;
  activeRoles: string[];
  legalClassification?: string | null;
  mustChangePassword: boolean;
};

const ROLE_DASHBOARD_MAP: Record<string, string> = {
  Student: '/student/dashboard',
  Faculty: '/faculty/dashboard',
  Legal: '/legal/dashboard',
  Administrator: '/admin/dashboard'
};

export default function ChangePasswordPage() {
  const router = useRouter();

  const [user, setUser] = useState<PortalUser | null>(null);
  const [csrfToken, setCsrfToken] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    let active = true;

    async function validateSession() {
      try {
        const response = await fetch('/api/bff/auth/session', {
          method: 'GET',
          credentials: 'same-origin',
          cache: 'no-store'
        });

        const data = await response.json().catch(() => null);

        if (!active) return;

        if (!response.ok || !data?.authenticated || !data?.user) {
          router.replace('/login');
          return;
        }

        // Anyone signed in may change their password; only temporary passwords are forced here at sign-in.
        setUser(data.user);
        setCsrfToken(data.csrfToken || '');
      } catch {
        if (active) {
          setError('Unable to validate your session. Please try again.');
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    validateSession();

    return () => {
      active = false;
    };
  }, [router]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setError('');
    setSuccess('');

    if (!currentPassword || !newPassword || !confirmPassword) {
      setError('Please complete all password fields.');
      return;
    }

    if (newPassword.length < 8 || newPassword.length > 128) {
      setError('Your new password must contain between 8 and 128 characters.');
      return;
    }

    if (
      !/[A-Z]/.test(newPassword) ||
      !/[a-z]/.test(newPassword) ||
      !/(?:[0-9]|[^A-Za-z0-9])/.test(newPassword)
    ) {
      setError(
        'Your new password must include an uppercase letter, a lowercase letter, and a number or symbol.'
      );
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('The new password and confirmation do not match.');
      return;
    }

    if (newPassword === currentPassword) {
      setError('Your new password must be different from your current password.');
      return;
    }

    if (!csrfToken) {
      setError('Your security token is missing. Please sign in again.');
      return;
    }

    setSubmitting(true);

    try {
      const response = await fetch('/api/bff/auth/change-password', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken
        },
        body: JSON.stringify({
          currentPassword,
          newPassword
        })
      });

      const data = await response.json().catch(() => null);

      if (!response.ok || !data?.success) {
        setError(
          data?.detail ||
          data?.message ||
          (typeof data?.error === 'string' ? data.error : null) ||
          'Unable to change your password. Please check your current password and try again.'
        );
        return;
      }

      if (data.csrfToken) {
        setCsrfToken(data.csrfToken);
      }

      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setSuccess('Your password has been changed successfully.');

      const roles: string[] = Array.isArray(data.user?.activeRoles)
        ? data.user.activeRoles
        : user?.activeRoles || [];

      const targetRole = roles.find((r) => Boolean(ROLE_DASHBOARD_MAP[r]));
      const target = targetRole ? ROLE_DASHBOARD_MAP[targetRole] : null;

      // A voluntary change stays here so the confirmation can be read.
      if (!user?.mustChangePassword) return;

      if (target) {
        router.replace(target);
      } else {
        setError(
          'Password changed, but your dashboard could not be determined. Please contact an administrator.'
        );
      }
    } catch {
      setError('Unable to contact the server. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-slate-950 text-white">
        <p>Verifying your session...</p>
      </main>
    );
  }

  if (!user) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-slate-950 text-white">
        <p>{error || 'Redirecting...'}</p>
      </main>
    );
  }

  const temporary = user.mustChangePassword;
  const profileRole = user.activeRoles.find((r) => Boolean(ROLE_DASHBOARD_MAP[r]));
  const profileHref = profileRole ? ROLE_DASHBOARD_MAP[profileRole].replace('/dashboard', '/profile') : '/';

  return (
    <main className="min-h-screen flex items-center justify-center bg-slate-950 px-4 py-10 text-white">
      <section className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-xl sm:p-8">
        <div className="mb-6">
          <p className="mb-2 text-sm font-semibold uppercase tracking-wider text-orange-400">
            Account security
          </p>

          <h1 className="text-2xl font-bold">
            Change your password
          </h1>

          <p className="mt-3 text-sm leading-6 text-slate-300">
            {temporary
              ? `Welcome, ${user.fullName}. Your account is using a temporary password. You must create a new password before accessing the portal.`
              : `Welcome, ${user.fullName}. Changing your password signs out your other devices.`}
          </p>

          <p className="mt-2 text-sm text-slate-400">
            {user.email}
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-4 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-300"
          >
            {error}
          </div>
        )}

        {success && (
          <div
            role="status"
            className="mb-4 rounded-lg border border-green-500/40 bg-green-500/10 p-3 text-sm text-green-300"
          >
            {success}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5">
          <div>
            <label htmlFor="currentPassword" className="mb-2 block text-sm font-medium">
              {temporary ? 'Current temporary password' : 'Current password'}
            </label>
            <input
              id="currentPassword"
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
              maxLength={128}
              required
              className="w-full rounded-lg border border-slate-600 bg-slate-800 px-4 py-3 text-white outline-none focus:border-orange-400"
            />
          </div>

          <div>
            <label htmlFor="newPassword" className="mb-2 block text-sm font-medium">
              New password
            </label>
            <input
              id="newPassword"
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              minLength={8}
              maxLength={128}
              required
              className="w-full rounded-lg border border-slate-600 bg-slate-800 px-4 py-3 text-white outline-none focus:border-orange-400"
            />
          </div>

          <div>
            <label htmlFor="confirmPassword" className="mb-2 block text-sm font-medium">
              Confirm new password
            </label>
            <input
              id="confirmPassword"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              maxLength={128}
              required
              className="w-full rounded-lg border border-slate-600 bg-slate-800 px-4 py-3 text-white outline-none focus:border-orange-400"
            />
          </div>

          <div className="rounded-lg bg-slate-800 p-3 text-xs leading-5 text-slate-300">
            Your password must be 8–128 characters and include at least one
            uppercase letter, one lowercase letter, and one number or symbol.
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-orange-500 px-4 py-3 font-semibold text-white transition hover:bg-orange-600 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? 'Changing password...' : 'Change password'}
          </button>
        </form>

        {!temporary && (
          <Link href={profileHref} data-testid="change-password-back" className="mt-4 block py-2 text-center text-sm font-semibold text-orange-400 hover:text-orange-300">
            Back to my profile
          </Link>
        )}
      </section>
    </main>
  );
}
