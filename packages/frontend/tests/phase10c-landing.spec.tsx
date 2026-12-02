import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import { LandingPage } from '../src/components/landing/LandingPage';
import { contactDetails, HOW_IT_WORKS, PATENT_JOURNEY, WHO_IT_IS_FOR } from '../src/components/landing/landing-content';

const none = { email: '', phone: '', address: '', hours: '' };
const html = (props: Parameters<typeof LandingPage>[0] = {}) => renderToStaticMarkup(<LandingPage contact={none} year={2031} {...props} />);

describe('Phase 10c: public landing page', () => {
  it('has the hero with Sign in and Register links to the real pages', () => {
    const h = html();
    expect(h).toContain('Protect Your Ideas. Power Your Research at Parul University.');
    expect(h).toMatch(/<a[^>]*data-testid="landing-signin"[^>]*>/);
    expect(h).toMatch(/<a(?=[^>]*href="\/login")(?=[^>]*data-testid="landing-signin")[^>]*>/);
    expect(h).toMatch(/<a(?=[^>]*href="\/register")(?=[^>]*data-testid="landing-register")[^>]*>/);
  });

  it('shows five steps, seven stages in order, four IP types and four audiences', () => {
    expect(HOW_IT_WORKS).toHaveLength(5);
    expect(PATENT_JOURNEY.map((s) => s.title)).toEqual(['Cell Review', 'Drafting', 'Filing', 'Publication', 'First Examination Report (FER)', 'Hearing', 'Grant']);
    expect(WHO_IT_IS_FOR).toHaveLength(4);
    const h = html();
    for (const t of ['Patent', 'Copyright', 'Trademark', 'Design']) expect(h).toContain(`>${t}</h3>`);
  });

  it('does not describe things the portal does not have', () => {
    const text = html().replace(/<[^>]+>/g, ' ');
    expect(text).not.toMatch(/Reviewer/i);
    expect(text).not.toMatch(/legal clearance/i);
    expect(text).not.toMatch(/verify inventor consents?/i);
  });

  it('leaves out contact details that were not supplied and says how to reach the IPR Cell instead', () => {
    const h = html();
    for (const id of ['contact-email', 'contact-phone', 'contact-address', 'contact-hours']) expect(h).not.toContain(id);
    expect(h).toContain('contact-fallback');
    expect(h).not.toMatch(/\[[A-Z ]+\]/);
  });

  it('shows only the contact details that are supplied', () => {
    const h = html({ contact: { ...none, email: 'iprcell@example.test', hours: 'Mon-Fri' } });
    expect(h).toContain('mailto:iprcell@example.test');
    expect(h).toContain('contact-hours');
    expect(h).not.toContain('contact-phone');
    expect(h).not.toContain('contact-fallback');
  });

  it('reads contact details from the environment and trims them', () => {
    expect(contactDetails({ NEXT_PUBLIC_IPR_CELL_EMAIL: ' a@b.c ', NEXT_PUBLIC_IPR_CELL_PHONE: '  ' })).toEqual({ email: 'a@b.c', phone: '', address: '', hours: '' });
  });

  it('has the confidentiality note and the current year in the footer', () => {
    const h = html();
    expect(h).toContain('strictly confidential');
    expect(h).toContain('© 2031 Parul University IPR Cell. All rights reserved.');
  });
});
