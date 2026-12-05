import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { GygHeader } from '@/components/gyg/GygHeader';
import { SiteFooter } from '@/components/site/SiteFooter';
import { QuotePayButton } from '@/components/quotes/QuotePayButton';
import { DEFAULT_LOCALE, isLocale } from '@/lib/i18n/config';
import { LOCALE_HEADER } from '@/lib/i18n/routing';
import { QUOTE_TOKEN_COOKIE, quoteOpenPath, quotePagePath } from '@/lib/quotes/link-cookie';
import {
  quotePaymentReceived,
  quoteRefundState,
  resolveQuoteForToken,
  type PublicQuoteLine,
} from '@/lib/quotes/resolve';
import {
  balanceMinorOf,
  depositMinorOf,
  depositPercentLabel,
  isPayInFull,
} from '@/lib/quotes/deposit';
import { formatScheduleDate } from '@/lib/quotes/payment-schedule';
import { formatMauritiusDateTime } from '@/lib/invoice/mauritius-time';
import { SITE } from '@/lib/seo/site';

export const runtime = 'edge';

export const metadata: Metadata = {
  title: 'Your quote',
  // The page shows a named guest their prices. Never indexed, and `follow: false` so the links on it
  // are not walked either — same stance as the pay page.
  robots: { index: false, follow: false },
};

/**
 * The PUBLIC quote page — the other end of the emailed link.
 *
 * THE TOKEN IS NEVER IN THIS PAGE'S URL. It arrives in the httpOnly cookie that
 * GET /api/v1/quotes/{ref}/open sets before redirecting here; src/lib/quotes/link-cookie.ts has the
 * full reasoning, but the short version is that app/layout.tsx renders GTM on every page (whose tags
 * fall back to cookieless pings carrying `page_location`) and src/lib/client-error-report.ts posts
 * `window.location.href` into `error_logs` — so a token in the query string would be handed to Google
 * and written to a staff-readable log table, undoing the point of storing only its hash.
 *
 * The guest has no account, so {@link resolveQuoteForToken} is the whole of the authorization (it runs
 * with the service-role client, which bypasses RLS). It answers null for every refusal — unknown ref,
 * wrong token, unsent draft, a total with no lines behind it, and (while the quote is still an OFFER)
 * a withdrawn or lapsed one — so this page has exactly ONE branch. That is deliberate: a different
 * response per case would tell a prober which quote refs exist, and the ref is the path segment of a
 * link that gets forwarded.
 *
 * Nothing is reserved until it is paid. Conversion happens at PAY, in the route the button posts to,
 * so an offer the guest never accepts holds no capacity.
 *
 * Deliberately NOT localised, matching src/lib/email/quote.ts, which states the same reason: the
 * emailed quote is English-only, so a French page under an English email would be the odd half.
 */

/** `EUR 230.00` — the same plain shape the quote email prints, so the two figures read as one. */
function money(currency: string, minorAmount: number): string {
  return `${currency} ${(minorAmount / 100).toFixed(2)}`;
}

/** What the guest calls this line. A catalogue line carries a price label instead of free text. */
function lineLabel(line: PublicQuoteLine): string {
  return line.description?.trim() || line.priceLabel?.trim() || 'Quoted item';
}

/**
 * `2026-08-23 09:00 MUT` for a line that carries its own date; nothing when it does not.
 *
 * The shared formatter, not `Intl.DateTimeFormat({ timeZone: 'Indian/Mauritius' })`: this page runs
 * on the edge, where the ICU timezone database is not guaranteed to ship (see
 * src/lib/invoice/mauritius-time.ts). A custom line's `starts_at` is an instant, so printing the raw
 * UTC wall-clock would be four hours wrong — and a late-evening tour would read as the day before.
 */
function lineWhen(line: PublicQuoteLine): string {
  return formatMauritiusDateTime(line.startsAt);
}

export default async function QuotePage({
  params,
  searchParams,
}: {
  params: Promise<{ ref: string }>;
  /** `?t=` repeated (`?t=a&t=b`) arrives as an ARRAY, so the type is not narrowed to a string here. */
  searchParams: Promise<{ t?: string | string[]; just_paid?: string | string[] }>;
}) {
  const { ref } = await params;
  const { t, just_paid: justPaidParam } = await searchParams;

  // A hand-built or pre-cookie `?t=` link: bounce it through the open route rather than render a page
  // whose URL carries a bearer credential. `redirect()` throws before any HTML exists, so nothing is
  // rendered, no GTM tag loads, and no `window.location.href` is ever set to this URL.
  //
  // FIRST, before the locale bounce below: that one drops the query string, so reordering these two
  // would strip the token off `/fr/quotes/{ref}?t=…` and land the guest on a 404.
  if (typeof t === 'string' && t.length > 0) redirect(quoteOpenPath(ref, t));

  // ONE CLICK ON THE LANGUAGE BUTTON WOULD OTHERWISE 404 THIS PAGE. GygHeader's PrefsButton calls
  // PreferencesProvider.setLanguage → `router.push(localePath('fr', pathname))`, and `localePath` has
  // no allow-list, so this page gets the prefix like any other. The link-token cookie is scoped
  // `Path=/quotes/{ref}` (RFC 6265 §5.3 path-matching), so it is NOT sent to `/fr/quotes/{ref}`;
  // middleware rewrites that back here, `cookies()` comes up empty and the page 404s a live quote
  // whose only recovery is the emailed link. Bounce to the canonical path instead — the redirected
  // request IS under /quotes/{ref}, so the cookie is sent. Matching this page's deliberate
  // English-only stance (see the header note), which is also why widening the cookie's Path is the
  // weaker fix: it would need a third cookie per locale added.
  const urlLocale = (await headers()).get(LOCALE_HEADER);
  if (isLocale(urlLocale) && urlLocale !== DEFAULT_LOCALE) redirect(quotePagePath(ref));

  const token = (await cookies()).get(QUOTE_TOKEN_COOKIE)?.value ?? '';
  const quote = await resolveQuoteForToken(ref, token);
  if (!quote) notFound();

  const converted = quote.convertedAt !== null;
  // WHAT THE GUEST IS TOLD ABOUT THEIR MONEY COMES FROM THE BOOKING, never from the URL: the booking's
  // own status and payment_state, read alongside the quote. See quotePaymentReceived.
  const paymentReceived = quotePaymentReceived(quote);
  // …and whether it stayed. `refunded` / `partially_refunded` are inside `paymentReceived` on
  // purpose — a refunded booking must never be shown a live charge affordance — but they are not the
  // thank-you either: this is the ONE record a guest with no account can see, and thanking someone
  // for a payment we have already given back, while promising a confirmation email, reads as the
  // booking still being on. Null for every ordinary paid booking.
  const refundState = quoteRefundState(quote);
  // The guest has just come back from the card form. EmbeddedCheckout sets this whenever it could not
  // confirm the payment itself — which for a quote guest is ALWAYS, since /api/v1/payments/sync needs
  // a bearer token and they have no account — so it means "a card was submitted", never "it worked":
  // a declined card and an abandoned 3-D Secure step arrive back carrying the identical `1`. It is
  // therefore used for ONE thing only — the wording of the wait, for a guest who has a payment in
  // flight rather than one that never started.
  const justPaid = typeof justPaidParam === 'string' && justPaidParam.length > 0;

  return (
    <>
      <GygHeader sticky showSearch={false} />
      <main className="min-h-[60vh] bg-white">
        <div className="mx-auto max-w-2xl px-6 py-10">
          <h1 className="font-display text-2xl font-semibold text-ink">Your quote {quote.ref}</h1>
          <p className="mt-2 text-sm text-ink-muted">
            Hi {quote.customerName}, here is the quote you asked us for.
          </p>

          {quote.introNote && (
            <p className="mt-5 whitespace-pre-wrap text-sm leading-relaxed text-ink">
              {quote.introNote}
            </p>
          )}

          <ul className="mt-7 border-t border-ink/10">
            {quote.items.map((line) => {
              const when = lineWhen(line);
              return (
                <li key={line.position} className="border-b border-ink/10 py-3">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <p className="text-sm font-medium text-ink">{lineLabel(line)}</p>
                      {when && <p className="mt-0.5 text-[12.5px] text-ink-muted">{when}</p>}
                      {line.quantity > 1 && (
                        <p className="mt-0.5 text-[12.5px] text-ink-muted">
                          {line.quantity} × {money(quote.currency, line.unitAmountMinor)}
                        </p>
                      )}
                    </div>
                    <p className="whitespace-nowrap text-sm text-ink">
                      {money(quote.currency, line.subtotalMinor)}
                    </p>
                  </div>
                  {/* The transfer is part of the total, so it is itemised under its line as the email
                      does — otherwise the lines add up to less than the Total printed below them. */}
                  {line.transportFareMinor > 0 && (
                    <div className="mt-1 flex items-start justify-between gap-4 pl-3 text-[12.5px] text-ink-muted">
                      <p>Round-trip transfer</p>
                      <p className="whitespace-nowrap">
                        {money(quote.currency, line.transportFareMinor)}
                      </p>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          <div className="flex items-center justify-between gap-4 py-3">
            <p className="text-[15px] font-bold text-ink">Total</p>
            <p className="whitespace-nowrap text-[15px] font-bold text-ink">
              {money(quote.currency, quote.totalMinor)}
            </p>
          </div>
          <p className="text-[12.5px] text-ink-muted">
            Valid until {quote.validUntil}. Nothing is reserved until the quote is paid.
          </p>

          {/* WHAT IS DUE NOW. api_convert_quote charges only round(total × deposit_bps / 10000) for a
              deposit quote — or, for a per_date quote, the FIRST activity date's sum — so without this
              the guest reads a total, presses Pay, and is asked for a figure the page never named.
              Hidden once the money has arrived: "pay X to confirm" is stale the moment it has been
              paid. The per_date branch shows the whole schedule, because that IS the offer being
              accepted; the schedule's "due now" is the exact figure the card is charged. */}
          {!paymentReceived &&
            (quote.paymentMode === 'per_date' && quote.schedule.length >= 1 ? (
              <div className="mt-4 rounded-xl border border-teal/25 bg-teal/5 p-4">
                <p className="text-[11px] font-bold uppercase tracking-wider text-teal-dark">
                  Payment schedule
                </p>
                <p className="mt-1 text-[15px] font-bold text-ink">
                  {quote.schedule.length === 1
                    ? `Pay ${money(quote.currency, quote.totalMinor)} to confirm your booking.`
                    : `Pay ${money(
                        quote.currency,
                        quote.schedule[0]!.amountMinor,
                      )} now to confirm — this secures every seat.`}
                </p>
                {quote.schedule.length > 1 && (
                  <>
                    <p className="mt-2 text-[13px] text-ink-muted">
                      The rest is collected before each activity:
                    </p>
                    <ul className="mt-1.5 space-y-1">
                      {quote.schedule.slice(1).map((inst) => (
                        <li
                          key={inst.seq}
                          className="flex items-center justify-between gap-4 text-[13px]"
                        >
                          <span className="text-ink-muted">
                            before {formatScheduleDate(inst.dueOn)}
                          </span>
                          <span className="whitespace-nowrap font-medium text-ink">
                            {money(quote.currency, inst.amountMinor)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            ) : (
              <div className="mt-4 rounded-xl border border-teal/25 bg-teal/5 p-4">
                <p className="text-[11px] font-bold uppercase tracking-wider text-teal-dark">
                  {isPayInFull(quote.depositBps) ? 'Payment' : 'Deposit to confirm'}
                </p>
                <p className="mt-1 text-[15px] font-bold text-ink">
                  {isPayInFull(quote.depositBps)
                    ? `Pay ${money(quote.currency, quote.totalMinor)} to confirm your booking.`
                    : `Pay ${money(
                        quote.currency,
                        depositMinorOf(quote.totalMinor, quote.depositBps),
                      )} now to confirm (${depositPercentLabel(quote.depositBps)} of the total).`}
                </p>
                {!isPayInFull(quote.depositBps) && (
                  <p className="mt-1 text-[13px] text-ink-muted">
                    The balance of{' '}
                    {money(quote.currency, balanceMinorOf(quote.totalMinor, quote.depositBps))} is
                    payable later.
                  </p>
                )}
              </div>
            ))}

          {/* THE MONEY REALLY ARRIVED — the booking says so, not the query string. This is the one
              state that may thank the guest, and the only one that may take the pay affordance away.
              The webhook is what set it (and the confirmation email + VAT invoice follow it), so the
              wording is "received, we're confirming it".

              AND WHETHER IT STAYED is a separate question, asked first. A refund is money that
              arrived and went back; the pay button stays off for it either way, but the guest is not
              waiting on a confirmation email and their booking is not going ahead unchanged. */}
          {paymentReceived ? (
            refundState ? (
              <div className="mt-7 rounded-xl border border-ink/15 bg-ink/[0.03] p-4">
                <p className="text-sm font-bold text-ink">
                  {refundState === 'refunded'
                    ? 'Your payment was received, and has since been refunded.'
                    : 'Your payment was received, and part of it has been refunded.'}
                </p>
                <p className="mt-1 text-[13px] leading-relaxed text-ink-muted">
                  The refund goes back to the card you paid with, and your bank can take a few
                  working days to show it. If that is not what you expected, reply to the email we
                  sent you and we will look into it.
                </p>
              </div>
            ) : (
              <div className="mt-7 rounded-xl border border-teal/30 bg-teal/5 p-4">
                <p className="text-sm font-bold text-ink">
                  Thank you — your payment has been received.
                </p>
                <p className="mt-1 text-[13px] leading-relaxed text-ink-muted">
                  We are confirming it now, and your confirmation email is on its way. There is
                  nothing else for you to do.
                </p>
                {/* THE ONE WAY A GUEST WITH NO ACCOUNT REACHES THEIR OWN DOCUMENT. Every other
                    customer-facing PDF route is behind `requireUser` plus an RLS read whose policy
                    is `user_id = auth.uid() or is_staff()`, which an ownerless quote booking can
                    never satisfy. This link is authenticated by the SAME link-token cookie that
                    authorised the payment — it is scoped `Path=/api/v1/quotes/{ref}`, so the browser
                    attaches it here and nowhere else on the site. A plain <a>, not a fetch: the
                    response is a PDF the browser should hand straight to the download. */}
                <a
                  href={`/api/v1/quotes/${quote.ref}/receipt`}
                  className="mt-3 inline-block text-[13px] font-medium text-teal underline underline-offset-2 hover:text-teal-dark"
                >
                  Download your invoice &amp; receipt (PDF)
                </a>
              </div>
            )
          ) : (
            <>
              {/* STRAIGHT OFF THE CARD FORM, WITH NOTHING TO SHOW FOR IT YET. Either the payment is
                  still settling (the webhook lands a moment later) or the card was declined / the
                  3-D Secure step was abandoned — and this page cannot tell those apart, so it says
                  exactly that instead of picking one. The pay button stays: for the declined guest it
                  is the only way left to pay, and it is a quote link they can come back to. */}
              {justPaid ? (
                <div className="mt-7 rounded-xl border border-gold/30 bg-gold/5 p-4">
                  <p className="text-sm font-bold text-ink">Your payment has not completed yet.</p>
                  <p className="mt-1 text-[13px] leading-relaxed text-ink-muted">
                    If your bank has taken it, it can take a moment to reach us — reload this page
                    in a minute and it will say so. If it did not go through, you can try again
                    below.
                  </p>
                </div>
              ) : (
                /* An ACCEPTED quote must not present an unqualified "Accept & pay". The link gets
                   forwarded — to a partner, to a travel agent — and gets reopened by the guest after
                   paying; a live payment CTA there invites a second attempt whose only answer is a
                   refusal. The button stays, as a secondary action, because api_convert_quote's
                   re-arm branch is a real recovery route for a booking that died unpaid. */
                converted && (
                  <div className="mt-7 rounded-xl border border-gold/30 bg-gold/5 p-4">
                    <p className="text-sm font-bold text-ink">
                      You have accepted this quote — a booking has been created.
                    </p>
                    <p className="mt-1 text-[13px] leading-relaxed text-ink-muted">
                      We have not received a payment for it yet, so if your payment did not go
                      through, you can still complete it below.
                    </p>
                  </div>
                )
              )}

              <div className="mt-7">
                <QuotePayButton quoteRef={quote.ref} converted={converted} />
              </div>
            </>
          )}

          <p className="mt-6 text-[13px] leading-relaxed text-ink-muted">
            Something to change? Reply to the email we sent you, or contact us at{' '}
            <a href={`mailto:${SITE.email}`} className="font-medium text-teal hover:text-teal-dark">
              {SITE.email}
            </a>{' '}
            or{' '}
            {/* A real link, as on every other page: a bare number is what iPhone Safari rewrites into
                its own <a> before hydration (React error #418). */}
            <a
              href={`tel:${SITE.phone.replace(/\s+/g, '')}`}
              className="font-medium text-teal hover:text-teal-dark"
            >
              {SITE.phone}
            </a>
            .
          </p>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
