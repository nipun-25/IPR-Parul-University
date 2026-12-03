import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, afterEach } from 'vitest';
import { AppFooter } from '../src/components/layout/AppFooter';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Footer innovation seal', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;
  afterEach(() => { if (root) act(() => root?.unmount()); root = null; container?.remove(); container = null; });

  it('shows the patented seal once, with the Certified Portal badge inside the same moving element', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    await act(async () => { root = createRoot(container!); root.render(<AppFooter year={2026} />); });

    const seals = container.querySelectorAll('img[src="/images/patented-seal.png"]');
    expect(seals).toHaveLength(1);
    expect(seals[0].getAttribute('alt')).toBe('Patented Seal');
    expect(seals[0].className).toContain('w-40');
    expect(seals[0].className).toContain('mix-blend-multiply');
    expect(seals[0].className).toContain('opacity-90');

    // The seal and the badge share one parent, so they rotate and scale together.
    const badge = Array.from(container.querySelectorAll('span')).find((s) => s.textContent === 'Certified Portal')!;
    expect(badge).toBeTruthy();
    expect(badge.className).toContain('text-[#903636]');
    expect(badge.className).toContain('tracking-[0.3em]');
    expect(badge.closest('[data-testid="innovation-seal"] > div')).toBe(seals[0].parentElement);

    // The rest of the footer is unchanged.
    expect(container.textContent).toContain('© 2026 Parul University IPR Cell');
    expect(container.querySelectorAll('a').length).toBe(5);
  });

  it('credits the developers with LinkedIn links that open in a new tab, Amit first and Nipun under him', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    await act(async () => { root = createRoot(container!); root.render(<AppFooter year={2026} />); });

    const credits = container.querySelector('[data-testid="footer-credits"]')!;
    expect(credits.textContent).toContain('Developed & designed by');
    const links = Array.from(credits.querySelectorAll('a'));
    expect(links.map((a) => a.textContent)).toEqual(['Amit Srivastava', 'Nipun Kulshrestha']);
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      'https://www.linkedin.com/in/amit-srivastava108/',
      'https://www.linkedin.com/in/nipun-kulshrestha-816604288/'
    ]);
    for (const a of links) {
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    }
  });
});
