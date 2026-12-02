const express = require('express');
const { db, tx } = require('../db');
const { HttpError, requireAuth, requireMember, requireOwner, wrap } = require('../middleware');

const router = express.Router();
router.use(requireAuth);

function cleanTripFields(body) {
  const name = String(body.name || '').trim();
  const destination = String(body.destination || '').trim();
  if (!name || name.length > 80) throw new HttpError(400, 'Trip name is required (max 80 chars)');
  if (destination.length > 80) throw new HttpError(400, 'Destination is too long');
  return { name, destination };
}

// ---- Trips ----
router.get(
  '/trips',
  wrap((req, res) => {
    const rows = db
      .prepare(
        `SELECT t.id, t.name, t.destination, t.owner_id, t.created_at,
                (SELECT COUNT(*) FROM trip_members m2 WHERE m2.trip_id = t.id) AS member_count,
                u.name AS owner_name
           FROM trips t
           JOIN trip_members m ON m.trip_id = t.id AND m.user_id = ?
           JOIN users u ON u.id = t.owner_id
          ORDER BY t.created_at DESC, t.id DESC`
      )
      .all(req.user.id);
    res.json(rows);
  })
);

router.post(
  '/trips',
  wrap((req, res) => {
    const { name, destination } = cleanTripFields(req.body);
    const id = tx(() => {
      const info = db
        .prepare('INSERT INTO trips (name, destination, owner_id) VALUES (?, ?, ?)')
        .run(name, destination, req.user.id);
      const tripId = Number(info.lastInsertRowid);
      db.prepare('INSERT INTO trip_members (trip_id, user_id) VALUES (?, ?)').run(tripId, req.user.id);
      return tripId;
    });
    res.status(201).json({ id, name, destination });
  })
);

router.get(
  '/trips/:id',
  requireMember,
  wrap((req, res) => {
    const members = db
      .prepare(
        `SELECT u.id, u.name, u.email FROM trip_members m JOIN users u ON u.id = m.user_id
          WHERE m.trip_id = ? ORDER BY u.name COLLATE NOCASE`
      )
      .all(req.trip.id);
    const pending = db
      .prepare(
        `SELECT i.id, u.name, u.email FROM invites i JOIN users u ON u.id = i.user_id
          WHERE i.trip_id = ? AND i.status = 'pending' ORDER BY i.id`
      )
      .all(req.trip.id);
    res.json({
      id: req.trip.id,
      name: req.trip.name,
      destination: req.trip.destination,
      owner_id: req.trip.owner_id,
      is_owner: req.isOwner,
      me: req.user.id,
      members,
      pending_invites: pending,
    });
  })
);

router.put(
  '/trips/:id',
  requireMember,
  requireOwner,
  wrap((req, res) => {
    const { name, destination } = cleanTripFields(req.body);
    db.prepare('UPDATE trips SET name = ?, destination = ? WHERE id = ?').run(name, destination, req.trip.id);
    res.json({ id: req.trip.id, name, destination });
  })
);

router.delete(
  '/trips/:id',
  requireMember,
  requireOwner,
  wrap((req, res) => {
    // Expenses reference users without cascade from users, but cascade from trips, so this is safe.
    db.prepare('DELETE FROM trips WHERE id = ?').run(req.trip.id);
    res.json({ ok: true });
  })
);

// ---- Members ----
router.delete(
  '/trips/:id/members/:userId',
  requireMember,
  wrap((req, res) => {
    const target = Number(req.params.userId);
    const self = target === req.user.id;
    if (!self && !req.isOwner) throw new HttpError(403, 'Only the owner can remove other members');
    if (target === req.trip.owner_id) throw new HttpError(400, 'The owner cannot leave; delete the trip instead');
    const used = db
      .prepare(
        `SELECT 1 AS x FROM expenses e WHERE e.trip_id = ? AND e.paid_by = ?
         UNION SELECT 1 FROM expense_shares s JOIN expenses e ON e.id = s.expense_id
          WHERE e.trip_id = ? AND s.user_id = ?`
      )
      .get(req.trip.id, target, req.trip.id, target);
    if (used) throw new HttpError(409, 'That person is part of existing expenses; remove or edit those first');
    const info = db
      .prepare('DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?')
      .run(req.trip.id, target);
    if (!info.changes) throw new HttpError(404, 'Member not found');
    // Allow re-inviting later.
    db.prepare('DELETE FROM invites WHERE trip_id = ? AND user_id = ?').run(req.trip.id, target);
    res.json({ ok: true });
  })
);

// ---- Invites ----
router.post(
  '/trips/:id/invites',
  requireMember,
  wrap((req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!email) throw new HttpError(400, 'Enter an email');
    const invitee = db.prepare('SELECT id, name FROM users WHERE email = ?').get(email);
    if (!invitee) throw new HttpError(404, 'No registered user with that email');
    if (db.prepare('SELECT 1 AS x FROM trip_members WHERE trip_id = ? AND user_id = ?').get(req.trip.id, invitee.id))
      throw new HttpError(409, 'Already a member of this trip');
    const existing = db
      .prepare('SELECT id, status FROM invites WHERE trip_id = ? AND user_id = ?')
      .get(req.trip.id, invitee.id);
    if (existing && existing.status === 'pending') throw new HttpError(409, 'Already invited');
    if (existing) {
      db.prepare(`UPDATE invites SET status = 'pending', invited_by = ? WHERE id = ?`).run(req.user.id, existing.id);
    } else {
      db.prepare('INSERT INTO invites (trip_id, user_id, invited_by) VALUES (?, ?, ?)').run(
        req.trip.id,
        invitee.id,
        req.user.id
      );
    }
    res.status(201).json({ ok: true, name: invitee.name });
  })
);

router.get(
  '/invites',
  wrap((req, res) => {
    const rows = db
      .prepare(
        `SELECT i.id, i.trip_id, t.name AS trip_name, t.destination, u.name AS invited_by_name
           FROM invites i
           JOIN trips t ON t.id = i.trip_id
           JOIN users u ON u.id = i.invited_by
          WHERE i.user_id = ? AND i.status = 'pending'
          ORDER BY i.id DESC`
      )
      .all(req.user.id);
    res.json(rows);
  })
);

function respondToInvite(accept) {
  return wrap((req, res) => {
    const invite = db
      .prepare(`SELECT * FROM invites WHERE id = ? AND user_id = ? AND status = 'pending'`)
      .get(Number(req.params.id), req.user.id);
    if (!invite) throw new HttpError(404, 'Invite not found');
    tx(() => {
      db.prepare('UPDATE invites SET status = ? WHERE id = ?').run(accept ? 'accepted' : 'declined', invite.id);
      if (accept)
        db.prepare('INSERT OR IGNORE INTO trip_members (trip_id, user_id) VALUES (?, ?)').run(
          invite.trip_id,
          req.user.id
        );
    });
    res.json({ ok: true, trip_id: invite.trip_id });
  });
}
router.post('/invites/:id/accept', respondToInvite(true));
router.post('/invites/:id/decline', respondToInvite(false));

module.exports = router;
