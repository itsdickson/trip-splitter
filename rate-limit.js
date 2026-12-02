// Tiny in-memory fixed-window rate limiter. Dependency-free, single-process only (state is lost on
// restart and not shared between instances).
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

  // Express middleware that counts every request, successful or not.
  function middleware(keyFn = (req) => req.ip || 'unknown') {
    return (req, res, next) => {
      const now = Date.now();
      const rec = hit(keyFn(req), now);
      if (rec.count > max) {
        res.set('Retry-After', String(Math.max(1, Math.ceil((rec.start + windowMs - now) / 1000))));
        return res.status(429).json({ error: message });
      }
      next();
    };
  }

  return {
    hit,
    isLimited,
    reset,
    sweep,
    middleware,
    get size() {
      return hits.size;
    },
  };
}

function envInt(name, fallback) {
  const n = Number.parseInt(process.env[name], 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

module.exports = { createRateLimiter, envInt };
