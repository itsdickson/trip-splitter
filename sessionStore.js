// SQLite-backed express-session store (built-in node:sqlite, no extra dependencies).
const session = require('express-session');

const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000; // used only if a session cookie has no expiry
const PURGE_EVERY_MS = 15 * 60 * 1000;

class SqliteStore extends session.Store {
  constructor(db, { purgeEveryMs = PURGE_EVERY_MS } = {}) {
    super();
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

  static expiryOf(sess) {
    const exp = sess && sess.cookie && sess.cookie.expires;
    const t = exp ? new Date(exp).getTime() : NaN;
    return Number.isFinite(t) ? t : Date.now() + DEFAULT_TTL_MS;
  }

  purge() {
    try {
      this.q.purge.run(Date.now());
    } catch (e) {
      console.error('Session purge failed:', e.message);
    }
  }

  get(sid, cb) {
    let sess = null;
    let err = null;
    try {
      const row = this.q.get.get(sid, Date.now());
      if (row) {
        try {
          sess = JSON.parse(row.data);
        } catch (e) {
          this.q.destroy.run(sid); // corrupt row: drop it and treat as no session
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
      this.q.set.run(sid, JSON.stringify(sess), SqliteStore.expiryOf(sess));
    } catch (e) {
      err = e;
    }
    if (cb) cb(err);
  }

  touch(sid, sess, cb) {
    let err = null;
    try {
      this.q.touch.run(SqliteStore.expiryOf(sess), sid);
    } catch (e) {
      err = e;
    }
    if (cb) cb(err);
  }

  destroy(sid, cb) {
    let err = null;
    try {
      this.q.destroy.run(sid);
    } catch (e) {
      err = e;
    }
    if (cb) cb(err);
  }
}

module.exports = SqliteStore;
