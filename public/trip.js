(async function () {
  const { api, h, money, dollars, initHeader } = App;
  const $ = (id) => document.getElementById(id);
  const tripId = Number(new URLSearchParams(location.search).get('id'));
  await initHeader();

  let trip = null;
  let editingId = null; // expense id being edited, or null when adding

  async function load() {
    try {
      trip = await api('GET', `/api/trips/${tripId}`);
    } catch (e) {
      document.querySelector('main').replaceChildren(h('p', {}, e.message), h('a', { href: 'trips.html' }, 'Back to trips'));
      throw e;
    }
    const [expenses, bal] = await Promise.all([
      api('GET', `/api/trips/${tripId}/expenses`),
      api('GET', `/api/trips/${tripId}/balances`),
    ]);
    document.title = `Trip Splitter - ${trip.name}`;
    $('trip-name').textContent = trip.name;
    $('trip-dest').textContent = trip.destination;
    renderActions();
    renderMembers();
    renderExpenses(expenses);
    renderBalances(bal);
  }

  function renderActions() {
    const acts = [];
    if (trip.is_owner) {
      acts.push(
        h('button', { onclick: editTrip }, 'Edit trip'),
        h('button', { class: 'danger', onclick: deleteTrip }, 'Delete trip')
      );
    }
    $('trip-actions').replaceChildren(...acts);
  }

  async function editTrip() {
    const name = prompt('Trip name', trip.name);
    if (name === null) return;
    const destination = prompt('Destination', trip.destination);
    if (destination === null) return;
    try { await api('PUT', `/api/trips/${tripId}`, { name, destination }); await load(); } catch (e) { alert(e.message); }
  }

  async function deleteTrip() {
    if (!confirm(`Delete "${trip.name}" and all its expenses? This cannot be undone.`)) return;
    try { await api('DELETE', `/api/trips/${tripId}`); location.href = 'trips.html'; } catch (e) { alert(e.message); }
  }

  function renderMembers() {
    const items = trip.members.map((m) => {
      const canRemove = m.id !== trip.owner_id && (trip.is_owner || m.id === trip.me);
      return h('li', { class: 'row between' },
        h('div', {},
          h('strong', {}, m.name), ' ',
          m.id === trip.owner_id ? h('span', { class: 'tag' }, 'owner') : null,
          m.id === trip.me ? h('span', { class: 'tag' }, 'you') : null,
          h('div', { class: 'muted' }, m.email)),
        canRemove
          ? h('button', { class: 'danger', onclick: () => removeMember(m) }, m.id === trip.me ? 'Leave' : 'Remove')
          : null);
    });
    for (const p of trip.pending_invites) {
      items.push(h('li', {}, h('strong', {}, p.name), ' ', h('span', { class: 'tag' }, 'invited'), h('div', { class: 'muted' }, p.email)));
    }
    $('members').replaceChildren(...items);
  }

  async function removeMember(m) {
    const self = m.id === trip.me;
    if (!confirm(self ? 'Leave this trip?' : `Remove ${m.name} from this trip?`)) return;
    try {
      await api('DELETE', `/api/trips/${tripId}/members/${m.id}`);
      if (self) location.href = 'trips.html'; else await load();
    } catch (e) { alert(e.message); }
  }

  $('invite-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = $('invite-msg');
    msg.className = 'error';
    msg.textContent = '';
    try {
      const r = await api('POST', `/api/trips/${tripId}/invites`, { email: $('invite-email').value });
      $('invite-email').value = '';
      msg.className = 'muted';
      msg.textContent = `Invitation sent to ${r.name}.`;
      await load();
    } catch (err) {
      msg.textContent = err.message;
    }
  });

  function renderExpenses(list) {
    $('no-expenses').hidden = list.length > 0;
    $('expenses').replaceChildren(
      ...list.map((x) => {
        const canEdit = [x.created_by, x.paid_by, trip.owner_id].includes(trip.me);
        return h('li', {},
          h('div', { class: 'row between' },
            h('div', {},
              h('strong', {}, x.description),
              h('div', { class: 'muted' }, `Paid by ${x.paid_by_name} · ${x.created_at.slice(0, 10)}`)),
            h('div', { class: 'amount' }, money(x.amount_cents))),
          h('div', { class: 'muted' }, 'Owed: ' + x.shares.map((s) => `${s.name} ${money(s.share_cents)}`).join(', ')),
          canEdit
            ? h('div', { class: 'row' },
                h('button', { class: 'link', onclick: () => openDialog(x) }, 'Edit'),
                h('button', { class: 'link danger', onclick: () => deleteExpense(x) }, 'Delete'))
            : null);
      })
    );
  }

  async function deleteExpense(x) {
    if (!confirm(`Delete "${x.description}"?`)) return;
    try { await api('DELETE', `/api/expenses/${x.id}`); await load(); } catch (e) { alert(e.message); }
  }

  function renderBalances({ balances, settlements }) {
    $('balances').replaceChildren(
      ...balances.map((b) =>
        h('li', { class: 'row between' },
          h('span', {}, b.name, b.user_id === trip.me ? ' (you)' : ''),
          h('span', { class: 'amount ' + (b.net_cents > 0 ? 'pos' : b.net_cents < 0 ? 'neg' : '') },
            b.net_cents > 0 ? `gets back ${money(b.net_cents)}` : b.net_cents < 0 ? `owes ${money(-b.net_cents)}` : 'settled')))
    );
    $('all-settled').hidden = settlements.length > 0;
    $('settlements').replaceChildren(
      ...settlements.map((s) =>
        h('li', { class: 'row between' },
          h('span', {}, `${s.from_name} pays ${s.to_name}`),
          h('span', { class: 'amount' }, money(s.amount_cents))))
    );
  }

  // ---- Expense dialog ----
  const dlg = $('dlg');
  const mode = () => document.querySelector('input[name=mode]:checked').value;

  function buildSplitRows(prefill) {
    // prefill: { userId: cents } or null (everyone included for equal split)
    $('split-rows').replaceChildren(
      ...trip.members.map((m) => {
        const has = prefill ? prefill[m.id] !== undefined : true;
        const chk = h('input', { type: 'checkbox', 'data-uid': m.id, checked: has });
        const amt = h('input', {
          type: 'number', step: '0.01', min: '0', inputmode: 'decimal', 'data-uid': m.id,
          'aria-label': `Amount for ${m.name}`, value: prefill && has ? dollars(prefill[m.id]) : '',
        });
        return h('div', { class: 'split-row' },
          h('label', { class: 'chk' }, chk, m.name), amt);
      })
    );
    applyMode();
  }

  function applyMode() {
    const custom = mode() === 'custom';
    $('split-rows').querySelectorAll('input[type=number]').forEach((i) => { i.hidden = !custom; });
    $('split-rows').querySelectorAll('input[type=checkbox]').forEach((c) => { c.hidden = custom; });
    updateHint();
  }

  function updateHint() {
    const total = Math.round(parseFloat($('e-amount').value || '0') * 100) || 0;
    if (mode() === 'custom') {
      const sum = [...$('split-rows').querySelectorAll('input[type=number]')]
        .reduce((a, i) => a + (Math.round(parseFloat(i.value || '0') * 100) || 0), 0);
      $('split-hint').textContent = `Entered ${money(sum)} of ${money(total)}` + (sum === total ? '' : ` (${money(total - sum)} left)`);
    } else {
      const n = $('split-rows').querySelectorAll('input[type=checkbox]:checked').length;
      $('split-hint').textContent = n && total ? `About ${money(Math.floor(total / n))} each` : '';
    }
  }

  document.querySelectorAll('input[name=mode]').forEach((r) => r.addEventListener('change', applyMode));
  $('e-amount').addEventListener('input', updateHint);
  $('split-rows').addEventListener('input', updateHint);
  $('e-cancel').onclick = () => dlg.close();
  $('add-expense').onclick = () => openDialog(null);

  function openDialog(expense) {
    editingId = expense ? expense.id : null;
    $('dlg-title').textContent = expense ? 'Edit expense' : 'Add expense';
    $('e-err').textContent = '';
    $('e-desc').value = expense ? expense.description : '';
    $('e-amount').value = expense ? dollars(expense.amount_cents) : '';
    $('e-payer').replaceChildren(
      ...trip.members.map((m) => h('option', { value: m.id, selected: m.id === (expense ? expense.paid_by : trip.me) }, m.name))
    );
    let prefill = null;
    if (expense) {
      prefill = {};
      expense.shares.forEach((s) => { prefill[s.user_id] = s.share_cents; });
    }
    document.querySelector(`input[name=mode][value=${expense ? 'custom' : 'equal'}]`).checked = true;
    buildSplitRows(prefill);
    dlg.showModal();
  }

  $('expense-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('e-err').textContent = '';
    const body = {
      description: $('e-desc').value,
      amount: $('e-amount').value,
      paid_by: Number($('e-payer').value),
    };
    if (mode() === 'equal') {
      body.split = {
        mode: 'equal',
        user_ids: [...$('split-rows').querySelectorAll('input[type=checkbox]:checked')].map((c) => Number(c.dataset.uid)),
      };
    } else {
      const shares = {};
      $('split-rows').querySelectorAll('input[type=number]').forEach((i) => {
        if (i.value !== '') shares[i.dataset.uid] = i.value;
      });
      body.split = { mode: 'custom', shares };
    }
    try {
      if (editingId) await api('PUT', `/api/expenses/${editingId}`, body);
      else await api('POST', `/api/trips/${tripId}/expenses`, body);
      dlg.close();
      await load();
    } catch (err) {
      $('e-err').textContent = err.message;
    }
  });

  load().catch(() => {});
})();
