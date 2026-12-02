const express = require('express');
const bcrypt = require('bcryptjs');
const { db } = require('../db');
const { HttpError, requireAuth, wrap } = require('../middleware');

const router = express.Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Very small in-memory throttle for login attempts (per IP + email).
const attempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;
function throttled(key) {
  const now = Date.now();
  const rec = attempts.get(key);
  if (!rec || now - rec.start > WINDOW_MS) {
    attempts.set(key, { start: now, count: 0 });
    return false;
  }
  return rec.count >= MAX_ATTEMPTS;
}
function noteFailure(key) {
  const rec = attempts.get(key);
  if (rec) rec.count += 1;
}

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
  wrap(async (req, res, next) => {
    try {
      const email = String(req.body.email || '').trim().toLowerCase();
      const password = String(req.body.password || '');
      const key = `${req.ip}|${email}`;
      if (throttled(key)) throw new HttpError(429, 'Too many attempts, try again later');
      const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
      const ok = user && (await bcrypt.compare(password, user.password_hash));
      if (!ok) {
        noteFailure(key);
        throw new HttpError(401, 'Wrong email or password');
      }
      attempts.delete(key);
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
