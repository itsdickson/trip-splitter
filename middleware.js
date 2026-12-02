const { db } = require('./db');

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requireAuth(req, res, next) {
  const id = req.session && req.session.userId;
  if (!id) return res.status(401).json({ error: 'Please log in' });
  const user = db.prepare('SELECT id, email, name FROM users WHERE id = ?').get(id);
  if (!user) {
    req.session.destroy(() => {});
    return res.status(401).json({ error: 'Please log in' });
  }
  req.user = user;
  next();
}

// Loads :id as a trip and makes sure the caller is a member. Non-members get 404 so trips don't leak.
function requireMember(req, res, next) {
  const tripId = Number(req.params.id);
  const trip = Number.isInteger(tripId)
    ? db.prepare('SELECT * FROM trips WHERE id = ?').get(tripId)
    : null;
  const member =
    trip &&
    db.prepare('SELECT 1 AS ok FROM trip_members WHERE trip_id = ? AND user_id = ?').get(trip.id, req.user.id);
  if (!member) return res.status(404).json({ error: 'Trip not found' });
  req.trip = trip;
  req.isOwner = trip.owner_id === req.user.id;
  next();
}

function requireOwner(req, res, next) {
  if (!req.isOwner) return res.status(403).json({ error: 'Only the trip owner can do that' });
  next();
}

// Wrap route handlers so HttpError / thrown errors become JSON responses.
const wrap = (fn) => (req, res, next) => {
  try {
    fn(req, res, next);
  } catch (e) {
    next(e);
  }
};

function errorHandler(err, req, res, _next) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Bad JSON' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong' });
}

module.exports = { HttpError, requireAuth, requireMember, requireOwner, wrap, errorHandler };
