/* Invitations tab of an event: the recipient list, the invitation and reminder messages, sending now or later,
   and how each person responded (sent, opened, clicked, registered, can't make it, unsubscribed). */
(() => {
  'use strict';
  const A = window.App;
  const { $, esc } = A;
  const root = $('tInvites');
  let ev = null, st = null, q = '', show = 'all', grp = '', sendGrp = '', busy = false;

  const base = () => `/api/admin/events/${ev.id}/invites`;
  const LABEL = { new: ['Not sent yet', 'out'], sent: ['Sent', 'out'], failed: ['Failed', 'err'], opened: ['Opened', 'info'], clicked: ['Clicked the link', 'info'], registered: ['Registered', 'in'], declined: ['Can’t make it', 'warn'], unsubscribed: ['Unsubscribed', 'off'] };
  const when = (t) => (t ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(`${String(t).replace(' ', 'T')}${String(t).endsWith('Z') ? '' : 'Z'}`)) : '');
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

  async function open(e) {
    ev = e;
    root.hidden = false;
    if (!st || st.slug !== e.slug) root.innerHTML = '<p class="sub">Loading invitations…</p>';
    try { st = await A.api(base()); render(); } catch (err) { if (err.message !== 'signed out') root.innerHTML = `<p class="err">${esc(err.message)}</p>`; }
  }
  function close() { root.hidden = true; ev = null; }
  let reloadTimer = null;
  function reload() {
    if (!ev || root.hidden) return;
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(async () => {
      if (root.contains(document.activeElement) && document.activeElement.matches('input, textarea, select')) return; // don't disturb typing
      try { st = await A.api(base()); render(); } catch {}
    }, 600);
  }
  async function act(fn, after) {
    if (busy) return;
    busy = true;
    try { const out = await fn(); st = out.state || out; render(); if (after) after(out); }
    catch (err) { if (err.message !== 'signed out') alert(err.message); }
    finally { busy = false; }
  }

  // ------------------------------------------------------------ page
  function render() {
    const c = st.counts, t = st.template;
    const running = st.jobs.find((j) => j.status === 'running');
    const groups = st.groups;
    const funnel = [
      ['Invited', c.sent, c.total, `of ${A.nf.format(c.total)} on the list`],
      ['Opened', c.opened, c.sent, 'approximate: some email apps hide opens'],
      ['Clicked the link', c.clicked, c.sent, ''],
      ['Registered', c.registered, c.total, ''],
      ['Can’t make it', c.declined, c.sent, ''],
    ];
    root.innerHTML = `
      <section class="card stack">
        <div class="an-head"><div><h3>How people responded</h3><p class="sub" style="margin:0">Updates live as people open, click and register.</p></div>
          <a class="btn btn-quiet btn-sm" href="${base()}/export.xlsx">Download list (Excel)</a></div>
        <div class="inv-funnel">${funnel.map(([l, n, of, note]) => `<div class="inv-stat"><span class="l">${l}</span><span class="v">${A.nf.format(n)}</span>
          <span class="bar"><span style="width:${pct(n, of)}%"></span></span><span class="n">${of ? `${pct(n, of)}%` : '—'}${note ? ` · ${note}` : ''}</span></div>`).join('')}</div>
        ${c.unsubscribed || c.failed ? `<p class="sub" style="margin:0">${c.unsubscribed ? `${A.nf.format(c.unsubscribed)} unsubscribed. ` : ''}${c.failed ? `<span style="color:var(--error)">${A.nf.format(c.failed)} could not be sent.</span>` : ''}</p>` : ''}
      </section>

      <section class="card stack">
        <div><h3>Send</h3><p class="sub" style="margin:0">Emails go out in the background, about four a second. You can leave this page. Nobody is emailed twice by mistake: invitations skip people already invited, and reminders skip people who registered, said they can’t make it, or unsubscribed.</p></div>
        ${st.devMode ? '<p class="notice warn" style="margin:0">Email isn’t set up on this server, so emails are saved on the server instead of sent.</p>' : ''}
        ${groups.length ? `<div class="field" style="margin:0"><label for="iSendGrp">Send to</label><select id="iSendGrp" style="max-width:320px"><option value="">Everyone on the list</option>${groups.map((g) => `<option value="${esc(g)}"${g === sendGrp ? ' selected' : ''}>Group: ${esc(g)}</option>`).join('')}</select></div>` : ''}
        <div class="inv-send">
          <div class="inv-row"><div><b>Invitations</b><span class="sub">${A.nf.format(c.toInvite)} ${c.toInvite === 1 ? 'person hasn’t' : 'people haven’t'} been invited yet.</span></div>
            <div class="inv-acts"><button class="btn btn-primary btn-sm" type="button" data-send="invite"${!c.toInvite || running ? ' disabled' : ''}>Send now</button><button class="btn btn-quiet btn-sm" type="button" data-later="invite">Schedule…</button></div></div>
          <div class="inv-row"><div><b>Reminders</b><span class="sub">${A.nf.format(c.toRemind)} invited ${c.toRemind === 1 ? 'person hasn’t' : 'people haven’t'} registered yet.</span></div>
            <div class="inv-acts"><button class="btn btn-primary btn-sm" type="button" data-send="reminder"${!c.toRemind || running ? ' disabled' : ''}>Remind now</button><button class="btn btn-quiet btn-sm" type="button" data-later="reminder">Schedule…</button></div></div>
          ${c.toRetry ? `<div class="inv-row"><div><b style="color:var(--error)">Failed</b><span class="sub">${A.nf.format(c.toRetry)} ${c.toRetry === 1 ? 'email' : 'emails'} could not be sent.</span></div>
            <div class="inv-acts"><button class="btn btn-quiet btn-sm" type="button" data-send="retry"${running ? ' disabled' : ''}>Try again</button></div></div>` : ''}
        </div>
        ${st.jobs.length ? `<div class="table-box"><table class="list"><thead><tr><th scope="col">Sending</th><th scope="col">When</th><th scope="col">Progress</th><th scope="col"><span class="visually-hidden">Actions</span></th></tr></thead><tbody>
          ${st.jobs.map((j) => `<tr><td><b>${j.kind === 'reminder' ? 'Reminders' : j.kind === 'retry' ? 'Failed emails' : 'Invitations'}</b>${j.group ? `<span class="small">Group: ${esc(j.group)}</span>` : ''}<span class="small">by ${esc(j.createdBy || '')}</span></td>
            <td>${j.status === 'scheduled' ? `Scheduled for ${esc(when(j.runAt))}` : j.status === 'running' ? 'Sending now' : j.status === 'cancelled' ? 'Cancelled' : j.status === 'stopped' ? '<span style="color:var(--error)">Stopped</span>' : `Done ${esc(when(j.finishedAt))}`}</td>
            <td style="min-width:180px">${j.status === 'scheduled' ? '—' : `<span class="bar"><span style="width:${pct(j.sent + j.failed, j.total)}%"></span></span><span class="small">${A.nf.format(j.sent)} sent${j.failed ? `, ${A.nf.format(j.failed)} failed` : ''}${j.total ? ` of ${A.nf.format(j.total)}` : ''}</span>`}${j.error && j.status !== 'done' ? `<span class="small" style="color:var(--error)">${esc(j.error)}</span>` : ''}</td>
            <td>${['scheduled', 'running'].includes(j.status) ? `<button class="btn btn-quiet btn-sm" type="button" data-cancel="${j.id}">${j.status === 'running' ? 'Stop' : 'Cancel'}</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : ''}
      </section>

      <section class="card stack">
        <div class="an-head"><div><h3>Who’s invited</h3><p class="sub" style="margin:0">${A.nf.format(c.total)} ${c.total === 1 ? 'person' : 'people'}${st.limit ? ` · your plan allows ${A.nf.format(st.limit)} per event` : ''}. Each person gets a personal link that fills in their name and email on the registration form.</p></div></div>
        <div class="inv-add">
          <label class="btn btn-primary btn-sm" style="cursor:pointer">Upload Excel or CSV<input type="file" id="iFile" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden></label>
          <button class="btn btn-quiet btn-sm" type="button" id="iPaste">Paste a list</button>
          <button class="btn btn-quiet btn-sm" type="button" id="iPast">From a past event</button>
          <button class="btn btn-quiet btn-sm" type="button" id="iOne">Add one person</button>
          ${c.new ? '<button class="btn btn-quiet btn-sm btn-danger-text" type="button" id="iClear">Remove people not invited yet…</button>' : ''}
        </div>
        <p class="help" style="margin:0">The file needs an <b>Email</b> column. <b>Name</b> (or First name and Last name), <b>Company</b> and <b>Group</b> columns are used if present. Groups let you send to part of the list, for example VIP or Sponsors.</p>
        <p class="err" id="iErr" role="alert"></p>
        ${c.total ? `<div class="inv-filter">
          <input type="search" id="iQ" value="${esc(q)}" placeholder="Find by name, email or company" aria-label="Find a person">
          ${groups.length ? `<select id="iGrp" aria-label="Group"><option value="">All groups</option>${groups.map((g) => `<option value="${esc(g)}"${g === grp ? ' selected' : ''}>${esc(g)}</option>`).join('')}</select>` : ''}
          <select id="iShow" aria-label="Status">${[['all', 'Everyone'], ['new', 'Not sent yet'], ['waiting', 'Invited, not registered'], ['registered', 'Registered'], ['declined', 'Can’t make it'], ['failed', 'Failed'], ['unsubscribed', 'Unsubscribed']].map(([k, l]) => `<option value="${k}"${k === show ? ' selected' : ''}>${l}</option>`).join('')}</select>
        </div>
        <div class="table-box"><table class="list inv-table"><thead><tr><th scope="col">Person</th><th scope="col">Group</th><th scope="col">Status</th><th scope="col"><span class="visually-hidden">Actions</span></th></tr></thead><tbody id="iRows"></tbody></table></div>
        <p class="sub" id="iMore" style="margin:0"></p>` : ''}
      </section>

      <section class="card stack">
        <div><h3>Message</h3><p class="sub" style="margin:0">In the event’s colours and logo, with the date, venue and a “${esc(t.button)}” button. You can use {first_name}, {full_name}, {company}, {event_name}, {event_date}, {venue} and {organizer}.</p></div>
        <div class="two">
          <div class="field" style="margin:0"><label for="iSubject">Invitation subject</label><input id="iSubject" maxlength="150" value="${esc(t.subject)}"></div>
          <div class="field" style="margin:0"><label for="iHeading">Small heading above the event name</label><input id="iHeading" maxlength="120" value="${esc(t.heading)}"></div>
        </div>
        <div class="field" style="margin:0"><label for="iBody">Invitation message</label><textarea id="iBody" rows="6" maxlength="4000">${esc(t.body)}</textarea></div>
        <div class="two">
          <div class="field" style="margin:0"><label for="iButton">Button</label><input id="iButton" maxlength="40" value="${esc(t.button)}"></div>
          <div class="field" style="margin:0"><label for="iRSubject">Reminder subject</label><input id="iRSubject" maxlength="150" value="${esc(t.reminderSubject)}"></div>
        </div>
        <div class="field" style="margin:0"><label for="iRBody">Reminder message</label><textarea id="iRBody" rows="5" maxlength="4000">${esc(t.reminderBody)}</textarea></div>
        <label class="check"><input type="checkbox" id="iDecline"${t.declineLink ? ' checked' : ''}> <span>Include “Can’t make it?”, so people can decline in one click (they won’t get reminders)</span></label>
        <label class="check"><input type="checkbox" id="iCal"${t.calendarLink ? ' checked' : ''}> <span>Include “Add to calendar” links (needs the event date and time from the date picker in Settings)</span></label>
        <div class="inv-acts" style="justify-content:flex-start">
          <button class="btn btn-primary btn-sm" type="button" id="iSave">Save message</button>
          <button class="btn btn-quiet btn-sm" type="button" data-preview="invite">Preview invitation</button>
          <button class="btn btn-quiet btn-sm" type="button" data-preview="reminder">Preview reminder</button>
          <button class="btn btn-quiet btn-sm" type="button" id="iTest">Send me a test</button>
          <span class="sub" id="iSaved" role="status"></span>
        </div>
      </section>

      <section class="card stack">
        <h3>Who can register</h3>
        <label class="check" style="align-items:flex-start"><input type="checkbox" id="iOnly"${t.only ? ' checked' : ''}>
          <span><b style="display:block;font-weight:600">Only invited people can register</b><span class="help" style="margin:0">People register with their personal link, or with the email address their invitation was sent to. Anyone else is told the event is by invitation only. Good for private and VIP events.</span></span></label>
      </section>`;
    renderRows();
    wire();
  }

  function rowsFiltered() {
    const term = q.trim().toLowerCase();
    return st.list.filter((i) => (!grp || i.group === grp)
      && (show === 'all' || (show === 'waiting' ? ['sent', 'opened', 'clicked'].includes(i.status) : i.status === show))
      && (!term || `${i.firstName} ${i.lastName} ${i.email} ${i.company}`.toLowerCase().includes(term)));
  }
  function renderRows() {
    if (!$('iRows')) return;
    const list = rowsFiltered();
    const MAX = 300;
    $('iRows').innerHTML = list.length ? list.slice(0, MAX).map((i) => {
      const [label, cls] = LABEL[i.status];
      const time = i.status === 'registered' ? i.registeredAt : i.status === 'declined' ? i.declinedAt : i.status === 'clicked' ? i.clickedAt : i.status === 'opened' ? i.openedAt : i.status === 'sent' ? (i.remindedAt || i.sentAt) : '';
      return `<tr data-iid="${i.id}">
        <td><b>${esc(`${i.firstName} ${i.lastName}`.trim() || i.email)}</b><span class="small">${esc(i.email)}${i.company ? ` · ${esc(i.company)}` : ''}</span></td>
        <td>${esc(i.group)}</td>
        <td><span class="badge ${cls}">${label}</span>${time ? `<span class="small">${esc(when(time))}${i.status === 'sent' && i.remindedAt ? ' (reminded)' : ''}</span>` : ''}${i.declineNote ? `<span class="small">“${esc(i.declineNote)}”</span>` : ''}${i.error && i.status === 'failed' ? `<span class="small" style="color:var(--error)">${esc(i.error)}</span>` : ''}</td>
        <td><div class="row-actions">
          <button class="btn btn-quiet btn-sm" type="button" data-copy title="For sending by Viber, Messenger, WhatsApp or text">Copy link</button>
          ${['registered', 'unsubscribed'].includes(i.status) ? '' : `<button class="btn btn-quiet btn-sm" type="button" data-one>${i.status === 'new' ? 'Send' : 'Send again'}</button>`}
          <button class="btn btn-quiet btn-sm btn-danger-text" type="button" data-rm aria-label="Remove ${esc(i.email)}">Remove</button></div></td></tr>`;
    }).join('') : '<tr><td colspan="4" style="text-align:center;color:var(--muted);padding:20px">No one matches.</td></tr>';
    $('iMore').textContent = list.length > MAX ? `Showing the first ${MAX} of ${A.nf.format(list.length)}. Search or filter to find others.` : '';
    $('iRows').querySelectorAll('tr[data-iid]').forEach((tr) => {
      const inv = st.list.find((x) => x.id === Number(tr.dataset.iid));
      tr.querySelector('[data-copy]').addEventListener('click', async (e) => {
        const link = `${st.base}/i/${inv.token}`;
        try { await navigator.clipboard.writeText(link); e.target.textContent = 'Copied'; setTimeout(() => { e.target.textContent = 'Copy link'; }, 1500); }
        catch { A.openDialog({ title: `Personal link for ${inv.firstName || inv.email}`, body: `<p>Copy this link and send it by Viber, Messenger, WhatsApp or text:</p><input readonly value="${esc(link)}" style="width:100%" onfocus="this.select()">` }); }
      });
      const one = tr.querySelector('[data-one]');
      if (one) one.addEventListener('click', () => { one.disabled = true; one.textContent = 'Sending…'; act(() => A.post(`${base()}/${inv.id}/send`, {})); });
      tr.querySelector('[data-rm]').addEventListener('click', () => act(() => A.api(`${base()}/${inv.id}`, { method: 'DELETE' })));
    });
  }

  // ------------------------------------------------------------ actions
  const added = (out) => {
    const parts = [`${A.nf.format(out.added)} added`];
    if (out.updated) parts.push(`${A.nf.format(out.updated)} already on the list (updated)`);
    if (out.invalid) parts.push(`${A.nf.format(out.invalid)} skipped without a valid email${out.bad && out.bad.length ? ` (for example ${out.bad.slice(0, 3).join(', ')})` : ''}`);
    if (out.optedOut) parts.push(`${A.nf.format(out.optedOut)} skipped because they unsubscribed`);
    if (out.overLimit) parts.push(`${A.nf.format(out.overLimit)} not added: your plan allows ${A.nf.format(out.limit)} invitations per event`);
    A.openDialog({ title: 'List updated', body: `<p>${parts.join('. ')}.</p>` });
  };
  const templateBody = () => ({
    subject: $('iSubject').value, heading: $('iHeading').value, body: $('iBody').value, button: $('iButton').value,
    reminderSubject: $('iRSubject').value, reminderBody: $('iRBody').value, declineLink: $('iDecline').checked, calendarLink: $('iCal').checked,
  });
  // A date and time an hour from now, rounded, for the schedule box.
  const soon = () => { const d = new Date(Date.now() + 3600e3); d.setMinutes(0, 0, 0); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:00`; };

  function wire() {
    root.querySelectorAll('[data-send]').forEach((b) => b.addEventListener('click', () => {
      const kind = b.dataset.send, n = kind === 'invite' ? st.counts.toInvite : kind === 'reminder' ? st.counts.toRemind : st.counts.toRetry;
      A.openDialog({
        title: kind === 'reminder' ? 'Send reminders now?' : kind === 'retry' ? 'Try the failed emails again?' : 'Send invitations now?',
        body: `<p>${sendGrp ? `Group <b>${esc(sendGrp)}</b>: ` : ''}up to <b>${A.nf.format(n)}</b> ${n === 1 ? 'email' : 'emails'} will go out now${kind === 'reminder' ? ', with the reminder message' : ''}. Send yourself a test first if you haven’t.</p>`,
        okLabel: kind === 'reminder' ? 'Send reminders' : 'Send',
        run: async () => { st = await A.post(`${base()}/send`, { kind, group: sendGrp }); render(); },
      });
    }));
    root.querySelectorAll('[data-later]').forEach((b) => b.addEventListener('click', () => {
      const kind = b.dataset.later;
      A.openDialog({
        title: kind === 'reminder' ? 'Schedule reminders' : 'Schedule invitations',
        body: `<p class="help" style="margin:0 0 8px">${kind === 'reminder' ? 'At that time, everyone invited who still hasn’t registered or declined gets the reminder, including people you add later.' : 'At that time, everyone on the list who hasn’t been invited yet gets the invitation, including people you add before then.'}</p>`,
        fields: [{ id: 'at', label: 'Date and time (your computer’s time)', type: 'datetime-local', value: soon() }],
        okLabel: 'Schedule',
        run: async (v) => { if (!v.at) throw new Error('Choose a date and time.'); st = await A.post(`${base()}/send`, { kind, group: sendGrp, at: new Date(v.at).toISOString() }); render(); },
      });
    }));
    root.querySelectorAll('[data-cancel]').forEach((b) => b.addEventListener('click', () => act(() => A.post(`${base()}/jobs/${b.dataset.cancel}/cancel`, {}))));
    if ($('iSendGrp')) $('iSendGrp').addEventListener('change', (e) => { sendGrp = e.target.value; });

    $('iFile').addEventListener('change', async () => {
      const file = $('iFile').files[0];
      $('iErr').textContent = '';
      if (!file) return;
      if (file.size > 10 * 1024 * 1024) { $('iErr').textContent = 'The file is too big (10 MB at most).'; return; }
      try {
        const r = await fetch(`${base()}/upload`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file, credentials: 'same-origin' });
        const out = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(out.message || 'The list could not be uploaded.');
        st = out.state; render(); added(out);
      } catch (err) { $('iErr').textContent = err.message; }
    });
    $('iPaste').addEventListener('click', () => A.openDialog({
      title: 'Paste a list', wide: true,
      body: '<p class="help" style="margin:0 0 8px">One person per line: a name and an email, separated by a comma or tab. Copying rows straight from Excel works. A company and a group can follow.</p>',
      fields: [{ id: 'text', type: 'html', html: '<textarea id="dlg_text" rows="10" style="width:100%" placeholder="Maria Santos, maria@example.com, Acme Corp, VIP&#10;juan@example.com"></textarea>' }],
      okLabel: 'Add to the list',
      run: async () => { const out = await A.post(`${base()}/paste`, { text: $('dlg_text').value }); st = out.state; render(); setTimeout(() => added(out), 50); },
    }));
    $('iPast').addEventListener('click', async () => {
      let srcs = [];
      try { srcs = await A.api(`${base()}/sources`); } catch {}
      if (!srcs.length) return A.openDialog({ title: 'From a past event', body: '<p>None of your other events has registrations yet.</p>' });
      A.openDialog({
        title: 'Invite people from a past event',
        fields: [
          { id: 'from', label: 'Event', type: 'select', value: String(srcs[0].id), options: srcs.map((e) => [String(e.id), `${e.name} (${A.nf.format(e.registered)} registered, ${A.nf.format(e.attended)} came)`]) },
          { id: 'only', label: 'Who', type: 'select', value: 'attended', options: [['attended', 'Only people who came (checked in)'], ['registered', 'Everyone who registered']] },
          { id: 'group', label: 'Group (optional)', value: '', help: 'For example “Past attendees”, to send to them separately.' },
        ],
        okLabel: 'Add to the list',
        run: async (v) => { const out = await A.post(`${base()}/import`, { fromEventId: Number(v.from), only: v.only, group: v.group }); st = out.state; render(); setTimeout(() => added(out), 50); },
      });
    });
    $('iOne').addEventListener('click', () => A.openDialog({
      title: 'Add one person',
      fields: [{ id: 'email', label: 'Email', type: 'email' }, { id: 'first', label: 'First name' }, { id: 'last', label: 'Last name' }, { id: 'company', label: 'Company (optional)' }, { id: 'group', label: 'Group (optional)' }],
      okLabel: 'Add',
      run: async (v) => { const out = await A.post(base(), { email: v.email, firstName: v.first, lastName: v.last, company: v.company, group: v.group }); st = out.state; render(); },
    }));
    if ($('iClear')) $('iClear').addEventListener('click', () => A.openDialog({
      title: 'Remove everyone not invited yet?', danger: true, confirmWord: 'REMOVE', okLabel: 'Remove',
      body: `<p>${A.nf.format(st.counts.new)} ${st.counts.new === 1 ? 'person who hasn’t' : 'people who haven’t'} been sent anything will be removed. People already invited stay on the list.</p>`,
      run: async (v) => { const out = await A.post(`${base()}/clear`, { confirm: v.confirm }); st = out.state; render(); },
    }));
    if ($('iQ')) {
      $('iQ').addEventListener('input', (e) => { q = e.target.value; renderRows(); });
      $('iShow').addEventListener('change', (e) => { show = e.target.value; renderRows(); });
      if ($('iGrp')) $('iGrp').addEventListener('change', (e) => { grp = e.target.value; renderRows(); });
    }

    $('iSave').addEventListener('click', () => act(() => A.post(`${base()}/settings`, templateBody(), 'PUT'), () => { $('iSaved').textContent = 'Saved.'; }));
    root.querySelectorAll('[data-preview]').forEach((b) => b.addEventListener('click', async () => {
      try {
        const p = await A.api(`${base()}/preview?kind=${b.dataset.preview}&draft=${encodeURIComponent(JSON.stringify(templateBody()))}`);
        A.openDialog({ title: `Subject: ${p.subject}`, wide: true, body: '<iframe id="iPrev" title="Preview" style="width:100%;height:62vh;border:1px solid var(--line);border-radius:10px;background:#F2F3F5"></iframe><p class="help">Shown with a sample guest, Maria Santos. Links in the preview don’t work.</p>', afterOpen: () => { $('iPrev').srcdoc = p.html; } });
      } catch (err) { alert(err.message); }
    }));
    $('iTest').addEventListener('click', () => A.openDialog({
      title: 'Send a test',
      body: '<p class="help" style="margin:0 0 8px">Uses the message as it is on screen, including changes you haven’t saved.</p>',
      fields: [{ id: 'email', label: 'Send to', type: 'email', value: (A.me && A.me.username && A.me.username.includes('@')) ? A.me.username : '' }, { id: 'kind', label: 'Which message', type: 'select', value: 'invite', options: [['invite', 'Invitation'], ['reminder', 'Reminder']] }],
      okLabel: 'Send test',
      run: async (v) => {
        await A.post(`${base()}/settings`, templateBody(), 'PUT');
        await A.post(`${base()}/test`, { email: v.email, kind: v.kind });
        $('iSaved').textContent = `Test sent to ${v.email}. The message was saved too.`;
      },
    }));
    $('iOnly').addEventListener('change', (e) => act(() => A.post(`${base()}/settings`, { only: e.target.checked }, 'PUT')));
  }

  window.InvitesAdmin = { open, close, reload };
})();
