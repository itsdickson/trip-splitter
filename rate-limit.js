// Tiny in-memory fixed-window rate limiter. Dependency-free, single-process only (state is lost on
// restart and not shared between instances).
const clientIp = (req) => req.ip || 'unknown';

function createRateLimiter({ windowMs, max, maxKeys = 10000, message = 'Too many requests, try again later' }) {
  const hits = new Map(); // key -> { start, count }. Insertion order == start order (see live/hit).

  function live(key, now) {
    const rec = hits.get(key);
    if (!rec) return undefined;
    if (now - rec.start >= windowMs) {
      hits.delete(key); // expired: drop so a fresh record is re-inserted at the end
      return undefined;
    }
    return rec;
  }

  function hit(key, now = Date.now()) {
    let rec = live(key, now);
    if (!rec) {
      if (hits.size >= maxKeys) hits.delete(hits.keys().next().value); // hard cap: evict the oldest
      rec = { start: now, count: 0 };
      hits.set(key, rec);
    }
    rec.count += 1;
    return rec;
  }

  const isLimited = (key, now = Date.now()) => {
    const rec = live(key, now);
    return Boolean(rec) && rec.count >= max;
  };

  const reset = (key) => hits.delete(key);

  // Entries are ordered by start time, so stop at the first one still inside its window.
  function sweep(now = Date.now()) {
    for (const [key, rec] of hits) {
      if (now - rec.start < windowMs) break;
      hits.delete(key);
    }
  }
  setInterval(sweep, Math.min(windowMs, 60 * 1000)).unref(); // unref: never keeps the process alive

  const retryAfter = (key, now) => {
    const rec = hits.get(key);
    return rec ? Math.max(1, Math.ceil((rec.start + windowMs - now) / 1000)) : 1;
  };
  const reject = (res, key, now) => {
    res.set('Retry-After', String(retryAfter(key, now)));
    return res.status(429).json({ error: message });
  };

  // Express middleware that counts every request (successful or not) and rejects past max.
  function middleware(keyFn = clientIp) {
    return (req, res, next) => {
      const key = keyFn(req);
      const now = Date.now();
      if (hit(key, now).count > max) return reject(res, key, now);
      next();
    };
  }

  // Rejects only if the key is already over the limit; it never counts. The caller records events with hit()
  // (e.g. failures only).
  function guard(keyFn = clientIp) {
    return (req, res, next) => {
      const key = keyFn(req);
      if (isLimited(key)) return reject(res, key, Date.now());
      next();
    };
  }

  return {
    hit,
    isLimited,
    reset,
    sweep,
    middleware,
    guard,
    get size() {
      return hits.size;
    },
  };
}

function envInt(name, fallback) {
  const n = Number.parseInt(process.env[name], 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

module.exports = { createRateLimiter, envInt, clientIp };
