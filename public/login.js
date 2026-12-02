(function () {
  const { api } = App;
  const $ = (id) => document.getElementById(id);
  let mode = 'login';

  function setMode(m) {
    mode = m;
    $('tab-login').setAttribute('aria-selected', m === 'login');
    $('tab-register').setAttribute('aria-selected', m === 'register');
    $('name-wrap').hidden = m !== 'register';
    $('pw-hint').hidden = m !== 'register';
    $('password').autocomplete = m === 'register' ? 'new-password' : 'current-password';
    $('submit').textContent = m === 'register' ? 'Create account' : 'Log in';
    $('err').textContent = '';
  }
  $('tab-login').onclick = () => setMode('login');
  $('tab-register').onclick = () => setMode('register');

  // Demo mode: the server lists fake accounts; show one-click login buttons.
  fetch(App.apiBase + '/api/demo-accounts', { credentials: 'include' })
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      if (!d) return;
      $('demo').hidden = false;
      $('demo-btns').replaceChildren(
        ...d.accounts.map((a) =>
          App.h('button', {
            type: 'button',
            onclick: async () => {
              try {
                await api('POST', '/api/login', { email: a.email, password: d.password });
                location.href = 'trips.html';
              } catch (err) {
                $('err').textContent = err.message;
              }
            },
          }, a.name)
        )
      );
    })
    .catch(() => {});

  // Already logged in? Skip straight to the trips list.
  fetch(App.apiBase + '/api/me', { credentials: 'include' }).then((r) => { if (r.ok) location.href = 'trips.html'; });

  $('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('err').textContent = '';
    $('submit').disabled = true;
    try {
      const body = { email: $('email').value, password: $('password').value };
      if (mode === 'register') body.name = $('name').value;
      await api('POST', mode === 'register' ? '/api/register' : '/api/login', body);
      location.href = 'trips.html';
    } catch (err) {
      $('err').textContent = err.message;
    } finally {
      $('submit').disabled = false;
    }
  });
})();
