import React from 'react';
import Link from 'next/link';
import { Mail, MapPin, Phone, Clock, ShieldCheck } from 'lucide-react';
import {
  CONFIDENTIALITY_NOTE, HOW_IT_WORKS, IP_TYPES, PATENT_JOURNEY, WHO_IT_IS_FOR, contactDetails, type ContactDetails
} from './landing-content';

const h2 = 'text-2xl font-bold text-gray-900';

/** Public home page for signed-out visitors. Static content only; no data from the portal. */
export function LandingPage({ contact = contactDetails(), year = new Date().getFullYear() }: { contact?: ContactDetails; year?: number }) {
  const hasContact = Boolean(contact.email || contact.phone || contact.address || contact.hours);
  return (
    <div className="min-h-screen bg-canvas text-gray-800" data-testid="landing">
      <header className="border-b border-canvas-line bg-white">
        <div className="max-w-6xl mx-auto px-4 py-4 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-3" aria-label="Parul University IPR Portal">{/* eslint-disable-next-line @next/next/no-img-element */}<img src="/images/parul-logo.png" alt="Parul University" className="h-9 w-auto" /><span className="hidden sm:block border-l border-canvas-lineStrong pl-3 text-sm font-black uppercase tracking-widest text-brand">IPR &amp; Patent Cell</span><span className="sr-only">Parul University IPR Portal</span></Link>
          <nav className="flex gap-2 text-sm font-semibold">
            <Link href="/login" data-testid="landing-signin-top" className="px-4 py-2 rounded-xl text-brand hover:bg-canvas-sand">Sign in</Link>
            <Link href="/register" className="px-4 py-2 rounded-xl bg-brand text-white hover:bg-brand-hover">Register</Link>
          </nav>
        </div>
      </header>

      <section className="bg-gradient-to-br from-brand-deeper to-brand text-white" data-testid="landing-hero">
        <div className="max-w-6xl mx-auto px-4 py-20 text-center space-y-6">
          <h1 className="text-4xl md:text-5xl font-extrabold leading-tight">Protect Your Ideas. Power Your Research at Parul University.</h1>
          <p className="max-w-3xl mx-auto text-lg text-white/85">Submit your invention disclosures online and track every step from initial review to patent grant with Parul University&apos;s IPR Cell.</p>
          <div className="flex justify-center gap-3">
            <Link href="/login" data-testid="landing-signin" className="px-6 py-3 rounded-xl bg-white text-brand font-bold hover:bg-canvas-sand">Sign in</Link>
            <Link href="/register" data-testid="landing-register" className="px-6 py-3 rounded-xl border border-white/60 font-bold hover:bg-white/10">Register</Link>
          </div>
        </div>
      </section>

      <section className="max-w-6xl mx-auto px-4 py-16 space-y-8" data-testid="landing-how">
        <h2 className={h2}>How it works</h2>
        <ol className="grid gap-4 md:grid-cols-5">
          {HOW_IT_WORKS.map((s, i) => (
            <li key={s.title} className="rounded-2xl border border-canvas-line p-4 space-y-2">
              <span className="w-8 h-8 rounded-full bg-brand text-white font-bold flex items-center justify-center text-sm">{i + 1}</span>
              <h3 className="font-bold text-gray-900">{s.title}</h3>
              <p className="text-sm text-gray-600">{s.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="bg-canvas-sand" data-testid="landing-journey">
        <div className="max-w-6xl mx-auto px-4 py-16 space-y-8">
          <h2 className={h2}>The patent journey</h2>
          <ol className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {PATENT_JOURNEY.map((s, i) => (
              <li key={s.title} className="rounded-2xl bg-white border border-canvas-line p-4 space-y-1">
                <p className="text-xs font-bold text-brand">Stage {i + 1}</p>
                <h3 className="font-bold text-gray-900">{s.title}</h3>
                <p className="text-sm text-gray-600">{s.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="max-w-6xl mx-auto px-4 py-16 space-y-8" data-testid="landing-ip-types">
        <h2 className={h2}>Types of intellectual property</h2>
        <div className="grid gap-4 md:grid-cols-2">
          {IP_TYPES.map((t) => (
            <article key={t.title} className="rounded-2xl border border-canvas-line p-5 space-y-1">
              <h3 className="font-bold text-gray-900">{t.title}</h3>
              <p className="text-sm text-gray-600">{t.text}</p>
            </article>
          ))}
        </div>
        <p className="text-xs text-gray-500">This is general information. This portal handles invention disclosures and patent applications; ask the IPR Cell about the other types.</p>
      </section>

      <section className="bg-canvas-sand" data-testid="landing-audience">
        <div className="max-w-6xl mx-auto px-4 py-16 space-y-8">
          <h2 className={h2}>Who it is for</h2>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {WHO_IT_IS_FOR.map((w) => (
              <article key={w.title} className="rounded-2xl bg-white border border-canvas-line p-5 space-y-1">
                <h3 className="font-bold text-gray-900">{w.title}</h3>
                <p className="text-sm text-gray-600">{w.text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="max-w-6xl mx-auto px-4 py-16 space-y-4" data-testid="landing-contact">
        <h2 className={h2}>Parul University IPR Cell</h2>
        {hasContact ? (
          <ul className="space-y-2 text-sm">
            {contact.email && <li className="flex items-center gap-2" data-testid="contact-email"><Mail className="w-4 h-4 text-brand" /><a className="text-brand font-semibold" href={`mailto:${contact.email}`}>{contact.email}</a></li>}
            {contact.phone && <li className="flex items-center gap-2" data-testid="contact-phone"><Phone className="w-4 h-4 text-brand" />{contact.phone}</li>}
            {contact.address && <li className="flex items-center gap-2" data-testid="contact-address"><MapPin className="w-4 h-4 text-brand" />{contact.address}</li>}
            {contact.hours && <li className="flex items-center gap-2" data-testid="contact-hours"><Clock className="w-4 h-4 text-brand" />{contact.hours}</li>}
          </ul>
        ) : (
          <p className="text-sm text-gray-600" data-testid="contact-fallback">Registered users can write to the IPR Cell from Help &amp; Support after signing in.</p>
        )}
      </section>

      <footer className="border-t border-canvas-line bg-canvas-footer">
        <div className="max-w-6xl mx-auto px-4 py-8 space-y-2 text-xs text-gray-600">
          <p className="flex items-start gap-2" data-testid="landing-confidentiality"><ShieldCheck className="w-4 h-4 shrink-0 text-emerald-700" />{CONFIDENTIALITY_NOTE}</p>
          <p data-testid="landing-copyright">Â© {year} Parul University IPR Cell. All rights reserved.</p>
        </div>
      </footer>
    </div>
  );
}

