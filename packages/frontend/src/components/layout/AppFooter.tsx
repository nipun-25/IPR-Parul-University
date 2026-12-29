import React from 'react';
import Link from 'next/link';
import { Globe } from 'lucide-react';
import { InnovationSeal } from './InnovationSeal';

const DEVELOPERS = [
  { name: 'Vilas Kachare', href: 'https://github.com/vilashkachare' },
  { name: 'Nipun Kulshrestha', href: 'https://portfolio-nipun.vercel.app/' },
  { name: 'Mahek Darji', href: 'https://github.com/Mahekdarji2005' }
];

/**
 * Shared footer (reference Footer.jsx: logo + mandate, resources, compliance, seal, copyright bar).
 * Only links to pages that exist in this portal are shown, so there are no dead links.
 */
export function AppFooter({ year = new Date().getFullYear(), libraryHref = '/login' }: { year?: number; libraryHref?: string }) {
  return (
    <footer className="border-t border-primary-200 bg-canvas-footer" data-testid="app-footer">
      <div className="mx-auto grid max-w-7xl gap-10 px-6 py-10 md:grid-cols-4 md:px-10">
        <div className="space-y-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/images/parul-logo.png" alt="Parul University" className="h-10 w-auto" />
          <p className="max-w-xs text-sm font-medium text-gray-600">
            The IPR Cell helps Parul University researchers disclose, protect and track their inventions.
          </p>
        </div>
        <div className="space-y-3">
          <p className="eyebrow">Resources</p>
          <ul className="space-y-2 text-sm font-semibold text-gray-700">
            <li><Link href={libraryHref} className="hover:text-brand">Institutional Policy</Link></li>
            <li><span>Filing Guidelines</span></li>
            <li><span>Disclosure Templates</span></li>
            <li><a href="https://ipindia.gov.in/" target="_blank" rel="noopener noreferrer" className="hover:text-brand">Patent Database</a></li>
          </ul>
        </div>
        <div className="space-y-3">
          <p className="eyebrow">Compliance</p>
          <ul className="space-y-2 text-sm font-semibold text-gray-700">
            <li><span>Privacy Protocol</span></li>
            <li><span>Data Security</span></li>
            <li><span>Terms of Service</span></li>
            <li><a href="mailto:iprcell@paruluniversity.ac.in" className="hover:text-brand">Contact Office</a></li>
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
                  <Globe aria-hidden="true" className="h-3 w-3 text-gray-400 transition-colors group-hover:text-[#0A66C2]" />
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
