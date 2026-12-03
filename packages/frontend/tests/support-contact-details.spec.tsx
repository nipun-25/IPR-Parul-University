import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ContactDetailsCard } from '../src/components/support/ContactDetailsCard';

const FULL = { address: 'Central IPR Cell Office, Parul University Campus, Vadodara, Gujarat', phone: '+91 8200366804', email: 'ipr.cell@paruluniversity.ac.in', hours: '' };

describe('ContactDetailsCard', () => {
  it('shows address, a tel link and a mailto link', () => {
    const html = renderToStaticMarkup(<ContactDetailsCard contact={FULL} />);
    expect(html).toContain('Office Directory');
    expect(html).toContain('Contact Details');
    expect(html).toContain('Vadodara, Gujarat');
    expect(html).toContain('href="tel:+918200366804"');
    expect(html).toContain('href="mailto:ipr.cell@paruluniversity.ac.in"');
    expect(html).not.toContain('contact-hours');
  });

  it('leaves out rows that are not set and renders nothing when all are empty', () => {
    const partial = renderToStaticMarkup(<ContactDetailsCard contact={{ ...FULL, address: '', phone: '' }} />);
    expect(partial).toContain('contact-email');
    expect(partial).not.toContain('contact-phone');
    expect(partial).not.toContain('contact-address');
    expect(renderToStaticMarkup(<ContactDetailsCard contact={{ address: '', phone: '', email: '', hours: '' }} />)).toBe('');
  });
});
