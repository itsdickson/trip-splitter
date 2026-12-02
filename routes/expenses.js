const express = require('express');
const { db, tx } = require('../db');
const { HttpError, requireAuth, requireMember, wrap } = require('../middleware');

const router = express.Router();
router.use(requireAuth);

// "12.34" or 12.34 -> 1234 (integer cents). Rejects junk and more than 2 decimals.
function toCents(value, label) {
  const s = String(value ?? '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new HttpError(400, `${label} must be a number with at most 2 decimals`);
  const cents = Math.round(parseFloat(s) * 100);
  if (!Number.isSafeInteger(cents) || cents > 100000000000) throw new HttpError(400, `${label} is too large`);
  return cents;
}

function memberIds(tripId) {
  return new Set(
    db
      .prepare('SELECT user_id FROM trip_members WHERE trip_id = ?')
      .all(tripId)
      .map((r) => r.user_id)
  );
}

// Validates the request body and returns { description, amount_cents, paid_by, shares: [[userId, cents]] }.
function parseExpense(body, tripId) {
  const description = String(body.description || '').trim();
  if (!description || description.length > 120) throw new HttpError(400, 'Description is required (max 120 chars)');
  const amount = toCents(body.amount, 'Amount');
  if (amount <= 0) throw new HttpError(400, 'Amount must be more than 0');
  const paidBy = Number(body.paid_by);
  const members = memberIds(tripId);
  if (!members.has(paidBy)) throw new HttpError(400, 'Payer must be a trip member');

  const split = body.split || {};
  let shares;
  if (split.mode === 'equal') {
    const ids = [...new Set((split.user_ids || []).map(Number))].sort((a, b) => a - b);
    if (!ids.length) throw new HttpError(400, 'Pick at least one person to split with');
    if (!ids.every((id) => members.has(id))) throw new HttpError(400, 'Everyone in the split must be a trip member');
    const base = Math.floor(amount / ids.length);
    const extra = amount - base * ids.length; // first `extra` people carry 1 more cent
    shares = ids.map((id, i) => [id, base + (i < extra ? 1 : 0)]);
  } else if (split.mode === 'custom') {
    const entries = Object.entries(split.shares || {});
    if (!entries.length) throw new HttpError(400, 'Enter at least one share');
    shares = entries.map(([id, v]) => [Number(id), toCents(v, 'Share')]);
    if (!shares.every(([id]) => members.has(id))) throw new HttpError(400, 'Everyone in the split must be a trip member');
    if (new Set(shares.map(([id]) => id)).size !== shares.length) throw new HttpError(400, 'Duplicate person in split');
    const sum = shares.reduce((a, [, c]) => a + c, 0);
    if (sum !== amount) throw new HttpError(400, 'Shares must add up to the total amount');
  } else {
    throw new HttpError(400, 'Split mode must be "equal" or "custom"');
  }
  return { description, amount_cents: amount, paid_by: paidBy, shares };
}

function expenseWithShares(e) {
  const shares = db
    .prepare(
      `SELECT s.user_id, u.name, s.share_cents FROM expense_shares s JOIN users u ON u.id = s.user_id
        WHERE s.expense_id = ? ORDER BY u.name COLLATE NOCASE`
    )
    .all(e.id);
  return { ...e, shares };
}

function listExpenses(tripId) {
  return db
    .prepare(
      `SELECT e.id, e.description, e.amount_cents, e.paid_by, p.name AS paid_by_name, e.created_by, e.created_at
         FROM expenses e JOIN users p ON p.id = e.paid_by
        WHERE e.trip_id = ? ORDER BY e.created_at DESC, e.id DESC`
    )
    .all(tripId)
    .map(expenseWithShares);
}

router.get(
  '/trips/:id/expenses',
  requireMember,
  wrap((req, res) => res.json(listExpenses(req.trip.id)))
);

router.post(
  '/trips/:id/expenses',
  requireMember,
  wrap((req, res) => {
    const x = parseExpense(req.body, req.trip.id);
    const id = tx(() => {
      const info = db
        .prepare('INSERT INTO expenses (trip_id, description, amount_cents, paid_by, created_by) VALUES (?, ?, ?, ?, ?)')
        .run(req.trip.id, x.description, x.amount_cents, x.paid_by, req.user.id);
      const eid = Number(info.lastInsertRowid);
      const ins = db.prepare('INSERT INTO expense_shares (expense_id, user_id, share_cents) VALUES (?, ?, ?)');
      x.shares.forEach(([uid, cents]) => ins.run(eid, uid, cents));
      return eid;
    });
    res.status(201).json({ id });
  })
);

// Loads :id as an expense, checks caller is a member of its trip, and may edit it.
function loadExpense(req, res, next) {
  const expense = db.prepare('SELECT * FROM expenses WHERE id = ?').get(Number(req.params.id));
  const trip = expense && db.prepare('SELECT * FROM trips WHERE id = ?').get(expense.trip_id);
  const member =
    trip &&
    db.prepare('SELECT 1 AS x FROM trip_members WHERE trip_id = ? AND user_id = ?').get(trip.id, req.user.id);
  if (!member) return res.status(404).json({ error: 'Expense not found' });
  const allowed = [expense.created_by, expense.paid_by, trip.owner_id].includes(req.user.id);
  if (!allowed) return res.status(403).json({ error: 'Only the creator, payer or trip owner can change this expense' });
  req.expense = expense;
  next();
}

router.put(
  '/expenses/:id',
  loadExpense,
  wrap((req, res) => {
    const x = parseExpense(req.body, req.expense.trip_id);
    tx(() => {
      db.prepare('UPDATE expenses SET description = ?, amount_cents = ?, paid_by = ? WHERE id = ?').run(
        x.description,
        x.amount_cents,
        x.paid_by,
        req.expense.id
      );
      db.prepare('DELETE FROM expense_shares WHERE expense_id = ?').run(req.expense.id);
      const ins = db.prepare('INSERT INTO expense_shares (expense_id, user_id, share_cents) VALUES (?, ?, ?)');
      x.shares.forEach(([uid, cents]) => ins.run(req.expense.id, uid, cents));
    });
    res.json({ ok: true });
  })
);

router.delete(
  '/expenses/:id',
  loadExpense,
  wrap((req, res) => {
    db.prepare('DELETE FROM expenses WHERE id = ?').run(req.expense.id);
    res.json({ ok: true });
  })
);

// Net balance per member (paid - owed, in cents) and a greedy list of who should pay whom.
router.get(
  '/trips/:id/balances',
  requireMember,
  wrap((req, res) => {
    const members = db
      .prepare('SELECT u.id, u.name FROM trip_members m JOIN users u ON u.id = m.user_id WHERE m.trip_id = ?')
      .all(req.trip.id);
    const net = new Map(members.map((m) => [m.id, 0]));
    for (const r of db
      .prepare('SELECT paid_by, SUM(amount_cents) AS total FROM expenses WHERE trip_id = ? GROUP BY paid_by')
      .all(req.trip.id))
      net.set(r.paid_by, (net.get(r.paid_by) || 0) + r.total);
    for (const r of db
      .prepare(
        `SELECT s.user_id, SUM(s.share_cents) AS total FROM expense_shares s
           JOIN expenses e ON e.id = s.expense_id WHERE e.trip_id = ? GROUP BY s.user_id`
      )
      .all(req.trip.id))
      net.set(r.user_id, (net.get(r.user_id) || 0) - r.total);

    const names = new Map(members.map((m) => [m.id, m.name]));
    const balances = members.map((m) => ({ user_id: m.id, name: m.name, net_cents: net.get(m.id) || 0 }));

    const debtors = balances.filter((b) => b.net_cents < 0).map((b) => ({ ...b, left: -b.net_cents }));
    const creditors = balances.filter((b) => b.net_cents > 0).map((b) => ({ ...b, left: b.net_cents }));
    debtors.sort((a, b) => b.left - a.left);
    creditors.sort((a, b) => b.left - a.left);
    const settlements = [];
    let i = 0;
    let j = 0;
    while (i < debtors.length && j < creditors.length) {
      const pay = Math.min(debtors[i].left, creditors[j].left);
      settlements.push({
        from: debtors[i].user_id,
        from_name: names.get(debtors[i].user_id),
        to: creditors[j].user_id,
        to_name: names.get(creditors[j].user_id),
        amount_cents: pay,
      });
      debtors[i].left -= pay;
      creditors[j].left -= pay;
      if (debtors[i].left === 0) i++;
      if (creditors[j].left === 0) j++;
    }
    res.json({ balances, settlements });
  })
);

module.exports = router;
