// Platform admin page (/platform): Jupiter staff manage subscribers, billing, plans and access.
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = EG.esc;
  const nf = new Intl.NumberFormat('en-PH');
  const peso = (c) => `₱${(Number(c || 0) / 100).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const pesoWhole = (p) => (p == null ? '—' : `₱${nf.format(p)}`);
  const fmtDate = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '—');
  const fmtWhen = (d) => (d ? new Date(`${String(d).replace(' ', 'T')}Z`).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
  const BILLING = { complimentary: 'No charge', trial: 'Free trial', pass: 'Event pass (paid once)', monthly: 'Monthly', yearly: 'Yearly' };
  const METHODS = ['GCash', 'Maya', 'Bank transfer', 'Check', 'Cash'];

  let me = null, plans = [], data = null, selected = null, filter = 'all', billFilter = 'unpaid';

  async function api(url, opts = {}) {
    const r = await fetch(url, { credentials: 'same-origin', headers: opts.body ? { 'content-type': 'application/json' } : {}, ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && !url.includes('/login')) { showLogin(); throw new Error('Sign in to continue.'); }
    if (!r.ok) throw Object.assign(new Error(j.message || 'Something went wrong.'), { status: r.status, body: j });
    return j;
  }
  const post = (url, body, method = 'POST') => api(url, { method, body: body || {} });

  // ---------------------------------------------------------------- dialog
  let dlgRun = null;
  function dialog({ title, body, okLabel = 'Save', danger = false, run, cancel = true }) {
    $('dlgTitle').textContent = title;
    $('dlgBody').innerHTML = body;
    $('dlgErr').textContent = '';
    $('dlgOk').textContent = okLabel;
    $('dlgOk').className = `btn ${danger ? 'btn-danger' : 'btn-primary'}`;
    $('dlgCancel').hidden = !cancel;
    dlgRun = run;
    $('dlg').showModal();
    const first = $('dlgBody').querySelector('input, select, textarea');
    if (first) first.focus();
  }
  $('dlgCancel').addEventListener('click', () => $('dlg').close());
  $('dlgForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!dlgRun) return $('dlg').close();
    $('dlgOk').disabled = true;
    try { const keep = await dlgRun(); if (keep !== true) $('dlg').close(); } catch (err) { $('dlgErr').textContent = err.message; }
    finally { $('dlgOk').disabled = false; }
  });
  const val = (id) => ($(id) ? $(id).value.trim() : '');
  const field = (id, label, input, help = '') => `<label class="f" for="${id}">${label}${input}${help ? `<span class="help">${help}</span>` : ''}</label>`;
  const inp = (id, v = '', attrs = '') => `<input id="${id}" value="${esc(v ?? '')}" ${attrs}>`;
  const sel = (id, opts, v) => `<select id="${id}">${opts.map(([k, l]) => `<option value="${esc(k)}"${String(k) === String(v ?? '') ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  const planOpts = (withTrial = true) => plans.filter((p) => withTrial || p.key !== 'trial').map((p) => [p.key, p.label]);
  const priceOf = (planKey, billing) => { const p = (plans.find((x) => x.key === planKey) || {}).price || {}; return billing === 'pass' ? p.once : billing === 'monthly' ? p.monthly : billing === 'yearly' ? p.yearly : null; };

  // ---------------------------------------------------------------- sign in
  function showLogin(msg = '') {
    $('appView').hidden = true; $('pwView').hidden = true; $('loginView').hidden = false;
    $('loginErr').textContent = msg;
    $('user').focus();
  }
  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const r = await post('/api/admin/login', { username: val('user'), password: $('key').value });
      $('key').value = '';
      await start(r.user);
    } catch (err) { $('loginErr').textContent = err.message; }
  });
  $('pwForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if ($('pwNew').value.length < 8) { $('pwErr').textContent = 'Choose at least 8 characters.'; return; }
    try { await post('/api/admin/me/password', { current: $('pwCur').value, next: $('pwNew').value }); location.reload(); } catch (err) { $('pwErr').textContent = err.message; }
  });
  $('signOut').addEventListener('click', async () => { try { await post('/api/admin/logout'); } catch {} location.reload(); });

  async function start(user) {
    if (user && user.mustChange) { $('loginView').hidden = true; $('pwView').hidden = false; return; }
    if (!user || !['owner', 'platform'].includes(user.role)) return showLogin(user ? 'This account isn’t a Jupiter staff account. Use the event admin page instead.' : '');
    try { me = await api('/api/platform/me'); } catch (err) { return showLogin(err.message); }
    plans = me.plans;
    $('loginView').hidden = true; $('pwView').hidden = true; $('appView').hidden = false;
    $('whoName').textContent = me.name;
    $('whoAvatar').textContent = (me.name || '?').charAt(0).toUpperCase();
    document.querySelectorAll('[data-owner]').forEach((el) => { el.hidden = me.role !== 'owner'; });
    route();
  }
  (async () => {
    try { const r = await api('/api/admin/session'); if (r.signedIn) return start(r.user); } catch {}
    showLogin();
  })();

  // ---------------------------------------------------------------- routing
  window.addEventListener('hashchange', () => me && route());
  $('search').addEventListener('input', () => { const h = location.hash.replace(/^#\/?/, ''); if (h.startsWith('billing')) renderBilling(); else renderSubs(); });
  function route() {
    const h = location.hash.replace(/^#\/?/, '').split('/')[0] || 'subs';
    document.querySelectorAll('.sidenav a[data-nav]').forEach((a) => a.toggleAttribute('aria-current', a.dataset.nav === h));
    document.querySelectorAll('.sidenav a[data-nav]').forEach((a) => { if (a.dataset.nav === h) a.setAttribute('aria-current', 'page'); });
    window.scrollTo(0, 0);
    if (h === 'billing') return showBilling();
    if (h === 'plans') return showPlans();
    if (h === 'activity') return showActivity();
    if (h === 'settings') return showSettings();
    return showSubs();
  }

  // ---------------------------------------------------------------- subscribers
  const STATUS_FILTERS = [['all', 'All'], ['trial', 'Trial'], ['active', 'Active'], ['past_due', 'Past due', true], ['paused', 'Paused or ended', true], ['suspended', 'Suspended']];
  const matchStatus = (c, f) => f === 'all' || (f === 'paused' ? ['paused', 'ended', 'expired'].includes(c.status) : f === 'active' ? ['active', 'complimentary'].includes(c.status) : c.status === f);
  async function showSubs() {
    $('view').innerHTML = '<p class="sub">Loading…</p>';
    try { data = await api('/api/platform/overview'); } catch (err) { $('view').innerHTML = `<p class="err">${esc(err.message)}</p>`; return; }
    const t = data.tiles;
    $('view').innerHTML = `
      <div class="head"><div><h1>Subscribers</h1><p class="sub">Every client, their plan and where they stand. Amounts before VAT unless noted.</p></div>
        <button class="btn btn-quiet" type="button" id="billDue">Bill all due this week</button>
        <button class="btn btn-primary" type="button" id="addClient">+ Add subscriber</button></div>
      <div class="tiles">
        <div class="tile card"><span class="l">Recurring revenue / month</span><span class="v">${peso(t.mrr)}</span><span class="n">subscriptions, before VAT</span></div>
        <div class="tile card"><span class="l">Collected this month</span><span class="v">${peso(t.collected)}</span><span class="n">incl. VAT and event passes</span></div>
        <div class="tile card"><span class="l">Trials ending in 7 days</span><span class="v">${nf.format(t.trialsEnding)}</span><span class="n">${t.trialsEnding ? 'follow up' : 'none'}</span></div>
        <div class="tile card"><span class="l">Unpaid statements</span><span class="v" style="${t.unpaidCount ? 'color:var(--error)' : ''}">${nf.format(t.unpaidCount)}</span><span class="n">${peso(t.unpaidAmount)} incl. VAT</span></div>
      </div>
      <div class="split"><section class="card main"><div class="chips" id="chips"></div><div class="tbl-wrap"><table>
        <thead><tr><th>Client</th><th>Plan</th><th>Usage</th><th>Paid until</th><th>Status</th></tr></thead><tbody id="subRows"></tbody></table></div></section>
        <aside class="card panel" id="panel"><p class="sub" style="margin:0">Select a subscriber to see their details and controls.</p></aside></div>`;
    $('addClient').addEventListener('click', addClient);
    $('billDue').addEventListener('click', billDue);
    renderSubs();
    if (selected) openPanel(selected);
  }
  function renderSubs() {
    if (!data || !$('subRows')) return;
    const q = val('search').toLowerCase();
    const list = data.clients.filter((c) => !q || `${c.name} ${c.contact} ${c.email}`.toLowerCase().includes(q));
    $('chips').innerHTML = STATUS_FILTERS.map(([k, l, bad]) => `<button type="button" class="chip-btn${bad ? ' bad' : ''}" data-f="${k}" aria-pressed="${filter === k}">${l} · ${list.filter((c) => matchStatus(c, k)).length}</button>`).join('');
    $('chips').querySelectorAll('[data-f]').forEach((b) => b.addEventListener('click', () => { filter = b.dataset.f; renderSubs(); }));
    const rows = list.filter((c) => matchStatus(c, filter));
    $('subRows').innerHTML = rows.length ? rows.map((c) => `<tr class="pick${c.id === selected ? ' sel' : ''}" data-id="${c.id}">
        <td><b>${esc(c.name)}</b><span class="s">${esc(c.email || c.contact || '')}</span></td>
        <td>${esc(c.planLabel)}<span class="s">${esc(BILLING[c.billing] || c.billing)}${c.price ? ` · ${pesoWhole(c.price)}` : ''}</span></td>
        <td>${nf.format(c.usage.activeEvents)} active ${c.usage.activeEvents === 1 ? 'event' : 'events'}${c.limits.events ? ` of ${c.limits.events}` : ''}<span class="s">${nf.format(c.usage.biggestEvent)}${c.limits.registrations ? ` of ${nf.format(c.limits.registrations)}` : ''} guests · ${nf.format(c.usage.users)} staff</span></td>
        <td>${c.billing === 'trial' ? `Trial to ${fmtDate(c.trialEnds)}` : c.billing === 'complimentary' ? '—' : fmtDate(c.paidUntil)}${c.unpaidStatements ? `<span class="s" style="color:var(--warn)">${c.unpaidStatements} unpaid ${c.unpaidStatements === 1 ? 'statement' : 'statements'}</span>` : ''}</td>
        <td><span class="badge b-${esc(c.status)}">${esc(c.statusLabel)}</span></td></tr>`).join('')
      : `<tr><td colspan="5" class="empty">${data.clients.length ? 'No subscribers match.' : 'No subscribers yet. Add your first one, or share the sign-up page: ' + esc(location.origin) + '/signup'}</td></tr>`;
    $('subRows').querySelectorAll('tr[data-id]').forEach((tr) => tr.addEventListener('click', () => openPanel(Number(tr.dataset.id))));
  }
  async function reloadSubs() { data = await api('/api/platform/overview'); renderSubs(); if (selected) openPanel(selected); }

  async function openPanel(id) {
    selected = id;
    renderSubs();
    let d;
    try { d = await api(`/api/platform/clients/${id}`); } catch (err) { $('panel').innerHTML = `<p class="err">${esc(err.message)}</p>`; return; }
    const c = d.client, F = EG.FEATURES;
    $('panel').innerHTML = `
      <div><h2 style="font-size:18px">${esc(c.name)}</h2><p class="sub" style="font-size:13px">${esc(c.planLabel)} · ${esc(BILLING[c.billing] || c.billing)} · since ${fmtDate(c.createdAt)}</p>
        <p style="margin:8px 0 0"><span class="badge b-${esc(c.status)}">${esc(c.statusLabel)}</span></p></div>
      <div class="acts">
        <button class="btn btn-quiet" type="button" data-a="edit">Change plan</button>
        <button class="btn btn-quiet" type="button" data-a="bill">New statement</button>
        <button class="btn btn-quiet" type="button" data-a="trial">${c.billing === 'trial' ? 'Extend trial' : 'Give a trial'}</button>
        ${c.active ? '<button class="btn btn-danger" type="button" data-a="suspend">Suspend access</button>' : '<button class="btn btn-primary" type="button" data-a="restore">Restore access</button>'}
      </div>
      <div><div class="sect">Limits</div>
        <div class="kv"><span>Active events</span><b>${c.limits.events == null ? 'Unlimited' : `${c.usage.activeEvents} of ${c.limits.events}`}</b></div>
        <div class="kv"><span>Guests per event</span><b>${c.limits.registrations == null ? 'Unlimited' : nf.format(c.limits.registrations)}</b></div>
        <div class="kv"><span>Staff accounts</span><b>${c.usage.users} of ${c.limits.accounts == null ? 'unlimited' : c.limits.accounts}</b></div></div>
      <div><div class="sect">Features</div>${Object.keys(F).map((k) => `<div class="kv"><span>${esc(F[k].split(' (')[0])}</span><b class="${c.features[k] ? 'yes' : 'no'}">${c.features[k] ? 'On' : 'Off'}${c.ownFeatures[k] !== undefined ? ' *' : ''}</b></div>`).join('')}
        <p class="sub" style="font-size:12px">* a special setting for this client. Change it with “Change plan”.</p></div>
      <div><div class="sect">Events</div>${d.events.length ? d.events.slice(0, 6).map((e) => `<div class="kv"><span>${esc(e.name || e.slug)}<span class="s" style="display:block;font-size:12px">${esc(e.status)}${e.date ? ` · ${esc(e.date)}` : ''}</span></span><b>${nf.format(e.registered)}</b></div>`).join('') : '<p class="sub" style="margin:0">No events yet.</p>'}</div>
      <div><div class="sect">Statements</div>${d.statements.length ? d.statements.slice(0, 6).map((s) => `<div class="kv"><span><a href="/api/platform/statements/${s.id}/print" target="_blank" rel="noopener">${esc(s.number)}</a><span style="display:block;font-size:12px">${fmtDate(s.issuedAt)}</span></span><span style="text-align:right">${peso(s.total)}<br><span class="badge b-${esc(s.status)}">${esc(s.status)}</span>${s.status === 'unpaid' ? ` <button type="button" class="btn btn-quiet" style="margin-top:6px" data-pay="${s.id}">Record payment</button>` : ''}</span></div>`).join('') : '<p class="sub" style="margin:0">None yet.</p>'}</div>
      <div><div class="sect">Accounts</div>${d.users.length ? d.users.map((u) => `<div class="kv"><span>${esc(u.name)}<span style="display:block;font-size:12px">${esc(u.username)}</span></span><span>${u.role === 'manager' ? 'Admin' : 'Viewer'}</span></div>`).join('') : '<p class="sub" style="margin:0">No accounts yet.</p>'}</div>
      ${c.notes ? `<div><div class="sect">Notes</div><p style="margin:0;white-space:pre-line">${esc(c.notes)}</p></div>` : ''}`;
    const P = $('panel');
    P.querySelector('[data-a="edit"]').addEventListener('click', () => editClient(c));
    P.querySelector('[data-a="bill"]').addEventListener('click', () => newStatement(c));
    P.querySelector('[data-a="trial"]').addEventListener('click', () => extendTrial(c));
    const sus = P.querySelector('[data-a="suspend"]'), res = P.querySelector('[data-a="restore"]');
    if (sus) sus.addEventListener('click', () => dialog({ title: `Suspend ${c.name}?`, danger: true, okLabel: 'Suspend access',
      body: '<p>Their accounts can’t sign in and their registration pages close. Check-in, name tags and the raffle keep working for any event already happening.</p><p>You can restore access at any time; nothing is deleted.</p>',
      run: async () => { await post(`/api/platform/clients/${c.id}`, { active: false }, 'PATCH'); await reloadSubs(); } }));
    if (res) res.addEventListener('click', async () => { await post(`/api/platform/clients/${c.id}`, { active: true }, 'PATCH'); await reloadSubs(); });
    P.querySelectorAll('[data-pay]').forEach((b) => b.addEventListener('click', () => recordPayment(d.statements.find((s) => s.id === Number(b.dataset.pay)), c.name)));
  }

  function addClient() {
    dialog({
      title: 'Add a subscriber', okLabel: 'Add subscriber',
      body: `<div class="grid2">${field('nName', 'Organization', inp('nName'))}${field('nEmail', 'Billing email', inp('nEmail', '', 'type="email"'))}</div>
        ${field('nContact', 'Contact person and number', inp('nContact'))}
        <div class="grid2">${field('nBilling', 'How they pay', sel('nBilling', Object.entries(BILLING), 'trial'))}${field('nPlan', 'Plan', sel('nPlan', planOpts(), 'trial'))}</div>
        <div class="grid2">${field('nPrice', 'Price before VAT (₱)', inp('nPrice', '', 'inputmode="numeric" placeholder="Plan price"'), 'Leave blank for the plan’s price.')}${field('nTrial', 'Trial length (days)', inp('nTrial', '14', 'inputmode="numeric"'))}</div>
        <div class="sect" style="margin-top:6px">First administrator account (optional)</div>
        <div class="grid2">${field('nAdminName', 'Name', inp('nAdminName'))}${field('nAdminUser', 'Username', inp('nAdminUser', '', 'autocapitalize="none" placeholder="e.g. their email"'))}</div>`,
      run: async () => {
        const r = await post('/api/platform/clients', { name: val('nName'), email: val('nEmail'), contact: val('nContact'), billing: $('nBilling').value, plan: $('nPlan').value, price: val('nPrice'), trialDays: val('nTrial'), adminName: val('nAdminName'), adminUsername: val('nAdminUser') });
        selected = r.client.id;
        await reloadSubs();
        if (r.tempPassword) setTimeout(() => showTemp(r.adminUsername, r.tempPassword, `${location.origin}/admin`), 50);
      },
      afterOpen: null,
    });
    const sync = () => { const t = $('nBilling').value === 'trial'; $('nTrial').closest('label').style.visibility = t ? '' : 'hidden'; if (t) $('nPlan').value = 'trial'; $('nPrice').placeholder = priceOf($('nPlan').value, $('nBilling').value) ? `Plan price: ₱${nf.format(priceOf($('nPlan').value, $('nBilling').value))}` : 'No charge'; };
    $('nBilling').addEventListener('change', () => { const b = $('nBilling').value; if (b === 'pass' && !['basic', 'standard', 'premium'].includes($('nPlan').value)) $('nPlan').value = 'standard'; if ((b === 'monthly' || b === 'yearly') && !['pro', 'business'].includes($('nPlan').value)) $('nPlan').value = 'pro'; sync(); });
    $('nPlan').addEventListener('change', sync); sync();
  }
  function showTemp(user, pw, url) {
    dialog({ title: 'Account created', okLabel: 'Done', cancel: false,
      body: `<p>Send these to the client administrator. The temporary password is shown only now; they choose their own on first sign-in.</p>
        <p style="margin:8px 0 4px">Sign in at <b>${esc(url)}</b> with username <b>${esc(user)}</b> and:</p><div class="pw-box">${esc(pw)}</div>` });
  }
  function editClient(c) {
    const L = EG.PLAN_LIMITS, F = EG.FEATURES;
    dialog({
      title: `Change ${c.name}`, okLabel: 'Save changes',
      body: `<div class="grid2">${field('eName', 'Organization', inp('eName', c.name))}${field('eEmail', 'Billing email', inp('eEmail', c.email, 'type="email"'))}</div>
        ${field('eContact', 'Contact person and number', inp('eContact', c.contact))}
        <div class="grid2">${field('eBilling', 'How they pay', sel('eBilling', Object.entries(BILLING), c.billing))}${field('ePlan', 'Plan', sel('ePlan', planOpts(), c.plan))}</div>
        <div class="grid2">${field('ePrice', 'Price before VAT (₱)', inp('ePrice', c.price ?? '', 'inputmode="numeric"'), 'Blank = the plan’s price.')}${field('ePaid', 'Paid until', inp('ePaid', c.paidUntil || '', 'type="date"'), 'Set automatically when a statement is paid.')}</div>
        ${field('eTrial', 'Trial ends', inp('eTrial', c.trialEnds || '', 'type="date"'))}
        <div class="sect" style="margin-top:6px">Special limits for this client</div>
        <div class="grid2">${Object.keys(L).map((k) => field(`l_${k}`, L[k], inp(`l_${k}`, c.ownLimits[k] === undefined ? '' : c.ownLimits[k] === null ? 'none' : c.ownLimits[k], 'placeholder="Plan’s"'))).join('')}</div>
        <p class="sub" style="font-size:12px;margin:0">A number, “none” for no limit, or blank to follow the plan. E.g. 1,800 guests on Premium for an event with extra guests.</p>
        <div class="sect" style="margin-top:6px">Special features</div>
        ${Object.keys(F).map((k) => `<div class="feat"><span>${esc(F[k].split(' (')[0])}</span>${sel(`f_${k}`, [['', 'Plan’s'], ['on', 'On'], ['off', 'Off']], c.ownFeatures[k] === true ? 'on' : c.ownFeatures[k] === false ? 'off' : '')}</div>`).join('')}
        ${field('eNotes', 'Notes (only Jupiter staff see these)', `<textarea id="eNotes">${esc(c.notes)}</textarea>`)}`,
      run: async () => {
        await post(`/api/platform/clients/${c.id}`, {
          name: val('eName'), email: val('eEmail'), contact: val('eContact'), billing: $('eBilling').value, plan: $('ePlan').value,
          price: val('ePrice'), paidUntil: val('ePaid'), trialEnds: val('eTrial'), notes: $('eNotes').value,
          ownLimits: Object.fromEntries(Object.keys(L).map((k) => [k, val(`l_${k}`)])),
          ownFeatures: Object.fromEntries(Object.keys(F).map((k) => [k, $(`f_${k}`).value === 'on' ? true : $(`f_${k}`).value === 'off' ? false : null])),
        }, 'PATCH');
        await reloadSubs();
      },
    });
  }
  function extendTrial(c) {
    dialog({ title: c.billing === 'trial' ? `Extend ${c.name}’s trial` : `Give ${c.name} a trial`, okLabel: 'Extend trial',
      body: `${field('tDays', 'Days to add', inp('tDays', '7', 'inputmode="numeric"'), 'Up to 60. The trial plan allows 30 test guests with every feature.')}`,
      run: async () => { await post(`/api/platform/clients/${c.id}/extend-trial`, { days: val('tDays') }); await reloadSubs(); } });
  }

  // ---------------------------------------------------------------- statements
  async function newStatement(c) {
    let s = { description: '', price: '' };
    try { s = await api(`/api/platform/clients/${c.id}/suggest`); } catch {}
    const lineHtml = (i, d = '', q = 1, u = '') => `<div class="line" data-line="${i}"><input placeholder="Description" value="${esc(d)}" data-k="desc" aria-label="Description"><input inputmode="numeric" value="${esc(q)}" data-k="qty" aria-label="Quantity"><input inputmode="decimal" placeholder="Unit ₱" value="${esc(u)}" data-k="unit" aria-label="Unit price before VAT"><button type="button" class="btn btn-quiet" data-rm aria-label="Remove line">×</button></div>`;
    dialog({
      title: `New statement for ${c.name}`, okLabel: 'Create statement',
      body: `<p class="sub" style="margin:0">Prices before VAT. 12% VAT is added below.</p>
        <div class="lines" id="lines">${lineHtml(0, s.description, 1, s.price || '')}</div>
        <button type="button" class="btn btn-quiet" id="addLine" style="align-self:flex-start">+ Add a line</button>
        <p class="sub" style="font-size:12px;margin:0">For example: on-site staff, equipment kit, extra guests (₱15 each on Premium), setup.</p>
        <div class="totals" id="totals"></div>
        <div class="grid2">${field('sDue', 'Due in (days)', inp('sDue', '7', 'inputmode="numeric"'))}${field('sExt', 'When paid, active until', inp('sExt', s.extendsTo || '', 'type="date"'), 'Blank: payment doesn’t change the paid-until date.')}</div>`,
      run: async () => {
        const items = [...$('lines').querySelectorAll('.line')].map((l) => ({ desc: l.querySelector('[data-k="desc"]').value, qty: l.querySelector('[data-k="qty"]').value, unit: l.querySelector('[data-k="unit"]').value }));
        const st = await post('/api/platform/statements', { clientId: c.id, items, description: items[0] && items[0].desc, dueDays: val('sDue'), extendsTo: val('sExt') });
        await reloadSubs();
        setTimeout(() => dialog({ title: `${st.number} created`, okLabel: 'Done', cancel: false, body: `<p>Total ${peso(st.total)} including ${peso(st.vat)} VAT.</p><p><a class="btn btn-primary" href="/api/platform/statements/${st.id}/print" target="_blank" rel="noopener">Open to print or save as PDF</a></p>` }), 50);
      },
    });
    let n = 1;
    const totals = () => {
      const sub = [...$('lines').querySelectorAll('.line')].reduce((a, l) => a + Math.round((Number(l.querySelector('[data-k="qty"]').value) || 0) * (Number(l.querySelector('[data-k="unit"]').value) || 0) * 100), 0);
      const vat = Math.round(sub * me.vatRate);
      $('totals').innerHTML = `<div><span>Subtotal</span><span>${peso(sub)}</span></div><div><span>VAT 12%</span><span>${peso(vat)}</span></div><div class="g"><span>Total</span><span>${peso(sub + vat)}</span></div>`;
    };
    $('lines').addEventListener('input', totals);
    $('lines').addEventListener('click', (e) => { if (e.target.closest('[data-rm]') && $('lines').children.length > 1) { e.target.closest('.line').remove(); totals(); } });
    $('addLine').addEventListener('click', () => { $('lines').insertAdjacentHTML('beforeend', lineHtml(n++)); totals(); });
    totals();
  }
  function recordPayment(s, clientName) {
    dialog({
      title: `Record payment for ${s.number}`, okLabel: 'Record payment',
      body: `<p style="margin:0">${esc(clientName || s.clientName || '')} · <b>${peso(s.total)}</b> incl. VAT</p>
        <div class="grid2">${field('pMethod', 'Paid by', sel('pMethod', METHODS.map((m) => [m, m]), 'GCash'))}${field('pDate', 'Date paid', inp('pDate', new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10), 'type="date"'))}</div>
        ${field('pRef', 'Reference number', inp('pRef'), 'From the GCash, Maya or bank receipt.')}
        ${s.extendsTo ? `<p class="note ok" style="margin:0">Their access will run until ${fmtDate(s.extendsTo)}.</p>` : ''}`,
      run: async () => { await post(`/api/platform/statements/${s.id}/pay`, { method: $('pMethod').value, paidAt: val('pDate'), ref: val('pRef') }); if ($('subRows')) await reloadSubs(); else await showBilling(); },
    });
  }
  async function billDue() {
    dialog({ title: 'Bill everyone due this week?', okLabel: 'Create statements',
      body: '<p>Creates a statement for each monthly or yearly subscriber whose paid period ends within 7 days and who has no unpaid statement yet.</p>',
      run: async () => {
        const r = await post('/api/platform/statements/bill-due');
        await reloadSubs();
        setTimeout(() => dialog({ title: r.made.length ? `${r.made.length} ${r.made.length === 1 ? 'statement' : 'statements'} created` : 'Nobody is due', okLabel: 'Done', cancel: false,
          body: r.made.length ? `<ul style="margin:0;padding-left:1.2rem">${r.made.map((s) => `<li><a href="/api/platform/statements/${s.id}/print" target="_blank" rel="noopener">${esc(s.number)}</a>, ${peso(s.total)}</li>`).join('')}</ul>` : '<p>No subscription ends in the next 7 days without a statement.</p>' }), 50);
      } });
  }

  let statements = [];
  async function showBilling() {
    $('view').innerHTML = `<div class="head"><div><h1>Billing and payments</h1><p class="sub">Statements of account with 12% VAT. Record each GCash, Maya or bank payment here.</p></div></div>
      <section class="card"><div class="chips" id="bChips"></div><div class="tbl-wrap"><table><thead><tr><th>Statement</th><th>Client</th><th>Issued</th><th>Due</th><th class="r">Subtotal</th><th class="r">VAT</th><th class="r">Total</th><th>Status</th><th></th></tr></thead><tbody id="stRows"></tbody></table></div></section>`;
    try { statements = await api('/api/platform/statements'); } catch (err) { $('stRows').innerHTML = `<tr><td colspan="9" class="err">${esc(err.message)}</td></tr>`; return; }
    renderBilling();
  }
  function renderBilling() {
    if (!$('stRows')) return;
    const q = val('search').toLowerCase();
    const list = statements.filter((s) => !q || `${s.number} ${s.clientName}`.toLowerCase().includes(q));
    $('bChips').innerHTML = [['unpaid', 'Unpaid', true], ['paid', 'Paid'], ['void', 'Void'], ['all', 'All']].map(([k, l, bad]) => `<button type="button" class="chip-btn${bad ? ' bad' : ''}" data-f="${k}" aria-pressed="${billFilter === k}">${l} · ${list.filter((s) => k === 'all' || s.status === k).length}</button>`).join('');
    $('bChips').querySelectorAll('[data-f]').forEach((b) => b.addEventListener('click', () => { billFilter = b.dataset.f; renderBilling(); }));
    const rows = list.filter((s) => billFilter === 'all' || s.status === billFilter);
    const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
    $('stRows').innerHTML = rows.length ? rows.map((s) => `<tr>
      <td><a href="/api/platform/statements/${s.id}/print" target="_blank" rel="noopener"><b>${esc(s.number)}</b></a><span class="s">${esc(s.description)}</span></td>
      <td>${esc(s.clientName || '')}</td><td>${fmtDate(s.issuedAt)}</td><td${s.status === 'unpaid' && s.dueDate < today ? ' style="color:var(--error);font-weight:600"' : ''}>${fmtDate(s.dueDate)}</td>
      <td class="r">${peso(s.subtotal)}</td><td class="r">${peso(s.vat)}</td><td class="r"><b>${peso(s.total)}</b></td>
      <td><span class="badge b-${esc(s.status)}">${esc(s.status)}</span>${s.status === 'paid' ? `<span class="s">${fmtDate(s.paidAt)} · ${esc(s.paidMethod)}${s.paidRef ? ` · ${esc(s.paidRef)}` : ''}</span>` : ''}</td>
      <td style="white-space:nowrap">${s.status === 'unpaid' ? `<button type="button" class="btn btn-primary" data-pay="${s.id}">Record payment</button> <button type="button" class="btn btn-quiet" data-void="${s.id}">Void</button>` : ''}</td></tr>`).join('')
      : '<tr><td colspan="9" class="empty">No statements here.</td></tr>';
    $('stRows').querySelectorAll('[data-pay]').forEach((b) => b.addEventListener('click', () => recordPayment(statements.find((s) => s.id === Number(b.dataset.pay)))));
    $('stRows').querySelectorAll('[data-void]').forEach((b) => b.addEventListener('click', () => {
      const s = statements.find((x) => x.id === Number(b.dataset.void));
      dialog({ title: `Void ${s.number}?`, danger: true, okLabel: 'Void statement', body: '<p>Use this for a statement made by mistake. It stays in the list, marked void.</p>', run: async () => { await post(`/api/platform/statements/${s.id}/void`); await showBilling(); } });
    }));
  }

  // ---------------------------------------------------------------- plans
  function showPlans() {
    const F = EG.FEATURES, L = EG.PLAN_LIMITS;
    const priceTxt = (p) => p.price.once ? `₱${nf.format(p.price.once)} per event${p.price.extraGuest ? `<br><span class="s">+₱${p.price.extraGuest} per extra guest</span>` : ''}` : p.price.monthly ? `₱${nf.format(p.price.monthly)} / month<br><span class="s">₱${nf.format(p.price.yearly)} / year</span>` : 'Free';
    const lim = (v) => (v == null ? 'Unlimited' : nf.format(v));
    $('view').innerHTML = `<div class="head"><div><h1>Plans and prices</h1><p class="sub">Prices before 12% VAT. A special deal for one client goes under Subscribers › Change plan.</p></div></div>
      <section class="card"><div class="tbl-wrap"><table class="plans"><thead><tr><th></th>${plans.map((p) => `<th>${esc(p.label)}</th>`).join('')}</tr></thead><tbody>
        <tr><td><b>Price</b></td>${plans.map((p) => `<td>${priceTxt(p)}</td>`).join('')}</tr>
        <tr><td><b>Price with VAT</b></td>${plans.map((p) => `<td>${p.price.once ? peso(EG.withVat(p.price.once).total) : p.price.monthly ? `${peso(EG.withVat(p.price.monthly).total)} / mo` : '—'}</td>`).join('')}</tr>
        ${Object.keys(L).map((k) => `<tr><td>${esc(L[k])}</td>${plans.map((p) => `<td>${lim(p.limits[k])}</td>`).join('')}</tr>`).join('')}
        ${Object.keys(F).map((k) => `<tr><td>${esc(F[k].split(' (')[0])}</td>${plans.map((p) => `<td class="${p.features[k] ? 'yes' : 'no'}">${p.features[k] ? '✓' : '–'}</td>`).join('')}</tr>`).join('')}
      </tbody></table></div></section>
      <section class="card" style="margin-top:16px"><div class="pad"><h2>Rules</h2><ul class="sub" style="padding-left:1.2rem;margin:10px 0 0">
        <li>Free trial: 14 days, 30 test guests, every feature. New organizations can sign up themselves at <b>${esc(location.origin)}/signup</b>.</li>
        <li>Event pass: one event, paid once. Access ends on the paid-until date (set when the statement is paid; usually 30 days after the event).</li>
        <li>Monthly and yearly: 7 days of grace after the paid-until date, then the account pauses until it is paid.</li>
        <li>Paused, ended or suspended: client admins can’t change anything and registration pages close. Check-in, name tags and the raffle never stop, so an event that is happening keeps working.</li>
        <li>Services such as on-site staff, equipment kits, setup and name tag labels are added as lines on a statement.</li></ul></div></section>`;
  }

  // ---------------------------------------------------------------- activity
  async function showActivity() {
    $('view').innerHTML = '<div class="head"><div><h1>Activity log</h1><p class="sub">Every change on this page: who, what and when.</p></div></div><section class="card"><div class="tbl-wrap"><table><thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead><tbody id="actRows"><tr><td colspan="3" class="empty">Loading…</td></tr></tbody></table></div></section>';
    try {
      const rows = await api('/api/platform/activity');
      $('actRows').innerHTML = rows.length ? rows.map((a) => `<tr><td style="white-space:nowrap">${fmtWhen(a.at)}</td><td>${esc(a.who)}</td><td>${esc(a.text)}</td></tr>`).join('') : '<tr><td colspan="3" class="empty">Nothing yet.</td></tr>';
    } catch (err) { $('actRows').innerHTML = `<tr><td colspan="3" class="err">${esc(err.message)}</td></tr>`; }
  }

  // ---------------------------------------------------------------- staff accounts and billing details
  async function showSettings() {
    const owner = me.role === 'owner';
    $('view').innerHTML = `<div class="head"><div><h1>Staff and billing details</h1><p class="sub">Who can open this page, and what appears on statements.</p></div></div>
      <div class="split"><section class="card main"><div class="pad" style="display:flex;flex-direction:column;gap:14px">
        <h2>Details on statements</h2>
        ${field('sName', 'Company name', inp('sName', '', owner ? '' : 'disabled'))}
        ${field('sAddr', 'Company address', inp('sAddr', '', owner ? '' : 'disabled'))}
        <div class="grid2">${field('sTin', 'TIN', inp('sTin', '', owner ? '' : 'disabled'))}${field('sMail', 'Billing email', inp('sMail', '', `type="email" ${owner ? '' : 'disabled'}`))}</div>
        ${field('sPay', 'How to pay (shown on unpaid statements)', `<textarea id="sPay" ${owner ? '' : 'disabled'} placeholder="GCash: 09XX XXX XXXX (Jupiter Systems, Inc.)&#10;BDO: account name and number"></textarea>`)}
        ${owner ? '<div class="row"><button class="btn btn-primary" type="button" id="saveSet">Save details</button><span class="sub" id="setMsg" role="status"></span></div>' : '<p class="sub">Only the main administrator can change these.</p>'}
      </div></section>
      <aside class="card panel"><h2>Jupiter staff accounts</h2><p class="sub" style="margin:0">They can open this page, but not clients’ events. The main administrator signs in with the ADMIN_KEY setting.</p>
        <div id="admins"></div>${owner ? '<button class="btn btn-quiet" type="button" id="addAdmin">+ Add staff account</button>' : ''}</aside></div>`;
    try {
      const s = await api('/api/platform/settings');
      $('sName').value = s.company_name || 'Jupiter Systems, Inc.'; $('sAddr').value = s.company_address; $('sTin').value = s.company_tin; $('sMail').value = s.billing_email; $('sPay').value = s.payment_instructions;
    } catch {}
    if (owner) $('saveSet').addEventListener('click', async () => {
      try { await post('/api/platform/settings', { company_name: val('sName'), company_address: val('sAddr'), company_tin: val('sTin'), billing_email: val('sMail'), payment_instructions: $('sPay').value }, 'PUT'); $('setMsg').textContent = 'Saved.'; }
      catch (err) { $('setMsg').textContent = err.message; }
    });
    const loadAdmins = async () => {
      const list = await api('/api/platform/admins');
      $('admins').innerHTML = list.length ? list.map((u) => `<div class="kv"><span>${esc(u.name)}<span style="display:block;font-size:12px">${esc(u.username)}${u.last_login_at ? ` · last in ${fmtWhen(u.last_login_at)}` : ' · never signed in'}</span></span>${owner ? `<button type="button" class="btn btn-quiet" data-rm="${u.id}">Remove</button>` : ''}</div>`).join('') : '<p class="sub" style="margin:0">None yet.</p>';
      $('admins').querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => dialog({ title: 'Remove this staff account?', danger: true, okLabel: 'Remove', body: '<p>They can no longer open the platform admin page.</p>', run: async () => { await api(`/api/platform/admins/${b.dataset.rm}`, { method: 'DELETE' }); await loadAdmins(); } })));
    };
    loadAdmins();
    if (owner) $('addAdmin').addEventListener('click', () => dialog({ title: 'Add a Jupiter staff account', okLabel: 'Add account',
      body: `${field('aName', 'Name', inp('aName'))}${field('aUser', 'Username', inp('aUser', '', 'autocapitalize="none"'))}`,
      run: async () => { const r = await post('/api/platform/admins', { name: val('aName'), username: val('aUser') }); await loadAdmins(); setTimeout(() => showTemp(r.username, r.tempPassword, `${location.origin}/platform`), 50); } }));
  }
})();
