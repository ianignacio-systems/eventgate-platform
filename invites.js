'use strict';
// Event invitations (Invitations tab): a recipient list per event, a branded invitation with a personal link,
// sending now or at a set time (in the background, a few at a time), reminders to people who haven't registered,
// and tracking: sent, opened, clicked, registered, declined, unsubscribed.
//
// Each recipient has a secret token. Their personal link (/i/<token>) records the click and opens the
// registration page with their name and email filled in; registering links them to the invitation
// (by token, or by the same email). People who unsubscribe are never emailed by that organizer again.

const crypto = require('crypto');

const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const nowIso = () => new Date().toISOString();
const sqlNow = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const titleName = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 80);

function install(ctx) {
  const { app, db, EG, evOwner$, eventById, eventBySlug, bus, mailer, uploadsDir, path, fs, ExcelJS, express, canSee, rateLimit } = ctx;

  db.exec(`CREATE TABLE IF NOT EXISTS invites (
    id INTEGER PRIMARY KEY AUTOINCREMENT, event_id INTEGER NOT NULL, email TEXT NOT NULL COLLATE NOCASE,
    first_name TEXT NOT NULL DEFAULT '', last_name TEXT NOT NULL DEFAULT '', company TEXT NOT NULL DEFAULT '', grp TEXT NOT NULL DEFAULT '',
    token TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL DEFAULT (datetime('now')),
    sent_at TEXT, send_count INTEGER NOT NULL DEFAULT 0, last_error TEXT, reminded_at TEXT, reminder_job INTEGER,
    opened_at TEXT, clicked_at TEXT, registration_id INTEGER, registered_at TEXT, declined_at TEXT, decline_note TEXT,
    UNIQUE (event_id, email))`);
  db.exec('CREATE INDEX IF NOT EXISTS invites_event ON invites (event_id)');
  db.exec(`CREATE TABLE IF NOT EXISTS invite_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, event_id INTEGER NOT NULL, kind TEXT NOT NULL, grp TEXT NOT NULL DEFAULT '',
    run_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'scheduled', base_url TEXT NOT NULL, created_by TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')), total INTEGER NOT NULL DEFAULT 0, sent INTEGER NOT NULL DEFAULT 0,
    failed INTEGER NOT NULL DEFAULT 0, error TEXT, finished_at TEXT)`);
  db.exec(`CREATE TABLE IF NOT EXISTS email_optouts (
    scope TEXT NOT NULL, email TEXT NOT NULL COLLATE NOCASE, at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (scope, email))`);
  // A restart in the middle of sending: carry on where it stopped.
  db.prepare("UPDATE invite_jobs SET status = 'scheduled' WHERE status = 'running'").run();

  // Opt-outs belong to the organizer: a client's own list, or Jupiter's for its own events.
  const scopeOf = (ev) => (ev.clientId ? `c${ev.clientId}` : 'jsi');
  const Q = {
    list: db.prepare(`SELECT i.*, (SELECT 1 FROM email_optouts o WHERE o.scope = @scope AND o.email = i.email) AS optout
      FROM invites i WHERE i.event_id = @e ORDER BY i.id`),
    byId: db.prepare('SELECT * FROM invites WHERE id = ? AND event_id = ?'),
    byToken: db.prepare('SELECT * FROM invites WHERE token = ?'),
    byEmail: db.prepare('SELECT * FROM invites WHERE event_id = ? AND email = ?'),
    count: db.prepare('SELECT COUNT(*) AS n FROM invites WHERE event_id = ?'),
    insert: db.prepare(`INSERT INTO invites (event_id, email, first_name, last_name, company, grp, token) VALUES (@e, @email, @first, @last, @company, @grp, @token)
      ON CONFLICT (event_id, email) DO UPDATE SET first_name = CASE WHEN excluded.first_name != '' THEN excluded.first_name ELSE first_name END,
        last_name = CASE WHEN excluded.last_name != '' THEN excluded.last_name ELSE last_name END,
        company = CASE WHEN excluded.company != '' THEN excluded.company ELSE company END,
        grp = CASE WHEN excluded.grp != '' THEN excluded.grp ELSE grp END`),
    optout: db.prepare('SELECT 1 FROM email_optouts WHERE scope = ? AND email = ?'),
    addOptout: db.prepare('INSERT OR IGNORE INTO email_optouts (scope, email) VALUES (?, ?)'),
    jobs: db.prepare("SELECT * FROM invite_jobs WHERE event_id = ? AND (status IN ('scheduled', 'running') OR finished_at > datetime('now', '-3 days')) ORDER BY id DESC LIMIT 20"),
    job: db.prepare('SELECT * FROM invite_jobs WHERE id = ?'),
    dueJobs: db.prepare("SELECT * FROM invite_jobs WHERE status = 'scheduled' AND run_at <= ? ORDER BY run_at"),
  };
  const newToken = () => crypto.randomBytes(12).toString('base64url');

  // ---- where a recipient stands
  function statusOf(i) {
    if (i.optout) return 'unsubscribed';
    if (i.registration_id) return 'registered';
    if (i.declined_at) return 'declined';
    if (i.clicked_at) return 'clicked';
    if (i.opened_at) return 'opened';
    if (i.sent_at) return 'sent';
    if (i.last_error) return 'failed';
    return 'new';
  }
  const inviteOut = (i) => ({
    id: i.id, token: i.token, email: i.email, firstName: i.first_name, lastName: i.last_name, company: i.company, group: i.grp, status: statusOf(i),
    sentAt: i.sent_at, sendCount: i.send_count, remindedAt: i.reminded_at, openedAt: i.opened_at, clickedAt: i.clicked_at,
    registeredAt: i.registered_at, declinedAt: i.declined_at, declineNote: i.decline_note || '', error: i.last_error || '',
  });
  // Who a send goes to. invite: not yet invited. reminder: invited, not registered, not declined. retry: failed.
  function audience(ev, kind, grp, jobId) {
    const rows = Q.list.all({ e: ev.id, scope: scopeOf(ev) }).filter((i) => !i.optout && !i.registration_id && !i.declined_at && (!grp || i.grp === grp));
    if (kind === 'invite') return rows.filter((i) => !i.sent_at && !i.last_error);
    if (kind === 'retry') return rows.filter((i) => !i.sent_at && i.last_error);
    if (kind === 'reminder') return rows.filter((i) => i.sent_at && (!jobId || i.reminder_job !== jobId));
    return [];
  }
  function summary(ev) {
    // A registration that was removed opens its invitation again.
    db.prepare('UPDATE invites SET registration_id = NULL, registered_at = NULL WHERE event_id = ? AND registration_id IS NOT NULL AND registration_id NOT IN (SELECT id FROM registrations WHERE event_id = ?)').run(ev.id, ev.id);
    const list = Q.list.all({ e: ev.id, scope: scopeOf(ev) });
    const c = { total: list.length, new: 0, sent: 0, failed: 0, opened: 0, clicked: 0, registered: 0, declined: 0, unsubscribed: 0 };
    for (const i of list) {
      const s = statusOf(i);
      if (s === 'unsubscribed') c.unsubscribed++;
      if (s === 'failed') c.failed++;
      if (s === 'new') c.new++;
      if (i.sent_at) c.sent++;
      if (i.opened_at || i.clicked_at || i.registration_id) c.opened += i.sent_at ? 1 : 0;
      if (i.clicked_at) c.clicked++;
      if (i.registration_id) c.registered++;
      if (i.declined_at) c.declined++;
    }
    c.toRemind = audience(ev, 'reminder', '').length;
    c.toInvite = audience(ev, 'invite', '').length;
    c.toRetry = audience(ev, 'retry', '').length;
    return { counts: c, list: list.map(inviteOut), groups: [...new Set(list.map((i) => i.grp).filter(Boolean))].sort() };
  }

  // ---- adding recipients
  function splitName(name) {
    const n = titleName(name);
    if (n.includes(',')) { const [last, first] = n.split(',', 2); return { first: titleName(first), last: titleName(last) }; } // "Cruz, Juan"
    const k = n.lastIndexOf(' ');
    return k > 0 ? { first: n.slice(0, k), last: n.slice(k + 1) } : { first: n, last: '' };
  }
  // Adds or updates people; returns what happened. rows: [{ email, first, last, name, company, group }]
  function addPeople(ev, rows) {
    const limit = ev.plan.limits.invites;
    let added = 0, updated = 0, invalid = 0, optedOut = 0, overLimit = 0;
    const bad = [];
    db.transaction(() => {
      for (const r of rows) {
        const email = String(r.email || '').trim().toLowerCase();
        if (!EMAIL_RE.test(email)) { invalid++; if (bad.length < 5 && (r.email || r.name)) bad.push(String(r.email || r.name).slice(0, 60)); continue; }
        if (Q.optout.get(scopeOf(ev), email)) { optedOut++; continue; }
        const exists = Q.byEmail.get(ev.id, email);
        if (!exists && limit && Q.count.get(ev.id).n >= limit) { overLimit++; continue; }
        const nm = r.first || r.last ? { first: titleName(r.first), last: titleName(r.last) } : splitName(r.name || '');
        Q.insert.run({ e: ev.id, email, first: nm.first, last: nm.last, company: titleName(r.company), grp: titleName(r.group).slice(0, 40), token: newToken() });
        if (exists) updated++; else added++;
      }
    })();
    // People who already registered with that email count as registered.
    db.prepare(`UPDATE invites SET registration_id = (SELECT r.id FROM registrations r WHERE r.event_id = invites.event_id AND r.email = invites.email COLLATE NOCASE),
      registered_at = (SELECT r.created_at FROM registrations r WHERE r.event_id = invites.event_id AND r.email = invites.email COLLATE NOCASE)
      WHERE event_id = ? AND registration_id IS NULL`).run(ev.id);
    bus.emit('change', { type: 'invites', eventId: ev.id });
    return { added, updated, invalid, optedOut, overLimit, limit, bad };
  }
  // Reads an Excel or CSV list: an Email column, and Name (or First name and Last name), Company, Group.
  async function readList(buf) {
    let table = [];
    const isXlsx = buf.slice(0, 2).toString() === 'PK';
    if (isXlsx) {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buf);
      const ws = wb.worksheets[0];
      if (!ws) return [];
      ws.eachRow({ includeEmpty: false }, (row) => {
        const vals = [];
        row.eachCell({ includeEmpty: true }, (cell, col) => {
          let v = cell.value;
          if (v && typeof v === 'object') v = v.text || v.result || (v.richText ? v.richText.map((t) => t.text).join('') : '') || (v.hyperlink ? String(v.hyperlink).replace(/^mailto:/, '') : '');
          vals[col - 1] = v == null ? '' : String(v).trim();
        });
        table.push(vals);
      });
    } else {
      const text = buf.toString('utf8').replace(/^﻿/, '');
      const sep = (text.split('\n')[0].match(/;/g) || []).length > (text.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
      for (const line of text.split(/\r?\n/)) {
        if (!line.trim()) continue;
        const out = []; let cur = '', q = false;
        for (let k = 0; k < line.length; k++) {
          const ch = line[k];
          if (q) { if (ch === '"' && line[k + 1] === '"') { cur += '"'; k++; } else if (ch === '"') q = false; else cur += ch; }
          else if (ch === '"') q = true; else if (ch === sep) { out.push(cur.trim()); cur = ''; } else cur += ch;
        }
        out.push(cur.trim());
        table.push(out);
      }
    }
    if (!table.length) return [];
    const head = table[0].map((h) => String(h || '').toLowerCase().replace(/[^a-z]/g, ''));
    const col = (...names) => head.findIndex((h) => names.includes(h));
    let iEmail = col('email', 'emailaddress', 'eMail'.toLowerCase());
    const iName = col('name', 'fullname', 'employeename', 'guest', 'guestname');
    const iFirst = col('firstname', 'givenname', 'first');
    const iLast = col('lastname', 'surname', 'familyname', 'last');
    const iCompany = col('company', 'companyname', 'organization', 'organisation', 'agency', 'office');
    const iGroup = col('group', 'category', 'type', 'segment', 'department', 'tag', 'tier');
    let rows = table.slice(1);
    if (iEmail < 0) {
      // No header row: find the column that holds email addresses.
      rows = table;
      const guess = (table[0] || []).findIndex((v) => EMAIL_RE.test(String(v || '').trim()));
      if (guess < 0) return null;
      iEmail = guess;
      return rows.map((r) => ({ email: r[iEmail], name: r.filter((v, k) => k !== iEmail && v && !EMAIL_RE.test(v))[0] || '' }));
    }
    return rows.map((r) => ({ email: r[iEmail], name: iName >= 0 ? r[iName] : '', first: iFirst >= 0 ? r[iFirst] : '', last: iLast >= 0 ? r[iLast] : '', company: iCompany >= 0 ? r[iCompany] : '', group: iGroup >= 0 ? r[iGroup] : '' }));
  }

  // ---- the email
  function zonedUtc(date, time, tz) {
    // A wall-clock date and time in the event's time zone, as a UTC Date.
    const guess = new Date(`${date}T${time || '00:00'}:00Z`);
    let off = 0;
    try {
      const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(guess).map((x) => [x.type, x.value]));
      off = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - guess.getTime();
    } catch {}
    return new Date(guess.getTime() - off);
  }
  // The event's start and end as UTC times, or null when it has no date from the date picker.
  function eventTimes(ev) {
    const s = ev.config.details.schedule || {}, tz = ev.config.details.timezone || 'Asia/Manila';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s.start || '')) return null;
    const lastDay = s.days === 'multi' && /^\d{4}-\d{2}-\d{2}$/.test(s.end || '') ? s.end : s.start;
    if (!s.from) return { allDay: true, start: s.start, end: lastDay };
    const start = zonedUtc(s.start, s.from, tz);
    let end = s.to ? zonedUtc(lastDay, s.to, tz) : new Date(start.getTime() + 2 * 3600e3);
    if (end <= start) end = new Date(start.getTime() + 2 * 3600e3);
    return { allDay: false, start, end };
  }
  const icsTime = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const icsDate = (s) => s.replace(/-/g, '');
  const nextDay = (s) => new Date(Date.parse(`${s}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);
  function googleCalendarUrl(ev, base) {
    const t = eventTimes(ev);
    if (!t) return '';
    const d = ev.config.details;
    const dates = t.allDay ? `${icsDate(t.start)}/${icsDate(nextDay(t.end))}` : `${icsTime(t.start)}/${icsTime(t.end)}`;
    return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(d.name)}&dates=${dates}&location=${encodeURIComponent(d.venue || '')}&details=${encodeURIComponent(`Register: ${base}/${ev.slug}`)}`;
  }

  function fill(text, vars) {
    return String(text || '').replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : m));
  }
  function renderInvite(ev, inv, kind, base) {
    const c = ev.config, d = c.details, b = c.branding, t = c.invite;
    const first = inv.first_name || '';
    const vars = {
      first_name: first || 'there', last_name: inv.last_name || '', full_name: `${inv.first_name || ''} ${inv.last_name || ''}`.trim() || 'there',
      company: inv.company || '', event_name: d.name, event_date: d.date || '', venue: d.venue || '', organizer: d.organizer || d.name,
    };
    const link = `${base}/i/${inv.token}`;
    const subject = fill(kind === 'reminder' ? t.reminderSubject : t.subject, vars);
    const body = fill(kind === 'reminder' ? t.reminderBody : t.body, vars);
    const primary = /^#[0-9a-f]{6}$/i.test(b.primary || '') ? b.primary : '#E00000';
    const onPrimary = EG.textOn ? EG.textOn(primary) : '#FFFFFF';
    const font = `font-family:${EG.fontStack(b.bodyFont).replace(/"/g, "'")};`;
    const hfont = `font-family:${EG.fontStack(b.headingFont).replace(/"/g, "'")};`;
    const logoFile = b.logo ? path.join(uploadsDir, path.basename(b.logo)) : null;
    const logo = logoFile && fs.existsSync(logoFile) ? logoFile : null;
    const dims = logo && mailer.imageSize ? mailer.imageSize(logo) : null;
    let lw = 180, lh = 60;
    if (dims) { const k = Math.min(200 / dims.w, 72 / dims.h, 1); lw = Math.round(dims.w * k); lh = Math.round(dims.h * k); }
    const gcal = t.calendarLink ? googleCalendarUrl(ev, base) : '';
    const ics = t.calendarLink && eventTimes(ev) ? `${base}/${ev.slug}/calendar.ics` : '';
    const para = (s) => esc(s).split(/\n{2,}/).map((p) => `<p style="margin:0 0 16px;${font}font-size:16px;line-height:1.55;color:#1F2329">${p.replace(/\n/g, '<br>')}</p>`).join('');
    const row = (label, value) => (value ? `<tr><td style="padding:6px 0;${font}font-size:14px;color:#5C6270;width:88px;vertical-align:top">${label}</td><td style="padding:6px 0;${font}font-size:15px;color:#16181D;font-weight:600">${esc(value)}</td></tr>` : '');
    const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#F2F3F5">
<span style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(`${d.name}${d.date ? ` · ${d.date}` : ''}`)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F2F3F5"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:100%;background:#FFFFFF;border-radius:14px;overflow:hidden">
<tr><td style="height:6px;background:${primary};font-size:0;line-height:0">&nbsp;</td></tr>
${logo ? `<tr><td align="center" style="padding:28px 32px 0"><img src="cid:invlogo" width="${lw}" height="${lh}" alt="${esc(d.organizer || d.name)}" style="display:block;width:${lw}px;height:${lh}px;border:0"></td></tr>` : ''}
<tr><td style="padding:28px 36px 8px">
<p style="margin:0 0 6px;${font}font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:${primary};font-weight:700">${esc(kind === 'reminder' ? 'Reminder' : t.heading)}</p>
<h1 style="margin:0 0 20px;${hfont}font-size:28px;line-height:1.2;color:#16181D">${esc(d.name)}</h1>
${para(body)}
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 22px;width:100%;border-top:1px solid #E4E6EB;border-bottom:1px solid #E4E6EB">
${row('When', d.date)}${row('Where', d.venue)}${row('Host', d.organizer)}</table>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center"><tr><td align="center" bgcolor="${primary}" style="border-radius:10px">
<a href="${esc(link)}" style="display:inline-block;padding:15px 34px;${font}font-size:17px;font-weight:700;color:${onPrimary};text-decoration:none;border-radius:10px">${esc(t.button)}</a></td></tr></table>
<p style="margin:14px 0 0;text-align:center;${font}font-size:13px;color:#5C6270">This link is just for you${first ? `, ${esc(first)}` : ''}: your name and email are filled in for you.</p>
${gcal || ics || t.declineLink ? `<p style="margin:22px 0 0;text-align:center;${font}font-size:14px;color:#5C6270">${[gcal ? `<a href="${esc(gcal)}" style="color:${primary};font-weight:600">Add to Google Calendar</a>` : '', ics ? `<a href="${esc(ics)}" style="color:${primary};font-weight:600">Add to Outlook or Apple Calendar</a>` : '', t.declineLink ? `<a href="${esc(link)}/decline" style="color:#5C6270">Can’t make it?</a>` : ''].filter(Boolean).join(' &nbsp;·&nbsp; ')}</p>` : ''}
</td></tr>
<tr><td style="padding:24px 36px 28px;border-top:1px solid #F0F1F4;${font}font-size:12px;line-height:1.5;color:#8A909C;text-align:center">
You received this invitation from ${esc(d.organizer || d.name)}${inv.company ? ` for ${esc(inv.company)}` : ''}. <a href="${esc(link)}/unsubscribe" style="color:#8A909C">Unsubscribe</a><br>
<span style="letter-spacing:.14em">EVENTGATE SYSTEM</span></td></tr>
</table></td></tr></table>
<img src="${esc(link)}/o.gif" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0">
</body></html>`;
    const text = `${kind === 'reminder' ? 'Reminder' : t.heading}: ${d.name}\n\n${body}\n\n${d.date ? `When: ${d.date}\n` : ''}${d.venue ? `Where: ${d.venue}\n` : ''}\n${t.button}: ${link}\n${t.declineLink ? `\nCan't make it? ${link}/decline\n` : ''}\nUnsubscribe: ${link}/unsubscribe\n`;
    return { subject, html, text, logo, link };
  }
  async function sendOne(ev, inv, kind, base) {
    const m = renderInvite(ev, inv, kind, base);
    const c = ev.config;
    await mailer.sendMail({
      from: { name: c.email.fromName || c.details.organizer || c.details.name, address: mailer.senderAddress() },
      replyTo: c.email.replyTo || undefined,
      to: inv.first_name || inv.last_name ? { name: `${inv.first_name} ${inv.last_name}`.trim(), address: inv.email } : inv.email,
      subject: m.subject, html: m.html, text: m.text,
      headers: { 'List-Unsubscribe': `<${m.link}/unsubscribe>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      attachments: m.logo ? [{ filename: `logo${path.extname(m.logo)}`, path: m.logo, cid: 'invlogo' }] : [],
    }, `invite-${ev.slug}-${inv.id}-${kind}`);
  }

  // ---- background sending: one job at a time per event, a few emails at a time
  const running = new Set();
  async function runJob(jobId) {
    if (running.has(jobId)) return;
    let job = Q.job.get(jobId);
    if (!job || job.status !== 'scheduled') return;
    const ev0 = eventById(job.event_id);
    if (!ev0) { db.prepare("UPDATE invite_jobs SET status = 'stopped', error = 'The event was deleted.', finished_at = datetime('now') WHERE id = ?").run(jobId); return; }
    running.add(jobId);
    db.prepare("UPDATE invite_jobs SET status = 'running' WHERE id = ?").run(jobId);
    let sent = job.sent, failed = job.failed, error = job.error || '';
    try {
      const list = audience(ev0, job.kind, job.grp, job.id);
      db.prepare('UPDATE invite_jobs SET total = ? WHERE id = ?').run(sent + failed + list.length, jobId);
      for (let k = 0; k < list.length; k += 3) {
        job = Q.job.get(jobId);
        if (job.status !== 'running') break; // cancelled
        const ev = eventById(job.event_id);
        const t0 = Date.now();
        const batch = list.slice(k, k + 3);
        const results = await Promise.allSettled(batch.map((inv) => sendOne(ev, Q.byId.get(inv.id, ev.id) || inv, job.kind === 'reminder' ? 'reminder' : 'invite', job.base_url)));
        db.transaction(() => {
          results.forEach((r, n) => {
            const inv = batch[n];
            if (r.status === 'fulfilled') {
              sent++;
              if (job.kind === 'reminder') db.prepare("UPDATE invites SET reminded_at = datetime('now'), reminder_job = ?, send_count = send_count + 1, last_error = NULL WHERE id = ?").run(jobId, inv.id);
              else db.prepare("UPDATE invites SET sent_at = datetime('now'), send_count = send_count + 1, last_error = NULL WHERE id = ?").run(inv.id);
            } else {
              failed++; error = error || r.reason.message;
              db.prepare('UPDATE invites SET last_error = ? WHERE id = ?').run(String(r.reason.message).slice(0, 300), inv.id);
              console.error(`[invite] ${inv.email}: ${r.reason.message}`);
            }
          });
          db.prepare('UPDATE invite_jobs SET sent = ?, failed = ?, error = ? WHERE id = ?').run(sent, failed, error || null, jobId);
        })();
        bus.emit('change', { type: 'invites', eventId: job.event_id });
        if (!sent && failed >= 3 && /535|auth|Invalid login|ENOTFOUND|ECONNREFUSED|ETIMEDOUT/i.test(error)) {
          db.prepare("UPDATE invite_jobs SET status = 'stopped' WHERE id = ?").run(jobId);
          break; // the email settings are wrong: stop instead of failing everyone
        }
        const wait = 700 - (Date.now() - t0); // about 4 emails a second, well inside the provider's limit
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      }
    } catch (err) {
      error = err.message;
      console.error('[invite] job failed:', err);
    } finally {
      running.delete(jobId);
      const j = Q.job.get(jobId);
      if (j && j.status === 'running') db.prepare("UPDATE invite_jobs SET status = 'done', finished_at = datetime('now'), error = ? WHERE id = ?").run(error || null, jobId);
      else if (j) db.prepare("UPDATE invite_jobs SET finished_at = datetime('now') WHERE id = ?").run(jobId);
      console.log(`[invite] Job ${jobId} for event ${job.event_id}: ${sent} sent, ${failed} failed.`);
      bus.emit('change', { type: 'invites', eventId: job.event_id });
    }
  }
  const tick = () => { for (const j of Q.dueJobs.all(nowIso())) runJob(j.id); };
  setInterval(tick, 20000).unref();
  setTimeout(tick, 3000).unref();

  const jobOut = (j) => ({ id: j.id, kind: j.kind, group: j.grp, runAt: j.run_at, status: j.status, total: j.total, sent: j.sent, failed: j.failed, error: j.error || '', createdBy: j.created_by, finishedAt: j.finished_at });
  const baseOf = (req) => (process.env.PUBLIC_URL ? String(process.env.PUBLIC_URL).replace(/\/+$/, '') : `${req.protocol}://${req.get('host')}`);
  const stateOf = (req) => {
    const ev = req.ev, s = summary(ev);
    return { ...s, template: ev.config.invite, defaults: EG.INVITE_TEXT, jobs: Q.jobs.all(ev.id).map(jobOut), limit: ev.plan.limits.invites, slug: ev.slug, base: baseOf(req), devMode: mailer.isDevMode() };
  };
  const touched = (ev) => bus.emit('change', { type: 'invites', eventId: ev.id });

  // ---- admin API (Invitations tab)
  const R = '/api/admin/events/:id/invites';
  app.get(R, ...evOwner$, (req, res) => res.json(stateOf(req)));
  app.post(R, ...evOwner$, (req, res) => {
    const b = req.body || {};
    const out = addPeople(req.ev, [{ email: b.email, first: b.firstName, last: b.lastName, company: b.company, group: b.group }]);
    if (out.invalid) return res.status(422).json({ message: 'Enter a valid email address.' });
    if (out.optedOut) return res.status(409).json({ message: 'That person unsubscribed from your invitations, so they can’t be added.' });
    if (out.overLimit) return res.status(403).json({ message: `This plan allows ${out.limit} invitations per event.` });
    res.json({ ...out, state: stateOf(req) });
  });
  app.post(`${R}/paste`, ...evOwner$, (req, res) => {
    // One person per line: "Name, email" or "email" (tabs or commas; pasted from Excel works).
    const lines = String((req.body || {}).text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 20000);
    const rows = lines.map((l) => {
      const parts = l.split(/\t|,|;/).map((p) => p.trim()).filter(Boolean);
      const email = parts.find((p) => EMAIL_RE.test(p.replace(/[<>]/g, ''))) || (l.match(/[^\s<>,;]+@[^\s<>,;]+/) || [''])[0];
      const rest = parts.filter((p) => !p.includes('@'));
      return { email: email.replace(/[<>]/g, ''), name: rest[0] || '', company: rest[1] || '', group: rest[2] || '' };
    });
    res.json({ ...addPeople(req.ev, rows), state: stateOf(req) });
  });
  app.post(`${R}/upload`, ...evOwner$, express.raw({ type: () => true, limit: '10mb' }), async (req, res) => {
    let rows;
    try { rows = await readList(req.body); } catch (err) { return res.status(422).json({ message: 'That file couldn’t be read. Save it as Excel (.xlsx) or CSV and try again.' }); }
    if (!rows) return res.status(422).json({ message: 'No email addresses were found. The list needs an Email column.' });
    res.json({ ...addPeople(req.ev, rows.slice(0, 20000)), state: stateOf(req) });
  });
  app.post(`${R}/import`, ...evOwner$, (req, res) => {
    // Past attendees: everyone registered (or only those who checked in) at another of your events.
    const b = req.body || {}, fromId = Number(b.fromEventId);
    const from = eventById(fromId);
    if (!from || from.id === req.ev.id || !canSee(req.auth, from.id) || (req.auth.role !== 'owner' && from.clientId !== req.ev.clientId)) return res.status(404).json({ message: 'That event was not found.' });
    const regs = db.prepare(`SELECT first_name, last_name, email, company_name FROM registrations WHERE event_id = ? AND email IS NOT NULL ${b.only === 'attended' ? 'AND checked_in_at IS NOT NULL' : ''}`).all(from.id);
    res.json({ ...addPeople(req.ev, regs.map((r) => ({ email: r.email, first: r.first_name, last: r.last_name, company: r.company_name, group: String(b.group || '').trim() }))), state: stateOf(req) });
  });
  app.get(`${R}/sources`, ...evOwner$, (req, res) => {
    const evs = db.prepare("SELECT id, client_id, json_extract(config, '$.details.name') AS name, (SELECT COUNT(*) FROM registrations r WHERE r.event_id = events.id) AS n, (SELECT COUNT(*) FROM registrations r WHERE r.event_id = events.id AND r.checked_in_at IS NOT NULL) AS came FROM events WHERE id != ? ORDER BY id DESC").all(req.ev.id)
      .filter((e) => canSee(req.auth, e.id) && (req.auth.role === 'owner' || e.client_id === req.ev.clientId) && e.n > 0);
    res.json(evs.map((e) => ({ id: e.id, name: e.name, registered: e.n, attended: e.came })));
  });
  app.patch(`${R}/:iid`, ...evOwner$, (req, res) => {
    const inv = Q.byId.get(Number(req.params.iid), req.ev.id);
    if (!inv) return res.status(404).json({ message: 'That person was not found.' });
    const b = req.body || {};
    db.prepare('UPDATE invites SET first_name = ?, last_name = ?, company = ?, grp = ? WHERE id = ?')
      .run(b.firstName !== undefined ? titleName(b.firstName) : inv.first_name, b.lastName !== undefined ? titleName(b.lastName) : inv.last_name, b.company !== undefined ? titleName(b.company) : inv.company, b.group !== undefined ? titleName(b.group).slice(0, 40) : inv.grp, inv.id);
    touched(req.ev);
    res.json(stateOf(req));
  });
  app.delete(`${R}/:iid`, ...evOwner$, (req, res) => {
    db.prepare('DELETE FROM invites WHERE id = ? AND event_id = ?').run(Number(req.params.iid), req.ev.id);
    touched(req.ev);
    res.json(stateOf(req));
  });
  app.post(`${R}/clear`, ...evOwner$, (req, res) => {
    // Removes people who haven't been sent anything yet (the sent ones stay, for the record).
    if (String((req.body || {}).confirm || '').trim().toUpperCase() !== 'REMOVE') return res.status(422).json({ message: 'Type REMOVE to confirm.' });
    const n = db.prepare('DELETE FROM invites WHERE event_id = ? AND sent_at IS NULL AND registration_id IS NULL').run(req.ev.id).changes;
    touched(req.ev);
    res.json({ removed: n, state: stateOf(req) });
  });
  app.put(`${R}/settings`, ...evOwner$, (req, res) => {
    const ev = req.ev, b = req.body || {};
    const invite = EG.inviteConfig({ ...ev.config.invite, ...b });
    ctx.saveConfig(ev, { ...ev.config, invite });
    req.ev = eventById(ev.id);
    touched(req.ev);
    res.json(stateOf(req));
  });
  app.get(`${R}/preview`, ...evOwner$, (req, res) => {
    const sample = { id: 0, token: 'preview', email: 'guest@example.com', first_name: 'Maria', last_name: 'Santos', company: 'Example Company' };
    let draft = {};
    try { draft = req.query.draft ? JSON.parse(String(req.query.draft)) : {}; } catch {}
    const ev = { ...req.ev, config: { ...req.ev.config, invite: EG.inviteConfig({ ...req.ev.config.invite, ...draft }) } };
    const m = renderInvite(ev, sample, req.query.kind === 'reminder' ? 'reminder' : 'invite', baseOf(req));
    const logo = req.ev.config.branding.logo;
    res.json({ subject: m.subject, html: m.html.replace('cid:invlogo', logo ? `${logo}` : '').replace(/<img src="[^"]*\/o\.gif"[^>]*>/, '') });
  });
  const testLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 20, handler: (req, res) => res.status(429).json({ message: 'Too many test emails. Try again in a few minutes.' }) });
  app.post(`${R}/test`, ...evOwner$, testLimiter, async (req, res) => {
    const b = req.body || {}, to = String(b.email || '').trim();
    if (!EMAIL_RE.test(to)) return res.status(422).json({ message: 'Enter the email address to send the test to.' });
    const sample = { id: 0, token: 'test-link', email: to, first_name: (req.auth.name || '').split(' ')[0] || 'Maria', last_name: '', company: '' };
    try { await sendOne(req.ev, sample, b.kind === 'reminder' ? 'reminder' : 'invite', baseOf(req)); res.json({ ok: true }); }
    catch (err) { res.status(502).json({ message: `The test email could not be sent: ${err.message}` }); }
  });
  app.post(`${R}/send`, ...evOwner$, (req, res) => {
    const ev = req.ev, b = req.body || {};
    const kind = ['invite', 'reminder', 'retry'].includes(b.kind) ? b.kind : 'invite';
    const grp = String(b.group || '').trim();
    let runAt = nowIso();
    if (b.at) {
      const t = new Date(b.at);
      if (Number.isNaN(t.getTime())) return res.status(422).json({ message: 'Choose a valid date and time.' });
      if (t.getTime() < Date.now() - 60000) return res.status(422).json({ message: 'Choose a time in the future.' });
      runAt = t.toISOString();
    }
    if (!b.at && !audience(ev, kind, grp).length) return res.status(422).json({ message: kind === 'reminder' ? 'No one needs a reminder: everyone invited has registered, declined or unsubscribed.' : kind === 'retry' ? 'No failed emails to send again.' : 'Everyone on the list has been invited already.' });
    if (db.prepare("SELECT 1 FROM invite_jobs WHERE event_id = ? AND status = 'running'").get(ev.id) && !b.at) return res.status(409).json({ message: 'Invitations are being sent right now. Wait until that finishes.' });
    const id = db.prepare('INSERT INTO invite_jobs (event_id, kind, grp, run_at, base_url, created_by) VALUES (?, ?, ?, ?, ?, ?)').run(ev.id, kind, grp, runAt, baseOf(req), req.auth.name).lastInsertRowid;
    if (!b.at) setImmediate(() => runJob(id));
    touched(ev);
    res.json(stateOf(req));
  });
  app.post(`${R}/jobs/:jid/cancel`, ...evOwner$, (req, res) => {
    db.prepare("UPDATE invite_jobs SET status = 'cancelled', finished_at = datetime('now') WHERE id = ? AND event_id = ? AND status IN ('scheduled', 'running')").run(Number(req.params.jid), req.ev.id);
    touched(req.ev);
    res.json(stateOf(req));
  });
  app.post(`${R}/:iid/send`, ...evOwner$, async (req, res) => {
    const inv = Q.byId.get(Number(req.params.iid), req.ev.id);
    if (!inv) return res.status(404).json({ message: 'That person was not found.' });
    if (Q.optout.get(scopeOf(req.ev), inv.email)) return res.status(409).json({ message: 'This person unsubscribed, so they can’t be emailed.' });
    const kind = inv.sent_at && !inv.registration_id ? 'reminder' : 'invite';
    try {
      await sendOne(req.ev, inv, kind, baseOf(req));
      db.prepare(`UPDATE invites SET ${inv.sent_at ? "reminded_at = datetime('now')" : "sent_at = datetime('now')"}, send_count = send_count + 1, last_error = NULL WHERE id = ?`).run(inv.id);
    } catch (err) {
      db.prepare('UPDATE invites SET last_error = ? WHERE id = ?').run(String(err.message).slice(0, 300), inv.id);
      return res.status(502).json({ message: `Could not send: ${err.message}` });
    }
    touched(req.ev);
    res.json(stateOf(req));
  });
  app.get(`${R}/export.xlsx`, ...evOwner$, async (req, res) => {
    const s = summary(req.ev);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Invitations');
    const LABEL = { new: 'Not sent yet', sent: 'Sent', failed: 'Failed', opened: 'Opened', clicked: 'Clicked the link', registered: 'Registered', declined: 'Can’t make it', unsubscribed: 'Unsubscribed' };
    ws.columns = [{ header: 'First name', width: 18 }, { header: 'Last name', width: 18 }, { header: 'Email', width: 32 }, { header: 'Company', width: 26 }, { header: 'Group', width: 16 }, { header: 'Status', width: 18 }, { header: 'Invited', width: 18 }, { header: 'Reminded', width: 18 }, { header: 'Opened', width: 18 }, { header: 'Clicked', width: 18 }, { header: 'Registered', width: 18 }, { header: 'Declined', width: 18 }, { header: 'Reason', width: 30 }, { header: 'Personal link', width: 44 }];
    const local = (t) => (t ? new Date(`${t.replace(' ', 'T')}Z`).toLocaleString('en-CA', { timeZone: req.ev.config.details.timezone || 'Asia/Manila', hour12: false }).replace(',', '') : '');
    const tok = new Map(db.prepare('SELECT id, token FROM invites WHERE event_id = ?').all(req.ev.id).map((r) => [r.id, r.token]));
    for (const i of s.list) ws.addRow([i.firstName, i.lastName, i.email, i.company, i.group, LABEL[i.status], local(i.sentAt), local(i.remindedAt), local(i.openedAt), local(i.clickedAt), local(i.registeredAt), local(i.declinedAt), i.declineNote, `${baseOf(req)}/i/${tok.get(i.id)}`]);
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${req.ev.slug}-invitations.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  });

  // ---- public: personal links, tracking, decline, unsubscribe, calendar
  const tokenLimiter = rateLimit({ windowMs: 60 * 1000, limit: 120 });
  const findInvite = (token) => (/^[\w-]{10,40}$/.test(String(token || '')) ? Q.byToken.get(String(token)) : null);
  app.get('/i/:token/o.gif', tokenLimiter, (req, res) => {
    const inv = findInvite(req.params.token);
    if (inv && !inv.opened_at) { db.prepare("UPDATE invites SET opened_at = datetime('now') WHERE id = ?").run(inv.id); bus.emit('change', { type: 'invites', eventId: inv.event_id }); }
    res.set({ 'Content-Type': 'image/gif', 'Cache-Control': 'no-store, private' }).send(GIF);
  });
  app.get('/i/:token', tokenLimiter, (req, res) => {
    const inv = findInvite(req.params.token);
    const ev = inv && eventById(inv.event_id);
    if (!ev) return res.redirect('/');
    db.prepare("UPDATE invites SET clicked_at = IFNULL(clicked_at, datetime('now')), opened_at = IFNULL(opened_at, datetime('now')) WHERE id = ?").run(inv.id);
    bus.emit('change', { type: 'invites', eventId: ev.id });
    res.redirect(`/${ev.slug}?inv=${encodeURIComponent(inv.token)}`);
  });
  // Name and email for the registration form (only what the organizer already has; nothing else).
  app.get('/api/e/:slug/invite/:token', tokenLimiter, (req, res) => {
    const inv = findInvite(req.params.token), ev = eventBySlug(req.params.slug);
    if (!inv || !ev || inv.event_id !== ev.id) return res.status(404).json({ message: 'Invitation not found.' });
    res.json({ firstName: inv.first_name, lastName: inv.last_name, email: inv.email, company: inv.company, registered: Boolean(inv.registration_id) });
  });
  const page = (ev, title, inner) => {
    const primary = ev && /^#[0-9a-f]{6}$/i.test(ev.config.branding.primary || '') ? ev.config.branding.primary : '#E00000';
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;800&display=swap">
<style>body{margin:0;font:16px/1.5 Inter,system-ui,sans-serif;color:#16181D;background:#F5F6F8;border-top:6px solid ${primary}}main{max-width:520px;margin:48px auto;padding:0 16px}
.card{background:#fff;border:1px solid #E4E6EB;border-radius:18px;padding:32px}h1{font-size:24px;margin:0 0 8px}p{color:#3A3F4B}textarea{width:100%;box-sizing:border-box;min-height:90px;border:1px solid #D5D8DF;border-radius:10px;padding:10px;font:inherit}
button,.btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 18px;border-radius:10px;border:0;background:${primary};color:#fff;font:600 15px Inter,sans-serif;cursor:pointer;text-decoration:none}
.quiet{background:#fff;color:#16181D;border:1px solid #D5D8DF}.muted{color:#5C6270;font-size:13px}.row{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px}</style></head>
<body><main><div class="card">${inner}</div><p class="muted" style="text-align:center;letter-spacing:.14em;font-size:11px;font-weight:700;margin-top:18px">EVENTGATE SYSTEM</p></main></body></html>`;
  };
  const formLimiter = rateLimit({ windowMs: 60 * 1000, limit: 20 });
  app.get('/i/:token/decline', tokenLimiter, (req, res) => {
    const inv = findInvite(req.params.token), ev = inv && eventById(inv.event_id);
    if (!ev) return res.status(404).type('html').send(page(null, 'Not found', '<h1>This link isn’t valid</h1><p>Check the link in your invitation email.</p>'));
    const d = ev.config.details;
    if (inv.declined_at) return res.type('html').send(page(ev, d.name, `<h1>Thanks for letting us know</h1><p>We’ve noted that you can’t make it to <b>${esc(d.name)}</b>. We won’t send you reminders.</p><div class="row"><a class="btn quiet" href="/i/${esc(inv.token)}">I can make it after all</a></div>`));
    res.type('html').send(page(ev, d.name, `<h1>Can’t make it to ${esc(d.name)}?</h1><p>Let ${esc(d.organizer || 'the organizer')} know, and we won’t send you reminders.</p>
<form method="post"><label for="r" class="muted">Anything you’d like to add? (optional)</label><textarea id="r" name="reason" maxlength="300"></textarea>
<div class="row"><button type="submit">I can’t make it</button><a class="btn quiet" href="/i/${esc(inv.token)}">Register instead</a></div></form>`));
  });
  app.post('/i/:token/decline', formLimiter, express.urlencoded({ extended: false, limit: '4kb' }), (req, res) => {
    const inv = findInvite(req.params.token), ev = inv && eventById(inv.event_id);
    if (!ev) return res.status(404).send('Not found');
    if (!inv.registration_id) db.prepare("UPDATE invites SET declined_at = datetime('now'), decline_note = ?, opened_at = IFNULL(opened_at, datetime('now')) WHERE id = ?").run(String((req.body || {}).reason || '').trim().slice(0, 300), inv.id);
    bus.emit('change', { type: 'invites', eventId: ev.id });
    res.redirect(`/i/${inv.token}/decline`);
  });
  app.get('/i/:token/unsubscribe', tokenLimiter, (req, res) => {
    const inv = findInvite(req.params.token), ev = inv && eventById(inv.event_id);
    if (!ev) return res.status(404).type('html').send(page(null, 'Not found', '<h1>This link isn’t valid</h1>'));
    const who = esc(ev.config.details.organizer || ev.config.details.name);
    if (Q.optout.get(scopeOf(ev), inv.email)) return res.type('html').send(page(ev, 'Unsubscribed', `<h1>You’re unsubscribed</h1><p>${esc(inv.email)} won’t receive invitations from ${who} through EventGate System again.</p>`));
    res.type('html').send(page(ev, 'Unsubscribe', `<h1>Unsubscribe?</h1><p>Stop all invitations from ${who} to <b>${esc(inv.email)}</b>.</p><form method="post"><div class="row"><button type="submit">Unsubscribe</button></div></form>`));
  });
  app.post('/i/:token/unsubscribe', formLimiter, (req, res) => {
    // Also the one-click unsubscribe that email apps use (List-Unsubscribe-Post).
    const inv = findInvite(req.params.token), ev = inv && eventById(inv.event_id);
    if (!ev) return res.status(404).send('Not found');
    Q.addOptout.run(scopeOf(ev), inv.email);
    bus.emit('change', { type: 'invites', eventId: ev.id });
    if (String(req.get('content-type') || '').includes('form') || req.accepts('html')) return res.redirect(`/i/${inv.token}/unsubscribe`);
    res.json({ ok: true });
  });
  app.get('/:slug/calendar.ics', (req, res, next) => {
    const ev = eventBySlug(req.params.slug);
    if (!ev || ev.status === 'draft') return next();
    const t = eventTimes(ev);
    if (!t) return res.status(404).send('This event has no date yet.');
    const d = ev.config.details, base = baseOf(req);
    const escI = (s) => String(s || '').replace(/[\\;,]/g, (m) => `\\${m}`).replace(/\n/g, '\\n');
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//EventGate System//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
      `UID:${ev.slug}-${ev.id}@eventgate`, `DTSTAMP:${icsTime(new Date())}`,
      ...(t.allDay ? [`DTSTART;VALUE=DATE:${icsDate(t.start)}`, `DTEND;VALUE=DATE:${icsDate(nextDay(t.end))}`] : [`DTSTART:${icsTime(t.start)}`, `DTEND:${icsTime(t.end)}`]),
      `SUMMARY:${escI(d.name)}`, ...(d.venue ? [`LOCATION:${escI(d.venue)}`] : []), `DESCRIPTION:${escI(`Register: ${base}/${ev.slug}`)}`, `URL:${base}/${ev.slug}`, 'END:VEVENT', 'END:VCALENDAR'];
    res.set({ 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': `attachment; filename="${ev.slug}.ics"` }).send(lines.join('\r\n'));
  });

  // ---- hooks used by registration
  return {
    // For "only invited people can register": the invitation that matches this token or email, if any.
    match(ev, token, email) {
      const byTok = token ? findInvite(token) : null;
      if (byTok && byTok.event_id === ev.id) return byTok;
      return email ? Q.byEmail.get(ev.id, String(email).trim().toLowerCase()) || null : null;
    },
    linkRegistration(ev, row, token) {
      const inv = this.match(ev, token, row.email);
      if (!inv || inv.registration_id) return;
      db.prepare("UPDATE invites SET registration_id = ?, registered_at = datetime('now'), declined_at = NULL WHERE id = ?").run(row.id, inv.id);
      bus.emit('change', { type: 'invites', eventId: ev.id });
    },
    // After a registration is removed: the invitation is open again.
    unlink(ev) { db.prepare('UPDATE invites SET registration_id = NULL, registered_at = NULL WHERE event_id = ? AND registration_id NOT IN (SELECT id FROM registrations WHERE event_id = ?)').run(ev.id, ev.id); },
  };
}

module.exports = { install };
