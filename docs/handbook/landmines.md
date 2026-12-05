# Landmines

[← Handbook](../HANDBOOK.md)

Non-obvious invariants that a competent developer will violate on day one. Several of these have already
caused real incidents in this codebase. Read the whole page once; come back to the relevant section
before you touch that area.

---

## Money

### Never let a price cross the wire

**Trap:** "Just pass the total we already displayed."

Today **no price ever leaves the browser**. `api_book` takes `occurrenceId`, `party`, pickup facts — and
nothing else. `create_booking` computes `total_minor` from database tables.

Add an `amount` field to that payload and a crafted request books a €500 tour for €1.

If the UI needs a number, mirror the maths in `src/lib/services/pricing.ts` for **display only** — and
leave `reconcileOrWarn` in `Checkout.tsx`, which re-checks the server's figure before charging and blocks
on a mismatch.

### Never confirm a booking outside `append_payment_event`

**Trap:** a success redirect, a client callback, or `UPDATE bookings SET status='confirmed'` to fix one
stuck booking by hand.

`append_payment_event` is what dedups provider events, **refuses underpayments** (paid < amount stays
pending), re-checks capacity, and routes an oversell to `refund_pending`. Bypass it and you've bypassed
all four — and you also have to consume the hold yourself, which you will forget.

### Never trust the webhook body

Peach's notification echoes amounts, ids and result codes. It is tempting to read them and confirm.

Anyone can POST to `/api/v1/webhooks/payments`. Only two paths are allowed: an **HMAC-verified** body, or
**re-querying Peach with the checkout id we stored ourselves**. The id in the incoming body is
deliberately never used for the status query.

Related: don't "fix" the webhook to return a non-200 on failure so Peach retries. It is deliberately
ACK-first. Durability comes from the customer's sync poll and the reconcile cron, not from provider
retries.

### Never ledger the provider's raw settlement figure — the card and the ledger speak different currencies

Since 2026-07-30 the card has been charged in **MUR** — and since 2026-10-17 in MUR **or EUR**, per the
owner's switch in `/admin` (`business_settings.charge_currency`, rate in `eur_mur_rate`) — while the
ledger always stays **EUR**. `append_payment_event` sums `payment_events.amount_minor` against
`payments.amount_minor` with zero currency awareness, so crediting Peach's raw MUR figure would mark a
booking paid **~54× over** — and an amount-less or short payload credited at face value is the same bug
in the other direction. `reconcile.ts` therefore measures every settled event against the **pinned
expected settlement** (`payments.charged_amount_minor` / `charged_currency`, written once inside
`create_payment`): an exact match (±MUR 1.00, or ±€0.01 for an EUR charge — never one slack for both,
100 minor units is a whole euro) credits the **full EUR total**; anything else —
short, wrong currency, missing amount/reference, cross-currency with no charge record — **quarantines**
with no ledger write and flags `settlement_review_at`, which also blocks the expiry sweep from
releasing a booking whose money may be real. Don't "simplify" this back to crediting
`event.amountMinor`, and don't compute MUR anywhere but the SQL pin — a per-session conversion at a
moved rate is exactly the charge/expectation drift the pin exists to kill.

### Don't remove the double-charge guard

`api_create_payment` returns an existing checkout if one was created for this booking less than 25
minutes ago, and `createPaymentLink` reuses it. Remove that and a customer who hits Back or reloads gets
a **second live checkout** for the same booking — and can be charged twice.

### …but never reuse a checkout without asking Peach whether it's still payable

The mirror image of the guard above, and it cost a real customer their booking (production
2026-07-24, `BMTE5CAD9FB1A5E3`). Abandon the widget and Peach CLOSES that session —
`/v2/checkout/{id}/status` returns `100.396.101 Cancelled by user`. Nothing cleared
`payments.provider_checkout_id`, so the guard kept handing the corpse back; the widget fired
`onCancelled` the instant it mounted and `EmbeddedCheckout` bounced the customer to their booking page,
whose only affordance was the button that had just handed them the same dead session. **Unpayable
forever, with no error message anywhere.**

`createPaymentLink` now calls `getCheckoutStatus` before reusing, and retires a session Peach reports
as terminal via `api_clear_payment_checkout` (compare-and-clear, so a concurrent request that already
minted a replacement doesn't lose it). Keep that check, and keep it CONSERVATIVE in the money
direction: only `checkoutTerminal` (set for the one verified cancellation code) licenses minting a
replacement. A decline or a timeout usually leaves the session retryable, so treating those as dead
would open a second payable session — the double charge the guard above exists to prevent.

### Don't anchor the checkout-reuse window to `payments.updated_at`

It is a generic row-mtime, and `append_payment_event` bumps it **even when it writes nothing**. The
reconcile sweep re-queries a stuck checkout every 2–5 minutes; on a dead one its ledger append is
deduped away (the status re-query reuses the checkout id as its `provider_event_id`, which the earlier
webhook event already occupies) — but `updated_at` still moves. Observed live climbing 21:00 → 21:06
with the customer doing nothing: the 25-minute stale-session escape hatch could never fire, which is
what turned the trap above from a 25-minute annoyance into a permanent one.

The window reads `payments.checkout_created_at` (stamped only by `api_record_payment_checkout`, when a
session is actually minted). Don't "simplify" it back to `updated_at`.

### "The booking's payment" is no longer one row

Since `20260910000000` a booking can carry a **second** `payments` row: `purpose = 'pickup_addon'`, the
transport supplement for a pickup added after the booking was paid. It is always the NEWER row.

So `select … from payments where booking_id = $1 order by created_at desc limit 1` — which read as
"the payment" for a year — now returns the €30 supplement instead of the €500 booking. That single
idiom broke five functions at once: a refund reversed the wrong money and then latched so the real one
could never be recorded; the VAT invoice quoted the add-on's charge, date and provider reference
against the booking's total, inventing an FX rate; a re-pay picked up the wrong row.

**Before you write anything that reasons about a booking's payment, decide which money you mean** and
scope by `purpose`. And before you write anything that projects booking-level state from a payments
row, use the roll-up across ALL of them — `append_payment_event` already computes it. Deriving a
booking-level fact from one child row is the same mistake as the sticky `payment_state` latch
(20260902000000) and the refunded-branch bug found in review; it will keep coming back.

### Don't reorder the maintenance steps

`/api/v1/internal/maintenance` runs: **payment-reconcile → expire bookings → late-capture sweep →
materialize availability.** That order is load-bearing. Flip the first two, and a customer who paid at
minute 29 of a 30-minute grace window gets auto-cancelled _before_ the sweep sees their payment. You'd be
refunding valid bookings. The late-capture sweep (next entry) goes after expiry, so a booking expired on
this tick is checked on this tick. It only ever records money, so unlike expiry it still runs when the
first step failed. There's a test guarding it.

### Money can arrive after the booking stopped waiting for it

**Production 2026-10-30, `BMT41EDB8E4EA1D4`.** The hold lapsed while the guest still had the payment
widget open, the cron expired the booking, and 90 seconds later Peach captured MUR 7,020 on the
still-open session. **Nothing recorded it.** The guest rebooked, paid again, travelled once, and had to
email us to find out she'd been charged twice. A tour-change difference (`change_addon`, 5 Sep) was
stranded the same way. All three settlement doors were shut:

- **`/payments/sync` looked the booking up by the parsed ref.** A generated merchant id parses to the
  opaque id itself, not null, so every sync 404'd from the day generated ids shipped. Always go through
  `resolveBookingRef(admin, merchantTransactionId, bookingRef)`, which tries `payment_merchant_refs`
  first.
- **The webhook's re-query fallback returned unless the booking was `payment_pending`.** That gate is
  right for a legacy derived id, which is the booking ref and therefore guessable. It is wrong for a
  generated id, which names one payment row and carries 65 random bits. `processPaymentWebhook`
  (`src/lib/payments/webhook.ts`) re-queries a mapped row's current AND retired session whatever the
  booking's status. Don't put the status gate back on that path.
- **No sweep enumerated those rows.** `api_pending_payment_checkouts` sees `booking` rows only while
  the booking is `payment_pending`, and never `change_addon` rows. `reconcileLateCaptures` (in
  `services/maintenance.ts`) covers both, records only a `paid` answer, and leaves the rest to
  `append_payment_event`: a booking that is no longer live goes to `refund_pending`, and the owner and
  guest are told.

Its window reads **`payments.updated_at`, on purpose**, the opposite of the reuse-window entry above.
That window needs an upper bound that no-op writes can't push back. This one needs a lower bound on
"a session here could still capture". Retiring a session nulls `checkout_created_at`, yet the retired
session stays payable at Peach for about 30 minutes. Every mint and every retire stamps `updated_at`.
The sweep writes nothing on a non-paid answer, so it never re-arms itself.

**Still open, by decision:** `api_create_payment` will still mint a session on a booking whose hold
lapsed minutes ago, if the cron hasn't expired it yet. A capture on that session now becomes an
automatic `refund_pending` instead of vanishing, but it is still a refund, not a booking.

**Never credit an old `change_addon` row by hand.** The `payments_apply_booking_change` trigger fires
on that status change and applies the change request (moves the booking, emails the guest) without
checking the request's age. The sweep only looks at rows touched in the last 3 hours, so the change it
applies is one the guest has just paid for. A capture you find weeks later needs a decision first.

### A pickup without coordinates is charged no transport — silently

**Production 2026-11-18, `BMTB1FD2E9A58637`.** The guest typed "Anelia Resort & Spa" into the pickup
box and never picked it from the suggestions. Checkout let them through (step ① only asked for _some_
text), so `api_book` got the pickup with no `pickupLat`/`pickupLng`. Its transport block runs **only**
when coordinates arrive: no coords means `transport_minor = 0`, no error and no log. The live price line
showed €0 too, so the reconciliation gate had nothing to catch. The fee was €30. Three earlier bookings
(26 Sep, 10 Nov ×2) missed €30–€65 the same way.

The guard is in the browser: on Next, `continueFromTransport` resolves typed pickup text to a pin
(`resolvePickupText`: stored place table → OSM Nominatim from the browser → Google Geocoder) for any
coordinate-priced tour (`needsPickupPin`, gated on the fare tables **or** the URL's `pickupcap=1`). If
nothing finds it, the guest stays on step ① and must pick a suggestion, drag the pin, or choose "I don't
know yet". Don't relax that gate back to "has text", and don't gate it on `fares` alone: that fetch is
async and can fail.

The TypeScript booking service repeats the rule at the trusted server boundary. Before calling
`api_book`, `createBooking()` reads the occurrence's pricing mode through `api_hold_route`; for
`per_person` / `per_group` tours, a request with pickup facts must carry the address **and both
coordinates**, or it gets a validation 400. `pickupPending` is the one intentional exception, and it
must carry no address or coordinates — the late-pickup flow charges the supplement before it applies
the address. Vehicle-priced tours and transfers keep their existing non-coordinate fare logic. A stale
checkout tab or a future mobile client cannot undercharge transport through the booking API.

### Duplicating a quote must copy every line field, not just the price

**Production 2026-11-16, `Q288E49C99F65` → `QB4AA8ACEB673`.** A €545 quote (€450 of lines plus €95 of
round-trip transfers) failed at payment. Staff pressed Duplicate and sent the copy 23 seconds later. The
copy came out at €450 and was paid as `BMTAE48E4D8907CC`: €95 short, and with no hotel pickup on its
lines. `duplicateQuote` copied each line's quantity and unit price but not `transportFareMinor`, the
transfer pickup/drop-off, `guests` or `pickupLabel`. It also dropped the quote's `paymentMode` and
`roomOrCabin`. The total is re-derived from the lines, so nothing on screen flagged the loss.

When `QuoteItemInput` or `QuoteInput` gains a field, add it to `duplicateQuote` too. The test
"copies each line's transfer fare…" in `tests/integration/admin-quotes.test.ts` pins the current set.

Fixed the same day: the guest's `/quotes/{ref}` page never itemised a line's transfer
(`PublicQuoteLine` had no fare), so it printed "Total €545" under lines that added up to €450. The quote
email already listed the transfer.

### A guest's JWT is a valid JWT

Guest checkout means anyone can get an `authenticated` token with no email, so **"has a JWT" no longer
means "has an account"**. Anything meant for account holders calls `requireAccount`, not `requireUser`, and
`tests/unit/route-access.test.ts` makes every route choose. On the client, `useAuth().user` is null for a
guest; read `session` or `isGuest` only where a guest should get through. Note `user.role === 'authenticated'`
is true for a guest too, which is why `/api/v1/payments` had to stop offering them save-card.

### A GET on an emailed link must never change anything

Mail scanners fetch every link in an email (Microsoft's 104.47.x hit our `/verify`), and some run JavaScript.
`GET /bookings/{ref}/open` only sets a cookie, and the booking page waits for a tap before it signs in or
adopts. Make either automatic and a scanner creates an anonymous user and takes the booking off the guest's
device.

### Never turn off Supabase "Confirm email"

`claimGuestBookings` hands paid bookings to the account holding the same **confirmed** address. With
confirmation off, signing up with a stranger's email would hand you their booking, name, phone and pickup.

### Never let a guest link reach a real account

`adoptGuestBooking` only moves a booking between anonymous users, and refuses a booking a real account owns.
Keep both halves: otherwise a forwarded email can put a booking in a stranger's account, or take one out of
somebody's.

---

## Email

### Don't collapse `bookings@` into `info@`

Mail is **sent** as `RESEND_FROM` = `bookings@bellemaretours.com` (a send-only identity) and **replies**
are routed to `SITE.email` = `info@bellemaretours.com` (the monitored human inbox) via `reply_to`.

Swap `RESEND_FROM` to `info@` "so replies work" and you mix transactional sending reputation into the
human inbox. Drop `reply_to` and every customer reply falls into a black hole.

### Don't put the owner's real email in the outbox

`notification_outbox.recipient` uses the literal string `'owner'` as a **sentinel**. It's resolved at
send time from `OWNER_NOTIFY_EMAIL` (falling back to `SITE.email`). That's deliberate: the owner's
personal contact details are never stored in the database, and there's exactly one place to rotate them.

---

## SQL

### The worst one: migration-revert drift

Migrations apply in **filename order**, and the last `create or replace function` wins.

A migration written later but _named_ earlier — or one branched from a stale copy of a function body —
**silently reverts** another migration's fix. Its diff looks innocent. The build stays green. **No test
catches it**, because the migrated database itself is now wrong.

This has happened at least twice. Once it removed a guard protecting customer PII.

**Before any `create or replace`:** `grep -ln "function <name>" supabase/migrations/*.sql` → the **last**
file printed is the winning body. Base your change on that, and diff it against the guards in every
earlier definition. Full procedure in [database.md](database.md#-the-worst-one-migration-revert-drift).

Two things make that grep less reliable than it looks, and both bit during the late-pickup work
(2026-08-05): a migration named for one feature often re-declares a function belonging to another (the
quotes module re-applied `api_erase_user` to add quote erasure), and reading "the last definition" out
of the generated `setup.sql` can mislead while your own new migration is already concatenated into it.
**Verify by test, not by reading**: the suite for the OTHER feature is what catches the revert. Basing
`api_erase_user` on the second-to-last body silently re-opened a GDPR hole in two tables, and only
`gdpr-erase.test.ts` — a file untouched by that change — noticed.

### `revoke … from anon, authenticated` does nothing on its own

Postgres implicitly grants `EXECUTE` to **PUBLIC** at create-function time, and `anon`/`authenticated`
are _members of PUBLIC_. So you must name PUBLIC:

```sql
revoke execute on function f(jsonb) from public, anon, authenticated;
```

The first security lockdown shipped this exact bug — the money RPCs stayed callable with the anon key.

Also: `create or replace` **preserves** grants, but `drop` + `create` **resets** them (and re-grants to
PUBLIC). So changing a function's signature silently re-opens it. Re-issue the revoke afterwards.

### A table the browser never writes must revoke Supabase's default write grants from `anon` and `authenticated`

**Trap:** "RLS already guards it" / "there's no policy for that role, so it's closed."

Production's default privileges grant `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE` (and `REFERENCES`,
`TRIGGER`) to both `anon` and `authenticated` on **every new table**, and two migrations granted
`authenticated` writes outright. The only thing between a signed-in user and those privileges is the table's
RLS policy — and the staff policies are `for all using (is_staff())`. Before roles existed that was
fine ("staff" meant "trusted with everything"); now a team member with only `section.bookings` is
`is_staff()` too, so unless the privilege itself is gone they can rewrite a booking line amount or an
installment, queue mail through `notification_outbox`, or `delete from bookings` and cascade away a paid
booking's whole `payments` ledger. Migration §6c (the five `booking_*` line tables) and §6d (`bookings`
DELETE/TRUNCATE, `booking_holds`, `notification_outbox`, `operators`) are the pattern:

```sql
revoke insert, update, delete, truncate on my_table from public, anon, authenticated;
```

Name `public` as well (same reason as functions, above). Only revoke what the browser genuinely never
does — `bookings` keeps INSERT and UPDATE because the admin screens update `status` and `notes`. Every
legitimate writer then has to be a `SECURITY DEFINER` function (it runs as the table owner, so the
revoke doesn't touch it) or the service role. **Add every new such table to the same revoke** — the
platform default hands out its writes the moment it exists.

**A test cannot see this gap on its own.** PGlite has no default table grants, so a privilege query on
the as-built test database says "revoked" whether or not your migration did anything. Copy the drift
tests instead: `describeLocks('6c' | '6d')` in `tests/integration/admin-roles.test.ts` first
`grant all` on the tables to `anon, authenticated` (production's real starting point), prove the
worker's writes go through, apply the section's own SQL, and prove the same writes are now refused —
plus a text pin on the revoke statements that fails if a later migration grants the table back. A new
table is one more row in that file's `LOCKS` list.

**Corollary — a trigger that writes a locked table must stay `SECURITY DEFINER`.**
`enqueue_booking_notification()` (the AFTER UPDATE trigger on `bookings`) inserts into
`notification_outbox`. As a definer it runs as the table owner and the revoke never touches it. Turn it
into `security invoker`, or write a new trigger on a locked table as invoker, and every staff status
change that queues a notification (a cancel on a paid booking, for one) fails with `permission denied
for table notification_outbox` — a bug a test run as the owner or the service role never shows.

### A migration that isn't mirrored into `catch-up.sql` never reaches production

There is no migration runner in prod. `catch-up.sql` is what the owner actually runs. Forget to append
your change and the feature is green in CI and dead in production. (The release pipeline doesn't apply
migrations either — it only checks that the ledger already lists them; see
[Shipping a new migration](database.md#shipping-a-new-migration--the-real-procedure).)

And the reverse: **SQL written only into `catch-up.sql` and not into a migration is completely
untested** — the test suite applies only `supabase/migrations/`. Migration first, always. `catch-up.sql`
is a mirror, never an origin.

### Never hand-maintain a second copy of the schema

`setup.sql` is the fresh-install bundle, and it is **generated** (`npm run seed:gen && npm run setup:sql`)
and guarded by two tests. Do not create a hand-written sibling — a "quick full-schema paste file", a
snapshot, a schema-only variant. It will rot, and it will rot **silently**.

This is not hypothetical. A file called `bootstrap.sql` did exactly that: hand-concatenated in July 2026,
never regenerated, no parity test. By the time it was deleted it had missed five migrations — including
the **entire public-mutation security lockdown** — and was still actively granting `api_book` and
`api_create_hold` to `anon`. Anyone who had provisioned a database from it would have had a site where
the public key could mint free bookings. Its own "⚠️ DO NOT USE" warning in this handbook had gone stale
too, and understated the problem.

If you need a fresh-install artifact, regenerate `setup.sql`.
`tests/integration/setup-sql-executes.test.ts` executes it against an empty Postgres and asserts anon
cannot reach the money RPCs.

### `admin-setup.sql` step 1 deletes your catalogue

`delete from activities where slug <> 'north-tour'`. Read the file before running it.

### Anything bucketed by "day" must use Mauritius time (GMT+4)

Not UTC. This has caused three separate off-by-one-day availability bugs. Copy the pattern from
`20260718120000_availability_mauritius_tz.sql`.

### A closed date is a slot at capacity 0 — not `status = 'closed'`

Availability → **Closed dates** stops a tour selling specific days by setting those days'
`session_occurrences.capacity` to 0 (and inserting a 0-capacity slot for a day not materialised yet).
Guests already booked keep their booking. `status = 'closed'` would not hold: the five-minute cron's
`materialize_availability` flips every future `closed` slot back to `open`. It never rewrites an existing
slot's capacity. `set_daily_capacity_atomic` does: it overwrites every upcoming capacity. So always change
capacity through `setDailyCapacity()` / `clearOptionCapacity()` (`src/lib/admin/availability-write.ts`),
which put the closed days back afterwards. A hand-run capacity `UPDATE` reopens them. Stop availability
deletes empty slots, so it clears closed dates. The rules live in TypeScript (`src/lib/admin/closed-dates.ts`),
with no SQL function.

### A day-slot's clock time is a placeholder — never print it as a pickup or departure time

`materialize_availability` puts every day-slot at 12:00 Mauritius, and slots made before
`20260718120000` sit at noon UTC (16:00 Mauritius); about 750 of those were still in the future in
October 2026. The guest picks a date, not a time. So `session_occurrences.starts_at` tells you the date
only. A transfer's real pickup time is what the guest typed (`arrival_time`, `return_date` +
`return_time`), and a departure-only transfer's date is `return_date`, not the slot's date. Invoices
printed "12:00 MUT" for a 16:00 landing (BMTA0D8CBF245973) until the Date line went through
`formatServiceWhen()` (`src/lib/invoice/mauritius-time.ts`). Use it, or `transferLegs()`, wherever a
booking's time is shown. The back-office has its own twin, `serviceWhen()` (`src/lib/admin/format.ts`),
behind the dashboard, the bookings table and the calendar's transfer cards. Reuse one of the two; don't
write a third.

A **tour** has the same problem. Its departure is the start time staff type on the activity
(Logistics → "Start time / departure", `extra.startWindow`) or on one option
(`activity_options.start_window`, which wins). Both are free text ("09:00", "07 00", "09:00 - 17:00"),
so read them only through `tourDepartureTime()` / `departureClock()` (`src/lib/catalogue/departure-time.ts`).
A tour with no start time shows its date alone ("Time TBC" on the dashboard), never the slot's clock. The
dashboard, the calendar, the quote builder and the admin AI assistant printed 12:00/16:00 for every tour
until October 2026, and so did the guest's confirmation email and invoice. `api_booking_receipt` returns the start time as
`startWindow` (`20261027120000_receipt_departure_time.sql`). The slots were deliberately **not**
re-timed: `utcDayKey()` on the booking calendar and the per-day de-dupe both assume a mid-day slot, and
a later edit to a tour's start time would not move slots that already exist.

ONE departure can leave at its own time: `session_occurrences.departure_time` (a Mauritius wall-clock
`time`, NULL = the tour's), set from the calendar through `api_admin_set_departure_time`
(`20261027130000_departure_time_override.sql`). It wins over the option and the activity everywhere —
read it with `occurrenceDepartureTime()`, never `tourDepartureTime()`, on any surface that has an
occurrence, and select `departure_time` alongside `starts_at`. It is still NOT folded into `starts_at`,
for the reasons above.

The day-slot is also the **only** date the booking has for its first leg, so checkout must never edit
it. The transfer widget picks the direction (arrival / departure / return) and reserves that leg's
day; checkout shows the day read-only with a "Change" link back to the widget, and only offers the
directions that keep it (`src/lib/transfers/direction.ts`). Before that, a guest could switch to
Departure at checkout and type another day: BMT61C672F6CC1B6 and BMT128D90D2935B0 held 2026-10-09
while the guest left on 2026-10-15.

`api_book` backstops it server-side (`20261025120000_transfer_first_leg_date_guard.sql`): for an airport
transfer, a departure's `returnDate` is required and must equal the slot's Mauritius day, and a return's
must not precede it — otherwise `transfer_date_mismatch` (a 400 telling the guest to pick the date
again). Moving the booking keeps them together too (`20261025130000_reschedule_transfer_return_date.sql`):
`api_reschedule_booking` **sets** a departure's `return_date` to the new slot's day (never shifts it by
the delta — that is also how staff repair an old mismatched booking: move the slot to the real day),
keeps a return's second leg, and refuses `transfer_return_before_arrival` when the move would put the
arrival after it. Change-of-tour (`apply_booking_change`) has no such rule — it is safe only because
`change_request_quote` refuses every vehicle-mode source, and every airport transfer is vehicle-mode.
Relax that refusal and you must teach `apply_booking_change` the same `return_date` rule first
(`reschedule-transfer-date.test.ts` goes red to remind you).

### A `SECURITY DEFINER` function that writes `profiles.role` / `team_role_id` must check `is_admin()` itself

**Trap:** "The profile guard will stop a non-Owner anyway."

`enforce_profile_role` §1 (only the Owner changes `role` / `team_role_id`) restricts `anon` and
`authenticated` — `current_user in ('anon','authenticated')`. A definer function runs as the table
owner, so it skips that clause and goes straight on to the checks that bind everyone (the pairing rule,
the last-Owner rule, `id` immutable). Nothing in the trigger asks who the **caller** was. Today only
`api_team_assign` / `api_team_remove` (both open with an `is_admin()` check that raises `forbidden`) and
`api_update_profile` (name, phone, date of birth — never the role) write profiles from definer code. A
new one that forgets the check is a privilege-escalation endpoint with a friendly name.

### `profiles.id` is immutable — a re-keyed profile is a privilege transfer

`profile_id_immutable` (first line of `enforce_profile_role`) refuses `update profiles set id = …` from
anyone. Staff can update any non-Owner profile, and the role / team-role pin guards a row's **content**,
not its identity: re-keying a staff member's row onto a spare account would carry their team role to it,
and a two-row swap would trade two members' roles. Nothing legitimate ever rewrites a profile id.

### Staff cannot erase a team member or an Owner — only a customer, or themselves

`api_erase_user` is `SECURITY DEFINER` and open to any `is_staff()` caller, because GDPR erasure of
**customers** is a staff job. Being definer, it deletes as the table owner and bypasses
`profiles_owner_delete`. `enforce_last_owner_delete` therefore re-checks `auth.uid()` (still the
caller's JWT inside a definer function) and raises `forbidden` when a non-Owner deletes someone else's
non-customer profile. Erasing a team member or an Owner needs an Owner. `auth.uid()` is null for
`service_role`, the SQL editor and migrations, which stay unrestricted.

### The last Owner cannot be deleted — not even by deleting their sign-in

A profile delete, `api_erase_user` and deleting the `auth.users` row (which cascades to `profiles`) all
fire the same trigger and raise `last_owner`. In the Supabase dashboard that surfaces as **"Database
error deleting user"** — it is the guard working. Make another Owner first (Admin → Roles → Team).
Owner demotions and deletions share one advisory lock, so two Owners cannot demote each other in the
same instant and leave none.

### A new price column must join an `enforce_money_columns` trigger

**Trap:** adding a column that changes what a booking costs to `activities`, `activity_options`,
`rental_vehicles` or any other table a worker without `money.prices` can edit.

RLS cannot split columns, so on those tables the permission is a `before insert or update` trigger
(`enforce_money_columns('money.prices', '<col>', …)`) that refuses a client who **changes** a guarded
column. A column not on the list is silently editable. The guard's INSERT rule is crude — any non-null
value other than `'0'` is a "change" — so a column with a text/boolean default, or a `numeric(18,6)`
that prints as `'0.000000'`, would break creating a tour: guard it with an update-only trigger
instead (`pricing_mode`, `is_airport_transfer`, `is_hotel_transfer` and `activity_options.activity_id`
already are, and so is `business_settings_money_guard` — `charge_currency` defaults to `'MUR'`, and
the table is one seeded row with no client INSERT). A whole new price **table** instead needs the staff policy
`is_staff() and (select has_permission('money.prices'))`. Add the case to
`tests/integration/admin-roles.test.ts` in the same change.

---

## Generated files

### Don't hand-edit them

`supabase/setup.sql`, `supabase/seed.sql`, `openapi.json` are generated. Your edit is discarded on the
next generator run, and a parity test fails CI in the meantime.

| To change…      | Edit…                  | Then run                                |
| --------------- | ---------------------- | --------------------------------------- |
| the seed        | `seed/catalogue.json`  | `npm run seed:gen && npm run setup:sql` |
| the API spec    | `src/lib/validation/*` | `npm run openapi:write`                 |
| the review pool | `data/…-reviews.json`  | `node scripts/gen-review-pool.mjs`      |

### But most `*.gen.ts` files have **no generator**

`src/lib/content/_blog.gen.ts`, `_transfers.gen.ts`, `_areas.gen.ts`, `_additional-attractions.gen.ts`
and `_attraction-images.gen.ts` all say _"AUTO-GENERATED — do not edit by hand"_. **Nothing in the repo
regenerates them.** They are hand-maintained source. Edit them in place; ignore the banner. Delete them
expecting to re-run a generator and the content is gone for good.

(Only `_review-pool.gen.ts` and `_review-stats.gen.ts` genuinely have one.)

### `src/lib/supabase/types.ts` is hand-authored

Despite the `gen:types` script existing. **Do not run it** — there's no local Supabase stack, so it
writes garbage over a file the whole app typechecks against. Hand-edit it when a table or enum changes.

Note it only bites for table access (`sb.from('posts')`). The RPC path casts through `unknown`, so a
missing `Functions` entry fails nothing — silent divergence.

### Don't import `_review-pool.gen.ts` from a client component

It's ~200 KB of review text and would ship to the browser. Client code imports the tiny
`_review-stats.gen.ts` aggregate instead.

---

## Next.js / Cloudflare

### Every API route needs `export const runtime = 'edge'`

`next build` passes without it. `pages:build` — the actual Cloudflare artifact — fails. A unit test
catches this; don't delete it.

### `pages:build` cannot run on Windows

`spawn npx ENOENT`. **A green `next build` does not prove the deployable bundle builds.** CI is the only
trustworthy gate. Don't spend an afternoon assuming your code broke it.

### Keep `instrumentation.ts`'s imports tiny — it is inlined into every edge function

next-on-pages aborts with `A duplicated identifier has been detected in the same function file` when a
module reachable from `instrumentation.ts` gets webpack-chunked (hit 2026-07-30 via `error-log.ts` →
supabase-js). Everything it reaches must stay a near-leaf: `src/lib/error-log.ts` and
`src/lib/error-triage.ts` (zero imports each),
`src/lib/log.ts` (only `@logtape/logtape` + zero-import leaves) and `src/lib/log-otlp.ts` (zero imports;
a test enforces it). That is why the Grafana exporter is hand-written OTLP/JSON instead of the
OpenTelemetry SDK — don't "upgrade" it to `@opentelemetry/*` or `@logtape/otel`. Never log through
`log` from `error-log.ts`, and never log guest personal data: log lines leave for Grafana.

### iPhone Safari rewrites plain-text phone numbers and dates before React hydrates

Safari's data detectors wrap a bare phone number, date, address or email in their own `<a>` before
hydration, so React finds DOM it never rendered and throws #418 ("server rendered HTML didn't match the
client"). It was the most frequent error in `error_logs` (Nov 2026): 35 of 37 iPhone hits on the quote
pages, the only customer pages printing `SITE.phone` as bare text. `app/layout.tsx` now sets
`formatDetection` to all-false site-wide, so **a number you want tappable must be an explicit
`tel:` / `mailto:` link** (as every page now does). Don't remove the setting; a test guards it.

### On Pages, `globalThis` is a Proxy — native methods called "on" it throw `Illegal invocation`

next-on-pages hands every route's code a route-isolation **Proxy** as its `globalThis` (the chunk
wrapper's `M` parameter), and its `process` is a bare `{ env }` with no `.on`. A library doing
`globalThis.addEventListener.call(globalThis, …)` therefore calls a native method with the Proxy as
`this`, and workerd throws `Illegal invocation`. LogTape's `configureSync` does exactly that for its exit
hook; it shipped that way on 2026-12-05 and **every OTLP export was silently lost** (the only trace:
one `logger_config_failed` console line per isolate, visible in `wrangler pages deployment tail`).
`withExitHookShim()` in `log.ts` lends a no-op `process.on` for the configure call. The same Proxy has a
`set` trap (writes go to a per-route map) but **no `has` trap**, so `sym in globalThis` answers from the
real global: LogTape's `rootLogger in globalThis` lookup was false forever, every `getLogger()` built a
fresh root and the configured sinks vanished — logging went totally silent, not even console lines.
`plantLogTapeRootSlot()` plants the key on the real global. Local `next dev`,
vitest and a plain `wrangler dev` worker all pass without it — only the real Pages bundle has the Proxy.
After touching logging, check `{service_name="bellemaretours-web"}` in Grafana within a minute of deploy.

### Don't delete `.npmrc`

`legacy-peer-deps=true` is load-bearing: `@cloudflare/next-on-pages` caps its peer dep at `next <=
15.5.2` while the app pins `15.5.19` for security patches. Remove it and `npm install` fails.

### A brand-bearing page title must be `title: { absolute: … }`

The root layout applies the template `%s | Belle Mare Tours`. A plain string title that already names the
brand renders as _"Contact Belle Mare Tours | Belle Mare Tours"_.

### The homepage is the same HTML for everyone — personal rows are decided in the browser

`/` is cached for every visitor, so the page itself must never read cookies, headers or the visitor's
country. The first row (`src/components/gyg/home/HomeToursRow.tsx`) renders the shared "Most booked"
row on the server and swaps to the guides-read or on-island row after hydration, using `chooseHomeRow`
(`src/lib/catalogue/home-row.ts`), localStorage, and the uncached `/api/planner/locality`. Every tile
keeps a fixed footprint (two title lines, two price lines, "On request" when there is no price), and
the tablet grid always reserves its two rows, so a swap never moves the page; a new tile field must
keep that. The price needs its second line: "à partir de 120 € par véhicule" wraps on a phone.

### A homepage row heading is a claim

"Most booked by our guests" and "Still free tomorrow" are statements of fact about every tile under
them. Never top a row up with tours the heading does not describe — `chooseHomeRow` falls through to the
next rule instead. "Most booked" comes from `api_home_picks` (confirmed + completed bookings, last 90
days, team test bookings excluded); "Still free tomorrow" from real seats, Mauritius date. Its
free-seat rules copy `api_list_availability`: change one and you must change the other.

### Don't add a cached route without `Vary: Cookie`

Language and currency live in **cookies** and are rendered into the server HTML. A CDN cache without
`Vary: Cookie` serves one visitor's language to the next. Use the `cc()` helper in `next.config.mjs` — it
adds it.

And leave `/activities/:slug*` uncached (so admin publish/unpublish is immediate) and `/checkout` at
`no-store` (it mints a booking hold; a stale re-execution could duplicate a booking).

### Photos are resized by Cloudflare, through our own image proxy

`images.unoptimized` is on (Cloudflare Pages runs no Next optimizer), so for a long time every card
and every tour page downloaded the uploaded original — 668 KB for one tour's lead photo.

Since 2026-10-13 an `<img>` built with `responsiveImage()` (`src/lib/images/resize.ts`) asks for
`/cdn-cgi/image/width=…,format=auto/api/img?u=<photo>` instead. Three things to know before you
touch it:

- **The proxy is load-bearing.** Cloudflare only resizes a source on our own zone; a direct Supabase
  URL answers `403` (error 9401). `/api/img` puts the photo on the zone. Its allowlist and the URL
  builder share one test (`isOwnPublicPhoto`) — loosen one without the other and photos break.
- **It is on only in a production build on a real domain.** `next dev`, `*.pages.dev` and localhost
  have no `/cdn-cgi/image`, so there the markup is the plain original URL.
  `NEXT_PUBLIC_IMAGE_RESIZING=0` (a repository variable, then a new build) is the kill switch.
- **The free plan stops at 5,000 distinct (photo, width) pairs a month.** Use the presets in
  `src/lib/images/presets.ts` rather than inventing widths. When a resize fails for any reason, the
  inline script from `fallback.ts` (first thing in `<body>`) puts the original back — don't remove
  it, and give a component with its own `onError` the same patience (`AttractionImage` ignores the
  first error for that reason).

### Read the database once per page, and in parallel

Each `rpc()` from the edge is a round trip to the database — roughly 300–500 ms from Mauritius. A
page that awaits three reads one after another is a second slower than one that awaits them together.

This bit on 2026-10-13: tour cards were added to ~230 guide pages with a catalogue read **after** the
page's other reads, and those pages went from ~0.32 s to ~0.82 s to first byte. Use `Promise.all` for
reads that don't depend on each other, and reuse `activitiesBySlug()` (`src/lib/seo/landing.ts`),
which remembers the catalogue for five minutes per isolate, instead of calling `searchActivities`
again from a guide page.

### Don't import Next or React inside `src/lib/services/**`

ESLint blocks it. The services layer is deliberately framework-agnostic and must receive its database
client via `ServiceContext` — so it can't accidentally grab the RLS-bypassing admin client.

---

## Admin & content

### Don't hardcode what the owner can already edit

Page titles/descriptions (18 pages), blog posts, redirects, and **every fare** are database rows editable
in `/admin`. Hardcode one in code and the owner's edit is silently ignored — or, for fares, the page
displays a price the server won't honour.

Check `src/lib/seo/page-registry.ts`, the `posts` table, `seo_redirects`, and the 8 fare tables in
`src/lib/admin/vehicle-pricing.ts` before you edit copy.

Related: a build-time redirect in `next.config.mjs` always wins over an admin-managed one, and the owner
has no way to see why theirs does nothing. Keep owner-managed redirects in the database only.

### A staff list that means "all of them" must read through `readAll`

PostgREST caps every response (Supabase's API "Max rows", 1,000 by default) and truncates **silently**:
no error, just fewer rows. A `.limit(n)` read is a quiet ceiling too. The Bookings screen once loaded the
newest 300 and printed "300 of 300 bookings" while prod held 466. Its filters, search and CSV export
all ran over those 300, and the dashboard's "Departures today" missed every guest who had booked more
than about six weeks ahead. Leads were cut the same way.

`loadBookings`, `loadBookingsInRange`, `loadLeads`, `loadQuotes` and the calendar page through
`readAll` in `src/lib/admin/read-all.ts` (500 rows a page). Two rules come with it:

- End the ORDER BY on a unique column (`.order('id')`). Offset paging over a sort key with ties can
  skip a row or repeat it.
- Pass the result through `uniqueById`. A row inserted mid-read shifts a newest-first list down by
  one, so the next page repeats a row.

`PAGE` must stay **below** the project's API "Max rows". If it were higher, every page would come
back short and `readAll` would stop after the first one.

### The admin sidebar is not a security boundary

`AdminShell` filters nav items by the owner-defined role (`/admin/roles`) and shows a "No access"
panel at a section's URL. That is **cosmetic** — the browser reads most tables straight from Supabase
with the member's own JWT, so someone who skips the UI can still query a hidden section's data. The
real boundary is the database: `is_staff()` for money and PII reads, `is_content_editor()` for
content, `is_admin()` for roles, and `has_permission(…)` for the three money locks (`money.prices`,
`money.currency`, `money.refunds`), plus plain table privileges: the booking line tables, `booking_holds`,
`notification_outbox` and `operators` are read-only for every signed-in client and `bookings` cannot be
deleted from one (see [the landmine above](#a-table-the-browser-never-writes-must-revoke-supabases-default-write-grants-from-anon-and-authenticated)).
Only those are locked "even outside the UI"; every other section
and `money.reports` / `money.revenue` / `money.notes` are screen-level. Ten staff API routes check
their section themselves, before reading anything — `loadCallerAccess`, never `requireUser().role`.

**Never** grant the `seo` role access to `activity_options`, `activity_option_prices`, `categories`,
`session_occurrences`, or any booking / payment / lead / profile table.

### Accepted gaps in the money locks (owner decisions, 2026-10-25)

`money.prices` guards the **fares and price columns**, not every field that picks which fare applies.
Known, deliberate leftovers — don't "fix" one without asking the owner:

- `activities.pickup_available`, `region`, `lat` and `lng` feed the transport add-on
  (`transport_fare_minor`) but stay editable by team and content roles: they are logistics and map
  data. Without `money.prices` a worker can change **which** fare applies to a tour, never the fare.
- A worker can **delete** an unbooked, unquoted option; its price tiers cascade away with it. Deleting a
  rental vehicle likewise stays with the Rental section. A Tours member without `money.prices` can
  likewise delete a whole unbooked tour; its prices and supplements cascade away.
- The WhatsApp number card on the Dashboard is editable by any team member — no permission guards it,
  only the currency columns of the same row are locked. Content accounts see the card, but their save
  does nothing.
- A downgrade change-of-tour can still create a refund obligation without `money.refunds` — only
  **recording** the refund needs it.
- A worker can re-open pickup on a booking (`pickup_pending` / `pickup_location`), which leads to a
  late-pickup charge offer.

### `activity_supplements` are price items, not tour text

Without `money.prices` a worker can't edit a supplement's name, its French label or its price — the
database refuses any write to the table, so the tour editor hides the whole supplements block (and its
French fields) rather than offering fields that cannot save. The "Pricing & options" pane is hidden for
the same roles, the save path never sends price columns or `pricing_mode`, and a tour **created** by such
a role starts as a draft and cannot be published until it has a live option. This applies to the
content-only role as well.

The content role cannot read `operators`, which holds payout details and is staff-only. That is why an
update never sends `operator_id`, and why a content-role create takes the id from an existing tour
(`operatorId()` in `src/lib/admin/activity-write.ts`). Don't put an `operators` read back on that path:
saves would fail with "Operator not found". The content role also cannot upload photos, because the
`activity-images` bucket is staff-write; it can add them by URL.

### `activities.extra` must be merged, not rebuilt

`buildExtra()` copies every key the form doesn't own straight through. Rebuild it from the form's fields
instead and you silently wipe keys set by SQL patches — a bug class that has already bitten once.

Adding an `extra` field means touching **three** places: the Zod schema, `buildExtra()` + `loadActivity()`,
and the editor pane that owns the field under `src/components/admin/activity/`.

### Set a tour to Draft; don't delete it

Deleting a tour with bookings fails on a foreign key (error `23503`). Draft is what you want.

### A new activity with no map location gets pinned by guesswork

`activities.lat` / `.lng` (the admin's **Map location**) is what the planner's "Our activities" layer
pins. Leave them null and `resolveActivityCoords` falls back — first to the activity's first itinerary
stop with coords, then to a **Google Places text search of the marketing title**. That fallback always
returns _something_, so the pin looks confident while sitting in the wrong place, or in the sea. It is a
silent failure: nothing errors, nothing logs, and the map simply lies.

This bit the whole catalogue once — 42 of 43 published activities had no coordinates, and the layer was
entirely fallback-placed ("Private North Tour Mauritius" landed inland in the **west**). Migration
`20260904000000_activity_map_coords` set real departure points for every activity then published, guarded
by `lat is null` so an admin's later fine-tune is never overwritten.

So: **when you publish a new activity, set its map location in `/admin`.** To find one that was missed:

```sql
select slug, title from activities where status = 'published' and lat is null;
```

### Portrait photos used to break the activity gallery — keep the grid's explicit rows

The detail-page gallery (`src/components/gyg/detail/Gallery.tsx`) is a grid with a **pinned height**
(`h-[240px] sm:h-[360px]`). Without an explicit `grid-rows-*`, its implicit row is content-sized: a
tile image's `h-full` resolves as `auto`, so the row grows to the photo's intrinsic aspect-ratio
height while the container stays pinned and `overflow: visible` — the tiles paint straight over the
description and trust strip below. Latent for as long as every catalog photo was landscape; the first
portrait 9:16 phone uploads (2026-08-03) inflated the row to ~500px inside the 360px box, live on
production minutes after upload.

`grid-rows-1` on that grid is the fix (Tailwind rows are `minmax(0, 1fr)`, so the track clamps to the
container and `object-cover` crops the photo). `tests/unit/fixed-height-grid-rows.test.ts` scans every
fixed-height column grid under `src/components` for it — don't delete the row class to "simplify the
classNames", and don't work around the guard by giving a new gallery its height some other way.
Owners can upload photos in any orientation; the layout, not the upload, must absorb it.

### Never put `sr-only` on a `<table>` — wrap the table in `<div className="sr-only">`

`sr-only` hides text by making its box 1px × 1px with `overflow: hidden`. A table ignores all three: it
always grows to fit its cells, and a table box is not clipped by `overflow`. So an "sr-only" table is
still full size, merely invisible, positioned where it would have sat. The Today chart's hidden table
(`RevenueChart.tsx`, about 225 × 190 px) hung below the bottom of the back office, so the page scrolled
past its own shell: the sticky sidebar slid up off the logo and a white band showed underneath (owner's
screenshot, 16 Nov 2026). It only happened with real money in the chart, so the empty sandbox never
showed it. A `<div className="sr-only">` around the table is a real 1px box that holds it in, and a
screen reader still reads the table. `tests/unit/sr-only-table.test.ts` fails the build on the old way.

### From 1024px the back office scrolls inside the screen's card, not the window

Since 16 Nov 2026 the shell is two cards on the sidebar's dark ground (the screen, and Belle Mare AI
beside it), as Gmail sets its mail list and Gemini. The screen's card is the scroller
(`[data-admin-scroll]` in `AdminShell.tsx`), so `window.scrollTo` moves nothing on a desktop: scroll
that element too (`ActivityForm.selectSection` does both), and size anything "full height" with
`calc(100dvh - var(--bo-inset, 0px) - …)`, as the calendar's docked day sheet does. Below 1024 the
window scrolls as before. The shell and the chat column are `overflow-clip`, never `overflow-hidden`:
an overflow-hidden box can still be scrolled, and focusing the chat's text box while its column was
still widening slid the whole back office 375px sideways at 1280. Focus inside the chat uses
`preventScroll`. `tests/unit/assistant-shell-wiring.test.ts` guards both.

---

## Everything else

### Don't rename the `gytm:` storage keys

`sessionStorage`/`localStorage` keys are namespaced `gytm:` (holds, cart lines, pickup, auth redirect).
It survived the rebrand on purpose. Rename it during a tidy-up and **every browser mid-checkout loses its
hold and cart**.

### Translation is an exact string match

Including curly apostrophes (`’`) and em-dashes (`—`). A near-miss silently falls back to English. This
shipped as a P1: French customers saw English on the checkout flow.

Change a string passed to `t(...)` → change the key in `src/lib/i18n/messages.ts` in the same commit.
Full system (guard rail, per-field coalesce, what's deliberately left English, the SEO caveat):
[localisation.md](localisation.md).

The same trap applies to free-text DATABASE fields shown through `t()`. Until 2026-12-05 every French tour
page printed the cancellation policy in English, because the catalogue spells the same 24-hour policy
seven ways and only one spelling had a key. `src/lib/catalogue/policy-text.ts` now folds the variants
onto one canonical sentence (and `en`/`fr` language codes onto names). If the activity editor gains a new
spelling, add it to that set rather than a new message key.

### A thin attraction page merged into its guide lives in two places

`src/lib/content/attraction-merges.ts` (read by `attractionPath`, the mega-menu and the sitemap) and the
matching 308 pair, English and `/fr`, in `next.config.mjs`. That config is `.mjs` and can't import the
`.ts` map, so the list is written twice; `tests/unit/attraction-merges.test.ts` fails if the two disagree.
Grand Bassin, Tamarind Falls and Black River Gorges National Park were merged on 2026-12-05.

### The app boots fine with no configuration — that proves nothing

Missing Supabase → in-memory fake catalogue. Missing Peach → a **stub payment provider whose webhook
confirms anything**. Missing Resend → emails queued and dropped, silently.

Production is protected only by the fail-closed gate (`isProductionLikeRuntime()`). **Don't loosen those
throws to make an error go away** — they are the last line of defence. And note `next dev` is exempt from
the gate, so local success proves nothing about production.

### `ENABLE_PREVIEW_FALLBACK=true` on production serves fake data

It's not in the Zod schema, so nothing validates or warns. Preview environments only. Grep for it before
go-live.

### The cron Worker does not deploy on `git push`

Covered in [deployment.md](deployment.md#the-cron-worker--the-part-everyone-forgets), but it belongs on
this list too. Edit `workers/cron/`, push, see green CI and a green Pages deploy — and the old code is
still running against the old URL.

### A `workflow_run` trigger with no `branches:` filter fires for every PR build

`release.yml` runs on `workflow_run` from `CI`. CI also runs on `pull_request`, and `workflow_run`
matches **every** completion of the named workflow unless you filter it — so from the day the pipeline
went live, each push to a feature branch with an open PR created its own Release run. `resolve-provenance`
refused them correctly ("CI run was not triggered by a push"), which meant roughly **half of all Release
runs on main were red** while every real deploy succeeded. Nothing was broken; the signal was. A repo
where red is normal is a repo where the red that matters — a failed CI, which silently stops the
Cloudflare deploy — goes unread.

Fixed 2026-08-09: `branches: [main]` on the trigger (it matches the **triggering** run's head branch, so
a PR build never starts a Release run at all), plus a job-level `if` on `resolve-provenance` for the two
cases a branch filter cannot express — CI on main that failed or was **cancelled**, since a cancellation
also counts as "completed". Those now **skip** (grey) instead of failing.

The rule: when a gate is refusing runs it should never have been handed, fix what invokes it. Relaxing
`resolve-provenance` to let those runs pass would have turned a noise problem into a deploy-safety one.
`tests/unit/release-trigger.test.ts` pins both the trigger filter and the in-job assertions.

### CI's `verify` and `e2e` jobs are pinned to `ubuntu-24.04`

`ubuntu-latest` became Ubuntu 26.04 on 2026-10-24, and it has broken two jobs. First Playwright refused it,
so `e2e` was pinned. Then, from 2026-11-02, every `next build` in `verify` failed inside next/font's Google
loader with `Cannot read properties of null (reading '1')`: a font file URL came back with no `.woff2` on
the end. The image version was the same one that built cleanly on 30 Oct, and the same commit built fine
in `e2e` on 24.04 during the same run. So `verify` is pinned too.

On 26.04, re-running did not help: it failed three times in a row. Later the same error hit 24.04
builds in `verify` and `e2e` too, where a re-run did pass. Either way a red `verify` silently skips the
Release, so nothing deploys and the live site keeps the previous version.

**Fixed at the root on 2026-11-09: the fonts are self-hosted.** The three families (Plus Jakarta Sans,
Bricolage Grotesque, Hanken Grotesk) live in `app/fonts/`. They are the exact files the live site served
that day, licensed under the OFL (`app/fonts/OFL.txt`). `next/font/local` loads them, so no build fetches
from Google any more. `tests/unit/self-hosted-fonts.test.ts` fails if `next/font/google` comes back. The
setup has three traps, all explained in `app/fonts/fonts.css`:

- Each family's latin file goes through `localFont()`. Its other character subsets (latin-ext,
  vietnamese, cyrillic-ext) are plain `@font-face` rules in `fonts.css` under the same family name, set
  through `declarations`. Turbopack ignores `declarations`, so under `next dev --turbopack` those
  subsets don't join the font; webpack (`npm run dev`, production) is fine.
- The weight ranges are `400 700`, and `500 800` for Bricolage: the weights the site loaded before.
  Declaring the files' full `200 800` makes every `font-extrabold` heading visibly heavier.
- The size-matched Arial fallbacks are pinned in `fonts.css` with `adjustFontFallback: false`. Computed
  from the file, Bricolage's came out 7% larger, and the headings jumped when the font swapped in.

The pins on `verify` and `e2e` no longer have a font reason. Move them back to `ubuntu-latest` as a
separate change, once a 26.04 run is green (`e2e` still needs Playwright to support 26.04).

### `MUR_PER_EUR` is a dead environment variable

Documented in `.env.example`; read by no code. Tuning it does nothing.

### A price rendered from a code constant is a price the owner cannot fix

The 45 airport-transfer landing pages advertised `from €X / car` from a hardcoded per-region table
(`FROM_PRICE_BY_REGION`) written when fares were region-based. The fares later became **zone**-based
and the constant never followed, so every page — plus its `<title>`, meta description, JSON-LD
`Offer` and map pin — advertised **below** what the widget charges (Belle Mare: "from €35" against a
real €55). Two copies of the constant existed; the second, in `src/lib/services/transfers.ts`, fed
the hotels API.

Fixed 2026-08-05: `transferFromPriceEur(slug, fares)` derives it from the live matrix
(`src/lib/transfers/from-price.ts`, cached per request), and `tests/unit/transfer-from-price.test.ts`
pins the advertised number to what `airportTransferQuote` returns for every listed hotel.

The rule this breaks is already in [operations.md](operations.md#what-you-can-change-yourself-with-no-developer):
anything the owner edits in `/admin` must be READ from the database everywhere it is shown. A
"representative" or "roughly right" duplicate in code will drift, and the drift is invisible — the
widget kept quoting correctly the whole time.

### Google Maps bills per call once a small free monthly allowance runs out

October 2026 cost $68 after the free allowances ran out on 20 Oct: Geocoding 19,561 calls, Places
Text Search 1,943, Places photos 2,867, Routes 13,324. Every Geocoding / Routes / Places call a page
makes on load is multiplied by every visitor **and every crawler**. The causes, and the rules that
keep it at $0 (plan: `docs/superpowers/plans/2026-11-10-google-maps-cost-to-zero.md`):

- **Never geocode a fixed place per visitor.** A tour itinerary stop carries its own `lat`/`lng` in
  `extra.itinerary`. **Saving a tour in `/admin` fills a missing pin automatically**
  (`pinItinerary` in `src/lib/admin/stop-pins.ts`): the stored table
  `src/lib/content/_place-coords.gen.ts` first, then OpenStreetMap Nominatim through the staff-only
  `POST /api/v1/admin/place-pins` (server-side for Nominatim's User-Agent rule; ≤ 1 req/s). If the server can't reach Nominatim (it may refuse Cloudflare IPs), the browser asks it directly — `nominatim.openstreetmap.org` is in the CSP `connect-src` for that. The save
  also copies the pins onto the French translation's own `extra.itinerary` **by position** (the
  shallow `a.extra || t.extra` merge means French pages never see the English pins otherwise). A stop
  OSM can't place is saved unpinned, the save warns, and the Itinerary pane takes a pasted
  "lat, lng". Renaming a stop clears its pin. The page then reads: stop pin → stored table → Google
  (billed, per visitor). Store OpenStreetMap or hand-placed coordinates only, never a Google geocode
  (Google's terms don't allow keeping them long-term). `scripts/build-place-coords.mjs` only rebuilds
  the fallback table; nobody needs to run it for a new stop. Meeting points still resolve via the
  table and then Google (`LocationMap`). Activities have their own `activities.lat/lng`.
- **Mount a map only near the viewport** — `useNearViewport` (`ItineraryMap` and `RoutedItinerary`
  do). A map mounted on page load bills every crawler.
- **A Places Text Search page is one billed request.** Ask for `maxPages: 1` (`?pages=1`) unless the
  UI shows more than 20 results. The pick-up box once paid for three pages per typed prefix to show
  six.
- **Places responses are cached in `places_cache` for 30 days; photos in the edge cache.** A Pages
  Function response is _not_ kept by Cloudflare's CDN just because it sends `Cache-Control` — the
  photo route uses `caches.default` explicitly.
- **Computed routes are memoised per page session** (`routeMemo` in `RouteMap.tsx`).
- **Safety net, in Google Cloud console:** per-day quotas on each Maps API and a $5 budget alert. If a
  map or the planner's place list "stops working" on a busy day, check APIs & Services → Quotas
  before debugging code — a hit cap degrades to the keyless "View on Google Maps" link by design.
