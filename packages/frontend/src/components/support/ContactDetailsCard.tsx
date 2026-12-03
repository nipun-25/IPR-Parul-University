import React from 'react';
import { Globe, Mail, MapPin, Phone } from 'lucide-react';
import { contactDetails, type ContactDetails } from '../landing/landing-content';

const tile = 'flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary-50 text-brand';
const label = 'text-[10px] font-black uppercase tracking-widest text-gray-900';

/**
 * Office directory for the IPR Cell. Values come from the environment (see contactDetails); a row is shown only
 * when its value is set, and the whole card is omitted when none are.
 */
export function ContactDetailsCard({ contact = contactDetails() }: { contact?: ContactDetails }) {
  const { address, phone, email, hours } = contact;
  if (!address && !phone && !email) return null;
  return (
    <section data-testid="support-contact-details" className="relative overflow-hidden rounded-3xl border border-canvas-line bg-white p-6 shadow-float sm:p-8">
      <Globe aria-hidden="true" className="pointer-events-none absolute -bottom-16 -right-16 h-56 w-56 text-gray-100" strokeWidth={3} />
      <div className="relative space-y-6">
        <div>
          <p className="eyebrow">Office Directory</p>
          <h2 className="font-serif text-2xl font-bold italic text-gray-900 sm:text-3xl">Contact Details</h2>
        </div>
        <ul className="space-y-5">
          {address && (
            <li className="flex items-start gap-4" data-testid="contact-address">
              <span className={tile}><MapPin className="h-5 w-5" aria-hidden="true" /></span>
              <div className="min-w-0"><p className={label}>Address</p><p className="mt-1 text-sm font-medium uppercase leading-relaxed text-gray-500">{address}</p></div>
            </li>
          )}
          {phone && (
            <li className="flex items-start gap-4" data-testid="contact-phone">
              <span className={tile}><Phone className="h-5 w-5" aria-hidden="true" /></span>
              <div className="min-w-0"><p className={label}>Phone</p><a href={`tel:${phone.replace(/[^+\d]/g, '')}`} className="mt-1 block text-sm font-black tracking-wide text-gray-800 hover:text-brand">{phone}</a></div>
            </li>
          )}
          {email && (
            <li className="flex items-start gap-4" data-testid="contact-email">
              <span className={tile}><Mail className="h-5 w-5" aria-hidden="true" /></span>
              <div className="min-w-0"><p className={label}>Email</p><a href={`mailto:${email}`} className="mt-1 block break-all text-sm font-black text-brand hover:underline">{email}</a></div>
            </li>
          )}
          {hours && <li className="pl-16 text-xs text-gray-500" data-testid="contact-hours">{hours}</li>}
        </ul>
      </div>
    </section>
  );
}
