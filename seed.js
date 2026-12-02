// Fake accounts, trips and expenses for demo/testing. Only used when DEMO_MODE is set.
const bcrypt = require('bcryptjs');
const { db, tx } = require('./db');

const DEMO_PASSWORD = 'demo1234';
const DEMO_USERS = [
  { name: 'Ann Tan', email: 'ann@demo.test' },
  { name: 'Ben Lim', email: 'ben@demo.test' },
  { name: 'Cat Ong', email: 'cat@demo.test' },
  { name: 'Dev Patel', email: 'dev@demo.test' },
  { name: 'Eli Wong', email: 'eli@demo.test' },
];

function seedDemo() {
  if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n > 0) return;
  const hash = bcrypt.hashSync(DEMO_PASSWORD, 8);
  tx(() => {
    const id = {};
    for (const u of DEMO_USERS) {
      const first = u.name.split(' ')[0];
      id[first] = Number(
        db.prepare('INSERT INTO users (email, name, password_hash) VALUES (?, ?, ?)').run(u.email, u.name, hash)
          .lastInsertRowid
      );
    }
    const trip = (name, destination, owner, members) => {
      const tid = Number(
        db.prepare('INSERT INTO trips (name, destination, owner_id) VALUES (?, ?, ?)').run(name, destination, id[owner])
          .lastInsertRowid
      );
      members.forEach((m) => db.prepare('INSERT INTO trip_members (trip_id, user_id) VALUES (?, ?)').run(tid, id[m]));
      return tid;
    };
    // shares: { Name: cents }
    const expense = (tid, description, cents, payer, shares) => {
      const eid = Number(
        db
          .prepare('INSERT INTO expenses (trip_id, description, amount_cents, paid_by, created_by) VALUES (?, ?, ?, ?, ?)')
          .run(tid, description, cents, id[payer], id[payer]).lastInsertRowid
      );
      for (const [who, c] of Object.entries(shares))
        db.prepare('INSERT INTO expense_shares (expense_id, user_id, share_cents) VALUES (?, ?, ?)').run(eid, id[who], c);
    };

    const bali = trip('Bali 2027', 'Indonesia', 'Ann', ['Ann', 'Ben', 'Cat', 'Dev']);
    expense(bali, 'Villa deposit', 48000, 'Ann', { Ann: 12000, Ben: 12000, Cat: 12000, Dev: 12000 });
    expense(bali, 'Scooter rental', 6000, 'Ben', { Ben: 2000, Cat: 2000, Dev: 2000 });
    expense(bali, 'Dinner at Locavore', 21350, 'Cat', { Ann: 6000, Ben: 5000, Cat: 5550, Dev: 4800 });
    expense(bali, 'Airport taxi', 4500, 'Dev', { Ann: 1125, Ben: 1125, Cat: 1125, Dev: 1125 });
    // Pending invite so the accept/decline flow can be demoed: log in as Eli.
    db.prepare('INSERT INTO invites (trip_id, user_id, invited_by) VALUES (?, ?, ?)').run(bali, id.Eli, id.Ann);

    const tokyo = trip('Tokyo Food Crawl', 'Japan', 'Ben', ['Ben', 'Ann', 'Eli']);
    expense(tokyo, 'Ramen night', 3600, 'Ben', { Ben: 1200, Ann: 1200, Eli: 1200 });
    expense(tokyo, 'Sushi omakase', 15000, 'Eli', { Ben: 5000, Ann: 5000, Eli: 5000 });

    trip('Empty weekend away', 'Genting', 'Cat', ['Cat']); // a blank trip to add expenses to
  });
  console.log(`Demo data loaded. Accounts: ${DEMO_USERS.map((u) => u.email).join(', ')} / password: ${DEMO_PASSWORD}`);
}

module.exports = { seedDemo, DEMO_USERS, DEMO_PASSWORD };
