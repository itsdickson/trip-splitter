// End-to-end API check against a throwaway in-memory database. Run: npm run smoke
process.env.DB_PATH = ':memory:';
process.env.SESSION_SECRET = 'smoke';
const assert = require('assert');
const app = require('../server');

const server = app.listen(0, async () => {
  const base = `http://127.0.0.1:${server.address().port}/api`;

  function client() {
    let cookie = '';
    return async (method, url, body, rawType) => {
      const headers = {};
      if (cookie) headers.cookie = cookie;
      if (body !== undefined) headers['content-type'] = rawType || 'application/json';
      const res = await fetch(base + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      const sc = res.headers.get('set-cookie');
      if (sc) cookie = sc.split(';')[0];
      let data = null;
      try { data = await res.json(); } catch (e) { /* none */ }
      return { status: res.status, data };
    };
  }

  try {
    const anon = client();
    assert.strictEqual((await anon('GET', '/trips')).status, 401, 'unauthenticated -> 401');

    const a = client(), b = client(), c = client();
    assert.strictEqual((await a('POST', '/register', { email: 'a@x.com', name: 'Ann', password: 'password1' })).status, 201);
    assert.strictEqual((await a('POST', '/register', { email: 'A@x.com', name: 'Dup', password: 'password1' })).status, 409, 'duplicate email');
    assert.strictEqual((await anon('POST', '/register', { email: 'z@x.com', name: 'Z', password: 'short' })).status, 400, 'short password');
    const bReg = await b('POST', '/register', { email: 'b@x.com', name: 'Ben', password: 'password1' });
    const cReg = await c('POST', '/register', { email: 'c@x.com', name: 'Cat', password: 'password1' });
    assert.strictEqual((await anon('POST', '/login', { email: 'a@x.com', password: 'wrong-pass' })).status, 401);
    const aMe = (await a('GET', '/me')).data;

    const trip = (await a('POST', '/trips', { name: 'Bali', destination: 'Indonesia' })).data;
    assert.ok(trip.id);
    assert.strictEqual((await b('GET', `/trips/${trip.id}`)).status, 404, 'non-member cannot see trip');

    assert.strictEqual((await a('POST', `/trips/${trip.id}/invites`, { email: 'nobody@x.com' })).status, 404);
    assert.strictEqual((await a('POST', `/trips/${trip.id}/invites`, { email: 'b@x.com' })).status, 201);
    assert.strictEqual((await a('POST', `/trips/${trip.id}/invites`, { email: 'b@x.com' })).status, 409, 'already invited');
    const inv = (await b('GET', '/invites')).data;
    assert.strictEqual(inv.length, 1);
    assert.strictEqual((await c('POST', `/invites/${inv[0].id}/accept`, {})).status, 404, 'invite belongs to B only');
    assert.strictEqual((await b('POST', `/invites/${inv[0].id}/accept`, {})).status, 200);
    assert.strictEqual((await b('GET', `/trips/${trip.id}`)).status, 200);

    // Equal split of 100.00 between A and B, paid by A.
    const e1 = await a('POST', `/trips/${trip.id}/expenses`, {
      description: 'Villa', amount: '100.00', paid_by: aMe.id,
      split: { mode: 'equal', user_ids: [aMe.id, bReg.data.id] },
    });
    assert.strictEqual(e1.status, 201);
    // Custom: B pays 30.01, A owes 10.00, B owes 20.01.
    const e2 = await b('POST', `/trips/${trip.id}/expenses`, {
      description: 'Dinner', amount: 30.01, paid_by: bReg.data.id,
      split: { mode: 'custom', shares: { [aMe.id]: '10.00', [bReg.data.id]: '20.01' } },
    });
    assert.strictEqual(e2.status, 201);

    const bad = await a('POST', `/trips/${trip.id}/expenses`, {
      description: 'Bad', amount: '10', paid_by: aMe.id,
      split: { mode: 'custom', shares: { [aMe.id]: '3', [bReg.data.id]: '3' } },
    });
    assert.strictEqual(bad.status, 400, 'shares must sum to total');
    const outsider = await a('POST', `/trips/${trip.id}/expenses`, {
      description: 'Bad', amount: '10', paid_by: aMe.id,
      split: { mode: 'equal', user_ids: [aMe.id, cReg.data.id] },
    });
    assert.strictEqual(outsider.status, 400, 'non-member in split rejected');
    assert.strictEqual((await c('GET', `/trips/${trip.id}/expenses`)).status, 404);

    // Odd cents: 10.00 across 3 -> 3.34 + 3.33 + 3.33
    assert.strictEqual((await a('POST', `/trips/${trip.id}/invites`, { email: 'c@x.com' })).status, 201);
    const cInv = (await c('GET', '/invites')).data[0];
    await c('POST', `/invites/${cInv.id}/accept`, {});
    const e3 = await a('POST', `/trips/${trip.id}/expenses`, {
      description: 'Taxi', amount: '10.00', paid_by: aMe.id,
      split: { mode: 'equal', user_ids: [aMe.id, bReg.data.id, cReg.data.id] },
    });
    assert.strictEqual(e3.status, 201);

    const list = (await a('GET', `/trips/${trip.id}/expenses`)).data;
    const taxi = list.find((x) => x.description === 'Taxi');
    assert.strictEqual(taxi.shares.reduce((s, x) => s + x.share_cents, 0), 1000);

    // Balances: A paid 100.00+10.00=110.00, owes 50.00+10.00+3.34=63.34 -> +46.66
    //           B paid 30.01, owes 50.00+20.01+3.33=73.34 -> -43.33 ; C owes 3.33 -> -3.33
    const bal = (await a('GET', `/trips/${trip.id}/balances`)).data;
    const net = Object.fromEntries(bal.balances.map((x) => [x.name, x.net_cents]));
    assert.deepStrictEqual(net, { Ann: 4666, Ben: -4333, Cat: -333 });
    assert.strictEqual(bal.balances.reduce((s, x) => s + x.net_cents, 0), 0, 'balances sum to zero');
    assert.strictEqual(bal.settlements.reduce((s, x) => s + x.amount_cents, 0), 4666);

    // Permissions + edit/delete
    assert.strictEqual((await c('DELETE', `/expenses/${e1.data.id}`)).status, 403, 'non-involved member cannot delete');
    assert.strictEqual((await a('PUT', `/expenses/${e1.data.id}`, {
      description: 'Villa v2', amount: '120', paid_by: aMe.id,
      split: { mode: 'equal', user_ids: [aMe.id, bReg.data.id] },
    })).status, 200);
    assert.strictEqual((await a('DELETE', `/expenses/${e3.data.id}`)).status, 200);
    assert.strictEqual((await b('DELETE', `/trips/${trip.id}/members/${aMe.id}`)).status, 403);
    assert.strictEqual((await a('DELETE', `/trips/${trip.id}/members/${cReg.data.id}`)).status, 200, 'C has no expenses now');

    // CSRF-ish guard: non-JSON content type rejected
    assert.strictEqual((await a('POST', '/trips', { name: 'x' }, 'text/plain')).status, 415);

    assert.strictEqual((await b('DELETE', `/trips/${trip.id}`)).status, 403, 'only owner deletes trip');
    assert.strictEqual((await a('DELETE', `/trips/${trip.id}`)).status, 200);
    assert.strictEqual((await a('GET', '/trips')).data.length, 0);

    console.log('smoke: all checks passed');
    server.close();
    process.exit(0);
  } catch (e) {
    console.error('smoke FAILED:', e);
    server.close();
    process.exit(1);
  }
});
