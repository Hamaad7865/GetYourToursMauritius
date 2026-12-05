# Operations — the owner's runbook

[← Handbook](../HANDBOOK.md)

No code in this page. This is what you can do yourself, and what to do when something goes wrong.

---

## Your two dashboards

- **Supabase** — the database. Where you run SQL and look up bookings.
- **Cloudflare** — the hosting. Two things live here: `bellemaretours` (the website) and `gytm-cron`
  (the background jobs).

**And one URL, which is the fastest way to know if anything is wrong:**

```
https://bellemaretours.com/api/v1/health?deep=true
```

If it says `"status":"ok"` — the site's configuration is healthy. If it says `"degraded"`, it **tells you
which check failed**. Always look here first.

---

## What you can change yourself, with no developer

All of this is in `/admin`:

| You want to change…                          | Where                                                                                                  |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Tours: photos, descriptions, options, prices | **Tours** → pick a tour                                                                                |
| Optional per-person upgrades (e.g. lobster)  | **Tours** → tour → **Optional supplements** (as many as you like, each with a name + price)            |
| Which dates a tour is bookable, and how big  | **Tours** → tour → **Availability** (trips per day × guests per trip)                                  |
| A tour's usual departure time                | **Tours** → tour → **Logistics** → **Start time / departure** (an option can set its own)              |
| One day's departure time                     | **Calendar** → open the day → the departure → **Change time**                                          |
| Any transfer or vehicle fare                 | **Pricing** (5 sections: sightseeing, road trips, transport add-on, airport transfers, hotel-to-hotel) |
| Rental cars & scooters                       | **Rental**                                                                                             |
| The order tour cards appear in               | **Tours** → filter to one category → drag them                                                         |
| A page's Google title & description          | **SEO** (18 pages)                                                                                     |
| Blog posts                                   | **Blog**                                                                                               |
| Redirect an old URL to a new one             | **Redirects**                                                                                          |
| Approve or reject a customer review          | **Reviews**                                                                                            |
| Charge cards in rupees or in euros           | **Settings** → **Card payments**                                                                       |
| The euro → rupee rate rupee charges use      | **Settings** → **Card payments** (1 EUR = … MUR; must be between 40 and 70)                            |
| Tell visitors ZilAi is under maintenance     | **Dashboard** → **ZilAi maintenance notice** (on / off)                                                |

Prices are typed in euros and take effect immediately — the server prices every new quote from those
rows.

**The optional supplements** are the extras a guest can add to a tour while booking, and you own both
halves of each: type the name ("Lobster for lunch", "Snorkel gear") and the price per person — add as
many rows as the tour sells. Remove a row and it disappears from the tour page. Guests pick how many
of their party want each one, so a party of four where two say yes to the lobster pays for two
lobsters. Bookings that include any are flagged on the day sheet in **Calendar** and in the alert
email, so you know what to buy in. Renaming, re-pricing or deleting one later never touches a booking
already taken — old receipts keep showing what that guest actually paid for. To show French names,
fill the matching fields inside the tour's **Français** panel; the prices are the same in both.

**Availability is two numbers** on every tour: **Trips per day** (how many departures you can run)
and **Guests per trip** (how many guests one booking can take — the boat's seats). A shared tour's
day holds trips × guests; no single booking can exceed the guests figure. A private tour's numbers
are its charters per day and its max group size (the same one its pricing uses). Sightseeing vehicle
tours keep one number — bookings (vehicles) per day — because the vehicle brackets already decide the
guests. Tours from before this change behave exactly as they did (shown as 1 trip × the old number)
until you edit the two numbers.

**Departure times.** Every booking shows the tour's start time, from **Logistics → Start time /
departure** (an option's own start time wins, e.g. a Half day leaving earlier). A tour with none set
shows **"Time TBC"** — fill it in. To run ONE day at a different time (a tide, a late flight), open that
day in **Calendar**, expand the departure and use **Change time**: it changes that day only, everywhere
(dashboard, bookings, the guest's emails and invoice), and **Back to usual** undoes it. Guests are not
told automatically — message them.

**The Calendar** shows a month or a week of what is booked, coloured by type (tours, sea & boats,
transfers, car rental, fees). The strip on top counts the period's departures, guests, what it is
booked for and what **needs attention** (an unpaid booking, a missing pickup or flight) — click that
figure, or the switch, to see only those. Open a day for each guest's run sheet. From a departure you
can **move it to another day** (every paid guest is emailed the new date, so there is no undo), move
one guest at a time, or **call it off** (paid guests are emailed straight away; it cannot be undone).
The colour type of a quote's bespoke line is a best guess from its wording.

**Card payments** is the switch for what a customer's card is actually charged. Prices are always
shown in euros. Set to **Rupees (MUR)**, the card is charged the euro price × your rate, rounded to
whole rupees, and the checkout tells the customer so. Set to **Euros (EUR)**, the card is charged
exactly the euro price. Since 2026-10-17 you type the rate in yourself — nothing updates it any more,
so change it when the rupee moves (the card shows when you last did). Before switching the live site
to euros for the first time, make one small real payment in euros to prove Peach's euro setup works:
if it doesn't, every checkout fails. Three things don't follow the switch, on purpose: a payment a
customer has already opened keeps its currency and amount; a booking that already paid part (a
deposit) pays the rest in the same currency; and a rate change only affects payments started after it.

**The ZilAi maintenance notice** puts one small line at the top of the ZilAi assistant: "ZilAi is under
maintenance right now. Contact us" (in French on French pages). Use it while ZilAi can't answer, for
example when the Google AI bill is unpaid. It only shows the line: visitors can still type, so when ZilAi
works again it answers even before you switch the notice off. A visitor sees the change the next time they
open ZilAi, with no redeploy.

> **A note for developers reading this:** because all of the above is in the database, **do not hardcode
> it in the code.** If you do, the owner's edit is silently ignored.

---

## Giving someone access

They must **sign up on the website first, and confirm their email** (so their account exists). Then,
signed in as an Owner: **Admin → Roles → Team → Add a member** — type their email, pick a role.

- **Roles tab:** create a role, tick the **sections** it can open and the **money** switches (Reports &
  exports, Dashboard revenue, Edit prices & fares, Currency & exchange rate, Refunds, Internal notes).
- **Base access** is chosen when the role is created: **Team** (can work with guests) or **Content
  only** (never sees guests or money — the old `seo` role is now the built-in "Content" role).
- **Owner** is built in and sees everything. There is always at least one Owner; the database refuses
  to remove the last one. That includes deleting their user in the Supabase dashboard ("Database error
  deleting user") — make someone else an Owner first.
- **Remove** turns the account back into an ordinary customer.
- **Adding by email** needs exactly one _confirmed_ account with that address. "No account with that
  email" means they haven't signed up; "hasn’t confirmed its email yet" means they never clicked the
  link in their sign-up email; "More than one account uses that email" means the address was registered
  twice — sort that out in Supabase first.
- **The Dashboard** opens for everyone in the back office. Its revenue and pending-payment euros need
  _Dashboard revenue_; its booking lists need _Bookings_; today's departures need _Bookings_ or
  _Calendar_. Without _Dashboard revenue_, a role with _Bookings_ sees how many payments are pending,
  not how much.

What is enforced where: the database refuses price, fare, exchange-rate and refund changes from a role
without the switch, and only an Owner can change anyone's role — so a team member cannot promote
themselves, erase a colleague or the Owner, rewrite a booking's deposit, balance or line amounts, or
delete a booking and its payment history. Sections and the
revenue totals are hidden in the back office but not locked in the database — a technical person with a
section's data could still query it.

The very first Owner of a fresh database is still made by SQL:

```sql
update profiles set role = 'admin'
 where id = (select id from auth.users where email = 'them@example.com');
```

---

## Applying a database update

A push does **not** change the database — the release only checks it. When a developer says _"apply the
migration"_ or _"re-run catch-up.sql"_, you do these in this order:

1. Supabase → **SQL Editor** → New query.
2. Open `supabase/catch-up.sql` from the repo (or the new migration file the developer names), copy the
   **entire file**, paste it, press **Run**.
3. It's safe to run as many times as you like.
4. **Check it took.** The developer will give you a few read-only checks to run; run them.
5. **Only then**, run the one-line ledger entry the developer gives you. It looks like
   `insert into supabase_migrations.schema_migrations (version, name) values ('…', '…') on conflict (version) do nothing;`
   Run it too early and the release goes ahead on a database that doesn't have the change yet; skip it
   and the release stops at "Ledger is NOT in sync" and nothing is deployed.
6. Tell the developer it's done — they push after that.

**If it fails partway:** note the error, get it fixed, then **re-run the whole file from the top**. Don't
try to run "just the rest" — part of the script has already been applied and re-running is designed to be
safe. Don't do step 5 until it has run cleanly.

---

## Google Analytics

The site loads one Google Tag Manager container (`GTM-5F8BVWJL`), which sends to the Google Analytics
property `G-3XYCC71MGT`. OpenSEO reads that property. Its data starts on 29 Sep 2026, so ignore any comparison
that reaches back before October.

- **The back office is never tracked.** Tag Manager does not load on `/admin` pages, so staff work stays out
  of the numbers. Staff browsing the public site are still counted.
- **New website bookings send a `purchase` event.** Checkout, and "Complete payment" on a booking that is still
  unpaid, send the customer back to `/bookings/{ref}?new_booking=1`. That page sends the event once the
  booking reads back paid and confirmed. It carries the booking reference as the transaction ID and the
  booking total in euros, nothing personal. Balance, late-pickup and tour-change payments, quotes paid on the
  quote pages, staff viewing a booking and later visits from the email link send nothing. Google Analytics
  only counts visitors who accept analytics cookies, so it shows fewer bookings than the admin does. The
  admin is the real count.

**One-time setup in Tag Manager, or no booking reaches Google Analytics.** The site only puts the event on the
page. In Tag Manager → Workspace:

1. **Triggers → New → Custom Event**, event name `purchase`. Save it as "purchase".
2. **Tags → New → Google Analytics: GA4 Event**. Measurement ID `G-3XYCC71MGT`, event name `purchase`. Under
   **More settings → Ecommerce**, tick **Send Ecommerce data** with data source **Data Layer**. Firing
   trigger: the "purchase" trigger from step 1.
3. **Submit → Publish**. Check it with **Preview** on a real booking, then in Google Analytics → Reports →
   Realtime.

**Also in Google Analytics, once:** Admin → Data streams → the stream → Configure tag settings → **List
unwanted referrals** → add `accounts.google.com`. Without it, a visitor who signs in with Google is recorded as
a new visit from `accounts.google.com`, and their booking loses the search or ad that brought them.

---

# Troubleshooting

## Guest checkout

Visitors can book without an account once it is switched on. Turn it on, in this order:

1. Cloudflare Turnstile: set `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` in Pages and redeploy. Until both
   exist the guest form stays hidden.
2. Supabase → Authentication: allow anonymous sign-ins, and raise their hourly limit to about 100. Keep
   "Confirm email" on.
3. `update business_settings set guest_checkout_enabled_at = now();`

**To turn it off:** `update business_settings set guest_checkout_enabled_at = null;` Existing guest bookings
keep working. Do not disable anonymous sign-ins to do this: guests would lose access from new devices.

**A guest can't get back to their booking:** they can use `/bookings/find`, which emails a link to the address
on the booking. **A link has leaked:** Bookings → the booking → **Reset guest link**. Every earlier link stops
working.

**Is someone testing stolen cards?** Look for clusters of guest bookings that expired after the card form was
touched, and turn guest checkout off if you see them:

```sql
select date_trunc('hour', b.created_at) as hour, count(*) as guest_bookings,
       count(*) filter (where b.status = 'expired') as expired
  from bookings b join auth.users u on u.id = b.user_id
 where u.is_anonymous and b.created_at > now() - interval '3 days'
 group by 1 order by 1 desc;
```

## A customer paid but the booking is not confirmed

Usually the settlement notification from Peach didn't arrive. **There is an automatic safety net** — the
background job re-checks Peach every 5 minutes for stuck bookings (looking back 4 hours) and confirms
the ones that really paid. So first: **wait 5–10 minutes**.

If it's still stuck:

1. Check the background job is actually running (see below). If it's dead, that's your answer.
2. In Supabase, find the booking by its reference. `status = 'payment_pending'` means no payment event
   was ever recorded.

> ⚠️ **Never mark a booking confirmed by hand in the database.** It looks like it works, but it skips the
> checks that verify the customer actually paid the full amount and that a seat is still available. Get
> the background job working instead — it's the only correct path.

## Nothing is emailing anyone

Booking confirmations, invoices and your own new-booking alerts are all sent by the background job. If
none are arriving, **the job is almost certainly dead.**

```bash
npx wrangler tail --config workers/cron/wrangler.toml
```

| What you see         | What it means                                                       |
| -------------------- | ------------------------------------------------------------------- |
| `-> 200` every 2 min | The job is fine — the problem is elsewhere (check `RESEND_API_KEY`) |
| `-> 401`             | The shared secret doesn't match between the website and the job     |
| `-> 503`             | `INTERNAL_TASK_SECRET` isn't set on the website at all              |
| Nothing at all       | The job isn't deployed, or has no schedule                          |

Emails are never lost — they queue up. Fix the job and the backlog sends.

## Tours say "no dates available"

Same cause: **the background job is dead.** The booking calendar is filled in ~6 months ahead by that
job. If it stops, the calendar doesn't break — it slowly empties from the far end inward until tours
appear fully booked.

This is the failure mode that hides the longest. Check the job the moment anything looks odd.

## Customer reviews aren't coming in

Same root cause as the other post-trip jobs: **the background job is dead.** Review-request emails
are **queued** by the same 5-minute maintenance sweep that reconciles payments and expires holds,
then **sent** by the same 2-minute job that sends every other queued email — if either is down, no
review requests go out. Check it the same way as in
[Nothing is emailing anyone](#nothing-is-emailing-anyone).

One more thing worth knowing: **every submitted review sits in the Reviews queue until you approve
it** — nothing a customer writes appears on the site automatically, by design.

The email opens with five tappable stars (since 30 Nov 2026). A tap opens the review form with that
rating already chosen; **nothing is saved until the guest adds their name and submits**, because
mail scanners open every link in an email. The comment is optional (migration
`20261130120000_guest_review_star_only`): a rating-only review shows as "Rating only, no comment" in
the Reviews queue, counts in the tour's star rating once approved, but is not quoted on `/reviews`. Both buttons below the stars, the on-site one and Google,
go to every guest unchanged whatever they rate (Google forbids steering only happy guests to it).

## A guest has no pickup address

Some guests book before they know where they'll be staying — they tick **"I don't know yet"** at
checkout, and their booking shows **"Pickup to be arranged"** on the calendar day sheet and in the
Bookings drawer.

You no longer have to chase these by hand. The guest can open their own booking page, drop a pin on
the map and pay any transport supplement themselves; the address appears on the booking the moment
that payment clears, and you get an email (**"Pickup set"**) with the address and their phone number.

If they don't come back, they are reminded automatically **two days** and **one day** before the trip.
At the one-day mark you also get an email — **"No pickup yet"** — naming the booking and the date, so
you can phone them. That is the point to pick up the phone; nothing else will chase it after that.

Both the reminders and the "pickup set" alert are queued by the background job, so if they've gone
quiet, check [Nothing is emailing anyone](#nothing-is-emailing-anyone) first.

**About the supplement.** It's the same distance-based transport fee the normal checkout charges, from
the same table you tune in `/admin` — a guest who books blind and turns out to be an hour away is
charged for that drive, rather than getting it free because they answered late.

## Seats appear taken but nobody booked them

When someone starts a checkout, their seat is held for 30 minutes and then released automatically. That
release does **not** depend on the background job — it's automatic. So if seats look stuck, it's more
likely a genuine booking. Check **Bookings** in `/admin`.

## Photo uploads fail silently

The Storage bucket was never created. A developer needs to run **step 3** of
`supabase/admin-setup.sql` once. (Step 1 of that file is destructive — it must not be run wholesale on a
live catalogue.)

## Nobody can pay

Almost always `NEXT_PUBLIC_SITE_URL` in the Cloudflare Pages settings. If it's missing or wrong, payments
**deliberately refuse to start** rather than sending customers to a broken page after they've paid.

`/api/v1/health` will say `siteUrlConfigured: false`.

## The whole site 500s

Check that the `nodejs_compat` compatibility flag is set on the Cloudflare Pages project, for **both**
Production and Preview. Without it, every page fails at runtime — on a build that succeeded.

---

## What broke — the error log

Every failure the app notices is written to a table you can read yourself. In Supabase → **SQL Editor**:

```sql
select * from error_logs order by created_at desc;
```

Newest first. Useful narrower queries:

```sql
-- Just today, just the server
select created_at, route, message from error_logs
where source in ('api', 'ssr') and created_at > now() - interval '1 day'
order by created_at desc;

-- What is failing MOST (the thing worth fixing first)
select event, route, count(*), max(created_at) as last_seen
from error_logs group by 1, 2 order by count(*) desc limit 20;

-- A customer sent you an error id from the website
select * from error_logs where request_id = 'paste-the-id-here';
```

Reading a row:

| Column              | What it tells you                                                                                                                |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `source`            | `api` = an API call, `ssr` = a page failed to render, `browser` = it broke on the customer's device, `cron` = the background job |
| `message` / `stack` | The real, unedited failure — this is what a developer needs                                                                      |
| `route`             | Which page or endpoint                                                                                                           |
| `request_id`        | Matches the error id shown to the customer, so their report maps to exactly one row                                              |

Things to know before you draw conclusions from it:

- **A few rows is normal.** Browser rows in particular include crashes caused by ad-blockers, flaky
  phone networks and browser extensions — not necessarily your site. Look for _repeats_.
- **Rejected requests are not in here.** A wrong password or a sold-out date is the request being
  refused correctly, not a failure. Only genuine breakage is recorded.
- **It holds 30 days**, then rows are deleted automatically by the background job. If the cron is dead,
  the table stops being pruned (and stops being the whole story) — see below.
- **It contains no customer personal data** — no IP addresses, no emails, no card details.
- If it is **empty and the site is clearly broken**, the failure is upstream of the app itself: check
  `/api/v1/health`, then Cloudflare. The app can't record an error it never ran to produce.

## Logs in Grafana

`error_logs` answers "what broke?". **Grafana** answers everything else: every API request, every
booking created, every hold, every payment applied, every email sent, every cron tick, searchable and
chartable for 14 days. The website sends its logs there itself (OpenTelemetry), so this works even
though Cloudflare Pages keeps no logs of its own.

**One-time setup (about 10 minutes):**

1. Create a free account at grafana.com → **Grafana Cloud**. Pick the region nearest Mauritius/Europe.
2. In your stack's portal (grafana.com → My Account → your stack) open **OpenTelemetry → Configure**.
   Create a token there when it asks. The page then shows two values:
   `OTEL_EXPORTER_OTLP_ENDPOINT` and `OTEL_EXPORTER_OTLP_HEADERS`.
3. Cloudflare → Workers & Pages → the Pages project → **Settings → Variables and Secrets** →
   Production. Add both, **as secrets**, pasted as Grafana shows them, with or without the quotes (the
   headers value starts with `Authorization=Basic%20`). Optionally add `OTEL_RESOURCE_ATTRIBUTES` =
   `deployment.environment=production` (and `=sandbox` on the sandbox project).
4. Redeploy (any push to `main`, or Retry deployment on the latest one). Logs appear within a minute.
5. _Optional — the cron Worker:_ Cloudflare → Workers & Pages → **Observability → Destinations** →
   add a **Logs** destination named `grafana-logs`, endpoint
   `https://otlp-gateway-<REGION>.grafana.net/otlp/v1/logs` (your region, from step 2's endpoint),
   header `Authorization` = `Basic …` (the part after `Basic%20` in step 2, with `%20` as a space).
   Then uncomment the `[observability.logs]` block in `workers/cron/wrangler.toml` and push.

**Reading them:** Grafana → **Explore** (or **Drilldown → Logs**) → data source `…-logs` → service
`bellemaretours-web`. Useful searches (LogQL):

```text
{service_name="bellemaretours-web"} | event="booking_created"          # every booking
{service_name="bellemaretours-web"} | event="payment_event_applied"    # money landing
{service_name="bellemaretours-web"} | requestId="paste-the-id-here"    # one customer's request
{service_name="bellemaretours-web"} | detected_level="error"            # everything that went wrong
{service_name="bellemaretours-web"} | event="maintenance_tick"         # the cron, every 5 minutes
```

**Every error explains itself.** Each error line (API crash, page crash, browser crash, failed cron
step) carries a triage from `src/lib/error-triage.ts`: `risk` (critical / high / medium / low — money
path and the availability window are critical), `area`, `impact` (what the customer saw), `cause`,
`fix`, and `futureRisk` (will it keep hitting customers?). An error the catalogue doesn't recognise
says `triage="unclassified"` rather than guessing — when you diagnose one, add a rule so the next one
explains itself. The dashboard's **Errors** table shows these, and the **"Critical error"** alert emails
the owner when a `risk="critical"` error happens. Search them with
`{service_name="bellemaretours-web"} | detected_level="error" | risk="critical"`.

**Alerts** (Grafana → Alerting, folder `belle-mare-alerts`, email to the owner): _Cron stopped_ (no
`maintenance_tick` for 15 minutes) and _Critical error_.

- **Nothing shows up?** Check the two secrets are on the **Production** environment and that you
  redeployed. A wrong token doesn't break the site — the app just logs `otlp_export_failed` (visible in
  `wrangler pages deployment tail`) once a minute.
- **What is sent:** booking refs, ids, amounts, statuses and timings. Names, emails, phone numbers,
  IP addresses, tokens and card details are never sent (the exporter also strips those keys as a
  safety net). Error messages are sent as-is and can contain internal technical detail.
- Removing the two secrets switches it off; nothing else changes.

---

## The background job (`gytm-cron`) — why it matters so much

It's a small Cloudflare Worker, **separate from the website**, that does these jobs on a timer:

1. Sends every queued email (every 2 minutes)
2. Confirms payments that got stuck (every 5 minutes)
3. Releases abandoned bookings
4. **Keeps the booking calendar filled ~6 months ahead**
5. Queues review-request emails for recently completed trips
6. Deletes error-log rows older than 30 days (housekeeping — a failure here alone does not turn the
   job red, because no customer is affected by it)

(It no longer refreshes the EUR→MUR rate: since 2026-10-17 you set it in **Dashboard** → **Card
payments**.)

**If it stops, the website keeps working perfectly.** Pages load, tours display, customers can browse.
Nothing looks wrong. But no email goes out, and the calendar quietly runs down.

That's why it deserves a real alert. In Cloudflare → Workers & Pages → `gytm-cron` you can see failed
invocations — the job is deliberately written to _fail loudly_ rather than exit quietly when it can't do
its work.

**It ships automatically with every release.** Since 2026-07-22 a single `git push origin main` deploys
the website _and_ this Worker from the same commit (and checks the database) — the Worker goes last, and the release
fails if it doesn't come back reporting the version just shipped. So "someone forgot to deploy it" is no
longer how this breaks. When it does go quiet, suspect its **configuration** — most often
`INTERNAL_TASK_SECRET` no longer matching the value in the website's environment, which shows up as
`401` in `wrangler tail`.

---

## Before go-live — the config checklist

Code is not the blocker; configuration is. Confirm each of these:

- [ ] `NEXT_PUBLIC_SITE_URL` = `https://bellemaretours.com` in Cloudflare Pages
- [ ] `supabase/catch-up.sql` has been run on the production database
- [ ] `INTERNAL_TASK_SECRET` set in Pages **and** as the `gytm-cron` Worker secret — **same value**
- [ ] `gytm-cron` deployed by `release.yml` (a push to `main`), and `wrangler tail` shows `-> 200`
- [ ] Peach live credentials set, `PEACH_ENVIRONMENT=live`, webhook URL registered
- [ ] `RESEND_API_KEY` + `RESEND_FROM` set, and the sending domain verified in Resend
- [ ] `bookings@bellemaretours.com` (sends) and `info@bellemaretours.com` (receives) both work
- [ ] `curl https://bellemaretours.com/api/v1/health?deep=true` → **200, `"status":"ok"`**
- [ ] One real low-value test booking: card charged → booking confirmed → invoice email arrives

That last one exercises the entire money path in a single test. Do it.
