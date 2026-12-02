// Dependency-free security headers (a tiny subset of what helmet does).
const isProd = process.env.NODE_ENV === 'production';

// Optional extra origins for connect-src, only needed if this server serves the HTML but the API lives
// elsewhere (API_BASE on another origin). Space/comma separated, e.g. "https://api.example.com".
function extraConnectSources() {
  return (process.env.CSP_CONNECT_SRC || '')
    .split(/[\s,]+/)
    .filter((s) => /^[A-Za-z0-9.:\/*_-]+$/.test(s)); // drops anything that could break out of the directive
}

function buildCsp() {
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    // The HTML has inline style="" attributes. This allows only attributes, not <style> blocks.
    "style-src-attr 'unsafe-inline'",
    "img-src 'self'",
    "font-src 'self'",
    ["connect-src 'self'", ...extraConnectSources()].join(' '),
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

function securityHeaders() {
  const headers = {
    'Content-Security-Policy': buildCsp(),
    'X-Frame-Options': 'DENY', // legacy twin of frame-ancestors
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
  };
  if (isProd) headers['Strict-Transport-Security'] = 'max-age=15552000; includeSubDomains';
  return (req, res, next) => {
    res.set(headers);
    next();
  };
}

module.exports = { securityHeaders, buildCsp };
