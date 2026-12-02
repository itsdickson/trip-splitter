(async function () {
  const { api, h, initHeader } = App;
  const $ = (id) => document.getElementById(id);
  await initHeader();

  async function load() {
    const [trips, invites] = await Promise.all([api('GET', '/api/trips'), api('GET', '/api/invites')]);

    $('invites-card').hidden = invites.length === 0;
    $('invites').replaceChildren(
      ...invites.map((i) =>
        h('li', { class: 'row between' },
          h('div', {},
            h('strong', {}, i.trip_name),
            h('div', { class: 'muted' }, `Invited by ${i.invited_by_name}`)),
          h('div', { class: 'row' },
            h('button', { class: 'primary', onclick: () => respond(i.id, 'accept') }, 'Accept'),
            h('button', { onclick: () => respond(i.id, 'decline') }, 'Decline')))
      )
    );

    $('no-trips').hidden = trips.length > 0;
    $('trips').replaceChildren(
      ...trips.map((t) =>
        h('li', { class: 'row between' },
          h('div', {},
            h('a', { class: 'trip-link', href: `trip.html?id=${t.id}` }, t.name),
            h('div', { class: 'muted' },
              [t.destination, `${t.member_count} member${t.member_count === 1 ? '' : 's'}`, `owner: ${t.owner_name}`]
                .filter(Boolean).join(' · '))),
          h('a', { href: `trip.html?id=${t.id}` }, 'Open'))
      )
    );
  }

  async function respond(id, action) {
    try {
      await api('POST', `/api/invites/${id}/${action}`, {});
      await load();
    } catch (e) {
      alert(e.message);
    }
  }

  $('new-trip').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('new-err').textContent = '';
    try {
      const t = await api('POST', '/api/trips', { name: $('t-name').value, destination: $('t-dest').value });
      location.href = `trip.html?id=${t.id}`;
    } catch (err) {
      $('new-err').textContent = err.message;
    }
  });

  load().catch((e) => alert(e.message));
})();
