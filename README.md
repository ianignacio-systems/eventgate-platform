# EventGate System

**Version 2.0** · Commercial edition · Jupiter Systems, Inc.

What's new in 2.0:
- A new light look across every page that also works in smaller windows, on tablets and on phones (the side menu becomes a slide-out menu), with the Jupiter logo and "EVENTGATE SYSTEM", a side menu, and headers that stay in view while scrolling. Every button, drop-down and field is 44px tall (52px on the check-in tablet).
- The **platform admin page** at `/platform`, for Jupiter staff only. It covers subscribers, plans and prices, event passes, free trials, statements of account with 12% VAT, recording GCash, Maya and bank payments, suspending and restoring access, an activity log, and Jupiter staff accounts.
- **Invitations:** email invitations with personal links, scheduling, reminders, one-click decline, calendar links, tracking, and an invited-guests-only option.
- **Raffle entries** from combinable options (early registration, form answers, years of service, staff changes, leave-out rules, a maximum).
- **Self sign-up** at `/signup`: a 14-day free trial with every feature and 30 test guests.
- From the JSI edition (1.1): the raffle audience screen with the shared prize wheel, the Waived status, resending unsent emails, and the email connection check.

What's new in 1.1: up to 2 images per event, optimized automatically on upload; each image placed and sized on its own on the registration page, in the email and on the name tag; "the" before the event name in the email's closing line; clients with their own client administrators, who create and manage their own events and accounts; a raffle with a projector draw screen. Names, job titles, company names and the street address are capitalized automatically on the registration form ("juan dela cruz" becomes "Juan Dela Cruz"); each text field has a setting to turn this on or off. Check-in staff can correct a registrant's details at the desk (Edit details, then reprint the name tag; a changed email can receive the pass again); this can be turned off in the Check-in settings.

One system for many events. Each event gets its own registration page at `yourdomain.com/<event-address>`, with its own branding, form fields, confirmation email, name tag, check-in PIN, records, backups and client logins. Registrants receive a QR pass by email, and staff scan it at the door to check them in and print a name tag.

## Pages

| Address | What it is |
|---|---|
| `/admin` | Admin page. The administrator signs in with username `admin` (or `ADMIN_USERNAME`) and `ADMIN_KEY` as the password. |
| `/<event>` | An event's registration page, e.g. `/cdc-bic`. |
| `/<event>/checkin` | That event's check-in station (needs the event's staff PIN). Works with a USB/Bluetooth barcode scanner or a phone camera, and prints name tags. |
| `/platform` | Platform admin page for Jupiter staff: subscribers, plans, statements, payments and access. |
| `/signup` | Self sign-up for a 14-day free trial. |
| `/<event>/raffle` and `/<event>/screen` | The raffle draw screen for the host, and the audience screen for the projector (raffle PIN). |
| `/` | Opens the event you choose on the admin page (“… opens”), or a general page if none is chosen. |

## Admin page

**Events**: create events (from standard settings or copied from another event), see each event's numbers, and choose which event opens at the main address. New events start as **Draft** (hidden) until you open registration.

**Settings** for each event, with a live preview of the page, the email and the name tag:
- **Details**: name, web address, status (Draft, Open, Closed, Archived), date (one day or several, picked from a calendar) and start and end time, venue, organizer, introduction, time zone, optional capacity, staff check-in PIN.
- **Branding**: logo upload (PNG/JPG up to 2 MB), main, accent and background colours, heading and body fonts, text size.
- **Registration form**: show/hide, rename, reorder and require fields; add your own (short or long text, dropdown, options, tick box, number, date, phone, Philippine address). Consent statement, button text and messages.
  - **Philippine address** fields ask for the unit, floor, building and street, then Region → Province → City/Municipality → Barangay, each list limited to the one above (choosing NCR fills in Metro Manila). The postal code fills in when the city has one code, or offers that city's codes to choose from. Locations come from the PSA's PSGC (2025-2Q) and ZIP codes from the PHLPost directory (about 95% of cities and municipalities; for the rest the registrant types the code). Exports and the dashboard list the address in this order: street, barangay, city/municipality, province, region, postal code. To refresh the data, run `tools/build-ph-address-data.py`.
- **Email**: sender name, reply-to address, subject, message with registrant details like `{first_name}`, the details listed under the QR code, footer note, and a test send.
- **Name tag**: the two lines under the attendee's name, event name and logo.

**Images**: each event can have up to 2 images (for example the event logo and a partner's logo). Uploads are trimmed of blank margins, resized and compressed automatically. For the registration page, the email and the name tag separately, each image has its own spot (above the event name on the left, centre or right; left or right of the name; at the bottom on the left, centre or right; or not shown) and its own size. Images that share a row are sized to look balanced.

**Raffle**: on an event's **Raffle** tab, turn the raffle on. Then choose:
- **Who can win:** checked-in attendees (recommended) or everyone registered.
- **Prizes per person:** whether each person can win only one prize.
- **Absent winners:** whether winners must be present (an absent winner is redrawn) or can claim later.

**Entries:** more entries mean better odds. Everyone starts with a number of entries (1 by default; 0 when people only get what the options give them). Every option below is off by default, and any of them can be combined:
- **Extra entries for registering early:** + N for registering on or before a date.
- **Entries from a form answer:** a number question adds that many entries (for example tickets bought). A choice question adds + N for a chosen answer (for example VIP or member).
- **Entries from years of service (guest list):** for company events. Each guest's tickets come from the uploaded list (rounding rule, minimum tenure) instead of the starting entries. Guests under the minimum aren't in the draw.
- **Staff can change a person's entries:** for booth visits, games or exceptions. A number set by staff replaces what the options give; 0 leaves the person out.
- **Leave out certain people:** for example organizers or a sponsor's staff, by any answer (company is, or contains, a value).
- **Maximum entries per person.**

List the prizes in draw order with how many of each. The **draw screen** at `yourdomain.com/<event-address>/raffle` is run by the emcee with the raffle PIN (or signed in as an administrator); the **audience screen** at `/<event-address>/screen` shows only the wheel and the winner on the projector. Winners are chosen by the server with a secure random number before the wheel spins. A winner who isn't in the room is marked **no-show**, or **waived** if they give the prize up, and a new winner is drawn. Every draw is recorded with its time and who ran it; prizes can be marked claimed, and the Excel report gets a **Raffle winners** tab.

**Invitations** (Invitations tab): send each guest a branded email invitation with a personal link.
- **Who's invited:** upload an Excel or CSV list (an Email column; Name or First and Last name, Company and Group are used if present), paste a list, add people one by one, or invite the attendees of a past event. People who unsubscribed are skipped.
- **Personal links:** each person's link (`/i/<code>`) opens the registration page with their name and email filled in. Registering links them to their invitation, by link or by the same email. **Copy link** sends one by Viber, Messenger, WhatsApp or text.
- **Sending:** send now or schedule for a date and time, to everyone or one group. Emails go out in the background, about four a second. **Reminders** go only to people who were invited and haven't registered, declined or unsubscribed. **Try again** resends failed emails.
- **In every invitation:** the event's colours and logo, date and venue, a Register button, "Add to Google Calendar" and "Add to Outlook or Apple Calendar" (`/<event>/calendar.ics`, when the date and time come from the date picker), "Can't make it?" (one-click decline, no more reminders), and Unsubscribe (including the one-click unsubscribe that Gmail and Outlook show).
- **Tracking:** sent, opened (approximate: some email apps hide opens), clicked, registered, can't make it, unsubscribed, failed. Updates live, and the whole list downloads to Excel.
- **Only invited people can register:** an option for private and VIP events. People register with their personal link or the email the invitation went to.
- **Plan limits:** invitations per event (Free trial 30, Basic 300, Standard 1,000, Premium 3,000, Pro 2,000, Business 10,000).
- **Email provider:** invitations count toward the email provider's monthly quota. Resend's free plan allows only 100 emails a day, so use a paid plan for real invitation lists.

**QR code for invitations**: each event's page has a "QR code for invitations" link that opens the registration page's QR code, with the link to copy and downloads as PNG, SVG (for print) or a ready-made image with the event name and date.

**Dashboard** for each event: live check-ins and attendance, registrations per day, arrivals every 15 minutes, top companies, latest activity, an attendee list (select a person to see all their answers), Excel download, and an Analysis section for your own charts, including charts of custom fields.

## Plans and billing (platform admin page)

Prices are in pesos, before 12% VAT, and are defined in one place: `PLANS` in `lib/shared.js`.

| Plan | Price | Active events | Guests per event | Staff accounts | Name tags, raffle, charts | Guest list | No "Powered by" |
|---|---|---|---|---|---|---|---|
| Free trial (14 days) | Free | 1 | 30 | 2 | ✓ | ✓ | |
| Basic event pass | ₱4,900 per event | 1 | 150 | 2 | | | |
| Standard event pass | ₱12,900 per event | 1 | 500 | 3 | ✓ | | |
| Premium event pass | ₱24,900 per event (+₱15 per extra guest) | 1 | 1,500 | 5 | ✓ | ✓ | |
| Pro | ₱4,990 / month or ₱49,900 / year | 5 | 1,000 | 5 | ✓ | | |
| Business | ₱12,990 / month or ₱129,900 / year | Unlimited | 5,000 | 20 | ✓ | ✓ | ✓ |

Every plan includes QR check-in and the Excel report. Services such as on-site staff, equipment kits, setup and name tag labels go on a statement as extra lines.

**How payment status works**
- **Trial:** ends on its date. After that the client can sign in and look, but can't change anything, and their registration page closes.
- **Event pass:** active until its paid-until date. The date is set when the statement is paid; use the event date plus about 30 days.
- **Monthly or yearly:** 7 days of grace after the paid-until date, then **paused** until paid.
- **Paused, ended or suspended:** client admins can't make changes and registration pages close. **Check-in, name tags and the raffle never stop**, so an event that is happening keeps working.
- **Suspended:** the client's accounts can't sign in.

**Statements:** numbered SOA-2026-0001 and up, with the subtotal, 12% VAT and the total. Open one to print it or save it as a PDF. Fill in the company address, TIN, billing email and payment instructions under **Staff and billing details** first. **Bill all due this week** creates statements for every subscription that renews within 7 days.

**Jupiter staff accounts:** the main administrator (`admin` / `ADMIN_KEY`) adds staff accounts under **Staff and billing details**. Staff accounts open `/platform` only, not clients' events.

## Running it

Requires Node.js 22.

```bash
npm install
cp .env.example .env
npm run secret          # copy the output into PASS_SECRET in .env, and set ADMIN_KEY
npm start
```

Open http://localhost:3000/admin. Until SMTP is set, emails are saved to the `outbox/` folder as `.eml` files.

## Deploying (Render or any Node host)

1. Set the variables from `.env.example` in the host's environment settings, and set `TRUST_PROXY=1`.
2. Attach a **persistent disk** and set `DB_PATH` on it (e.g. `/var/data/registrations.db`). The database, uploaded logos (`uploads/`) and backups (`backups/`) are all stored there.
3. Serve over **HTTPS** (Render does this automatically). Phone cameras on the check-in page need it.

Never change `PASS_SECRET` after passes have been sent, or existing passes stop scanning.

## Upgrading from the single-event version

Upload the new files over the old ones. On first start the server saves a copy of the database (`backups/pre-upgrade-*.db`), creates the first event from the old `EVENT_*` settings with the old form, staff PIN and charts, moves every registration, check-in and client user into it, and makes it the event at the main address, so old links and QR codes keep working. Set `FIRST_EVENT_SLUG` beforehand to choose its web address. Backups made by the old version can still be restored into that event.

## Data privacy

The platform collects personal information, so in the Philippines it falls under the Data Privacy Act of 2012 (RA 10173). Each event's form asks for consent with a statement you can edit. Give each client their own user account limited to their events, turn accounts off after the event, and delete records and old backups when they are no longer needed.

## To do next

- Raffle wheel: fill the slots by raffle tickets, and change names while it spins (feedback from the JSI Year-End Party).
- Email reminders before trial and subscription end dates; online payment (PayMongo or Xendit) instead of recording payments by hand.
- Offline check-in, and a move to PostgreSQL with off-site backups (Maison standard).
- Terms of Service and Privacy Policy pages; lawyer review.
