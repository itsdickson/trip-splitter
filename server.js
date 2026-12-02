const path = require('path');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const { db } = require('./db'); // creates schema on startup
const SqliteStore = require('./sessionStore');
const { errorHandler } = require('./middleware');

const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY) app.set('trust proxy', 1);

let secret = process.env.SESSION_SECRET;
if (!secret) {
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'SESSION_SECRET must be set when NODE_ENV=production (sessions are signed with it and would be invalidated on every restart). Set it to a long random string.'
    );
  }
  secret = crypto.randomBytes(32).toString('hex');
  console.warn('SESSION_SECRET not set: using a random one, so cookies are invalidated on every restart.');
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
    store: new SqliteStore(db),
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
      maxAge: 1000 * 60 * 60 * 24 * 7,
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
