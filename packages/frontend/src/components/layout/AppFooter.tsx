import React from 'react';
import Link from 'next/link';

/**
 * Shared footer (reference Footer.jsx: logo + mandate, resources, compliance, seal, copyright bar).
 * Only links to pages that exist in this portal are shown, so there are no dead links.
 */
export function AppFooter({ year = new Date().getFullYear() }: { year?: number }) {
  return (
    <footer className="border-t border-primary-200 bg-canvas-footer" data-testid="app-footer">
      <div className="mx-auto grid max-w-7xl gap-10 px-6 py-10 md:grid-cols-3 md:px-10">
        <div className="space-y-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/images/parul-logo.png" alt="Parul University" className="h-10 w-auto" />
          <p className="max-w-xs text-sm font-medium text-gray-600">
            The IPR Cell helps Parul University researchers disclose, protect and track their inventions.
          </p>
        </div>
        <div className="space-y-3">
          <p className="eyebrow">Portal</p>
          <ul className="space-y-2 text-sm font-semibold text-gray-700">
            <li><Link href="/" className="hover:text-brand">Home</Link></li>
            <li><Link href="/login" className="hover:text-brand">Sign in</Link></li>
            <li><Link href="/register" className="hover:text-brand">Register</Link></li>
          </ul>
        </div>
        <div className="flex items-start md:justify-end">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/images/patented-seal.png"
            alt=""
            aria-hidden="true"
            className="h-32 w-32 -rotate-[15deg] object-contain mix-blend-multiply"
          />
        </div>
      </div>
      <div className="border-t border-primary-200/70 px-6 py-4 text-center text-xs font-semibold text-gray-600 md:px-10">
        © {year} Parul University IPR Cell. All rights reserved.
      </div>
    </footer>
  );
}
