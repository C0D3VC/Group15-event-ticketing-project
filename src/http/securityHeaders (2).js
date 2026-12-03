// Build 9: HTTP security headers applied to every response.
//
// Disallows inline scripts via Content-Security-Policy, stops MIME-sniffing,
// prevents clickjacking frames, and restricts referrer leakage.

const APP_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

// /docs loads Scalar from jsdelivr to render /openapi.json, still with no inline scripts.
const DOCS_CSP = [
  "default-src 'self'",
  "script-src 'self' https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data:",
  "connect-src 'self' https://cdn.jsdelivr.net",
  "frame-ancestors 'none'",
  "base-uri 'self'",
].join('; ');

export function getSecurityHeaders(pathname = '/') {
  const isDocs = pathname === '/docs' || pathname === '/docs.html';
  return {
    'content-security-policy': isDocs ? DOCS_CSP : APP_CSP,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'x-frame-options': 'DENY',
  };
}

export function applySecurityHeaders(response, pathname = '/') {
  for (const [header, value] of Object.entries(getSecurityHeaders(pathname))) {
    response.setHeader(header, value);
  }
}
