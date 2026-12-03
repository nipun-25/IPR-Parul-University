import { describe, it, expect } from 'vitest';
// @ts-expect-error plain ES module shared with next.config.mjs
import { securityHeaders } from '../security-headers.mjs';

const asMap = (list: Array<{ key: string; value: string }>) => Object.fromEntries(list.map((h) => [h.key, h.value]));

describe('security headers', () => {
  it('locks pages down in production and lets the browser reach only the portal and its API', () => {
    const h = asMap(securityHeaders({ production: true, backendUrl: 'https://api.example.test/base' }));
    expect(h['X-Frame-Options']).toBe('DENY');
    expect(h['X-Content-Type-Options']).toBe('nosniff');
    expect(h['Strict-Transport-Security']).toBe('max-age=31536000');
    const csp = h['Content-Security-Policy'];
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp.endsWith("connect-src 'self' https://api.example.test")).toBe(true);
    expect(csp).not.toContain('unsafe-eval');
  });

  it('allows hot reload in development and sends no HSTS', () => {
    const h = asMap(securityHeaders({ production: false }));
    expect(h['Strict-Transport-Security']).toBeUndefined();
    expect(h['Content-Security-Policy']).toContain("'unsafe-eval'");
    expect(h['Content-Security-Policy']).toContain("connect-src 'self' http://localhost:4000 ws:");
  });
});
