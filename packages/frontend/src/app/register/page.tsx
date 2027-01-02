'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { User, Mail, Lock, CheckCircle2, AlertCircle, Eye, EyeOff } from 'lucide-react';

const INSTITUTIONAL_EMAIL_REGEX = /^[^@]+@paruluniversity\.ac\.in$/;
const PASSWORD_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*[\d\W]).{8,128}$/;

export default function RegisterPage() {
  const [role, setRole] = useState<'Student' | 'Faculty' | ''>('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [status, setStatus] = useState<'idle' | 'submitting' | 'success' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (role !== 'Student' && role !== 'Faculty') {
      setStatus('error');
      setErrorMessage('Please select an account type (Student or Faculty).');
      return;
    }

    if (!fullName.trim() || !email.trim() || !password) {
      setStatus('error');
      setErrorMessage('Please fill in all required fields.');
      return;
    }

    const normalizedEmail = email.trim().toLowerCase();
    if (!INSTITUTIONAL_EMAIL_REGEX.test(normalizedEmail)) {
      setStatus('error');
      setErrorMessage('Only official institutional email addresses ending with @paruluniversity.ac.in are allowed.');
      return;
    }

    if (!PASSWORD_REGEX.test(password)) {
      setStatus('error');
      setErrorMessage('Password must be 8–128 characters and include uppercase, lowercase, and a number or symbol.');
      return;
    }

    if (password !== confirmPassword) {
      setStatus('error');
      setErrorMessage('Passwords do not match.');
      return;
    }

    if (!termsAccepted) {
      setStatus('error');
      setErrorMessage('You must agree to the Parul University Intellectual Property Rights Policy.');
      return;
    }

    setStatus('submitting');
    setErrorMessage('');

    try {
      const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:4000';
      const csrfRes = await fetch(`${backendUrl}/api/v1/auth/csrf`, { credentials: 'include' });
      if (!csrfRes.ok) {
        setStatus('error');
        setErrorMessage('Unable to initialize registration security token. Please try again.');
        return;
      }
      const csrfData = await csrfRes.json();

      const res = await fetch(`${backendUrl}/api/v1/auth/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfData.csrfToken || ''
        },
        credentials: 'include',
        body: JSON.stringify({
          email: normalizedEmail,
          password,
          fullName: fullName.trim(),
          role
        })
      });

      const data = await res.json();
      if (res.ok && data.success) {
        setStatus('success');
      } else {
        setStatus('error');
        setErrorMessage(data.detail || data.message || 'Registration failed. Please verify your institutional details.');
      }
    } catch {
      setStatus('error');
      setErrorMessage('Network error. Unable to contact registration service.');
    }
  };

  return (
    <div className="min-h-screen bg-canvas flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md text-center">
        <Link href="/login" className="inline-flex items-center gap-2 mb-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-brand to-brand-deeper text-white font-bold flex items-center justify-center text-lg shadow-md">
            PU
          </div>
        </Link>
        <h1 className="text-2xl font-extrabold text-gray-900 tracking-tight">
          IPR Portal Registration
        </h1>
        <p className="mt-1 text-xs text-gray-500">
          Parul University Intellectual Property Rights Cell
        </p>
      </div>

      <div className="mt-6 sm:mx-auto sm:w-full sm:max-w-lg">
        <div className="bg-white py-8 px-6 shadow-xl shadow-blue-900/5 sm:rounded-2xl border border-gray-100">
          {status === 'success' ? (
            <div className="text-center space-y-4 py-4" data-testid="registration-success">
              <div className="w-14 h-14 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto shadow-inner">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <h2 className="text-lg font-bold text-gray-900">Registration Successful!</h2>
              <p className="text-xs text-gray-600 leading-relaxed max-w-sm mx-auto">
                Your <strong>{role}</strong> account for <strong className="text-gray-900">{email}</strong> is now active.
                A confirmation email has been sent, and you can log in immediately.
              </p>
              <div className="pt-4">
                <Link
                  href="/login"
                  className="inline-block w-full py-2.5 px-4 bg-brand hover:bg-brand-hover text-white text-xs font-semibold rounded-lg shadow-sm transition"
                  data-testid="proceed-to-login"
                >
                  Log In Now
                </Link>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4" data-testid="register-form">
              {status === 'error' && (
                <div role="alert" data-testid="register-error" className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2.5 text-xs text-rose-700">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <div>
                <label htmlFor="account-role" className="block text-xs font-semibold text-gray-700 mb-1">
                  Account Type *
                </label>
                <select
                  id="account-role"
                  required
                  value={role}
                  onChange={(e) => setRole(e.target.value as 'Student' | 'Faculty' | '')}
                  data-testid="role-select"
                  className="w-full px-3 py-2 text-xs border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand bg-white"
                >
                  <option value="">Select account type...</option>
                  <option value="Student">Student</option>
                  <option value="Faculty">Faculty</option>
                </select>
              </div>

              <div>
                <label htmlFor="full-name" className="block text-xs font-semibold text-gray-700 mb-1">
                  Full Name *
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="full-name"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Full name as per university records"
                    data-testid="fullname-input"
                    className="w-full pl-9 pr-3 py-2 text-xs border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="email" className="block text-xs font-semibold text-gray-700 mb-1">
                  Institutional Email *
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@paruluniversity.ac.in"
                    data-testid="email-input"
                    className="w-full pl-9 pr-3 py-2 text-xs border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="password" className="block text-xs font-semibold text-gray-700 mb-1">
                    Password *
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Min. 8 characters"
                      data-testid="password-input"
                      className="w-full pl-9 pr-9 py-2 text-xs border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="confirm-password" className="block text-xs font-semibold text-gray-700 mb-1">
                    Confirm Password *
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="confirm-password"
                      type={showConfirmPassword ? 'text' : 'password'}
                      required
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      data-testid="confirm-password-input"
                      className="w-full pl-9 pr-9 py-2 text-xs border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((v) => !v)}
                      aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                    >
                      {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-2 pt-2">
                <input
                  type="checkbox"
                  id="terms"
                  checked={termsAccepted}
                  onChange={(e) => setTermsAccepted(e.target.checked)}
                  data-testid="terms-checkbox"
                  className="mt-0.5 rounded border-gray-300 text-brand focus:ring-brand/40"
                />
                <label htmlFor="terms" className="text-[11px] text-gray-600 leading-tight">
                  I agree to the Parul University Intellectual Property Rights Policy and confirm that all
                  invention disclosures will be submitted truthfully under institutional guidelines.
                </label>
              </div>

              <button
                type="submit"
                disabled={status === 'submitting'}
                data-testid="register-submit-button"
                className="w-full py-2.5 px-4 bg-brand hover:bg-brand-hover text-white text-xs font-semibold rounded-lg shadow-sm transition disabled:opacity-50 mt-2"
              >
                {status === 'submitting' ? 'Registering...' : 'Register'}
              </button>

              <div className="text-center pt-2">
                <span className="text-xs text-gray-500">Already registered? </span>
                <Link href="/login" className="text-xs font-semibold text-brand hover:text-brand">
                  Sign In
                </Link>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
