import React from 'react';
import Link from 'next/link';
import { InnovationSeal } from './InnovationSeal';

const DEVELOPERS = [
  { name: 'Amit Srivastava', href: 'https://www.linkedin.com/in/amit-srivastava108/' },
  { name: 'Nipun Kulshrestha', href: 'https://www.linkedin.com/in/nipun-kulshrestha-816604288/' }
];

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
        <InnovationSeal />
      </div>
      <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-5 border-t border-primary-200/70 px-6 py-4 text-xs font-semibold text-gray-600 md:flex-row md:px-10">
        <p>© {year} Parul University IPR Cell. All rights reserved.</p>
        <div className="flex flex-col items-center gap-2 sm:flex-row sm:items-start" data-testid="footer-credits">
          <span className="text-[10px] uppercase tracking-widest text-gray-500 sm:pt-2.5">Developed &amp; designed by :</span>
          <ul className="flex flex-col gap-2">
            {DEVELOPERS.map((d) => (
              <li key={d.href}>
                <a
                  href={d.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group flex items-center gap-2 rounded-md border border-gray-300 bg-white px-3 py-1.5 text-[10px] uppercase tracking-widest transition-all duration-300 hover:border-blue-300 hover:bg-blue-50 hover:shadow-[0_0_15px_rgba(10,102,194,0.3)]"
                >
                  <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" className="fill-current text-gray-400 transition-colors group-hover:text-[#0A66C2]">
                    <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z" />
                  </svg>
                  <span className="font-bold text-gray-600 transition-colors group-hover:text-[#0A66C2]">{d.name}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </footer>
  );
}
