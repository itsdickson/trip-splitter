const path = require('path');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const { db, dbPath } = require('./db'); // creates schema on startup
const SqliteStore = require('./sessionStore');
const { errorHandler } = require('./middleware');
const { securityHeaders } = require('./security');

// TRUST_PROXY: number of proxy hops to trust ("1"), "0"/"false" for none, or any value Express accepts
// ("loopback", a CIDR list). "true" is mapped to 1, never to "trust everything" (X-Forwarded-For is spoofable).
function parseTrustProxy(raw) {
  const v = (raw || '').trim();
  if (/^(|0|false|no|off)$/i.test(v)) return false;
  if (/^(true|yes|on)$/i.test(v)) return 1;
  if (/^\d+$/.test(v)) return Number(v);
  return v;
}
const rawTrustProxy = (process.env.TRUST_PROXY || '').trim();
// Rate limits and the login throttle key on req.ip. Behind a proxy without trust proxy, every client looks like one IP.
// Make the choice explicit in production: 1 behind one reverse proxy, 0 if directly exposed.
if (process.env.NODE_ENV === 'production' && rawTrustProxy === '') {
  throw new Error('TRUST_PROXY must be set in production (1 behind one reverse proxy, 0 if directly exposed).');
}

const app = express();
app.disable('x-powered-by');
const trustProxy = parseTrustProxy(rawTrustProxy);
if (trustProxy) app.set('trust proxy', trustProxy);
app.use(securityHeaders()); // first, so it also covers the CORS preflight, API and static responses

// Single source of truth for session lifetime: the cookie maxAge and the store's fallback TTL.
const SESSION_MAX_AGE_MS = 1000 * 60 * 60 * 24 * 7;

let secret = process.env.SESSION_SECRET;
if (!secret) {
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'SESSION_SECRET must be set when NODE_ENV=production (sessions are signed with it and would be invalidated on every restart). Set it to a long random string.'
    );
  }
  secret = crypto.randomBytes(32).toString('hex');
  if (dbPath !== ':memory:') {
    // Sessions persist in the file DB, but the random secret will not: after a restart every old
    // cookie fails signature checks and its row sits unreachable until it expires.
    console.error(
      `WARNING: SESSION_SECRET is not set but sessions are stored in ${dbPath}. ` +
        'A random secret is used, so everyone is logged out on every restart. Set SESSION_SECRET.'
    );
  } else {
    console.warn('SESSION_SECRET not set: using a random one (in-memory DB, so sessions reset on restart anyway).');
  }
}

// When the frontend lives on another origin (e.g. GitHub Pages), set ALLOWED_ORIGIN to that origin
// (scheme + host, no path, e.g. https://user.github.io). Only that origin gets CORS + credentials.
const allowedOrigin = (process.env.ALLOWED_ORIGIN || '').replace(/\/+$/, '');
const crossSite = Boolean(allowedOrigin);
if (crossSite) {
  app.use('/api', (req, res, next) => {
    if (req.headers.origin === allowedOrigin) {
      res.set({
        'Access-Control-Allow-Origin': allowedOrigin,
        'Access-Control-Allow-Credentials': 'true',
        'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        Vary: 'Origin',
      });
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });
}

app.use(express.json({ limit: '100kb' }));
app.use(
  session({
    name: 'sid',
    store: new SqliteStore(db, { ttlMs: SESSION_MAX_AGE_MS }),
    secret,
    resave: false,
    saveUninitialized: false,
    proxy: crossSite || undefined,
    cookie: {
      httpOnly: true,
      // Cross-site cookies need SameSite=None + Secure. The JSON-only guard and the CORS allowlist
      // below stop other sites from making state-changing calls with the cookie.
      sameSite: crossSite ? 'none' : 'lax',
      secure: crossSite || process.env.NODE_ENV === 'production',
      maxAge: SESSION_MAX_AGE_MS,
    },
  })
);

// POST/PUT must be JSON: a cross-site HTML form can't send that without a CORS preflight.
// (Forms can't send DELETE at all, and a cross-origin fetch DELETE needs a preflight too.)
app.use('/api', (req, res, next) => {
  if (['POST', 'PUT'].includes(req.method) && !req.is('application/json')) {
    return res.status(415).json({ error: 'Content-Type must be application/json' });
  }
  next();
});

if (process.env.DEMO_MODE) {
  const { seedDemo, DEMO_USERS, DEMO_PASSWORD } = require('./seed');
  seedDemo();
  // Public on purpose: lets the login page offer one-click demo logins. Never enable DEMO_MODE with real data.
  app.get('/api/demo-accounts', (req, res) => res.json({ password: DEMO_PASSWORD, accounts: DEMO_USERS }));
}

app.use('/api', require('./routes/auth'));
app.use('/api', require('./routes/trips'));
app.use('/api', require('./routes/expenses'));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

app.use(express.static(path.join(__dirname, 'public')));
app.use(errorHandler);

const port = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(port, () => console.log(`Trip Splitter running at http://localhost:${port}`));
}
module.exports = app;
