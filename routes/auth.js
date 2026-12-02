const express = require('express');
const bcrypt = require('bcryptjs');
const { db } = require('../db');
const { HttpError, requireAuth, wrap } = require('../middleware');
const { createRateLimiter, envInt } = require('../rate-limit');

const router = express.Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;
const THROTTLE_MSG = 'Too many attempts, try again later';

// Failed logins per IP + email. Swept periodically and capped in size (see rate-limit.js).
const loginFailures = createRateLimiter({ windowMs: WINDOW_MS, max: MAX_ATTEMPTS });
// Coarse per-IP cap on all login requests, so rotating emails can't dodge the per-email throttle or flood the map.
// Override with LOGIN_IP_MAX if many users share one IP (office/NAT).
const loginPerIp = createRateLimiter({
  windowMs: WINDOW_MS,
  max: envInt('LOGIN_IP_MAX', 100),
  message: THROTTLE_MSG,
}).middleware();
// Signups per IP: bcrypt hashing is CPU heavy and accounts are cheap to spam. Override with REGISTER_MAX_PER_HOUR.
const registerPerIp = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: envInt('REGISTER_MAX_PER_HOUR', 20),
  message: 'Too many sign-ups from this address, try again later',
}).middleware();

function startSession(req, userId) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      req.session.userId = userId;
      resolve();
    });
  });
}

router.post(
  '/register',
  registerPerIp,
  wrap(async (req, res, next) => {
    try {
      const email = String(req.body.email || '').trim().toLowerCase();
      const name = String(req.body.name || '').trim();
      const password = String(req.body.password || '');
      if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Enter a valid email');
      if (!name || name.length > 60) throw new HttpError(400, 'Name is required (max 60 chars)');
      if (password.length < 8) throw new HttpError(400, 'Password must be at least 8 characters');
      if (db.prepare('SELECT 1 AS x FROM users WHERE email = ?').get(email))
        throw new HttpError(409, 'That email is already registered');

      const hash = await bcrypt.hash(password, 10);
      const info = db
        .prepare('INSERT INTO users (email, name, password_hash) VALUES (?, ?, ?)')
        .run(email, name, hash);
      const id = Number(info.lastInsertRowid);
      await startSession(req, id);
      res.status(201).json({ id, email, name });
    } catch (e) {
      next(e);
    }
  })
);

router.post(
  '/login',
  loginPerIp,
  wrap(async (req, res, next) => {
    try {
      const email = String(req.body.email || '').trim().toLowerCase();
      const password = String(req.body.password || '');
      const key = `${req.ip}|${email}`;
      if (loginFailures.isLimited(key)) throw new HttpError(429, THROTTLE_MSG);
      const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
      const ok = user && (await bcrypt.compare(password, user.password_hash));
      if (!ok) {
        loginFailures.hit(key);
        throw new HttpError(401, 'Wrong email or password');
      }
      loginFailures.reset(key);
      await startSession(req, user.id);
      res.json({ id: user.id, email: user.email, name: user.name });
    } catch (e) {
      next(e);
    }
  })
);

router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('sid');
    res.json({ ok: true });
  });
});

router.get('/me', requireAuth, (req, res) => res.json(req.user));

module.exports = router;
