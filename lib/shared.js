/* Shared by the server and the browser: event settings defaults, form field rules,
   simple text formatting and colour helpers. Keep it dependency-free. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.EG = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ------------------------------------------------------------ choices offered in the admin
  const FONTS = [
    'Roboto', 'Inter', 'Open Sans', 'Lato', 'Montserrat', 'Poppins', 'Nunito Sans', 'Source Sans 3',
    'Raleway', 'Work Sans', 'Oswald', 'Merriweather', 'Lora', 'Playfair Display', 'Arial',
  ];
  const TEXT_SIZES = { small: 15, normal: 16, large: 18 };
  const TIMEZONES = [
    ['Asia/Manila', 'Philippines (Manila)'], ['Asia/Singapore', 'Singapore'], ['Asia/Hong_Kong', 'Hong Kong'],
    ['Asia/Tokyo', 'Japan (Tokyo)'], ['Asia/Seoul', 'Korea (Seoul)'], ['Asia/Bangkok', 'Thailand / Vietnam / Indonesia (west)'],
    ['Asia/Kolkata', 'India'], ['Asia/Dubai', 'UAE (Dubai)'], ['Australia/Sydney', 'Australia (Sydney)'],
    ['Europe/London', 'United Kingdom'], ['Europe/Paris', 'Central Europe'], ['America/New_York', 'US Eastern'],
    ['America/Los_Angeles', 'US Pacific'], ['UTC', 'UTC'],
  ];
  const FIELD_TYPES = {
    text: 'Short text',
    textarea: 'Long text',
    email: 'Email',
    phone_ph: 'Philippine mobile (+63)',
    phone: 'Phone (any country)',
    address_ph: 'Philippine address (region to barangay)',
    number: 'Number',
    select: 'Dropdown (choose one)',
    radio: 'Options (choose one)',
    yesno: 'Yes / No question',
    checkbox: 'Tick box (tick to confirm)',
    date: 'Date',
  };
  // Built-in fields are stored in their own columns. First name, last name and email are always on the form.
  const BUILTIN = ['first_name', 'last_name', 'email', 'designation', 'company_name', 'company_address', 'contact_number'];
  // Always on the form and required. Email is too, unless the event sends no QR pass (see emailRules).
  const LOCKED = ['first_name', 'last_name'];
  // Address parts, in the order used in reports, exports and the written-out address.
  const ADDRESS_PARTS = [
    ['street', 'Unit, floor, building and street'], ['barangay', 'Barangay'], ['city', 'City / Municipality'],
    ['province', 'Province'], ['region', 'Region'], ['zip', 'Postal code'],
  ];
  const composeAddress = (p) => ADDRESS_PARTS.map(([k]) => (p && p[k]) || '').filter(Boolean).join(', ');
  const shortAddress = (p) => (p ? [p.city, p.province].filter(Boolean).join(', ') : '');
  // ------------------------------------------------------------ event date and time
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
  // Times offered in the start and end time lists: every 15 minutes.
  const TIMES = Array.from({ length: 96 }, (_, i) => `${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`);
  function timeLabel(t) {
    if (!t) return '';
    const [h, m] = t.split(':').map(Number);
    return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  }
  const dayParts = (v) => { const d = new Date(`${v}T00:00:00Z`); return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), w: d.getUTCDay() }; };
  // "Thursday, 26 November 2026, 8:00 AM – 5:00 PM" or "Thu–Sat, 26–28 November 2026, 8:00 AM – 5:00 PM"
  function formatSchedule(s) {
    if (!s || !isDate(s.start)) return '';
    const a = dayParts(s.start);
    let date;
    if (s.days === 'multi' && isDate(s.end) && s.end > s.start) {
      const b = dayParts(s.end);
      const span = a.y !== b.y ? `${a.d} ${MONTHS[a.m]} ${a.y} – ${b.d} ${MONTHS[b.m]} ${b.y}`
        : a.m !== b.m ? `${a.d} ${MONTHS[a.m]} – ${b.d} ${MONTHS[b.m]} ${b.y}` : `${a.d}–${b.d} ${MONTHS[a.m]} ${a.y}`;
      date = `${WEEKDAYS[a.w].slice(0, 3)}–${WEEKDAYS[b.w].slice(0, 3)}, ${span}`;
    } else date = `${WEEKDAYS[a.w]}, ${a.d} ${MONTHS[a.m]} ${a.y}`;
    const time = s.from ? (s.to ? `${timeLabel(s.from)} – ${timeLabel(s.to)}` : timeLabel(s.from)) : '';
    return time ? `${date}, ${time}` : date;
  }
  function sanitizeSchedule(v) {
    const o = v && typeof v === 'object' ? v : {};
    const out = { days: o.days === 'multi' ? 'multi' : 'one', start: isDate(o.start) ? o.start : '', end: '', from: TIMES.includes(o.from) ? o.from : '', to: '' };
    if (out.days === 'multi' && out.start && isDate(o.end) && o.end > out.start) out.end = o.end;
    if (out.from && TIMES.includes(o.to) && o.to > out.from) out.to = o.to;
    return out;
  }
  // Problems to show next to the date and time settings ('' when fine).
  function scheduleProblem(s) {
    if (!s) return '';
    if (s.days === 'multi' && s.start && (!s.end || s.end <= s.start)) return 'Choose an end date after the start date.';
    if (s.to && !s.from) return 'Choose a start time too.';
    if (s.from && s.to && s.to <= s.from) return 'The end time must be later than the start time.';
    return '';
  }

  // Logo size in each place: page [max height, max width] in px, email [max width, max height] in px,
  // tag [max height as a share of the label height, max width as a share of the label width].
  const LOGO_SIZES = {
    small: { page: [52, 200], email: [150, 40], tag: [0.10, 0.45] },
    medium: { page: [76, 280], email: [200, 56], tag: [0.14, 0.60] },
    large: { page: [110, 380], email: [260, 76], tag: [0.20, 0.80] },
  };
  const LOGO_ALIGNS = ['left', 'center', 'right'];
  // Where the logo sits relative to the event name: above it (then aligned left, centre or right), or beside it.
  const LOGO_PLACES = ['above', 'left', 'right'];
  // Each of the (up to two) images can be shown at the top, at the bottom, or not at all, separately on
  // the registration page, in the email and on the name tag.
  const IMAGE_SPOTS = ['top', 'bottom', 'hide'];
  const IMAGE_PLACES = ['page', 'email', 'tag'];
  // A size for one image so that two logos of different shapes look equally heavy: wide logos get a
  // little less height, square ones the full height, and nothing goes past the size box.
  function balancedSize(dims, maxW, maxH) {
    if (!dims || !(dims.w > 0) || !(dims.h > 0)) return null;
    const a = dims.w / dims.h;
    let h = maxH * Math.min(1, Math.sqrt(2.2 / a));
    let w = h * a;
    if (w > maxW) { w = maxW; h = w / a; }
    return { w, h };
  }
  // Where one image sits, separately for the page, the email and the name tag:
  // above the event name (left, centre, right), beside it (left, right), at the bottom (left, centre, right), or not shown.
  const IMAGE_POSITIONS = ['top-left', 'top-center', 'top-right', 'beside-left', 'beside-right', 'bottom-left', 'bottom-center', 'bottom-right', 'hide'];
  // Groups the images of one place by area and side. Each image keeps its own size.
  // noBeside: the event name isn't shown (name tag without it), so "beside" images go above instead.
  function imageLayout(b, place, { noBeside = false } = {}) {
    const L = { above: { left: [], center: [], right: [] }, beside: { left: [], right: [] }, bottom: { left: [], center: [], right: [] }, count: 0 };
    const pos = (b.imagePos && b.imagePos[place]) || [];
    const sizes = (b.imageSizes && b.imageSizes[place]) || [];
    [[b.logo, b.logoDims], [b.logo2, b.logo2Dims]].forEach(([src, dims], i) => {
      let p = IMAGE_POSITIONS.includes(pos[i]) ? pos[i] : 'top-left';
      if (!src || p === 'hide') return;
      if (noBeside && p.startsWith('beside')) p = p === 'beside-left' ? 'top-left' : 'top-right';
      const [area, side] = p.split('-');
      L[area === 'top' ? 'above' : area][side].push({ src, dims: dims || null, n: i + 1, size: LOGO_SIZES[sizes[i]] ? sizes[i] : 'medium' });
      L.count += 1;
    });
    L.aboveCount = L.above.left.length + L.above.center.length + L.above.right.length;
    L.bottomCount = L.bottom.left.length + L.bottom.center.length + L.bottom.right.length;
    L.besideCount = L.beside.left.length + L.beside.right.length;
    return L;
  }
  // Name tag images as HTML, shared by the check-in page (printing) and the settings preview.
  // Sizes are shares of the label, worked out on a 4 x 3 label, so they scale to any label size.
  function tagImageParts(b, showEventName, escape) {
    const L = imageLayout(b, 'tag', { noBeside: !showEventName });
    const img = (im, share) => {
      const [lh, lw] = LOGO_SIZES[im.size].tag;
      const d = balancedSize(im.dims, lw * share * 400, lh * 300);
      return `<img src="${escape(im.src)}" alt="" style="--h:${(d ? d.h / 300 : lh).toFixed(4)};--mw:${(lw * share * 100).toFixed(1)}%">`;
    };
    const row = (zones, count, cls) => (count ? `<div class="t-row ${cls}">${['left', 'center', 'right'].map((s) => `<div class="t-z t-z-${s}">${zones[s].map((im) => img(im, count === 2 ? 0.8 : 1)).join('')}</div>`).join('')}</div>` : '');
    const side = (list) => (list.length ? `<div class="t-side">${list.map((im) => img(im, 1)).join('')}</div>` : '');
    return { above: row(L.above, L.aboveCount, 't-above'), left: side(L.beside.left), right: side(L.beside.right), bottom: row(L.bottom, L.bottomCount, 't-bottom'), beside: L.besideCount > 0 };
  }

  // The images to show at the top and at the bottom of one place, in order (older layout; kept for reference).
  function placedImages(b, place) {
    const spots = (b.imageSpots && b.imageSpots[place]) || ['top', 'top'];
    const out = { top: [], bottom: [] };
    [[b.logo, b.logoDims], [b.logo2, b.logo2Dims]].forEach(([src, dims], i) => {
      if (src && (spots[i] === 'top' || spots[i] === 'bottom')) out[spots[i]].push({ src, dims: dims || null, n: i + 1 });
    });
    return out;
  }

  const PLACEHOLDERS = ['first_name', 'last_name', 'full_name', 'event_name', 'event_date', 'venue', 'organizer', 'pass_code'];

  const DPA_TEXT = [
    'In compliance with the Data Privacy Act (DPA) of 2012 and its implementing rules, we respect your right to privacy and are committed to protecting the personal data you provide through this form.',
    '',
    '- **Collection & Purpose:** The personal information you provide (such as your name, contact details, and affiliation) will be collected, stored, and processed solely for the purpose of event registration, verification, coordination, issuance of certificates and sending relevant updates regarding the event.',
    '- **Sharing & Disclosure:** Your information will not be sold, shared, or disclosed to third parties, except as necessary for event logistics or when required by law.',
    '- **Security & Retention:** We implement reasonable and appropriate physical, technical, and organizational security measures to protect your data. Your information will be retained only for as long as necessary to fulfill the purposes stated above or as required by applicable guidelines.',
    '- **Rights of the Data Subject:** You have the right to be informed, to object, to access, to rectify, and to erase or block your personal data under the DPA.',
  ].join('\n');

  // Standard email wording for each way of checking in: with a QR pass, by name at the desk, or no check-in.
  const EMAIL_TEXT = {
    qr: {
      subject: 'Your pass for {event_name}',
      body: "Hi {first_name},\n\nYou're registered. The QR code below is your pass. Show it at the registration desk when you arrive, either on your phone or printed.",
      footer: "This pass admits one person. Please don't post it publicly. If the code won't scan, staff can type in the pass code shown above.",
    },
    name: {
      subject: "You're registered for {event_name}",
      body: "Hi {first_name},\n\nYou're registered for {event_name}. When you arrive, just give your name at the registration desk.",
      footer: '',
    },
    none: {
      subject: "You're registered for {event_name}",
      body: "Hi {first_name},\n\nThank you for registering for {event_name}. We look forward to seeing you.",
      footer: '',
    },
  };
  const emailMode = (c) => (!c.checkin || c.checkin.enabled ? (!c.checkin || c.checkin.qr ? 'qr' : 'name') : 'none');
  // The event's email texts, with standard wording swapped to match how the event checks people in.
  function effectiveEmail(c) {
    const mode = emailMode(c);
    const e = { ...c.email };
    for (const k of ['subject', 'body', 'footer']) {
      for (const m of Object.keys(EMAIL_TEXT)) if (m !== mode && e[k] && e[k] === EMAIL_TEXT[m][k]) e[k] = EMAIL_TEXT[mode][k];
    }
    return e;
  }

  function defaultFields() {
    return [
      { key: 'first_name', type: 'text', label: 'First name', required: true, enabled: true, width: 'half', placeholder: '', help: '' },
      { key: 'last_name', type: 'text', label: 'Last name', required: true, enabled: true, width: 'half', placeholder: '', help: '' },
      { key: 'designation', type: 'text', label: 'Designation', required: true, enabled: true, width: 'half', placeholder: 'e.g. Operations Manager', help: '' },
      { key: 'company_name', type: 'text', label: 'Company name', required: true, enabled: true, width: 'half', placeholder: '', help: '' },
      { key: 'company_address', type: 'address_ph', label: 'Company address', required: true, enabled: true, width: 'full', placeholder: '', help: '' },
      { key: 'contact_number', type: 'phone_ph', label: 'Contact number', required: true, enabled: true, width: 'half', placeholder: '9171234567', help: '8 to 10 digits, without the leading 0' },
      { key: 'email', type: 'email', label: 'Email', required: true, enabled: true, width: 'half', placeholder: 'Your pass is sent here', help: '' },
    ];
  }

  function defaultConfig(d = {}) {
    return {
      details: {
        name: d.name || 'New event',
        date: d.date || '',
        schedule: { days: 'one', start: '', end: '', from: '', to: '' },
        venue: d.venue || '',
        organizer: d.organizer || '',
        intro: "Register below and we'll email you a QR code. That code is your pass: show it at the registration desk when you arrive.",
        timezone: d.timezone || 'Asia/Manila',
        capacity: null,
      },
      branding: {
        logo: null,
        primary: '#E00000',
        secondary: '#141414',
        background: '#F2F2F2',
        headingFont: 'Roboto',
        bodyFont: 'Roboto',
        textSize: 'normal',
        logoOnTag: true,
        logoInEmail: true,
        logoAlign: 'left',
        logoSize: 'medium',
        emailLogoAlign: 'left',
        emailLogoSize: 'medium',
        tagLogoAlign: 'center',
        tagLogoSize: 'medium',
        logoPlace: 'above',
        emailLogoPlace: 'above',
        tagLogoPlace: 'above',
        logo2: null,
        logoDims: null,
        logo2Dims: null,
        imageSpots: { page: ['top', 'top'], email: ['top', 'top'], tag: ['top', 'top'] },
        imagePos: { page: ['top-left', 'top-right'], email: ['top-left', 'top-right'], tag: ['top-center', 'top-center'] },
        imageSizes: { page: ['medium', 'medium'], email: ['medium', 'medium'], tag: ['medium', 'medium'] },
      },
      form: {
        fields: defaultFields(),
        consent: {
          enabled: true,
          title: 'Data Privacy Consent Statement',
          body: DPA_TEXT,
          checkbox: 'I have read, understood, and agree to the collection, processing, and use of my personal data as described above for the purpose of registering for this event.',
        },
        submitLabel: 'Register and email my pass',
        allowAnother: true,
        successTitle: "You're registered",
        closedMessage: 'Registration for this event is closed.',
      },
      email: {
        send: true,
        fromName: '',
        replyTo: '',
        subject: EMAIL_TEXT.qr.subject,
        body: EMAIL_TEXT.qr.body,
        summaryFields: ['designation', 'company_name'],
        footer: EMAIL_TEXT.qr.footer,
      },
      badge: { line2: 'designation', line3: 'company_name', showEventName: true },
      // On-site check-in. Without a QR pass, staff find attendees by name; name tags need check-in.
      checkin: { enabled: true, qr: true, nameTags: true, staffEdit: true },
      // Raffle: off until the organizer turns it on. pool = who can win; pin = for the draw screen.
      // entries: 'one' each, or 'staff' (organizers set how many entries each person has; 0 = left out).
      // mustBePresent: an absent winner is redrawn (true) or keeps the prize and claims it later (false).
      raffle: { enabled: false, pool: 'checkedIn', oncePerPerson: true, pin: '', entries: 'one', mustBePresent: true },
      guestList: { enabled: false, ticketRule: 'none', minTenure: 0 },
      invite: inviteConfig({}),
    };
  }


  // ------------------------------------------------------------ capitalization
  // "juan dela cruz" -> "Juan Dela Cruz", "OPERATIONS MANAGER" -> "Operations Manager".
  // Text typed in mixed case was cased on purpose ("Juan dela Cruz", "McDonald", "iPhone"), so only the
  // words typed all in lowercase are fixed. Short words in ALL CAPS input (IT, HR, CEO, ABC) are kept.
  const CAP_DEFAULT = ['first_name', 'last_name', 'designation', 'company_name', 'company_address'];
  const NAME_KEYS = ['first_name', 'last_name'];
  const SMALL_WORDS = new Set(['of', 'and', 'the', 'for', 'in', 'on', 'at', 'to', 'a', 'an', 'or', 'ng', 'sa', 'y']);
  const NAME_PARTICLES = new Set(['de', 'del', 'dela', 'delas', 'delos', 'la', 'las', 'los', 'van', 'von', 'der', 'da', 'di', 'du', 'y']);
  const CAP_ANYWAY = new Set(['inc', 'co', 'ltd', 'mr', 'ms', 'mrs', 'dr', 'jr', 'sr', 'sta', 'sto', 'brgy', 'st', 'ave', 'rd', 'blk', 'bldg', 'flr']);
  const ROMAN = /^(ii|iii|iv|vi|vii|viii|ix)$/;
  const ACRONYMS = new Set(['ceo', 'cfo', 'coo', 'cto', 'cio', 'cmo', 'vp', 'avp', 'svp', 'evp', 'hr', 'hrd', 'ict', 'ph', 'bpo', 'ngo', 'lgu', 'pr', 'qa', 'ui', 'ux', 'ai', 'ofw', 'sme', 'msme', 'gm', 'ceza', 'peza', 'bcda', 'cdc', 'dti', 'dost', 'dict', 'neda', 'usa', 'uk', 'ii']);
  function capWord(w) {
    return w.toLowerCase()
      .replace(/(^|[-("'‘“])(\p{L})/gu, (m, p, c) => p + c.toUpperCase())
      .replace(/^(\p{L})(['’])(\p{L})/u, (m, a, q, b) => a.toUpperCase() + q + b.toUpperCase());
  }
  function titleCase(value, mode = 'words') {
    const v = String(value ?? '');
    const hasLower = /\p{Ll}/u.test(v), hasUpper = /\p{Lu}/u.test(v);
    if (!hasLower && !hasUpper) return v;
    const uniform = !(hasLower && hasUpper);
    let index = 0;
    return v.replace(/\S+/g, (w) => {
      const first = index++ === 0;
      if (!/\p{L}/u.test(w) || /@|:\/\/|^www\./i.test(w)) return w;
      const bare = w.toLowerCase().replace(/[^\p{L}]/gu, '');
      const letters = w.replace(/[^\p{L}]/gu, '');
      if (!first && mode === 'name' && ROMAN.test(bare)) return w.toUpperCase();
      if (/^\d+\p{L}[^\p{L}\d]*$/u.test(w)) return w.toUpperCase();
      if (mode === 'words' && ACRONYMS.has(bare) && (letters === letters.toLowerCase() || uniform)) return w.toUpperCase();
      // Initials like "JM" or "AJ" stay in capitals.
      if (mode === 'name' && hasUpper && letters.length === 2 && letters === letters.toUpperCase() && !NAME_PARTICLES.has(bare)) return w;
      if (uniform) {
        if (!first && mode === 'words' && SMALL_WORDS.has(bare) && !w.includes('.')) return w.toLowerCase();
        if (mode === 'words' && hasUpper && letters.length <= 3 && !CAP_ANYWAY.has(bare) && !SMALL_WORDS.has(bare)) return w;
        return capWord(w);
      }
      // In a name, a word in ALL CAPS among normal words ("Juan DELA CRUZ") is fixed too.
      if (mode === 'name' && letters.length > 1 && letters === letters.toUpperCase()) return ROMAN.test(bare) ? w : capWord(w);
      if (letters !== letters.toLowerCase()) return w;
      if (!first && !w.includes('.') && (mode === 'name' ? NAME_PARTICLES : SMALL_WORDS).has(bare)) return w;
      return capWord(w);
    });
  }
  const capOn = (f) => (typeof f.capitalize === 'boolean' ? f.capitalize : CAP_DEFAULT.includes(f.key) || f.type === 'address_ph');
  const capMode = (f) => (NAME_KEYS.includes(f.key) ? 'name' : 'words');

  // ------------------------------------------------------------ plans (what each client's subscription includes)
  // Limits: null = no limit. A client can also have its own limits or features that replace these (a special deal).
  const FEATURES = {
    checkin: 'QR check-in at the venue',
    nameTags: 'Name tag printing',
    raffle: 'Raffle and audience screen',
    report: 'Excel report download',
    charts: 'Custom dashboard charts',
    guestList: 'Guest list (pick-your-name registration, raffle entries from years of service)',
    whiteLabel: 'No “Powered by” on the registration page',
  };
  const PLAN_LIMITS = { events: 'Active events', registrations: 'Guests per event', invites: 'Invitations per event', accounts: 'Staff accounts' };
  // Prices in pesos, before 12% VAT. once = an event pass (one event, paid once).
  const VAT_RATE = 0.12;
  const PLANS = {
    trial: { label: 'Free trial', kind: 'trial', limits: { events: 1, registrations: 30, invites: 30, accounts: 2 },
      features: { checkin: true, nameTags: true, raffle: true, report: true, charts: true, guestList: true, whiteLabel: false }, price: {} },
    basic: { label: 'Basic event pass', kind: 'pass', limits: { events: 1, registrations: 150, invites: 300, accounts: 2 },
      features: { checkin: true, nameTags: false, raffle: false, report: true, charts: false, guestList: false, whiteLabel: false }, price: { once: 4900 } },
    standard: { label: 'Standard event pass', kind: 'pass', limits: { events: 1, registrations: 500, invites: 1000, accounts: 3 },
      features: { checkin: true, nameTags: true, raffle: true, report: true, charts: true, guestList: false, whiteLabel: false }, price: { once: 12900 } },
    premium: { label: 'Premium event pass', kind: 'pass', limits: { events: 1, registrations: 1500, invites: 3000, accounts: 5 },
      features: { checkin: true, nameTags: true, raffle: true, report: true, charts: true, guestList: true, whiteLabel: false }, price: { once: 24900, extraGuest: 15 } },
    pro: { label: 'Pro', kind: 'subscription', limits: { events: 5, registrations: 1000, invites: 2000, accounts: 5 },
      features: { checkin: true, nameTags: true, raffle: true, report: true, charts: true, guestList: false, whiteLabel: false }, price: { monthly: 4990, yearly: 49900 } },
    business: { label: 'Business', kind: 'subscription', limits: { events: null, registrations: 5000, invites: 10000, accounts: 20 },
      features: { checkin: true, nameTags: true, raffle: true, report: true, charts: true, guestList: true, whiteLabel: true }, price: { monthly: 12990, yearly: 129900 } },
  };
  PLANS.starter = { ...PLANS.basic, label: 'Basic event pass' }; // older clients saved as "starter"
  const PLAN_ORDER = ['trial', 'basic', 'standard', 'premium', 'pro', 'business'];
  // Amount → { subtotal, vat, total } in centavos, from pesos before VAT.
  function withVat(pesos) {
    const subtotal = Math.round(Number(pesos || 0) * 100), vat = Math.round(subtotal * VAT_RATE);
    return { subtotal, vat, total: subtotal + vat };
  }
  const ALL_FEATURES = Object.fromEntries(Object.keys(FEATURES).map((k) => [k, true]));
  // The plan as it applies to one client: its plan, with that client's own limits and features on top.
  function effectivePlan(planKey, limitOverrides = {}, featureOverrides = {}) {
    const plan = PLANS[planKey] || PLANS.basic;
    const limits = { ...plan.limits };
    for (const k of Object.keys(PLAN_LIMITS)) if (limitOverrides[k] !== undefined && limitOverrides[k] !== '') limits[k] = limitOverrides[k];
    const features = { ...plan.features };
    for (const k of Object.keys(FEATURES)) if (typeof featureOverrides[k] === 'boolean') features[k] = featureOverrides[k];
    return { key: PLANS[planKey] ? (planKey === 'starter' ? 'basic' : planKey) : 'basic', label: plan.label, kind: plan.kind, limits, features };
  }
  // The platform administrator's own events (no client) have everything, with no limits.
  const UNLIMITED = { key: 'owner', label: 'No plan (platform administrator)', limits: { events: null, registrations: null, accounts: null }, features: ALL_FEATURES };

  // ------------------------------------------------------------ guest list raffle tickets
  // How tenure (in years, e.g. 3.2) becomes whole raffle tickets. Everyone on the list gets at least 1.
  const TICKET_RULES = {
    floor: 'One ticket per full year of tenure (at least 1)',
    round6: 'Tenure rounded up from .6, e.g. 21.6 → 22 and 21.5 → 21 (at least 1)',
    round: 'Tenure rounded to the nearest year (at least 1)',
    column: 'The tickets column in the file, rounded (0 in the file means no tickets)',
    none: 'No raffle tickets from the list (everyone has 1)',
  };
  // Below the minimum tenure (in years, e.g. 0.5 for 6 months) a person gets 0 tickets and isn't in the draw.
  const MIN_TENURES = [[0, 'No minimum'], [0.25, '3 months'], [0.5, '6 months'], [1, '1 year']];
  // Raffle entry rules, combined in this order (see entriesFor in server.js):
  // start with `base` entries (or the guest list's years-of-service tickets), add early-registration and
  // form-answer extras, leave out excluded people (0), cap at `max`, and a staff member's number has the last word.
  // Invitations (Invitations tab): the message, and who may register.
  const INVITE_TEXT = {
    subject: 'You’re invited: {event_name}',
    heading: 'You’re invited',
    body: 'Hi {first_name},\n\nWe’d love to have you at {event_name}.\n\nPlease register using your personal link below. It takes less than a minute, and your pass will arrive by email.',
    button: 'Register now',
    reminderSubject: 'Reminder: you’re invited to {event_name}',
    reminderBody: 'Hi {first_name},\n\nThis is a friendly reminder that you’re invited to {event_name}. We haven’t received your registration yet.\n\nIf you’d like to join us, please register using your personal link below.',
  };
  function inviteConfig(x) {
    x = x && typeof x === 'object' ? x : {};
    const t = (k, n) => { const v = typeof x[k] === 'string' ? x[k].slice(0, n).trim() : ''; return v || INVITE_TEXT[k]; };
    return {
      subject: t('subject', 150), heading: t('heading', 120), body: t('body', 4000), button: t('button', 40),
      reminderSubject: t('reminderSubject', 150), reminderBody: t('reminderBody', 4000),
      only: x.only === true,                // only invited people can register
      declineLink: x.declineLink !== false, // "Can't make it" in the invitation
      calendarLink: x.calendarLink !== false,
    };
  }
  function raffleRules(x) {
    x = x && typeof x === 'object' ? x : {};
    const int = (v, d, lo, hi) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
    const key = (v) => (/^[A-Za-z0-9_-]{1,60}$/.test(String(v || '')) ? String(v) : '');
    const txt = (v, n) => (typeof v === 'string' ? v : '').slice(0, n);
    const e = x.early || {}, a = x.answer || {}, ex = x.exclude || {}, m = x.max || {};
    return {
      base: int(x.base, 1, 0, 100),
      early: { on: e.on === true, by: /^\d{4}-\d{2}-\d{2}$/.test(e.by || '') ? e.by : '', extra: int(e.extra, 1, 1, 100) },
      answer: { on: a.on === true, field: key(a.field), mode: a.mode === 'count' ? 'count' : 'match', value: txt(a.value, 200).trim(), extra: int(a.extra, 1, 1, 100) },
      exclude: { on: ex.on === true, field: key(ex.field), values: txt(ex.values, 2000), match: ex.match === 'contains' ? 'contains' : 'is' },
      max: { on: m.on === true, value: int(m.value, 10, 1, 1000) },
    };
  }
  function ticketsFor(rule, tenure, tickets, minTenure = 0) {
    const t = Number(tenure), k = Number(tickets);
    if (rule === 'none') return 1;
    if (minTenure > 0 && Number.isFinite(t) && t + 1e-9 < minTenure) return 0;
    if (rule === 'column') return Number.isFinite(k) && tickets !== null ? (k <= 0 ? 0 : Math.max(1, Math.round(k))) : (Number.isFinite(t) ? Math.max(1, Math.floor(t + 1e-9)) : 1);
    if (!Number.isFinite(t)) return 1;
    if (rule === 'round6') {
      // Uses tenure to one decimal, as it reads in the list (21.647 is 21.6): .6 to .9 rounds up, .0 to .5 down.
      const tenths = Math.round(t * 10 + 1e-9), whole = Math.floor(tenths / 10);
      return Math.max(1, tenths % 10 >= 6 ? whole + 1 : whole);
    }
    return Math.max(1, rule === 'round' ? Math.round(t) : Math.floor(t + 1e-9));
  }
  // "Dela Cruz, Juan A" -> { first: "Juan A", last: "Dela Cruz" }; "Juan A Dela Cruz" -> best effort (last word).
  function splitListName(name) {
    const n = String(name || '').replace(/\s+/g, ' ').trim();
    const i = n.indexOf(',');
    if (i > 0) {
      // A middle initial ("Juan A" or "Juan A.") goes with the last name, so "Hi {first_name}" reads "Hi Juan"
      // and the full name is still "Juan A Dela Cruz".
      const first = n.slice(i + 1).trim(), last = n.slice(0, i).trim();
      const m = first.match(/^(.+?)\s+(\p{Lu}\.?)$/u);
      return m ? { first: m[1], last: `${m[2]} ${last}` } : { first, last };
    }
    const sp = n.lastIndexOf(' ');
    return sp > 0 ? { first: n.slice(0, sp), last: n.slice(sp + 1) } : { first: n, last: '' };
  }

  // ------------------------------------------------------------ settings clean-up (server trusts only this)
  const str = (v, max, fallback = '') => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').slice(0, max) : fallback);
  const line = (v, max, fallback = '') => str(v, max, fallback).replace(/\s+/g, ' ').trim();
  const isHex = (v) => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);
  const bool = (v, fallback) => (typeof v === 'boolean' ? v : fallback);

  function sanitizeField(f, i) {
    const key = BUILTIN.includes(f.key) ? f.key : (/^c_[a-z0-9_]{1,40}$/.test(f.key) ? f.key : `c_field${i + 1}`);
    let type = FIELD_TYPES[f.type] ? f.type : 'text';
    if (key === 'email') type = 'email';
    else if (type === 'email') type = 'text'; // only one email field: the one passes are sent to
    const out = {
      key, type,
      label: line(f.label, 80) || 'Untitled field',
      required: LOCKED.includes(key) ? true : bool(f.required, false),
      enabled: LOCKED.includes(key) ? true : bool(f.enabled, true),
      width: f.width === 'full' || ['address_ph', 'textarea', 'radio', 'checkbox'].includes(type) ? 'full' : 'half',
      placeholder: line(f.placeholder, 80),
      help: line(f.help, 160),
    };
    if (type === 'text' || type === 'address_ph') out.capitalize = bool(f.capitalize, CAP_DEFAULT.includes(key));
    if (type === 'select' || type === 'radio') {
      const opts = (Array.isArray(f.options) ? f.options : []).map((o) => line(o, 80)).filter(Boolean);
      out.options = [...new Set(opts)].slice(0, 50);
      if (!out.options.length) out.options = ['Option 1', 'Option 2'];
    }
    return out;
  }

  const imagePath = (v) => (typeof v === 'string' && /^\/uploads\/[A-Za-z0-9._-]+$/.test(v) ? v : null);
  const imageDims = (v) => (v && Number.isInteger(v.w) && Number.isInteger(v.h) && v.w > 0 && v.h > 0 && v.w <= 20000 && v.h <= 20000 ? { w: v.w, h: v.h } : null);
  // Older events had "show the logo in the email / on the name tag" tick boxes; those become the image spots.
  function imageSpots(br) {
    const s = br.imageSpots && typeof br.imageSpots === 'object' ? br.imageSpots : null;
    const one = (place, i, fallback) => { const v = s && Array.isArray(s[place]) ? s[place][i] : undefined; return IMAGE_SPOTS.includes(v) ? v : fallback; };
    return {
      page: [one('page', 0, 'top'), one('page', 1, 'top')],
      email: [one('email', 0, br.logoInEmail === false ? 'hide' : 'top'), one('email', 1, 'top')],
      tag: [one('tag', 0, br.logoOnTag === false ? 'hide' : 'top'), one('tag', 1, 'top')],
    };
  }

  // Each image's position per place. Settings saved before this existed are converted: the shared
  // top/bottom spots, "above / left / right of the name" and the left/centre/right alignment.
  function imagePositions(br) {
    const s = br.imagePos && typeof br.imagePos === 'object' ? br.imagePos : null;
    const spots = imageSpots(br);
    const keys = { page: ['logoPlace', 'logoAlign', 'left'], email: ['emailLogoPlace', 'emailLogoAlign', 'left'], tag: ['tagLogoPlace', 'tagLogoAlign', 'center'] };
    const out = {};
    for (const place of IMAGE_PLACES) {
      const [pk, ak, defAlign] = keys[place];
      out[place] = [0, 1].map((i) => {
        const v = s && Array.isArray(s[place]) ? s[place][i] : undefined;
        if (IMAGE_POSITIONS.includes(v)) return v;
        const spot = spots[place][i];
        if (spot === 'hide') return 'hide';
        if (spot === 'bottom') return 'bottom-center';
        if (br[pk] === 'left' || br[pk] === 'right') return `beside-${br[pk]}`;
        return `top-${LOGO_ALIGNS.includes(br[ak]) ? br[ak] : defAlign}`;
      });
    }
    return out;
  }
  function imageSizeChoices(br) {
    const s = br.imageSizes && typeof br.imageSizes === 'object' ? br.imageSizes : null;
    const old = { page: br.logoSize, email: br.emailLogoSize, tag: br.tagLogoSize };
    const out = {};
    for (const place of IMAGE_PLACES) {
      out[place] = [0, 1].map((i) => {
        const v = s && Array.isArray(s[place]) ? s[place][i] : undefined;
        return LOGO_SIZES[v] ? v : LOGO_SIZES[old[place]] ? old[place] : 'medium';
      });
    }
    return out;
  }

  function sanitizeConfig(input, base) {
    const c = input && typeof input === 'object' ? input : {};
    const b = base || defaultConfig();
    const d = c.details || {}, br = c.branding || {}, fm = c.form || {}, em = c.email || {}, bg = c.badge || {};
    const cap = Number(d.capacity);
    const schedule = sanitizeSchedule(d.schedule);
    const out = {
      details: {
        name: line(d.name, 120) || b.details.name,
        // Shown everywhere (page, email, name tag). Built from the date and time pickers; older events keep their typed text.
        date: schedule.start ? formatSchedule(schedule) : line(d.date, 120),
        schedule,
        venue: line(d.venue, 160),
        organizer: line(d.organizer, 120),
        intro: str(d.intro, 2000).trim(),
        timezone: TIMEZONES.some(([z]) => z === d.timezone) ? d.timezone : 'Asia/Manila',
        capacity: Number.isInteger(cap) && cap > 0 ? Math.min(cap, 100000) : null,
      },
      branding: {
        logo: imagePath(br.logo),
        logo2: imagePath(br.logo2),
        logoDims: imageDims(br.logoDims),
        logo2Dims: imageDims(br.logo2Dims),
        imageSpots: imageSpots(br),
        imagePos: imagePositions(br),
        imageSizes: imageSizeChoices(br),
        primary: isHex(br.primary) ? br.primary.toUpperCase() : b.branding.primary,
        secondary: isHex(br.secondary) ? br.secondary.toUpperCase() : b.branding.secondary,
        background: isHex(br.background) ? br.background.toUpperCase() : b.branding.background,
        headingFont: FONTS.includes(br.headingFont) ? br.headingFont : 'Roboto',
        bodyFont: FONTS.includes(br.bodyFont) ? br.bodyFont : 'Roboto',
        textSize: TEXT_SIZES[br.textSize] ? br.textSize : 'normal',
        logoOnTag: bool(br.logoOnTag, true),
        logoInEmail: bool(br.logoInEmail, true),
        // Position and size of the logo on the registration page, in the email and on the name tag.
        logoAlign: LOGO_ALIGNS.includes(br.logoAlign) ? br.logoAlign : 'left',
        logoSize: LOGO_SIZES[br.logoSize] ? br.logoSize : 'medium',
        emailLogoAlign: LOGO_ALIGNS.includes(br.emailLogoAlign) ? br.emailLogoAlign : 'left',
        emailLogoSize: LOGO_SIZES[br.emailLogoSize] ? br.emailLogoSize : 'medium',
        tagLogoAlign: LOGO_ALIGNS.includes(br.tagLogoAlign) ? br.tagLogoAlign : 'center',
        tagLogoSize: LOGO_SIZES[br.tagLogoSize] ? br.tagLogoSize : 'medium',
        logoPlace: LOGO_PLACES.includes(br.logoPlace) ? br.logoPlace : 'above',
        emailLogoPlace: LOGO_PLACES.includes(br.emailLogoPlace) ? br.emailLogoPlace : 'above',
        tagLogoPlace: LOGO_PLACES.includes(br.tagLogoPlace) ? br.tagLogoPlace : 'above',
      },
      form: {
        fields: [],
        consent: {
          enabled: bool((fm.consent || {}).enabled, true),
          title: line((fm.consent || {}).title, 120),
          body: str((fm.consent || {}).body, 6000).trim(),
          checkbox: line((fm.consent || {}).checkbox, 400) || 'I agree to the processing of my personal data for this event.',
        },
        submitLabel: line(fm.submitLabel, 60) || 'Register',
        allowAnother: bool(fm.allowAnother, true),
        successTitle: line(fm.successTitle, 80) || "You're registered",
        closedMessage: line(fm.closedMessage, 300) || 'Registration for this event is closed.',
      },
      email: {
        send: bool(em.send, true),
        fromName: line(em.fromName, 80),
        replyTo: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(line(em.replyTo, 254)) ? line(em.replyTo, 254) : '',
        subject: line(em.subject, 150) || 'Your pass for {event_name}',
        body: str(em.body, 4000).trim(),
        summaryFields: [],
        footer: str(em.footer, 1000).trim(),
      },
      badge: { line2: '', line3: '', showEventName: bool(bg.showEventName, true) },
      checkin: { enabled: bool((c.checkin || {}).enabled, true), qr: bool((c.checkin || {}).qr, true), nameTags: bool((c.checkin || {}).nameTags, true), staffEdit: bool((c.checkin || {}).staffEdit, true) },
      raffle: {
        enabled: bool((c.raffle || {}).enabled, false),
        pool: (c.raffle || {}).pool === 'registered' ? 'registered' : 'checkedIn',
        oncePerPerson: bool((c.raffle || {}).oncePerPerson, true),
        pin: /^\d{4,12}$/.test(String((c.raffle || {}).pin || '')) ? String(c.raffle.pin) : '',
        entries: (c.raffle || {}).entries === 'staff' ? 'staff' : 'one',
        mustBePresent: bool((c.raffle || {}).mustBePresent, true),
        rules: raffleRules((c.raffle || {}).rules),
      },
      invite: inviteConfig(c.invite),
      guestList: {
        enabled: bool((c.guestList || {}).enabled, false),
        ticketRule: TICKET_RULES[(c.guestList || {}).ticketRule] ? c.guestList.ticketRule : 'none', // years-of-service tickets are opt-in (Raffle tab)
        minTenure: MIN_TENURES.some(([v]) => v === Number((c.guestList || {}).minTenure)) ? Number(c.guestList.minTenure) : 0,
      },
    };
    // fields: keep built-ins exactly once, keys unique, at most 40 fields
    const seen = new Set();
    for (const [i, f] of (Array.isArray(fm.fields) ? fm.fields : []).entries()) {
      if (!f || typeof f !== 'object') continue;
      const s = sanitizeField(f, i);
      if (BUILTIN.includes(s.key)) {
        if (seen.has(s.key)) continue;
      } else {
        let k = s.key, n = 2;
        while (seen.has(k)) k = `${s.key}_${n++}`;
        s.key = k;
      }
      seen.add(s.key);
      out.form.fields.push(s);
      if (out.form.fields.length >= 40) break;
    }
    for (const f of defaultFields()) {
      if (!seen.has(f.key)) out.form.fields.push({ ...f, enabled: LOCKED.includes(f.key) || f.key === 'email' });
    }
    const keys = new Set(out.form.fields.map((f) => f.key));
    out.email.summaryFields = (Array.isArray(em.summaryFields) ? em.summaryFields : []).filter((k) => keys.has(k)).slice(0, 10);
    out.badge.line2 = keys.has(bg.line2) ? bg.line2 : '';
    out.badge.line3 = keys.has(bg.line3) ? bg.line3 : '';
    if (!out.checkin.enabled) { out.checkin.qr = false; out.checkin.nameTags = false; out.checkin.staffEdit = false; }
    if (!out.checkin.enabled) out.raffle.pool = 'registered'; // nobody is checked in without check-in
    // kept in step with the image spots for anything that still reads the old tick boxes
    out.branding.logoInEmail = out.branding.imageSpots.email[0] !== 'hide';
    out.branding.logoOnTag = out.branding.imageSpots.tag[0] !== 'hide';
    if (!out.branding.logo) out.branding.logoDims = null;
    if (!out.branding.logo2) out.branding.logo2Dims = null;
    if (out.checkin.qr) out.email.send = true; // the QR pass is delivered by email
    const ef = out.form.fields.find((f) => f.key === 'email');
    const rule = emailRules(out);
    if (rule.enabledLocked) ef.enabled = true;
    if (rule.requiredLocked) ef.required = true;
    if (!ef.enabled) ef.required = false;
    return out;
  }

  // What the administrator may change on the Email field:
  // with a QR pass it is required; when a confirmation email is sent it stays on the form (optional allowed);
  // with no email at all it can be optional or hidden.
  function emailRules(c) {
    const qr = Boolean(c.checkin && c.checkin.qr);
    const send = qr || !c.email || c.email.send !== false;
    return { requiredLocked: qr, enabledLocked: send };
  }

  // ------------------------------------------------------------ registration values
  const EMAIL_RE = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,24}$/;
  // Common slips in popular addresses.
  const DOMAIN_TYPOS = {
    'gmial.com': 'gmail.com', 'gmal.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gamil.com': 'gmail.com', 'gnail.com': 'gmail.com',
    'gmail.co': 'gmail.com', 'gmail.con': 'gmail.com', 'gmail.cm': 'gmail.com', 'gmail.om': 'gmail.com', 'gmail.comm': 'gmail.com',
    'yahoo.con': 'yahoo.com', 'yaho.com': 'yahoo.com', 'yahooo.com': 'yahoo.com', 'yhoo.com': 'yahoo.com',
    'hotmail.con': 'hotmail.com', 'hotmial.com': 'hotmail.com', 'hotmal.com': 'hotmail.com',
    'outlook.con': 'outlook.com', 'outlok.com': 'outlook.com', 'icloud.con': 'icloud.com', 'ymail.con': 'ymail.com',
  };
  // '' when the address is fine, otherwise a message saying what to fix.
  function emailProblem(v) {
    if (v.includes(',')) return 'Use a period (.) instead of a comma in the email address.';
    if (/\s/.test(v)) return 'Remove the spaces from the email address.';
    const at = (v.match(/@/g) || []).length;
    if (at === 0) return 'The email address is missing the @, like name@company.com.';
    if (at > 1) return 'Enter only one email address.';
    if (v.includes('..')) return 'The email address has two periods in a row.';
    const domain = v.split('@')[1];
    if (!domain.includes('.')) return 'The part after the @ is incomplete, like company.com.';
    if (DOMAIN_TYPOS[domain]) return `Check the email address. Did you mean ${v.split('@')[0]}@${DOMAIN_TYPOS[domain]}?`;
    if (/\.(con|cmo|ocm|comm)$/.test(domain)) return 'Check the ending of the email address. Did you mean .com?';
    if (v.length > 254 || !EMAIL_RE.test(v)) return 'Enter a valid email address, like name@company.com.';
    return '';
  }
  const LIMITS = { text: 150, textarea: 500, phone: 20, number: 20, date: 10 };

  // Cleans one submitted value. Returns { value, error }.
  function checkField(f, raw) {
    let v = raw;
    if (f.type === 'address_ph') {
      const o = raw && typeof raw === 'object' ? raw : {};
      const parts = {};
      for (const [k] of ADDRESS_PARTS) parts[k] = typeof o[k] === 'string' ? o[k].replace(/\s+/g, ' ').trim().slice(0, k === 'street' ? 200 : 120) : '';
      if (capOn(f) && parts.street) parts.street = titleCase(parts.street, 'words');
      const any = ADDRESS_PARTS.some(([k]) => parts[k]);
      if (!any) return f.required ? { value: '', error: 'Enter the address.' } : { value: '' };
      if (f.required && parts.street.length < 2) return { value: '', error: 'Enter the unit, floor, building and street.' };
      for (const [k, msg] of [['region', 'Choose a region.'], ['province', 'Choose a province.'], ['city', 'Choose a city or municipality.'], ['barangay', 'Choose a barangay.']]) {
        if (!parts[k]) return { value: '', error: msg };
      }
      if (!/^\d{4}$/.test(parts.zip)) return { value: '', error: 'Enter or choose the 4-digit postal code.' };
      return { value: composeAddress(parts), parts };
    }
    if (f.type === 'yesno') {
      v = typeof raw === 'string' ? raw.trim() : '';
      if (v !== 'Yes' && v !== 'No') return f.required ? { value: '', error: 'Choose Yes or No.' } : { value: '' };
      return { value: v };
    }
    if (f.type === 'checkbox') {
      v = raw === true || raw === 'true' || raw === 'on' || raw === 'Yes';
      if (f.required && !v) return { value: '', error: 'Tick this box to continue.' };
      return { value: v ? 'Yes' : 'No' };
    }
    v = typeof raw === 'string' || typeof raw === 'number' ? String(raw) : '';
    v = f.type === 'textarea' ? v.replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim() : v.replace(/\s+/g, ' ').trim();
    if (!v) return f.required ? { value: '', error: 'This field is required.' } : { value: '' };
    switch (f.type) {
      case 'email':
        v = v.toLowerCase();
        { const problem = emailProblem(v); if (problem) return { value: v, error: problem }; }
        return { value: v };
      case 'phone_ph': {
        const d = v.replace(/[\s()-]/g, '').replace(/^\+?63(?=\d{9,10}$)/, '').replace(/^0+/, '');
        if (!/^\d+$/.test(d)) return { value: v, error: 'Enter numbers only.' };
        if (d.length < 8 || d.length > 10) return { value: v, error: 'Enter 8 to 10 digits after +63.' };
        if (d.length === 10 && d[0] !== '9') return { value: v, error: 'Mobile numbers start with 9, like 917 123 4567.' };
        return { value: `+63 ${d}` };
      }
      case 'phone':
        if (/[^\d\s()+-]/.test(v)) return { value: v, error: 'Use numbers only (you may start with +).' };
        if (!/^\+?[\d\s()-]{6,20}$/.test(v) || v.replace(/\D/g, '').length < 7) return { value: v, error: 'Enter a valid phone number, including the area or country code.' };
        return { value: v };
      case 'number':
        if (!/^-?\d+(\.\d+)?$/.test(v)) return { value: v, error: 'Enter a number.' };
        return { value: v };
      case 'date':
        if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return { value: v, error: 'Enter a date.' };
        return { value: v };
      case 'select': case 'radio':
        if (!(f.options || []).includes(v)) return { value: v, error: 'Choose one of the options.' };
        return { value: v };
      default: {
        const max = LIMITS[f.type] || 150;
        if (v.length > max) return { value: v, error: `Keep this under ${max} characters.` };
        if (f.type === 'text' && capOn(f)) v = titleCase(v, capMode(f));
        if (f.key === 'company_address' && v.length < 5) return { value: v, error: 'Enter at least 5 characters.' };
        return { value: v };
      }
    }
  }

  function checkSubmission(config, body) {
    const values = {}, errors = {};
    for (const f of config.form.fields) {
      if (!f.enabled) continue;
      const r = checkField(f, body ? body[f.key] : undefined);
      values[f.key] = r.value;
      if (r.parts) values[`${f.key}__parts`] = r.parts;
      if (r.error) errors[f.key] = r.error;
    }
    if (config.form.consent.enabled && (!body || body.consent !== true)) errors.consent = 'Tick this box to register.';
    return { values, errors };
  }

  // ------------------------------------------------------------ text helpers
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Paragraphs separated by blank lines, "- " bullet lists, **bold**. Everything else is plain text.
  function richText(src, style = {}) {
    const p = style.p ? ` style="${style.p}"` : '', ul = style.ul ? ` style="${style.ul}"` : '', li = style.li ? ` style="${style.li}"` : '';
    const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    return String(src || '').split(/\n\s*\n/).map((block) => {
      const lines = block.split('\n').filter((l) => l.trim());
      if (!lines.length) return '';
      if (lines.every((l) => /^\s*[-•]\s+/.test(l))) return `<ul${ul}>${lines.map((l) => `<li${li}>${inline(l.replace(/^\s*[-•]\s+/, ''))}</li>`).join('')}</ul>`;
      return `<p${p}>${lines.map(inline).join('<br>')}</p>`;
    }).join('');
  }

  function fill(template, vars) {
    return String(template || '').replace(/\{([a-z0-9_]+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k] ?? '') : m));
  }

  // ------------------------------------------------------------ colours
  function luminance(hex) {
    const n = parseInt(hex.slice(1), 16);
    const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  const contrast = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const textOn = (hex) => (contrast(hex, '#FFFFFF') >= contrast(hex, '#141414') ? '#FFFFFF' : '#141414');

  function fontStack(name) {
    if (name === 'Arial') return 'Arial, "Helvetica Neue", Helvetica, sans-serif';
    const serif = ['Merriweather', 'Lora', 'Playfair Display'].includes(name);
    return `"${name}", ${serif ? 'Georgia, "Times New Roman", serif' : '"Helvetica Neue", Arial, sans-serif'}`;
  }
  function googleFontsUrl(names) {
    const fams = [...new Set(names)].filter((n) => n && n !== 'Arial');
    if (!fams.length) return '';
    return `https://fonts.googleapis.com/css2?${fams.map((n) => `family=${n.replace(/ /g, '+')}:wght@400;700`).join('&')}&display=swap`;
  }

  return {
    MONTHS, WEEKDAYS, TIMES, timeLabel, formatSchedule, sanitizeSchedule, scheduleProblem, isDate, LOGO_SIZES, LOGO_ALIGNS, LOGO_PLACES, IMAGE_SPOTS, IMAGE_PLACES, IMAGE_POSITIONS, balancedSize, placedImages, imageLayout, tagImageParts, emailRules, emailProblem,
    FONTS, TEXT_SIZES, TIMEZONES, FIELD_TYPES, BUILTIN, LOCKED, PLACEHOLDERS, DPA_TEXT, ADDRESS_PARTS, composeAddress, shortAddress, EMAIL_TEXT, emailMode, effectiveEmail,
    defaultFields, defaultConfig, sanitizeConfig, checkField, checkSubmission, TICKET_RULES, MIN_TENURES, ticketsFor, splitListName, raffleRules, inviteConfig, INVITE_TEXT, FEATURES, PLAN_LIMITS, PLANS, PLAN_ORDER, VAT_RATE, withVat, effectivePlan, UNLIMITED, titleCase, capMode, capOn,
    esc, richText, fill, luminance, contrast, textOn, fontStack, googleFontsUrl,
  };
});
