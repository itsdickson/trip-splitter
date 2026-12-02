// Unit check for the SQLite session store. Run: node scripts/session-store.test.js (also part of npm run smoke)
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { DatabaseSync } = require('node:sqlite');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ts-sess-'));
const file = path.join(tmp, 'sessions.db');
process.env.DB_PATH = file;
delete process.env.DEMO_MODE;

const { db } = require('../db'); // creates the schema (incl. sessions) in the temp file
const SqliteStore = require('../sessionStore');

const TTL = 7 * 24 * 60 * 60 * 1000;
const call = (store, method, ...args) =>
  new Promise((resolve, reject) => store[method](...args, (e, v) => (e ? reject(e) : resolve(v))));
const sessWith = (expiresMs, extra = {}) => ({
  cookie: { originalMaxAge: TTL, expires: new Date(expiresMs).toISOString() },
  ...extra,
});
const count = (d, sid) =>
  d.prepare('SELECT COUNT(*) AS n FROM sessions WHERE sid = ?').get(SqliteStore.key(sid)).n;

(async () => {
  try {
    assert.throws(() => new SqliteStore(db), /ttlMs/, 'ttlMs is required');
    const store = new SqliteStore(db, { ttlMs: TTL });
    const future = Date.now() + 60_000;

    // set/get round trip; the raw sid is not stored
    await call(store, 'set', 'a', sessWith(future, { userId: 7 }));
    assert.strictEqual((await call(store, 'get', 'a')).userId, 7);
    assert.strictEqual(db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE sid = 'a'").get().n, 0);
    assert.strictEqual(await call(store, 'get', 'missing'), null);

    // expired sessions are never returned; purge removes them
    await call(store, 'set', 'old', sessWith(Date.now() - 1000, { userId: 1 }));
    assert.strictEqual(await call(store, 'get', 'old'), null, 'expired -> null');
    assert.strictEqual(count(db, 'old'), 1, 'row still present before purge');
    store.purge();
    assert.strictEqual(count(db, 'old'), 0, 'purge removed expired row');

    // touch extends expiry
    await call(store, 'set', 't', sessWith(Date.now() + 50, { userId: 2 }));
    await call(store, 'touch', 't', sessWith(future));
    await new Promise((r) => setTimeout(r, 100));
    assert.strictEqual((await call(store, 'get', 't')).userId, 2, 'touch kept session alive');

    // missing cookie.expires falls back to ttlMs
    await call(store, 'set', 'noexp', { cookie: {}, userId: 3 });
    assert.strictEqual((await call(store, 'get', 'noexp')).userId, 3);

    // destroy
    await call(store, 'destroy', 'a');
    assert.strictEqual(await call(store, 'get', 'a'), null);

    // corrupt row: no session, row deleted, no error
    db.prepare('INSERT INTO sessions (sid, data, expires_at) VALUES (?, ?, ?)').run(
      SqliteStore.key('bad'), '{', future
    );
    assert.strictEqual(await call(store, 'get', 'bad'), null);
    assert.strictEqual(count(db, 'bad'), 0, 'corrupt row deleted');

    // restart persistence: a second connection/store on the same file sees the session
    await call(store, 'set', 'persist', sessWith(future, { userId: 9 }));
    const db2 = new DatabaseSync(file);
    const store2 = new SqliteStore(db2, { ttlMs: TTL });
    assert.strictEqual((await call(store2, 'get', 'persist')).userId, 9, 'survives "restart"');
    db2.close();

    console.log('session-store: all checks passed');
  } catch (e) {
    console.error('session-store test FAILED:', e);
    process.exitCode = 1;
  } finally {
    try { db.close(); } catch (e) { /* already closed */ }
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
  }
})();
