// Shared helpers for every page. No framework; user text is always inserted via textContent.
(function () {
  const apiBase = ((window.APP_CONFIG && window.APP_CONFIG.API_BASE) || '').replace(/\/+$/, '');

  async function api(method, url, body) {
    const opts = { method, headers: {}, credentials: 'include' };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(apiBase + url, opts);
    let data = null;
    try { data = await res.json(); } catch (e) { /* empty body */ }
    if (res.status === 401 && !/(index\.html|\/)$/.test(location.pathname)) {
      location.href = 'index.html';
      throw new Error('Please log in');
    }
    if (!res.ok) throw new Error((data && data.error) || 'Request failed');
    return data;
  }

  // h('div', {class:'x', onclick: fn}, 'text', childNode)
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === false || v == null) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }

  function money(cents) {
    const sign = cents < 0 ? '-' : '';
    const abs = Math.abs(cents);
    return `${sign}$${Math.floor(abs / 100).toLocaleString('en-US')}.${String(abs % 100).padStart(2, '0')}`;
  }
  const dollars = (cents) => (cents / 100).toFixed(2);

  async function initHeader() {
    const me = await api('GET', '/api/me');
    const bar = document.getElementById('bar');
    bar.append(
      h('a', { class: 'brand', href: 'trips.html' }, 'Trip Splitter'),
      h('div', { class: 'who' },
        h('span', {}, me.name),
        h('button', {
          onclick: async () => { await api('POST', '/api/logout', {}); location.href = 'index.html'; },
        }, 'Log out'))
    );
    return me;
  }

  window.App = { api, apiBase, h, money, dollars, initHeader };
})();
