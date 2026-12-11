'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Lock, CheckCircle2, AlertCircle, ArrowLeft } from 'lucide-react';
import { consumeVerificationToken } from '../../utils/token-scrubber';
import { postWithPreAuthCsrf } from '../../utils/auth-post';

// Same rule the server applies (shared PASSWORD_REGEX).
const PASSWORD_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*[\d\W]).{8,128}$/;

export default function ResetPasswordPage() {
  // undefined = not read yet, null = the address had no usable token.
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const tokenRead = useRef(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [status, setStatus] = useState<'idle' | 'submitting' | 'success' | 'error'>('idle');
  const [message, setMessage] = useState('');

  useEffect(() => {
    // The token is consumed once; the ref stops React's double effect from discarding it.
    if (tokenRead.current) return;
    tokenRead.current = true;
    setToken(consumeVerificationToken());
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!PASSWORD_REGEX.test(password)) {
      setStatus('error');
      setMessage('Password must be 8–128 characters and include uppercase, lowercase, and a number or symbol.');
      return;
    }
    if (password !== confirmPassword) {
      setStatus('error');
      setMessage('Passwords do not match.');
      return;
    }

    setStatus('submitting');
    setMessage('');
    try {
      const { ok, data } = await postWithPreAuthCsrf('reset-password', { token, newPassword: password });
      if (ok) {
        setPassword('');
        setConfirmPassword('');
        setStatus('success');
      } else {
        setStatus('error');
        setMessage(data.detail || 'The password could not be changed. Please request a new link.');
      }
    } catch {
      setStatus('error');
      setMessage('Network error. Please check your connection and try again.');
    }
  };

  return (
    <div className="min-h-screen bg-canvas flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md text-center">
        <Link href="/" className="inline-flex items-center gap-2 mb-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-brand to-brand-deeper text-white font-bold flex items-center justify-center text-lg shadow-md">
            PU
          </div>
        </Link>
        <h2 className="text-2xl font-extrabold text-gray-900 tracking-tight">
          Reset Account Password
        </h2>
        <p className="mt-1 text-xs text-gray-500">
          Choose a new password for your account
        </p>
      </div>

      <div className="mt-6 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="bg-white py-8 px-6 shadow-xl shadow-blue-900/5 sm:rounded-2xl border border-gray-100">
          {status === 'success' ? (
            <div className="text-center space-y-4 py-3">
              <div className="w-12 h-12 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <h3 className="text-base font-bold text-gray-900">Password Reset Complete</h3>
              <p className="text-xs text-gray-600 leading-relaxed">
                Your password has been changed and you have been signed out everywhere. You can now log in with the new password.
              </p>
              <div className="pt-2">
                <Link
                  href="/login"
                  className="w-full block py-2.5 px-4 bg-brand hover:bg-brand-hover text-white text-xs font-semibold rounded-lg shadow-sm text-center transition"
                >
                  Proceed to Login &rarr;
                </Link>
              </div>
            </div>
          ) : token === null ? (
            <div className="text-center space-y-4 py-3" data-testid="reset-no-token">
              <p className="text-xs text-gray-600 leading-relaxed">
                Open this page from the link in your password reset email. If the link no longer works, request a new one.
              </p>
              <Link href="/forgot-password" className="inline-block text-xs font-semibold text-brand hover:underline">
                Request a new link
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {status === 'error' && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-center gap-2 text-xs text-rose-700">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{message}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  New Password (min. 8, with upper and lower case and a number or symbol)
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter new password"
                    aria-label="New password"
                    autoComplete="new-password"
                    className="w-full pl-9 pr-3 py-2 text-xs border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Confirm New Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Confirm new password"
                    aria-label="Confirm new password"
                    autoComplete="new-password"
                    className="w-full pl-9 pr-3 py-2 text-xs border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={status === 'submitting' || !token}
                className="w-full py-2.5 px-4 bg-brand hover:bg-brand-hover text-white text-xs font-semibold rounded-lg shadow-sm transition disabled:opacity-50"
              >
                {status === 'submitting' ? 'Updating Password...' : 'Update Password'}
              </button>

              <div className="text-center pt-2">
                <Link
                  href="/login"
                  className="inline-flex items-center gap-1 text-xs text-gray-500 hover:text-gray-800 font-medium"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Back to Login
                </Link>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
