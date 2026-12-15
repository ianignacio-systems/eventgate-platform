'use strict';
// The platform admin page (/platform): Jupiter staff manage subscribers, plans, trials, event passes,
// billing statements (12% VAT), payments and access. Clients never see it.
//
// Billing rules
// - complimentary: no charge (Jupiter's own events, pilots).
// - trial: the Free trial plan (30 test guests) until trial_ends.
// - pass: one event, paid once; paid_until is when the pass ends (usually 30 days after the event).
// - monthly / yearly: paid_until is the end of the period paid for. 7 days of grace, then paused.
// Paused, ended or suspended clients can't change anything and their registration pages close,
// but check-in, name tags and the raffle never stop: an event that is happening keeps working.

const DAY = 24 * 60 * 60 * 1000;
const GRACE_DAYS = 7;
const today = () => new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10); // Philippine date
const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
const validDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const addMonths = (date, n) => {
  const d = new Date(`${date}T00:00:00Z`), day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
};
const peso = (centavos) => `₱${(Number(centavos || 0) / 100).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

// Where a client stands. status: complimentary, trial, active, past_due, paused, ended, expired, unpaid, suspended.
function billingOf(c, now = today()) {
  if (!c) return { status: 'none', label: '', blocks: false };
  if (!c.active) return { status: 'suspended', label: 'Suspended', blocks: true, message: 'This account is suspended. Contact Jupiter Systems.' };
  const b = c.billing || 'complimentary';
  if (b === 'complimentary') return { status: 'complimentary', label: 'No charge', blocks: false };
  if (b === 'trial') {
    if (!c.trial_ends) return { status: 'trial', label: 'Trial', blocks: false };
    const left = daysBetween(now, c.trial_ends);
    return left >= 0
      ? { status: 'trial', label: `Trial · ${left} ${left === 1 ? 'day' : 'days'} left`, daysLeft: left, blocks: false }
      : { status: 'expired', label: 'Trial ended', blocks: true, message: 'Your free trial has ended. Contact Jupiter Systems to choose a plan; your events and data are kept.' };
  }
  if (!c.paid_until) return { status: 'unpaid', label: 'Awaiting first payment', blocks: false };
  const over = daysBetween(c.paid_until, now);
  if (over <= 0) return { status: 'active', label: 'Active', blocks: false, daysLeft: -over };
  if (b === 'pass') return { status: 'ended', label: 'Pass ended', blocks: true, message: 'Your event pass has ended. Your data is kept; contact Jupiter Systems for another event.' };
  if (over <= GRACE_DAYS) return { status: 'past_due', label: `Past due · ${over} ${over === 1 ? 'day' : 'days'}`, overdue: over, blocks: false, message: `Your payment is ${over} ${over === 1 ? 'day' : 'days'} late. Changes pause after ${GRACE_DAYS} days; check-in is never affected.` };
  return { status: 'paused', label: `Paused · ${over} days late`, overdue: over, blocks: true, message: 'Your subscription is paused because a payment is overdue. Check-in still works; contact Jupiter Systems to continue.' };
}

function install(ctx) {
  const { app, db, EG, getAuth, clientQ, planOf, hashPassword, PUBLIC_DIR, path, crypto, rateLimit } = ctx;

  const setting = (k) => (db.prepare('SELECT value FROM settings WHERE key = ?').get(k) || {}).value || '';
  const setSetting = (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, String(v ?? ''));
  const SETTINGS = ['company_name', 'company_address', 'company_tin', 'payment_instructions', 'billing_email'];
  const settingsOut = () => Object.fromEntries(SETTINGS.map((k) => [k, setting(k)]));

  const log = (req, clientId, text) => db.prepare('INSERT INTO activity (who, client_id, text) VALUES (?, ?, ?)').run(req.auth ? req.auth.name : 'System', clientId || null, String(text).slice(0, 500));

  const requirePlatform = (req, res, next) => {
    req.auth = getAuth(req);
    if (!req.auth) return res.status(401).json({ message: 'Sign in to continue.' });
    if (req.auth.mustChange) return res.status(403).json({ message: 'Choose your own password first.', mustChange: true });
    return req.auth.role === 'owner' || req.auth.role === 'platform' ? next() : res.status(403).json({ message: 'Only Jupiter staff can open the platform admin page.' });
  };
  const ownerOnly = (req, res, next) => (req.auth.role === 'owner' ? next() : res.status(403).json({ message: 'Only the main administrator can do this.' }));

  const stQ = {
    byClient: db.prepare('SELECT * FROM statements WHERE client_id = ? ORDER BY id DESC'),
    all: db.prepare('SELECT s.*, c.name AS client_name FROM statements s LEFT JOIN clients c ON c.id = s.client_id ORDER BY s.id DESC LIMIT 500'),
    byId: db.prepare('SELECT * FROM statements WHERE id = ?'),
    unpaidFor: db.prepare("SELECT COUNT(*) AS n FROM statements WHERE client_id = ? AND status = 'unpaid'"),
    lastNumber: db.prepare("SELECT number FROM statements WHERE number LIKE ? ORDER BY id DESC LIMIT 1"),
  };
  const nextNumber = () => {
    const y = today().slice(0, 4), last = stQ.lastNumber.get(`SOA-${y}-%`);
    const n = last ? Number(last.number.split('-')[2]) + 1 : 1;
    return `SOA-${y}-${String(n).padStart(4, '0')}`;
  };

  function clientOut(c) {
    const plan = planOf(c.id), bill = billingOf(c);
    const users = clientQ.users.get(c.id);
    const unpaid = stQ.unpaidFor.get(c.id).n;
    const biggest = clientQ.biggestEvent.get(c.id).n || 0;
    return {
      id: c.id, name: c.name, contact: c.contact, email: c.email || '', notes: c.notes || '', active: Boolean(c.active),
      plan: plan.key, planLabel: plan.label, planKind: plan.kind, limits: plan.limits, features: plan.features,
      ownLimits: JSON.parse(c.limits || '{}'), ownFeatures: JSON.parse(c.features || '{}'),
      billing: c.billing || 'complimentary', price: c.price, paidUntil: c.paid_until, trialEnds: c.trial_ends,
      status: bill.status, statusLabel: bill.label, createdAt: c.created_at,
      usage: { activeEvents: clientQ.activeEvents.get(c.id).n, events: clientQ.allEvents.get(c.id).n, biggestEvent: biggest, users: users.n || 0, managers: users.managers || 0 },
      unpaidStatements: unpaid,
    };
  }
  // The monthly value of a subscription (yearly divided by 12), before VAT.
  const monthlyValue = (c) => (c.active && c.price && (c.billing === 'monthly' ? c.price : c.billing === 'yearly' ? c.price / 12 : 0)) || 0;

  app.get('/api/platform/me', requirePlatform, (req, res) => res.json({ name: req.auth.name, username: req.auth.username, role: req.auth.role, plans: EG.PLAN_ORDER.map((k) => ({ key: k, ...EG.PLANS[k] })), vatRate: EG.VAT_RATE }));

  app.get('/api/platform/overview', requirePlatform, (req, res) => {
    const list = clientQ.list.all().map(clientOut);
    const raw = clientQ.list.all();
    const month = today().slice(0, 7);
    const collected = db.prepare("SELECT IFNULL(SUM(total), 0) AS n FROM statements WHERE status = 'paid' AND substr(paid_at, 1, 7) = ?").get(month).n;
    const unpaid = db.prepare("SELECT COUNT(*) AS n, IFNULL(SUM(total), 0) AS amt FROM statements WHERE status = 'unpaid'").get();
    const in7 = addDays(today(), 7);
    res.json({
      today: today(),
      tiles: {
        mrr: Math.round(raw.reduce((s, c) => s + monthlyValue(c), 0) * 100), // centavos, before VAT
        collected, unpaidCount: unpaid.n, unpaidAmount: unpaid.amt,
        trialsEnding: raw.filter((c) => c.active && c.billing === 'trial' && c.trial_ends && c.trial_ends >= today() && c.trial_ends <= in7).length,
      },
      clients: list,
    });
  });

  const cleanLimits = (o) => {
    const out = {};
    for (const k of Object.keys(EG.PLAN_LIMITS)) {
      const v = o && o[k];
      if (v === undefined || v === '' || v === null) continue;
      if (String(v).toLowerCase() === 'none') { out[k] = null; continue; }
      const n = Math.floor(Number(v));
      if (Number.isFinite(n) && n > 0 && n <= 1000000) out[k] = n;
    }
    return out;
  };
  const cleanFeatures = (o) => {
    const out = {};
    for (const k of Object.keys(EG.FEATURES)) if (o && typeof o[k] === 'boolean') out[k] = o[k];
    return out;
  };
  const BILLINGS = ['complimentary', 'trial', 'pass', 'monthly', 'yearly'];
  const defaultPrice = (plan, billing) => {
    const p = (EG.PLANS[plan] || {}).price || {};
    return billing === 'pass' ? p.once || null : billing === 'monthly' ? p.monthly || null : billing === 'yearly' ? p.yearly || null : null;
  };

  // A new subscriber, optionally with its first administrator account (a temporary password is returned once).
  app.post('/api/platform/clients', requirePlatform, (req, res) => {
    const b = req.body || {};
    const name = String(b.name || '').trim().slice(0, 120);
    if (!name) return res.status(422).json({ message: 'Enter the client’s name.' });
    if (clientQ.byName.get(name)) return res.status(409).json({ message: `There is already a client called ${name}.` });
    const billing = BILLINGS.includes(b.billing) ? b.billing : 'trial';
    let plan = EG.PLANS[b.plan] && b.plan !== 'starter' ? b.plan : (billing === 'trial' ? 'trial' : 'basic');
    if (billing === 'trial') plan = 'trial';
    const price = b.price === '' || b.price == null ? defaultPrice(plan, billing) : Math.max(0, Math.round(Number(b.price) || 0));
    const trialEnds = billing === 'trial' ? addDays(today(), Math.min(60, Math.max(1, Number(b.trialDays) || 14))) : null;
    const username = String(b.adminUsername || '').trim().toLowerCase();
    if (username && !/^[a-z0-9._@-]{3,60}$/.test(username)) return res.status(422).json({ message: 'Usernames use letters, numbers, dots, dashes, @ or underscores (3 to 60).' });
    if (username && db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) return res.status(409).json({ message: `The username ${username} is already taken.` });
    let temp = null, clientId;
    db.transaction(() => {
      clientId = db.prepare('INSERT INTO clients (name, contact, email, plan, limits, billing, price, trial_ends, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(name, String(b.contact || '').trim().slice(0, 200), String(b.email || '').trim().slice(0, 200), plan, '{}', billing, price, trialEnds, String(b.notes || '').slice(0, 2000)).lastInsertRowid;
      if (username) {
        temp = crypto.randomBytes(6).toString('base64url');
        db.prepare("INSERT INTO users (name, username, password_hash, can_export, can_charts, must_change_pw, role, client_id) VALUES (?, ?, ?, 1, 1, 1, 'manager', ?)")
          .run(String(b.adminName || name).trim().slice(0, 120), username, hashPassword(temp), clientId);
      }
    })();
    log(req, clientId, `Added ${name} on ${EG.PLANS[plan].label} (${billing})${username ? `, with administrator ${username}` : ''}.`);
    res.json({ client: clientOut(clientQ.byId.get(clientId)), adminUsername: username || null, tempPassword: temp });
  });

  app.patch('/api/platform/clients/:id', requirePlatform, (req, res) => {
    const c = clientQ.byId.get(Number(req.params.id));
    if (!c) return res.status(404).json({ message: 'That client was not found.' });
    const b = req.body || {}, next = { ...c }, changes = [];
    if (b.name !== undefined) {
      const name = String(b.name).trim().slice(0, 120);
      if (!name) return res.status(422).json({ message: 'Enter the client’s name.' });
      const other = clientQ.byName.get(name);
      if (other && other.id !== c.id) return res.status(409).json({ message: `There is already a client called ${name}.` });
      if (name !== c.name) changes.push(`renamed to ${name}`);
      next.name = name;
    }
    for (const k of ['contact', 'email', 'notes']) if (b[k] !== undefined) next[k] = String(b[k]).trim().slice(0, k === 'notes' ? 2000 : 200);
    if (b.plan !== undefined) {
      if (!EG.PLANS[b.plan] || b.plan === 'starter') return res.status(422).json({ message: 'Choose a plan.' });
      if (b.plan !== c.plan) changes.push(`plan ${EG.PLANS[c.plan] ? EG.PLANS[c.plan].label : c.plan} → ${EG.PLANS[b.plan].label}`);
      next.plan = b.plan;
    }
    if (b.billing !== undefined) {
      if (!BILLINGS.includes(b.billing)) return res.status(422).json({ message: 'Choose how this client pays.' });
      if (b.billing !== c.billing) changes.push(`billing ${c.billing} → ${b.billing}`);
      next.billing = b.billing;
    }
    if (b.price !== undefined) {
      next.price = b.price === '' || b.price === null ? defaultPrice(next.plan, next.billing) : Math.max(0, Math.round(Number(b.price) || 0));
      if (next.price !== c.price) changes.push(`price ₱${next.price ?? 0}`);
    }
    for (const [k, col] of [['paidUntil', 'paid_until'], ['trialEnds', 'trial_ends']]) {
      if (b[k] === undefined) continue;
      if (b[k] && !validDate(b[k])) return res.status(422).json({ message: 'Enter dates as YYYY-MM-DD.' });
      if ((b[k] || null) !== c[col]) changes.push(`${k === 'paidUntil' ? 'paid until' : 'trial ends'} ${b[k] || '(none)'}`);
      next[col] = b[k] || null;
    }
    if (b.ownLimits !== undefined) next.limits = JSON.stringify(cleanLimits(b.ownLimits));
    if (b.ownFeatures !== undefined) next.features = JSON.stringify(cleanFeatures(b.ownFeatures));
    if ((b.ownLimits !== undefined && next.limits !== c.limits) || (b.ownFeatures !== undefined && next.features !== c.features)) changes.push('special limits or features');
    if (b.active !== undefined) {
      next.active = b.active ? 1 : 0;
      if (next.active !== c.active) changes.push(next.active ? 'access restored' : 'access suspended');
    }
    db.prepare(`UPDATE clients SET name = @name, contact = @contact, email = @email, notes = @notes, plan = @plan, billing = @billing, price = @price,
      paid_until = @paid_until, trial_ends = @trial_ends, limits = @limits, features = @features, active = @active WHERE id = @id`).run(next);
    if (changes.length) log(req, c.id, `${next.name}: ${changes.join(', ')}.`);
    ctx.onClientChanged && ctx.onClientChanged(c.id);
    res.json(clientOut(clientQ.byId.get(c.id)));
  });

  app.post('/api/platform/clients/:id/extend-trial', requirePlatform, (req, res) => {
    const c = clientQ.byId.get(Number(req.params.id));
    if (!c) return res.status(404).json({ message: 'That client was not found.' });
    const days = Math.min(60, Math.max(1, Number((req.body || {}).days) || 7));
    const from = c.trial_ends && c.trial_ends > today() ? c.trial_ends : today();
    const to = addDays(from, days);
    db.prepare("UPDATE clients SET billing = 'trial', plan = 'trial', trial_ends = ?, active = 1 WHERE id = ?").run(to, c.id);
    log(req, c.id, `${c.name}: trial extended to ${to}.`);
    ctx.onClientChanged && ctx.onClientChanged(c.id);
    res.json(clientOut(clientQ.byId.get(c.id)));
  });

  app.get('/api/platform/clients/:id', requirePlatform, (req, res) => {
    const c = clientQ.byId.get(Number(req.params.id));
    if (!c) return res.status(404).json({ message: 'That client was not found.' });
    const events = db.prepare("SELECT e.id, e.slug, e.status, json_extract(e.config, '$.details.name') AS name, json_extract(e.config, '$.details.date') AS date, (SELECT COUNT(*) FROM registrations r WHERE r.event_id = e.id) AS registered FROM events e WHERE e.client_id = ? ORDER BY e.id DESC").all(c.id);
    const users = db.prepare('SELECT id, name, username, role, active, last_login_at FROM users WHERE client_id = ? ORDER BY name').all(c.id);
    res.json({ client: clientOut(c), events, users, statements: stQ.byClient.all(c.id).map(stOut), activity: db.prepare('SELECT * FROM activity WHERE client_id = ? ORDER BY id DESC LIMIT 50').all(c.id) });
  });

  // ---- statements
  const stOut = (s) => ({ id: s.id, number: s.number, clientId: s.client_id, clientName: s.client_name, issuedAt: s.issued_at, dueDate: s.due_date, description: s.description, items: JSON.parse(s.items || '[]'), subtotal: s.subtotal, vat: s.vat, total: s.total, status: s.status, extendsTo: s.extends_to, paidAt: s.paid_at, paidMethod: s.paid_method, paidRef: s.paid_ref, createdBy: s.created_by });
  // What the next statement for a client covers, from its plan and billing.
  function suggestFor(c) {
    const plan = EG.PLANS[c.plan] || EG.PLANS.basic;
    const price = c.price ?? defaultPrice(c.plan, c.billing) ?? 0;
    const start = c.paid_until && c.paid_until >= today() ? addDays(c.paid_until, 1) : today();
    if (c.billing === 'monthly') { const end = addDays(addMonths(start, 1), -1); return { description: `${plan.label} plan, ${start} to ${end}`, price, extendsTo: end }; }
    if (c.billing === 'yearly') { const end = addDays(addMonths(start, 12), -1); return { description: `${plan.label} plan (yearly), ${start} to ${end}`, price, extendsTo: end }; }
    if (c.billing === 'pass') return { description: plan.label, price, extendsTo: addDays(today(), 60) };
    return { description: `${plan.label}`, price, extendsTo: null };
  }
  app.get('/api/platform/clients/:id/suggest', requirePlatform, (req, res) => {
    const c = clientQ.byId.get(Number(req.params.id));
    if (!c) return res.status(404).json({ message: 'That client was not found.' });
    res.json(suggestFor(c));
  });
  function createStatement(req, c, { description, items, dueDays, extendsTo }) {
    const lines = (Array.isArray(items) ? items : []).map((it) => ({
      desc: String(it.desc || '').trim().slice(0, 200), qty: Math.max(1, Math.min(100000, Math.round(Number(it.qty) || 1))), unit: Math.max(0, Math.round((Number(it.unit) || 0) * 100) / 100),
    })).filter((it) => it.desc && it.unit > 0);
    if (!lines.length) throw Object.assign(new Error('Add at least one line with an amount.'), { status: 422 });
    const sub = lines.reduce((s, it) => s + Math.round(it.qty * it.unit * 100), 0);
    const vat = Math.round(sub * EG.VAT_RATE);
    const number = nextNumber();
    const due = addDays(today(), Math.min(60, Math.max(0, Number(dueDays ?? 7))));
    const id = db.prepare('INSERT INTO statements (number, client_id, due_date, description, items, subtotal, vat, total, extends_to, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(number, c.id, due, String(description || lines[0].desc).slice(0, 200), JSON.stringify(lines), sub, vat, sub + vat, validDate(extendsTo) ? extendsTo : null, req.auth.name).lastInsertRowid;
    log(req, c.id, `${c.name}: statement ${number} for ${peso(sub + vat)} (incl. VAT).`);
    return stQ.byId.get(id);
  }
  app.get('/api/platform/statements', requirePlatform, (req, res) => res.json(stQ.all.all().map(stOut)));
  app.post('/api/platform/statements', requirePlatform, (req, res) => {
    const b = req.body || {};
    const c = clientQ.byId.get(Number(b.clientId));
    if (!c) return res.status(404).json({ message: 'That client was not found.' });
    try { res.json(stOut(createStatement(req, c, b))); } catch (err) { res.status(err.status || 500).json({ message: err.message }); }
  });
  // Bills every monthly or yearly subscriber whose period ends within 7 days and who has no unpaid statement.
  app.post('/api/platform/statements/bill-due', requirePlatform, (req, res) => {
    const limit = addDays(today(), 7), made = [];
    for (const c of clientQ.list.all()) {
      if (!c.active || !['monthly', 'yearly'].includes(c.billing) || stQ.unpaidFor.get(c.id).n) continue;
      if (c.paid_until && c.paid_until > limit) continue;
      const s = suggestFor(c);
      if (!s.price) continue;
      made.push(stOut(createStatement(req, c, { description: s.description, items: [{ desc: s.description, qty: 1, unit: s.price }], extendsTo: s.extendsTo, dueDays: 7 })));
    }
    res.json({ made });
  });
  app.post('/api/platform/statements/:id/pay', requirePlatform, (req, res) => {
    const s = stQ.byId.get(Number(req.params.id));
    if (!s) return res.status(404).json({ message: 'That statement was not found.' });
    if (s.status !== 'unpaid') return res.status(409).json({ message: `${s.number} is already ${s.status}.` });
    const b = req.body || {};
    const method = String(b.method || '').trim().slice(0, 40), ref = String(b.ref || '').trim().slice(0, 80);
    if (!method) return res.status(422).json({ message: 'Choose how it was paid.' });
    const paidAt = validDate(b.paidAt) ? b.paidAt : today();
    const c = clientQ.byId.get(s.client_id);
    db.transaction(() => {
      db.prepare("UPDATE statements SET status = 'paid', paid_at = ?, paid_method = ?, paid_ref = ? WHERE id = ?").run(paidAt, method, ref, s.id);
      if (c && s.extends_to) {
        const until = c.paid_until && c.paid_until > s.extends_to ? c.paid_until : s.extends_to;
        db.prepare("UPDATE clients SET paid_until = ?, active = 1, billing = CASE WHEN billing IN ('trial', 'complimentary') THEN 'pass' ELSE billing END WHERE id = ?").run(until, c.id);
      }
    })();
    log(req, s.client_id, `${c ? c.name : 'Client'}: ${s.number} paid by ${method}${ref ? ` (ref. ${ref})` : ''}.`);
    ctx.onClientChanged && ctx.onClientChanged(s.client_id);
    res.json(stOut(stQ.byId.get(s.id)));
  });
  app.post('/api/platform/statements/:id/void', requirePlatform, (req, res) => {
    const s = stQ.byId.get(Number(req.params.id));
    if (!s) return res.status(404).json({ message: 'That statement was not found.' });
    if (s.status !== 'unpaid') return res.status(409).json({ message: `Only unpaid statements can be voided; ${s.number} is ${s.status}.` });
    db.prepare("UPDATE statements SET status = 'void' WHERE id = ?").run(s.id);
    log(req, s.client_id, `${s.number} voided.`);
    res.json(stOut(stQ.byId.get(s.id)));
  });
  // A printable statement of account (print, or save as PDF from the browser).
  app.get('/api/platform/statements/:id/print', requirePlatform, (req, res) => {
    const s = stQ.byId.get(Number(req.params.id));
    if (!s) return res.status(404).send('Not found');
    const c = clientQ.byId.get(s.client_id) || { name: '(deleted client)', contact: '', email: '' };
    const set = settingsOut(), items = JSON.parse(s.items || '[]');
    const fmtDate = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-PH', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }) : '');
    res.type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escHtml(s.number)}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800&display=swap">
<style>body{font:14px/1.5 Inter,system-ui,sans-serif;color:#16181D;margin:0;background:#F5F6F8}.page{max-width:760px;margin:24px auto;background:#fff;padding:48px;border:1px solid #E4E6EB;border-radius:12px}
header{display:flex;justify-content:space-between;align-items:flex-start;gap:24px;border-bottom:2px solid #E00000;padding-bottom:20px}header img{width:170px}h1{margin:0;font-size:22px}.muted{color:#5C6270}
table{width:100%;border-collapse:collapse;margin:24px 0}th,td{padding:10px 8px;border-bottom:1px solid #E4E6EB;text-align:left}th{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:#5C6270}td.r,th.r{text-align:right}
.tot td{border:0;padding:4px 8px}.grand td{font-weight:800;font-size:16px;border-top:2px solid #16181D;padding-top:10px}.stamp{display:inline-block;padding:4px 12px;border-radius:99px;font-weight:700;font-size:12px;letter-spacing:.08em}
.paid{background:#E7F6EC;color:#166534}.unpaid{background:#FFF6E5;color:#8A4F00}.void{background:#EEF0F4;color:#5C6270}.pay{background:#F5F6F8;border-radius:10px;padding:14px 16px;white-space:pre-line}
@media print{body{background:#fff}.page{border:0;margin:0;padding:24px}.noprint{display:none}}</style></head><body>
<p class="noprint" style="text-align:center"><button onclick="print()" style="min-height:44px;padding:0 18px;border:0;border-radius:10px;background:#E00000;color:#fff;font:600 14px Inter,sans-serif;margin-top:16px">Print or save as PDF</button></p>
<div class="page"><header><div><img src="/jupiter-logo.png" alt="Jupiter Systems"><div style="margin-top:8px;font-size:12px" class="muted">${escHtml(set.company_name || 'Jupiter Systems, Inc.')}<br>${escHtml(set.company_address || '[Company address]')}<br>TIN ${escHtml(set.company_tin || '[TIN]')}</div></div>
<div style="text-align:right"><h1>Statement of Account</h1><div><b>${escHtml(s.number)}</b></div><div class="muted">Issued ${fmtDate(s.issued_at)}<br>Due ${fmtDate(s.due_date)}</div><div style="margin-top:8px"><span class="stamp ${escHtml(s.status)}">${escHtml(s.status.toUpperCase())}</span></div></div></header>
<p style="margin-top:20px"><span class="muted">Bill to</span><br><b>${escHtml(c.name)}</b>${c.contact ? `<br>${escHtml(c.contact)}` : ''}${c.email ? `<br>${escHtml(c.email)}` : ''}</p>
<table><thead><tr><th>Description</th><th class="r">Qty</th><th class="r">Unit price</th><th class="r">Amount</th></tr></thead><tbody>
${items.map((it) => `<tr><td>${escHtml(it.desc)}</td><td class="r">${it.qty}</td><td class="r">${peso(it.unit * 100)}</td><td class="r">${peso(Math.round(it.qty * it.unit * 100))}</td></tr>`).join('')}
<tr class="tot"><td colspan="3" class="r">Subtotal (VAT-exclusive)</td><td class="r">${peso(s.subtotal)}</td></tr>
<tr class="tot"><td colspan="3" class="r">VAT ${Math.round(EG.VAT_RATE * 100)}%</td><td class="r">${peso(s.vat)}</td></tr>
<tr class="tot grand"><td colspan="3" class="r">Total amount due</td><td class="r">${peso(s.total)}</td></tr></tbody></table>
${s.status === 'paid' ? `<p><b>Paid</b> ${fmtDate(s.paid_at)} by ${escHtml(s.paid_method)}${s.paid_ref ? `, reference ${escHtml(s.paid_ref)}` : ''}. Thank you.</p>` : `<div class="pay"><b>How to pay</b>\n${escHtml(set.payment_instructions || '[Payment instructions: GCash number, bank account name and number]')}</div>`}
<p class="muted" style="font-size:12px;margin-top:28px">EventGate System by Jupiter Systems, Inc. Questions about this statement: ${escHtml(set.billing_email || '[billing email]')}</p></div></body></html>`);
  });

  // ---- activity, settings, staff accounts
  app.get('/api/platform/activity', requirePlatform, (req, res) => res.json(db.prepare('SELECT a.*, c.name AS client_name FROM activity a LEFT JOIN clients c ON c.id = a.client_id ORDER BY a.id DESC LIMIT 300').all()));
  app.get('/api/platform/settings', requirePlatform, (req, res) => res.json(settingsOut()));
  app.put('/api/platform/settings', requirePlatform, ownerOnly, (req, res) => {
    const b = req.body || {};
    for (const k of SETTINGS) if (b[k] !== undefined) setSetting(k, String(b[k]).slice(0, 2000));
    log(req, null, 'Billing details updated.');
    res.json(settingsOut());
  });
  app.get('/api/platform/admins', requirePlatform, (req, res) => res.json(db.prepare("SELECT id, name, username, active, last_login_at FROM users WHERE role = 'platform' ORDER BY name").all()));
  app.post('/api/platform/admins', requirePlatform, ownerOnly, (req, res) => {
    const b = req.body || {};
    const name = String(b.name || '').trim().slice(0, 120), username = String(b.username || '').trim().toLowerCase();
    if (!name || !/^[a-z0-9._@-]{3,60}$/.test(username)) return res.status(422).json({ message: 'Enter a name and a username (letters, numbers, dots, dashes, @ or underscores).' });
    if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) return res.status(409).json({ message: `The username ${username} is already taken.` });
    const temp = crypto.randomBytes(6).toString('base64url');
    db.prepare("INSERT INTO users (name, username, password_hash, can_export, can_charts, must_change_pw, role, client_id) VALUES (?, ?, ?, 0, 0, 1, 'platform', NULL)").run(name, username, hashPassword(temp));
    log(req, null, `Added Jupiter staff account ${username}.`);
    res.json({ username, tempPassword: temp });
  });
  app.delete('/api/platform/admins/:id', requirePlatform, ownerOnly, (req, res) => {
    const u = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'platform'").get(Number(req.params.id));
    if (!u) return res.status(404).json({ message: 'That account was not found.' });
    db.prepare('DELETE FROM users WHERE id = ?').run(u.id);
    log(req, null, `Removed Jupiter staff account ${u.username}.`);
    res.json({ ok: true });
  });

  // ---- self sign-up: a new organization starts a 14-day free trial (30 test guests).
  const signupLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, handler: (req, res) => res.status(429).json({ message: 'Too many sign-ups from this connection. Try again later.' }) });
  app.post('/api/signup', signupLimiter, (req, res) => {
    const b = req.body || {};
    const org = String(b.organization || '').trim().slice(0, 120), name = String(b.name || '').trim().slice(0, 120);
    const email = String(b.email || '').trim().toLowerCase().slice(0, 120), mobile = String(b.mobile || '').trim().slice(0, 40);
    const pw = String(b.password || '');
    if (!org || !name) return res.status(422).json({ message: 'Enter your organization and your name.' });
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(422).json({ message: 'Enter a valid email address. It is your username.' });
    if (pw.length < 8) return res.status(422).json({ message: 'Choose a password of at least 8 characters.' });
    if (clientQ.byName.get(org)) return res.status(409).json({ message: `${org} already has an account. Ask its administrator to add you, or contact us.` });
    if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(email)) return res.status(409).json({ message: 'That email already has an account. Sign in instead.' });
    const trialEnds = addDays(today(), 14);
    let cid;
    db.transaction(() => {
      cid = db.prepare("INSERT INTO clients (name, contact, email, plan, limits, billing, trial_ends) VALUES (?, ?, ?, 'trial', '{}', 'trial', ?)").run(org, `${name}${mobile ? ` · ${mobile}` : ''}`, email, trialEnds).lastInsertRowid;
      db.prepare("INSERT INTO users (name, username, password_hash, can_export, can_charts, must_change_pw, role, client_id) VALUES (?, ?, ?, 1, 1, 0, 'manager', ?)").run(name, email, hashPassword(pw), cid);
    })();
    db.prepare("INSERT INTO activity (who, client_id, text) VALUES ('Self sign-up', ?, ?)").run(cid, `${org} signed up for a free trial (${name}, ${email}${mobile ? `, ${mobile}` : ''}).`);
    res.json({ ok: true, username: email, trialEnds });
  });

  app.get('/platform', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'platform.html')));
  app.get('/signup', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'signup.html')));
}

module.exports = { install, billingOf, today };
