import { z } from 'zod';
import type { ServiceContext } from './context';
import { callRpc } from './rpc';
import type {
  NotificationAttachment,
  NotificationMessage,
  NotificationProvider,
} from '@/lib/notifications/types';
import { loadBookingForReceipt, loadLatestAppliedChange } from './receipt';
import { buildInvoice } from '@/lib/invoice/model';
import { renderInvoicePdf } from '@/lib/invoice/pdf';
import {
  escapeHtml,
  renderConfirmationEmail,
  type ConfirmationChangeSummary,
} from '@/lib/email/booking-confirmation';
import { renderChangeAppliedNotice } from '@/lib/email/booking-change';
import { renderReviewRequestEmail } from '@/lib/email/review-request';
import { renderCheckoutRecoveryEmail } from '@/lib/email/checkout-recovery';
import { localiseHref } from '@/lib/i18n/routing';
import { isLocale } from '@/lib/i18n/config';
import { renderPickupConfirmedEmail, renderPickupReminderEmail } from '@/lib/email/pickup';
import { renderGuestLinkEmail } from '@/lib/email/guest-link';
import { guestBookingUrl } from './guest';
import { guestEmailKey } from '@/lib/guest/email-key';
import {
  renderInstallmentReminderEmail,
  renderOwnerInstallmentOverdueEmail,
} from '@/lib/email/quote';
import { mintInstallmentToken } from '@/lib/quotes/installment-token';
import { renderLeadEnquiryEmail } from '@/lib/email/lead-enquiry';
import { INVOICE_BUSINESS } from '@/lib/invoice/business';
import { SITE } from '@/lib/seo/site';
import { getServerEnv } from '@/lib/config/env';
import { getLog } from '@/lib/log';

const nlog = getLog('notifications');

const claimedSchema = z.array(
  z.object({
    id: z.string(),
    channel: z.enum(['email', 'whatsapp', 'telegram']),
    recipient: z.string(),
    template: z.string(),
    payload: z.record(z.string(), z.unknown()).default({}),
    /** Set on booking_confirmation / booking_refunded rows; null for ad-hoc notifications. */
    bookingId: z.string().nullable().default(null),
  }),
);

/**
 * Base64-encode bytes on the edge runtime. `btoa(String.fromCharCode(...bytes))` spreads the whole
 * array as call arguments and overflows the stack for a multi-KB PDF, so we build the binary string in
 * fixed-size chunks first, then btoa once. No Node Buffer (unavailable on the edge runtime).
 */
function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const CHUNK = 0x8000; // 32 KB — well under the arg-count limit, few iterations for a 1-page PDF
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, i + CHUNK);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Enrich a `booking_confirmation` message in place: load the booking + payment, build the invoice
 * model, render the branded HTML email, and attach the invoice/receipt PDF. A PDF-render failure is
 * swallowed (HTML-only send) so a paid customer still gets their confirmation; a booking-load failure
 * propagates so the send is retried rather than mailing a blank email.
 */
async function enrichBookingConfirmation(
  ctx: ServiceContext,
  message: NotificationMessage & { bookingId: string | null },
): Promise<void> {
  if (!message.bookingId) {
    throw new Error('booking_confirmation: missing bookingId on the outbox row');
  }
  const { booking, payment } = await loadBookingForReceipt(ctx, message.bookingId);

  // A 'deposit_receipt' is PINNED to render as a receipt for the balance owed at ENQUEUE time (carried on
  // the outbox payload), never the live balance. If the balance clears before this row drains, the live
  // balance_due_minor would read 0 and this would silently upgrade into a duplicate full PAID invoice —
  // and the guest would never receive their deposit receipt. A booking_confirmation keeps the live
  // balance (0 by the time it fires), so the full invoice always renders paid-in-full.
  const depositReceiptBalance =
    message.template === 'deposit_receipt' && typeof message.payload.balanceDueMinor === 'number'
      ? message.payload.balanceDueMinor
      : null;
  const bookingForModel =
    depositReceiptBalance != null
      ? { ...booking, balanceDueMinor: depositReceiptBalance }
      : booking;

  // The CHARGE snapshot, for the same reason as the balance one: an installment receipt carries the
  // cumulative charge AS OF that installment on the payload, so it stays consistent with its snapshotted
  // Amount paid / Balance due even if it drains after a later installment lowered the live charge that
  // api_booking_receipt sums. Absent on a plain deposit receipt / the full invoice → live charge, unchanged.
  const chargedSnapshot =
    message.template === 'deposit_receipt' && typeof message.payload.chargedAmountMinor === 'number'
      ? message.payload.chargedAmountMinor
      : null;
  const paymentForModel =
    chargedSnapshot != null ? { ...payment, chargedAmountMinor: chargedSnapshot } : payment;

  // Deterministic issue date: the card's paid timestamp, else the drain's injected clock (never an
  // ungoverned new Date()) so tests stay reproducible.
  const issuedAt = payment.paidAt ?? ctx.now().toISOString();
  const model = buildInvoice(bookingForModel, { ...paymentForModel, issuedAt }, INVOICE_BUSINESS);
  // A per-date INSTALLMENT receipt (notify_balance_paid sets `installment` on the payload): the email +
  // PDF read "payment received" / "PART PAID" instead of "deposit". Only meaningful with a balance owed.
  if (message.payload.installment === true) {
    model.installment = true;
  }

  // A tour-change confirmation (upgrade-settled/level applying booking_changed, or the follow-up
  // booking_change_refunded once a downgrade's refund is recorded) gets the "Previously → Now →
  // Difference" fragment spliced into the SAME invoice email — reloaded live via
  // api_booking_change_history, never from the outbox payload (booking_change_refunded's payload is
  // deliberately thin and carries none of this). Skipped for every other template: zero added cost
  // on the ordinary booking_confirmation/deposit_receipt path, which is the overwhelming majority of
  // sends.
  let change: ConfirmationChangeSummary | undefined;
  if (message.template === 'booking_changed' || message.template === 'booking_change_refunded') {
    const entry = await loadLatestAppliedChange(ctx, message.bookingId);
    if (entry) {
      change = {
        fromActivityTitle: entry.fromActivityTitle ?? 'your previous tour',
        fromOptionName: entry.fromOptionName ?? null,
        fromStartsAt: entry.fromStartsAt ?? null,
        fromTotalEur: entry.fromTotalMinor / 100,
        toActivityTitle: entry.toActivityTitle ?? model.booking.activityTitle,
        toOptionName: entry.toOptionName ?? null,
        toStartsAt: entry.toStartsAt ?? null,
        toTotalEur: entry.toTotalMinor / 100,
        differenceEur: entry.differenceMinor / 100,
        refundStatus:
          entry.differenceMinor >= 0 ? 'none' : entry.refundedAt ? 'refunded' : 'pending',
        refundedAt: entry.refundedAt ?? null,
      };
    }
  }

  const guestUrl = await guestBookingUrl(ctx, model.booking.ref);
  const bookingUrl = guestUrl ?? `${SITE.url}/bookings/${model.booking.ref}`;
  const email = renderConfirmationEmail(model, bookingUrl, change, guestUrl !== null);
  message.subject = email.subject;
  message.html = email.html;
  message.text = email.text;

  // The invoice/receipt rides as a PDF (best-effort; a render error never blocks the email). The airport-
  // transfer e-voucher is deliberately NOT attached — it's offered as a secure LINK to the auth-gated
  // booking page (see renderConfirmationEmail), so heuristic mail-scanners have no voucher PDF to false-
  // positive on. The voucher is still generated on demand at /api/v1/bookings/:ref/voucher and is
  // downloadable from that page.
  const attachments: NotificationAttachment[] = [];
  try {
    const bytes = await renderInvoicePdf(model);
    attachments.push({
      filename: `invoice-${model.invoiceNumber}.pdf`,
      content: bytesToBase64(bytes),
      contentType: 'application/pdf',
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'pdf render failed';
    nlog.error('invoice_pdf_render_failed', {
      id: message.id,
      invoiceNumber: model.invoiceNumber,
      reason,
    });
  }
  if (attachments.length) message.attachments = attachments;
}

/**
 * Owner-alert rows are enqueued with the literal recipient sentinel 'owner' (the DB never stores the
 * owner's personal contact detail). Resolve it here at send time: email falls back to the site inbox,
 * WhatsApp has no safe fallback so an unset number FAILS LOUDLY (visible in the outbox) instead of
 * silently messaging nobody.
 */
function resolveOwnerRecipient(message: NotificationMessage): void {
  if (message.recipient !== 'owner') return;
  const env = getServerEnv();
  if (message.channel === 'email') {
    message.recipient = env.OWNER_NOTIFY_EMAIL ?? SITE.email;
  } else if (message.channel === 'telegram') {
    if (!env.TELEGRAM_OWNER_CHAT_ID) {
      throw new Error('owner telegram chat id not configured (set TELEGRAM_OWNER_CHAT_ID)');
    }
    message.recipient = env.TELEGRAM_OWNER_CHAT_ID;
  } else {
    if (!env.OWNER_WHATSAPP_TO) {
      throw new Error('owner whatsapp number not configured (set OWNER_WHATSAPP_TO)');
    }
    message.recipient = env.OWNER_WHATSAPP_TO;
  }
}

/**
 * Enrich an `owner_new_booking` / `owner_refund_pending` alert in place: one glance tells the owner who booked what, when,
 * for how many (down to the age-band mix and any child seat, which decide what has to be in the vehicle),
 * and for how much — plus the admin deep-link. The email gets subject/text/html; the
 * WhatsApp row gets the same summary as `text` (the WhatsApp provider sends text/template only).
 * A booking-load failure propagates so the alert retries rather than sending a blank one.
 */
async function enrichOwnerNewBooking(
  ctx: ServiceContext,
  message: NotificationMessage & { bookingId: string | null },
): Promise<void> {
  if (!message.bookingId) {
    throw new Error('owner_new_booking: missing bookingId on the outbox row');
  }
  const { booking, payment } = await loadBookingForReceipt(ctx, message.bookingId);
  const pax = booking.items.reduce((s, i) => s + (i.pax ?? i.quantity), 0);
  const when = booking.when ? booking.when.slice(0, 10) : 'date TBC';
  // The CARD amount rides along with the EUR total whenever the charge currency differs (MUR since
  // 2026-07-30): the owner refunds BY HAND in the Peach dashboard, where the transaction is MUR — an
  // alert quoting only the euro figure invites refunding the wrong number.
  const chargedNote =
    payment.chargedCurrency.toUpperCase() !== 'EUR' && payment.chargedAmountMinor > 0
      ? ` (card: ${payment.chargedCurrency} ${(payment.chargedAmountMinor / 100).toFixed(2)})`
      : '';
  const total = `€${booking.totalEur.toFixed(2)}${chargedNote}`;
  // A deposit booking (part-paid) — tell the owner what actually LANDED vs what is still owed, so the
  // full order value is not misread as "the whole amount was taken". balanceDueMinor is 0 for every
  // ordinary fully-paid booking, so this note is absent there.
  const balanceDueMinor = booking.balanceDueMinor ?? 0;
  const depositNote =
    balanceDueMinor > 0
      ? ` [DEPOSIT: €${(booking.totalEur - balanceDueMinor / 100).toFixed(2)} paid, €${(balanceDueMinor / 100).toFixed(2)} balance due]`
      : '';
  const what = booking.activityTitle || 'a booking';
  // Item-less bookings (rare custom itineraries) have no headcount — omit the guests clause rather
  // than announcing "0 guests".
  const guests = pax > 0 ? `${pax} ${pax === 1 ? 'guest' : 'guests'}, ` : '';
  const refund = message.template === 'owner_refund_pending';
  const line = refund
    ? `${booking.customerName || 'A guest'}'s PAID booking of ${what} on ${when} — ${guests}${total} ` +
      `(ref ${booking.ref}) needs a refund in Peach (oversell race or paid after expiry).`
    : `${booking.customerName || 'A guest'} booked ${what} on ${when} — ${guests}${total} (ref ${booking.ref})${depositNote}.`;
  const adminUrl = `${SITE.url}/admin/bookings?q=${encodeURIComponent(booking.ref)}`;

  // The age-band MIX, which the bare headcount hides: "4 guests" and "2 × Adult · 1 × Child · 1 × Infant"
  // are very different run sheets (car seats, life jackets, child portions, who may not swim). Per-person
  // lines carry the band in `priceLabel` — one row per band, `quantity` = that band's headcount. A
  // vehicle/bracket booking is instead ONE row with `pax` set, so it's skipped: "1 × Standard car" is a
  // fare line, not a party mix.
  const bands = booking.items
    .filter((i) => i.pax == null && i.quantity > 0)
    .map((i) => `${i.quantity} × ${i.priceLabel}`)
    .join(' · ');

  // Child seats reach us from TWO places, and either one alone can be the whole request: tour/planner
  // bookings carry a seat COUNT (`childSeats`), while the airport-transfer form asks for a seat as a
  // toggle + the child's AGE and leaves the count at 0 — so an age with no count still means "fit a seat".
  const seatCount = booking.childSeats ?? 0;
  const seatAge = booking.transfer?.childSeatAge ?? null;
  const agedNote = seatAge != null ? ` · child aged ${seatAge}` : '';
  // Chat wording (self-describing, no label alongside it) vs the email's label/value row.
  const seatChatNote =
    seatCount > 0
      ? `${seatCount} child seat${seatCount === 1 ? '' : 's'}${agedNote}`
      : seatAge != null
        ? `child seat requested${agedNote}`
        : '';
  const seatRow =
    seatCount > 0
      ? { label: seatCount === 1 ? 'Child seat' : 'Child seats', value: `${seatCount}${agedNote}` }
      : seatAge != null
        ? { label: 'Child seat', value: `requested${agedNote}` }
        : null;

  // The optional supplements are the add-ons the owner has to BUY IN ahead of the trip — nobody
  // finds two lobsters on the morning of the departure — so they belong in the alert, not only in
  // the admin drawer. Labels come from the booking's own snapshot rows.
  const suppNote = (booking.supplements ?? [])
    .filter((s) => s.qty > 0 && s.name)
    .map((s) => `${s.qty} × ${s.name}`)
    .join(' · ');

  // Chat channels (WhatsApp / Telegram) take the same one-glance text — no HTML, no PDF — plus the party
  // mix and any child seat (what the owner has to PREPARE), then the phone number when there is one,
  // since that's the fastest way to reach a guest from a phone in hand.
  if (message.channel === 'whatsapp' || message.channel === 'telegram') {
    const bandLine = bands ? `\n👥 ${bands}` : '';
    const seatLine = seatChatNote ? `\n🧒 ${seatChatNote}` : '';
    const suppLine = suppNote ? `\n🍽️ ${suppNote}` : '';
    const phoneLine = booking.customerPhone ? `\n📞 ${booking.customerPhone}` : '';
    message.text = `${refund ? '⚠️ Refund needed' : '🔔 New paid booking'}\n${line}${bandLine}${seatLine}${suppLine}${phoneLine}\n${adminUrl}`;
    return;
  }

  // Everything beyond name/email that helps the owner actually prepare for, reach, or serve the guest:
  // what to PREPARE first (the party mix, any child seat), then the phone, then pickup/dropoff, then —
  // for airport/hotel transfers — the driver's run-sheet fields (already loaded onto `booking.transfer`
  // for the customer's own voucher, just never shown to the owner before). Built as label/value pairs so
  // the plain-text and HTML branches can't drift apart.
  const tr = booking.transfer;
  const details: Array<{ label: string; value: string }> = [];
  if (bands) details.push({ label: 'Party', value: bands });
  if (seatRow) details.push(seatRow);
  if (suppNote) details.push({ label: 'Supplement', value: suppNote });
  if (booking.customerPhone) details.push({ label: 'Phone', value: booking.customerPhone });
  if (booking.pickupLocation) details.push({ label: 'Pick-up', value: booking.pickupLocation });
  if (booking.dropoffLocation) details.push({ label: 'Drop-off', value: booking.dropoffLocation });
  if (tr?.roomOrCabin) details.push({ label: 'Room/cabin', value: tr.roomOrCabin });
  // Luggage decides which vehicle goes out, so it belongs next to the seat count, not just on the voucher.
  if (tr?.luggageDetails) details.push({ label: 'Luggage', value: tr.luggageDetails });
  if (tr && (tr.flightNumber || tr.arrivalTime)) {
    details.push({
      label: 'Arrival flight',
      value: [tr.flightNumber, tr.arrivalTime].filter(Boolean).join(' · '),
    });
  }
  if (tr && (tr.departureFlightNumber || tr.returnDate || tr.returnTime)) {
    details.push({
      label: 'Departure',
      value: [tr.departureFlightNumber, [tr.returnDate, tr.returnTime].filter(Boolean).join(' ')]
        .filter(Boolean)
        .join(' · '),
    });
  }
  if (tr?.travellerCountry) details.push({ label: 'Country', value: tr.travellerCountry });
  if (tr?.specialNotes) details.push({ label: 'Notes', value: tr.specialNotes });

  message.subject = refund
    ? `Action needed: refund ${booking.ref} — ${what} · ${total}`
    : `New paid booking — ${what} · ${when} · ${total}`;
  message.text = [
    line,
    '',
    `Customer: ${booking.customerName} · ${booking.customerEmail}`,
    ...details.map((d) => `${d.label}: ${d.value}`),
    `Open in admin: ${adminUrl}`,
    '',
    'Belle Mare Tours (internal alert)',
  ].join('\n');
  // Every interpolated value below is customer-supplied free text (name, phone, pickup notes, special
  // requests…) landing in an HTML email an owner opens in a normal mail client — escape it so a hostile
  // booking field can never break the layout or inject markup (same rule booking-confirmation.ts follows).
  const detailRows = details
    .map(
      (d) =>
        `<tr><td style="padding:2px 14px 2px 0;color:#5c6b6a">${escapeHtml(d.label)}</td><td>${
          d.label === 'Phone'
            ? `<a href="tel:${escapeHtml(d.value)}" style="color:#0E8C92;text-decoration:none">${escapeHtml(d.value)}</a>`
            : escapeHtml(d.value)
        }</td></tr>`,
    )
    .join('');
  message.html = `
    <div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#11201f;line-height:1.5">
      <h2 style="margin:0 0 12px;color:#0B5C63">${refund ? 'Refund needed' : 'New paid booking'}</h2>
      <p style="margin:0 0 14px">${escapeHtml(line)}</p>
      <table style="border-collapse:collapse;font-size:14px" cellpadding="0">
        <tr><td style="padding:2px 14px 2px 0;color:#5c6b6a">Reference</td><td><b>${escapeHtml(booking.ref)}</b></td></tr>
        <tr><td style="padding:2px 14px 2px 0;color:#5c6b6a">Tour</td><td>${escapeHtml(booking.activityTitle)}</td></tr>
        <tr><td style="padding:2px 14px 2px 0;color:#5c6b6a">Date</td><td>${escapeHtml(when)}</td></tr>
        <tr><td style="padding:2px 14px 2px 0;color:#5c6b6a">Guests</td><td>${pax}</td></tr>
        <tr><td style="padding:2px 14px 2px 0;color:#5c6b6a">Total</td><td><b>${escapeHtml(total)}</b></td></tr>
        <tr><td style="padding:2px 14px 2px 0;color:#5c6b6a">Customer</td><td>${escapeHtml(booking.customerName)} · ${escapeHtml(booking.customerEmail)}</td></tr>
        ${detailRows}
      </table>
      <p style="margin:16px 0 0"><a href="${adminUrl}" style="background:#0E8C92;color:#fff;text-decoration:none;padding:10px 18px;border-radius:10px;display:inline-block">Open in admin</a></p>
    </div>`;
}

/**
 * Owner alert when a guest moves themselves to a different date — the run sheet changed.
 *
 * Unlike {@link enrichOwnerNewBooking} this loads nothing: the outbox payload already carries the ref,
 * the name and both dates, so there is no DB round-trip and no failure mode that could strand the row.
 * Chat channels MUST get `message.text` here — the Telegram provider sends `message.text` verbatim and
 * would otherwise deliver the bare string "Belle Mare Tours — owner_date_changed".
 */
function enrichOwnerDateChanged(message: NotificationMessage & { bookingId: string | null }): void {
  if (message.channel !== 'whatsapp' && message.channel !== 'telegram') return;
  const p = message.payload;
  const ref = typeof p.ref === 'string' ? p.ref : '';
  const who = typeof p.customerName === 'string' && p.customerName ? p.customerName : 'A guest';
  // Slots are materialised at noon Mauritius (08:00 UTC), so the UTC date is the Mauritius date.
  const day = (v: unknown): string =>
    typeof v === 'string' && v.length >= 10 ? v.slice(0, 10) : '?';
  const adminUrl = `${SITE.url}/admin/bookings?q=${encodeURIComponent(ref)}`;
  // Same three-line shape as the other owner alerts: headline / one sentence / bare URL last.
  // No parse_mode is set on the Telegram send, so this is plain text — no markdown.
  message.text = `📅 Date changed\n${who} moved booking ${ref} from ${day(p.previousStartsAt)} to ${day(p.startsAt)}.\n${adminUrl}`;
}

/**
 * Review-request email. Payload-only — the enqueue sweep already embedded activityTitle and
 * customerName at insert time (mirroring enrichOwnerDateChanged's no-DB-load pattern), so this is a
 * pure, synchronous render. The Google button is ALWAYS present — see renderReviewRequestEmail.
 */
function enrichReviewRequest(message: NotificationMessage): void {
  const p = message.payload;
  const token = typeof p.token === 'string' ? p.token : '';
  const activityTitle = typeof p.activityTitle === 'string' ? p.activityTitle : 'your trip';
  const customerName =
    typeof p.customerName === 'string' && p.customerName ? p.customerName : 'there';
  // The guest's stored booking locale (Task 15), carried on the payload by api_enqueue_review_invites
  // — this is sent days later by a cron sweep, off-request, so it's the only correct language source.
  const locale = typeof p.locale === 'string' ? p.locale : null;
  const email = renderReviewRequestEmail({
    customerName,
    activityTitle,
    siteReviewUrl: `${SITE.url}/reviews/write?token=${encodeURIComponent(token)}`,
    googleReviewUrl: SITE.googleReview,
    locale,
  });
  message.subject = email.subject;
  message.html = email.html;
  message.text = email.text;
}

/**
 * The one checkout-recovery email (20261017000100). Payload-only and synchronous, like
 * enrichReviewRequest: api_enqueue_checkout_recovery embedded the activity, first slot, locale and the
 * opt-out token. "Book again" goes to the activity page — a fresh hold and checkout — and never to
 * anything carrying the expired booking's ref.
 */
function enrichCheckoutRecovery(message: NotificationMessage): void {
  const p = message.payload;
  const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
  const locale = isLocale(str(p.locale)) ? (str(p.locale) as 'en' | 'fr') : 'en';
  const slug = str(p.activitySlug) ?? '';
  const path = slug === 'airport-transfer' ? '/airport-transfers' : `/activities/${slug}`;
  const email = renderCheckoutRecoveryEmail({
    customerName: str(p.customerName) ?? 'there',
    activityTitle: str(p.activityTitle) ?? 'your trip',
    startsAt: str(p.startsAt),
    bookAgainUrl: `${SITE.url}${localiseHref(locale, path)}`,
    stopUrl: `${SITE.url}/reminders/stop?t=${encodeURIComponent(str(p.token) ?? '')}`,
    locale,
  });
  message.subject = email.subject;
  message.html = email.html;
  message.text = email.text;
}

/**
 * Website-enquiry alert (the ContactFloat form, the /contact form, the activity InquiryWidget — every
 * `leads` insert). Payload-only and synchronous, like enrichReviewRequest: the insert trigger already
 * embedded the name, contact, message, page and activity title, so there is no DB round-trip and no
 * failure mode that could strand the row.
 */
function enrichOwnerNewLead(message: NotificationMessage): void {
  const p = message.payload;
  const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
  const email = renderLeadEnquiryEmail({
    name: str(p.name) ?? '',
    contact: str(p.contact) ?? '',
    message: str(p.message),
    pageUrl: str(p.pageUrl),
    activityTitle: str(p.activityTitle),
    preferredDate: str(p.preferredDate),
    partySize: typeof p.partySize === 'number' ? p.partySize : null,
    source: str(p.source),
  });
  message.subject = email.subject;
  message.html = email.html;
  message.text = email.text;
}

/**
 * The downgrade's immediate, PDF-less notice. Payload-only and synchronous, like enrichReviewRequest:
 * notify_booking_change_applied already embeds every field this needs directly in the outbox payload
 * (fromActivityTitle, toActivityTitle, both totals, the difference), so there is no DB round-trip.
 *
 * This must NEVER route through enrichBookingConfirmation/the invoice pipeline: `paid_minor` still
 * reflects the OLD, higher amount at this instant (the refund is a later, separate,
 * api_record_change_refund step), so a full invoice sent now would show paid > total.
 */
function enrichBookingChangeNotice(message: NotificationMessage): void {
  const p = message.payload;
  const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
  const num = (v: unknown): number => (typeof v === 'number' ? v : 0);
  const currency = 'EUR';
  const email = renderChangeAppliedNotice({
    customerName: str(p.customerName) ?? 'there',
    ref: str(p.ref) ?? '',
    locale: typeof p.locale === 'string' ? p.locale : null,
    summary: {
      currency,
      fromActivityTitle: str(p.fromActivityTitle) ?? 'your previous tour',
      fromOptionName: str(p.fromOptionName),
      fromStartsAt: str(p.fromStartsAt),
      fromTotalEur: num(p.fromTotalEur),
      toActivityTitle: str(p.toActivityTitle) ?? 'your new tour',
      toOptionName: str(p.toOptionName),
      toStartsAt: str(p.toStartsAt),
      toTotalEur: num(p.toTotalEur),
      differenceEur: num(p.differenceEur),
      // Always 'pending': this template only ever fires for a JUST-applied downgrade, before
      // api_record_change_refund has run (that follow-up is a different template — booking_changed
      // via booking_change_refunded — which reads live 'refunded' state instead).
      refundStatus: 'pending',
    },
  });
  message.subject = email.subject;
  message.html = email.html;
  message.text = email.text;
}

/**
 * The two guest emails of the late-pickup flow. Payload-only and synchronous, like
 * enrichReviewRequest: api_enqueue_pickup_reminders / notify_pickup_set embed the title, the name and
 * the booking's stored locale at insert time, so there is no DB round-trip and no failure mode that
 * could strand the row. Both are sent off-request (a cron sweep, or a webhook thread), which is
 * exactly why the locale has to come off the payload rather than the request context.
 */
function enrichPickupEmail(message: NotificationMessage): void {
  const p = message.payload;
  const str = (v: unknown): string => (typeof v === 'string' ? v : '');
  const ref = str(p.ref);
  const bookingUrl = str(p.bookingUrl) || `${SITE.url}/bookings/${ref}`;
  const customerName = str(p.customerName) || 'there';
  const activityTitle = str(p.activityTitle) || 'your trip';
  const locale = typeof p.locale === 'string' ? p.locale : null;

  const email =
    message.template === 'pickup_confirmed'
      ? renderPickupConfirmedEmail({
          customerName,
          activityTitle,
          pickupLocation: str(p.pickupLocation),
          bookingUrl,
          feeEur: typeof p.feeEur === 'number' ? p.feeEur : 0,
          locale,
        })
      : renderPickupReminderEmail({
          customerName,
          activityTitle,
          bookingUrl,
          hoursBefore: typeof p.hoursBefore === 'number' ? p.hoursBefore : 48,
          locale,
        });
  message.subject = email.subject;
  message.html = email.html;
  message.text = email.text;
}

/**
 * The answer to "Find my booking". The link is the one attachGuestBookingUrl put on the message; if the
 * booking stopped being a guest's between the request and this send, the plain page is the right one.
 */
function enrichGuestBookingLink(message: NotificationMessage): void {
  const p = message.payload;
  const str = (v: unknown): string => (typeof v === 'string' ? v : '');
  const ref = str(p.ref);
  const email = renderGuestLinkEmail({
    customerName: str(p.customerName) || 'there',
    ref,
    bookingUrl: str(p.bookingUrl) || `${SITE.url}/bookings/${ref}`,
    locale: typeof p.locale === 'string' ? p.locale : null,
  });
  message.subject = email.subject;
  message.html = email.html;
  message.text = email.text;
}

/**
 * The templates that link a customer to their booking, apart from the invoice family, which resolves
 * the link itself in enrichBookingConfirmation. A guest cannot sign in, so theirs must carry the signed
 * manage link. Minted here at send time and held on the in-memory message only: mark_notification never
 * writes the payload back, so no link token reaches notification_outbox.
 */
const BOOKING_LINK_TEMPLATES = new Set([
  'pickup_reminder',
  'pickup_confirmed',
  'booking_weather_disrupted',
  'booking_rescheduled',
  'booking_change_offer',
  'guest_booking_link',
]);

async function attachGuestBookingUrl(
  ctx: ServiceContext,
  message: NotificationMessage,
): Promise<void> {
  const ref = message.payload.ref;
  if (typeof ref !== 'string' || !ref) return;
  const bookingUrl = await guestBookingUrl(ctx, ref);
  if (bookingUrl) message.payload = { ...message.payload, bookingUrl };
}

/**
 * "Your reservation wasn't paid in time" is the wrong news for someone who has already booked again:
 * leaving the payment step releases the old booking, and the newer one may well be paid. Same test as
 * api_enqueue_checkout_recovery: any later booking under this address, in any status. Asked at send
 * time and never waited for, so someone who comes back after this still gets the email, which is what
 * brings some of them back. The row is left `cancelled`, so it never reads as sent.
 */
async function dropIfBookedAgain(
  ctx: ServiceContext,
  message: NotificationMessage & { bookingId: string | null },
): Promise<boolean> {
  const emailKey = guestEmailKey(message.recipient);
  if (!ctx.admin || !message.bookingId || !emailKey) return false;

  const { data: expired, error } = await ctx.admin
    .from('bookings')
    .select('created_at')
    .eq('id', message.bookingId)
    .maybeSingle();
  if (error) throw error;
  if (!expired) return false;

  const { data: later, error: laterError } = await ctx.admin
    .from('bookings')
    .select('customer_email')
    .gt('created_at', expired.created_at)
    // `ilike` only narrows the read. `_` and `%` are wildcards there, so the exact compare below decides.
    .ilike('customer_email', emailKey);
  if (laterError) throw laterError;
  if (!(later ?? []).some((b) => guestEmailKey(b.customer_email) === emailKey)) return false;

  const { error: cancelError } = await ctx.admin
    .from('notification_outbox')
    .update({ status: 'cancelled', last_error: 'customer booked again' })
    .eq('id', message.id);
  if (cancelError) throw cancelError;
  return true;
}

/**
 * The dated installment reminder — the one enrich step that is ASYNC, because the durable link's token
 * is a deterministic HMAC recomputed here (never persisted in the outbox). The SQL enqueuer supplies the
 * quote ref + booking id + seq; the token binds the booking id + seq, and the renderer builds the /open
 * URL from it so no raw token is ever rendered.
 */
async function enrichInstallmentReminder(message: NotificationMessage): Promise<void> {
  const p = message.payload;
  const str = (v: unknown): string => (typeof v === 'string' ? v : '');
  const num = (v: unknown): number => (typeof v === 'number' ? v : 0);
  const bookingId = str(p.bookingId);
  const quoteRef = str(p.quoteRef);
  const seq = num(p.seq);
  const token = await mintInstallmentToken(bookingId, seq);
  const email = renderInstallmentReminderEmail({
    ref: quoteRef,
    seq,
    linkToken: token,
    customerName: str(p.customerName),
    // Quote bookings are EUR (bookings.currency CHECK = 'EUR'); the payload omits it for that reason.
    currency: 'EUR',
    amountMinor: num(p.amountDueMinor),
    label: str(p.label),
  });
  message.subject = email.subject;
  message.html = email.html;
  message.text = email.text;
}

/** The owner's overdue-installment alert. Sync — no link, so no token to compute. */
function enrichOwnerInstallmentOverdue(message: NotificationMessage): void {
  const p = message.payload;
  const str = (v: unknown): string => (typeof v === 'string' ? v : '');
  const num = (v: unknown): number => (typeof v === 'number' ? v : 0);
  const email = renderOwnerInstallmentOverdueEmail({
    ref: str(p.ref),
    seq: num(p.seq),
    customerName: str(p.customerName),
    label: str(p.label),
    dueOn: str(p.dueOn),
    currency: 'EUR',
    amountMinor: num(p.amountDueMinor),
  });
  message.subject = email.subject;
  message.html = email.html;
  message.text = email.text;
}

export interface DrainResult {
  processed: number;
  sent: number;
  failed: number;
}

/**
 * Claim a batch of pending notifications, send each via the provider, and record the result.
 * Sending happens OUTSIDE the booking transaction (this is the out-of-band worker). A send that
 * throws leaves the row pending for retry until attempts run out.
 *
 * A `booking_confirmation` is enriched first (Step: invoice/receipt) into a fully pre-rendered HTML
 * message with the PDF attached; every other template flows through the provider's own template
 * rendering unchanged. `processed` counts a row dropped by {@link dropIfBookedAgain}; `sent` and
 * `failed` do not.
 */
export async function drainNotifications(
  ctx: ServiceContext,
  provider: NotificationProvider,
  limit = 20,
): Promise<DrainResult> {
  const claimed = await callRpc(ctx, 'claim_notifications', { limit });
  // Widen each row to a mutable NotificationMessage (the enrich step writes subject/html/text/attachments
  // in place) carrying the bookingId the loader needs.
  const messages: Array<NotificationMessage & { bookingId: string | null }> = claimedSchema
    .parse(claimed ?? [])
    .map((row) => ({ ...row }));
  let sent = 0;
  let failed = 0;
  for (const message of messages) {
    try {
      if (message.template === 'booking_expired' && (await dropIfBookedAgain(ctx, message))) {
        continue;
      }
      resolveOwnerRecipient(message);
      if (BOOKING_LINK_TEMPLATES.has(message.template)) await attachGuestBookingUrl(ctx, message);
      if (
        message.template === 'booking_confirmation' ||
        message.template === 'deposit_receipt' ||
        message.template === 'booking_changed' ||
        message.template === 'booking_change_refunded'
      ) {
        // booking_confirmation/deposit_receipt: buildInvoice carries balance_due_minor, so the email +
        // PDF present a DEPOSIT RECEIPT (balance owed) or the full PAID invoice (settled) off the data.
        // booking_changed/booking_change_refunded additionally splice in the "Previously → Now →
        // Difference" fragment (§3 of the change-history work) — both are safe to invoice-with-PDF at
        // this point: an upgrade has settled, a level move never touched payment state, and
        // booking_change_refunded only fires once the refund has actually landed.
        await enrichBookingConfirmation(ctx, message);
      } else if (message.template === 'booking_change_refund_pending') {
        enrichBookingChangeNotice(message);
      } else if (
        message.template === 'owner_new_booking' ||
        message.template === 'owner_refund_pending'
      ) {
        await enrichOwnerNewBooking(ctx, message);
      } else if (message.template === 'owner_date_changed') {
        enrichOwnerDateChanged(message);
      } else if (message.template === 'review_request') {
        enrichReviewRequest(message);
      } else if (message.template === 'checkout_recovery') {
        enrichCheckoutRecovery(message);
      } else if (message.template === 'owner_new_lead') {
        enrichOwnerNewLead(message);
      } else if (
        message.template === 'pickup_reminder' ||
        message.template === 'pickup_confirmed'
      ) {
        enrichPickupEmail(message);
      } else if (message.template === 'guest_booking_link') {
        enrichGuestBookingLink(message);
      } else if (message.template === 'installment_reminder') {
        await enrichInstallmentReminder(message);
      } else if (message.template === 'owner_installment_overdue') {
        enrichOwnerInstallmentOverdue(message);
      }
      await provider.send(message);
      await callRpc(ctx, 'mark_notification', { id: message.id, result: 'sent' });
      nlog.info('notification_sent', { id: message.id, template: message.template });
      sent += 1;
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'send failed';
      // One-line, secret-free signal so a misconfigured provider (e.g. notifications_not_configured)
      // is loud in the logs instead of a silent black-hole. Only ids + the error message are logged.
      nlog.error('notification_send_failed', {
        id: message.id,
        template: message.template,
        reason,
      });
      await callRpc(ctx, 'mark_notification', { id: message.id, result: 'failed', error: reason });
      failed += 1;
    }
  }
  if (messages.length > 0) {
    nlog.info('notifications_drained', { processed: messages.length, sent, failed });
  }
  return { processed: messages.length, sent, failed };
}
