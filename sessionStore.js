// SQLite-backed express-session store (built-in node:sqlite, no extra dependencies).
// Rows are keyed by SHA-256(sid) so a leaked DB/backup does not expose live session ids.
// Single-instance only: see README ("Sessions").
const crypto = require('crypto');
const session = require('express-session');

const PURGE_EVERY_MS = 15 * 60 * 1000;

class SqliteStore extends session.Store {
  // ttlMs MUST match the session cookie maxAge (server.js passes the same constant). It is only
  // used when a session has no cookie.expires.
  constructor(db, { ttlMs, purgeEveryMs = PURGE_EVERY_MS } = {}) {
    super();
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw new Error('SqliteStore requires a positive ttlMs (use the session cookie maxAge)');
    }
    this.ttlMs = ttlMs;
    this.q = {
      get: db.prepare('SELECT data FROM sessions WHERE sid = ? AND expires_at > ?'),
      set: db.prepare(
        'INSERT INTO sessions (sid, data, expires_at) VALUES (?, ?, ?) ' +
          'ON CONFLICT(sid) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at'
      ),
      touch: db.prepare('UPDATE sessions SET expires_at = ? WHERE sid = ?'),
      destroy: db.prepare('DELETE FROM sessions WHERE sid = ?'),
      purge: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),
    };
    this.purge();
    this.timer = setInterval(() => this.purge(), purgeEveryMs);
    this.timer.unref(); // never keep the process (or the smoke test) alive
  }

  static key(sid) {
    return crypto.createHash('sha256').update(String(sid)).digest('hex');
  }

  expiryOf(sess) {
    const exp = sess && sess.cookie && sess.cookie.expires;
    const t = exp ? new Date(exp).getTime() : NaN;
    return Number.isFinite(t) ? t : Date.now() + this.ttlMs;
  }

  purge() {
    try {
      this.q.purge.run(Date.now());
    } catch (e) {
      console.error('Session purge failed:', e.message);
    }
  }

  get(sid, cb) {
    const key = SqliteStore.key(sid);
    let sess = null;
    let err = null;
    try {
      const row = this.q.get.get(key, Date.now());
      if (row) {
        try {
          sess = JSON.parse(row.data);
        } catch (e) {
          this.q.destroy.run(key); // corrupt row: drop it and treat as no session
        }
      }
    } catch (e) {
      err = e;
    }
    cb(err, sess);
  }

  set(sid, sess, cb) {
    let err = null;
    try {
      this.q.set.run(SqliteStore.key(sid), JSON.stringify(sess), this.expiryOf(sess));
    } catch (e) {
      err = e;
    }
    if (cb) cb(err);
  }

  touch(sid, sess, cb) {
    let err = null;
    try {
      this.q.touch.run(this.expiryOf(sess), SqliteStore.key(sid));
    } catch (e) {
      err = e;
    }
    if (cb) cb(err);
  }

  destroy(sid, cb) {
    let err = null;
    try {
      this.q.destroy.run(SqliteStore.key(sid));
    } catch (e) {
      err = e;
    }
    if (cb) cb(err);
  }
}

module.exports = SqliteStore;
