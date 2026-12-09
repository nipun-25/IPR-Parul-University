/** Origin of the API the browser calls directly (sign-in and registration pages). */
function originOf(url) {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/**
 * Security headers sent on every page. Next.js renders inline bootstrap scripts, so scripts allow
 * 'unsafe-inline'; development additionally needs eval and websockets for hot reload.
 * @param {{ production: boolean, backendUrl?: string }} options
 */
export function securityHeaders({ production, backendUrl }) {
  const apiOrigin = originOf(backendUrl || 'http://localhost:4000');
  const csp = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    `script-src 'self' 'unsafe-inline'${production ? '' : " 'unsafe-eval'"}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    // The file viewer shows a PDF it has already downloaded from a blob: address.
    "frame-src 'self' blob:",
    ["connect-src 'self'", apiOrigin, production ? null : 'ws:'].filter(Boolean).join(' ')
  ].join('; ');

  const headers = [
    { key: 'Content-Security-Policy', value: csp },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'no-referrer' },
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' }
  ];
  // Browsers ignore this over plain HTTP; no includeSubDomains, as other University hosts share the domain.
  if (production) headers.push({ key: 'Strict-Transport-Security', value: 'max-age=31536000' });
  return headers;
}
