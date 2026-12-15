'use strict';
// Database setup. Upgrades a single-event database (the first version of this system) into the
// multi-event layout automatically, after saving an untouched copy in backups/pre-upgrade-*.db.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const EG = require('./lib/shared');

const REG_COLUMNS = `
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id        INTEGER NOT NULL,
    pass_code       TEXT NOT NULL UNIQUE,
    first_name      TEXT,
    last_name       TEXT,
    full_name       TEXT NOT NULL,
    email           TEXT COLLATE NOCASE,
    designation     TEXT,
    company_name    TEXT,
    company_address TEXT,
    contact_number  TEXT,
    extra           TEXT NOT NULL DEFAULT '{}',
    created_at      TEXT NOT NULL DEFAULT (datetime('now')),
    email_sent_at   TEXT,
    checked_in_at   TEXT,
    edited_at       TEXT,
    UNIQUE (event_id, email)`;

// Default charts on a new event's dashboard (only for fields the form actually has).
function defaultCharts(config) {
  const on = new Set(config.form.fields.filter((f) => f.enabled).map((f) => f.key));
  const out = [];
  if (on.has('designation')) out.push(['Registrants by designation', 'designation', 'count', 'bar', 'all']);
  if (on.has('company_name')) {
    out.push(['Share of registrants by company', 'company', 'count', 'pie', 'all']);
    out.push(['Attendance rate by company', 'company', 'rate', 'bar', 'all']);
  }
  const addr = config.form.fields.find((f) => f.key === 'company_address' && f.enabled && f.type === 'address_ph');
  if (addr) out.push(['Registrants by province', 'f:company_address@province', 'count', 'bar', 'all']);
  out.push(['Registrations by day of the week', 'regWeekday', 'count', 'column', 'all']);
  return out;
}

function slugify(s) {
  let out = String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (out.length > 40) out = out.slice(0, 40).replace(/-[^-]*$/, '');
  return out || 'event';
}

function stamp() {
  return new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
}

function openDb(dbPath, env = process.env) {
  const dataDir = path.dirname(dbPath);
  const backupDir = path.join(dataDir, 'backups');
  const uploadsDir = path.join(dataDir, 'uploads');
  for (const d of [dataDir, backupDir, uploadsDir]) fs.mkdirSync(d, { recursive: true });

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');

  const hasTable = (t) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t));
  const cols = (t) => (hasTable(t) ? db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name) : []);
  const legacy = hasTable('registrations') && !cols('registrations').includes('event_id');

  if (legacy) {
    const copy = path.join(backupDir, `pre-upgrade-${stamp()}.db`);
    db.prepare('VACUUM INTO ?').run(copy);
    console.log(`[upgrade] Saved a copy of the database before upgrading: ${copy}`);
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS events (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      slug       TEXT NOT NULL UNIQUE COLLATE NOCASE,
      status     TEXT NOT NULL DEFAULT 'draft',
      staff_pin  TEXT NOT NULL,
      config     TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE IF NOT EXISTS users (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      name          TEXT NOT NULL,
      username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      can_export    INTEGER NOT NULL DEFAULT 1,
      active        INTEGER NOT NULL DEFAULT 1,
      session_ver   INTEGER NOT NULL DEFAULT 1,
      created_at    TEXT NOT NULL DEFAULT (datetime('now')),
      last_login_at TEXT
    );
    CREATE TABLE IF NOT EXISTS user_events (
      user_id  INTEGER NOT NULL,
      event_id INTEGER NOT NULL,
      PRIMARY KEY (user_id, event_id)
    );
  `);
  // Added later: client users the administrator allows to add and remove dashboard charts.
  // Added later: 1 while the user still has the temporary password the administrator set.
  if (!cols('users').includes('must_change_pw')) db.exec('ALTER TABLE users ADD COLUMN must_change_pw INTEGER NOT NULL DEFAULT 0');
  if (!cols('users').includes('can_charts')) db.exec('ALTER TABLE users ADD COLUMN can_charts INTEGER NOT NULL DEFAULT 0');
  // Added later: clients (the organizations you offer the platform to). Each event and each client account
  // can belong to one client. role is 'viewer' (dashboards of assigned events) or 'manager' (client
  // administrator: creates and manages the client's events and accounts).
  db.exec(`CREATE TABLE IF NOT EXISTS clients (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
    contact    TEXT NOT NULL DEFAULT '',
    active     INTEGER NOT NULL DEFAULT 1,
    max_events INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
  if (!cols('users').includes('role')) db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'viewer'");
  // Added in 1.1: optional features the platform administrator switches on per client.
  if (!cols('clients').includes('guest_list')) db.exec('ALTER TABLE clients ADD COLUMN guest_list INTEGER NOT NULL DEFAULT 0');
  // Plans (2.0): each client has a plan, plus optional limits and features of its own (a special deal).
  // Clients that existed before plans keep everything they had: they start on Business.
  if (!cols('clients').includes('plan')) {
    db.exec("ALTER TABLE clients ADD COLUMN plan TEXT NOT NULL DEFAULT 'starter'");
    db.exec("UPDATE clients SET plan = 'business'");
  }
  if (!cols('clients').includes('limits')) db.exec("ALTER TABLE clients ADD COLUMN limits TEXT NOT NULL DEFAULT '{}'");
  if (!cols('clients').includes('features')) {
    db.exec("ALTER TABLE clients ADD COLUMN features TEXT NOT NULL DEFAULT '{}'");
    db.exec(`UPDATE clients SET features = '{"guestList":true}' WHERE guest_list = 1`);
  }
  // The old per-client event limit becomes that client's own events limit.
  db.exec(`UPDATE clients SET limits = json_object('events', max_events), max_events = NULL WHERE max_events IS NOT NULL AND limits = '{}'`);
  if (!cols('users').includes('client_id')) db.exec('ALTER TABLE users ADD COLUMN client_id INTEGER');
  if (!cols('events').includes('client_id')) db.exec('ALTER TABLE events ADD COLUMN client_id INTEGER');
  // Added later: raffle prizes (in draw order) and every draw made, kept as the raffle's record.
  // status: 'won', 'claimed' (prize handed over) or 'noshow' (not in the room; redrawn).
  db.exec(`CREATE TABLE IF NOT EXISTS raffle_prizes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, event_id INTEGER NOT NULL, name TEXT NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 1, position INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')))`);
  db.exec(`CREATE TABLE IF NOT EXISTS raffle_draws (
    id INTEGER PRIMARY KEY AUTOINCREMENT, event_id INTEGER NOT NULL, prize_id INTEGER NOT NULL, registration_id INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'won', drawn_at TEXT NOT NULL DEFAULT (datetime('now')), drawn_by TEXT NOT NULL DEFAULT '',
    claimed_at TEXT)`);
  db.exec('CREATE INDEX IF NOT EXISTS raffle_draws_event ON raffle_draws (event_id, prize_id)');
  // Raffle entries set by staff, only for people who don't have the usual 1 (0 = left out of the raffle).
  db.exec(`CREATE TABLE IF NOT EXISTS raffle_entries (
    registration_id INTEGER PRIMARY KEY, event_id INTEGER NOT NULL, entries INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now')), updated_by TEXT NOT NULL DEFAULT '')`);
  // Guest list (added in 1.1): only the people on it can register, each picking their own name.
  // Tenure and tickets come from the uploaded file; registration_id links the person once registered.
  db.exec(`CREATE TABLE IF NOT EXISTS guests (
    id INTEGER PRIMARY KEY AUTOINCREMENT, event_id INTEGER NOT NULL, name TEXT NOT NULL, first_name TEXT NOT NULL DEFAULT '',
    last_name TEXT NOT NULL DEFAULT '', tenure REAL, tickets REAL, registration_id INTEGER UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')))`);
  db.exec('CREATE INDEX IF NOT EXISTS guests_event ON guests (event_id, name)');
  if (!hasTable('saved_charts')) {
    db.exec(`CREATE TABLE saved_charts (
      id INTEGER PRIMARY KEY AUTOINCREMENT, event_id INTEGER NOT NULL DEFAULT 0, title TEXT NOT NULL, dimension TEXT NOT NULL,
      metric TEXT NOT NULL, chart_type TEXT NOT NULL, filter TEXT NOT NULL DEFAULT 'all', created_at TEXT NOT NULL DEFAULT (datetime('now')))`);
  } else if (!cols('saved_charts').includes('event_id')) {
    db.exec('ALTER TABLE saved_charts ADD COLUMN event_id INTEGER NOT NULL DEFAULT 0');
  }
  if (!hasTable('backups')) {
    db.exec(`CREATE TABLE backups (
      id INTEGER PRIMARY KEY AUTOINCREMENT, event_id INTEGER NOT NULL DEFAULT 0, file TEXT NOT NULL UNIQUE, reason TEXT NOT NULL,
      created_by TEXT NOT NULL, registrations INTEGER NOT NULL, checked_in INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))`);
  } else if (!cols('backups').includes('event_id')) {
    db.exec('ALTER TABLE backups ADD COLUMN event_id INTEGER NOT NULL DEFAULT 0');
  }

  const insertEvent = db.prepare('INSERT INTO events (slug, status, staff_pin, config) VALUES (?, ?, ?, ?)');
  const insertChart = db.prepare('INSERT INTO saved_charts (event_id, title, dimension, metric, chart_type, filter) VALUES (?, ?, ?, ?, ?, ?)');

  // The first event is described by the old EVENT_* settings, so an upgraded portal keeps working unchanged.
  function createFirstEvent() {
    const name = env.EVENT_NAME || 'My first event';
    const config = EG.defaultConfig({
      name, date: env.EVENT_DATE || '', venue: env.EVENT_VENUE || '', organizer: env.ORGANIZER_NAME || '',
      timezone: env.EVENT_TZ || 'Asia/Manila',
    });
    const m = String(env.MAIL_FROM || '').match(/^\s*"?([^"<]*?)"?\s*</);
    if (m && m[1].trim()) config.email.fromName = m[1].trim();
    const clean = EG.sanitizeConfig(config, config);
    const slug = slugify(env.FIRST_EVENT_SLUG || name);
    const pin = env.STAFF_PIN || String(crypto.randomInt(100000, 999999));
    const id = insertEvent.run(slug, 'open', pin, JSON.stringify(clean)).lastInsertRowid;
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('home_event', ?)").run(slug);
    return { id, config: clean, slug };
  }

  const migrate = db.transaction(() => {
    if (legacy) {
      const first = createFirstEvent();
      const have = new Set(cols('registrations'));
      const keep = ['id', 'pass_code', 'first_name', 'last_name', 'full_name', 'email', 'designation', 'company_name',
        'company_address', 'contact_number', 'created_at', 'email_sent_at', 'checked_in_at'].filter((c) => have.has(c));
      db.exec(`CREATE TABLE registrations_new (${REG_COLUMNS})`);
      db.prepare(`INSERT INTO registrations_new (event_id, ${keep.join(', ')}) SELECT ?, ${keep.join(', ')} FROM registrations`).run(first.id);
      db.exec('DROP TABLE registrations; ALTER TABLE registrations_new RENAME TO registrations;');
      db.prepare('UPDATE saved_charts SET event_id = ? WHERE event_id = 0').run(first.id);
      db.prepare('UPDATE backups SET event_id = ? WHERE event_id = 0').run(first.id);
      db.prepare('INSERT OR IGNORE INTO user_events (user_id, event_id) SELECT id, ? FROM users').run(first.id);
      if (!db.prepare('SELECT 1 FROM saved_charts WHERE event_id = ?').get(first.id)) {
        for (const c of defaultCharts(first.config)) insertChart.run(first.id, ...c);
      }
      console.log(`[upgrade] Moved ${db.prepare('SELECT COUNT(*) AS n FROM registrations').get().n} registrations into event "${first.slug}".`);
    } else if (!hasTable('registrations')) {
      db.exec(`CREATE TABLE registrations (${REG_COLUMNS})`);
    }
    db.exec('CREATE INDEX IF NOT EXISTS registrations_event ON registrations (event_id, id)');
    if (!db.prepare('SELECT 1 FROM events LIMIT 1').get() && env.EVENT_NAME) {
      const first = createFirstEvent();
      for (const c of defaultCharts(first.config)) insertChart.run(first.id, ...c);
    }
  });
  migrate();

  // Added later: email can be left blank when an event sends no QR pass. Older databases had it required,
  // so the table is rebuilt once (after saving a copy). Blank emails are stored as NULL, which UNIQUE allows many of.
  const emailCol = db.prepare('PRAGMA table_info(registrations)').all().find((c) => c.name === 'email');
  if (emailCol && emailCol.notnull) {
    const copy = path.join(backupDir, `pre-upgrade-${stamp()}.db`);
    db.prepare('VACUUM INTO ?').run(copy);
    console.log(`[upgrade] Saved a copy of the database before upgrading: ${copy}`);
    const all = db.prepare('PRAGMA table_info(registrations)').all().map((c) => c.name);
    db.transaction(() => {
      db.exec(`CREATE TABLE registrations_new (${REG_COLUMNS})`);
      db.exec(`INSERT INTO registrations_new (${all.join(', ')}) SELECT ${all.join(', ')} FROM registrations`);
      db.exec('DROP TABLE registrations; ALTER TABLE registrations_new RENAME TO registrations;');
      db.exec('CREATE INDEX IF NOT EXISTS registrations_event ON registrations (event_id, id)');
    })();
    console.log('[upgrade] Email is now optional in the registrations table.');
  }

  // Added in 1.1: when staff last corrected a registration at the check-in desk.
  if (!cols('registrations').includes('edited_at')) db.exec('ALTER TABLE registrations ADD COLUMN edited_at TEXT');

  // Added in 2.0: billing for the platform admin page (/platform).
  // billing: 'complimentary' (no charge), 'trial', 'pass' (one event, paid once), 'monthly' or 'yearly'.
  // price: pesos before VAT for one period or one pass. paid_until / trial_ends: dates (YYYY-MM-DD).
  for (const [c, def] of [['billing', "TEXT NOT NULL DEFAULT 'complimentary'"], ['price', 'INTEGER'], ['paid_until', 'TEXT'], ['trial_ends', 'TEXT'], ['notes', "TEXT NOT NULL DEFAULT ''"], ['email', "TEXT NOT NULL DEFAULT ''"]]) {
    if (!cols('clients').includes(c)) db.exec(`ALTER TABLE clients ADD COLUMN ${c} ${def}`);
  }
  // Billing statements: amounts in centavos; VAT is 12% of the subtotal.
  db.exec(`CREATE TABLE IF NOT EXISTS statements (
    id INTEGER PRIMARY KEY AUTOINCREMENT, number TEXT NOT NULL UNIQUE, client_id INTEGER NOT NULL,
    issued_at TEXT NOT NULL DEFAULT (datetime('now')), due_date TEXT, description TEXT NOT NULL,
    items TEXT NOT NULL DEFAULT '[]', subtotal INTEGER NOT NULL, vat INTEGER NOT NULL, total INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'unpaid', extends_to TEXT, paid_at TEXT, paid_method TEXT, paid_ref TEXT, created_by TEXT)`);
  // Every change on the platform admin page: who, what, when.
  db.exec(`CREATE TABLE IF NOT EXISTS activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL DEFAULT (datetime('now')), who TEXT NOT NULL,
    client_id INTEGER, text TEXT NOT NULL)`);

  return { db, dataDir, backupDir, uploadsDir, defaultCharts, slugify };
}

module.exports = { openDb, defaultCharts, slugify };
