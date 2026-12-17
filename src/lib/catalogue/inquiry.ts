import { formatMoney } from '@/lib/money/fx';
import { supplementCost } from '@/lib/services/pricing';

/** Trip-request details collected by InquiryWidget for an `extra.inquiryOnly` activity (e.g.
 *  skydiving) — no hold, no checkout, no payment. Shared, pure formatting so the WhatsApp message,
 *  email body and the lead's `contact` string can't drift from each other or the component. */
export interface InquiryDetails {
  activityTitle: string;
  name: string;
  email: string;
  phone: string;
  /** Preferred date, 'YYYY-MM-DD' (native date input value) or '' if unset. */
  date: string;
  people: number;
  /** The price the customer was shown for their selection, or null/absent when the page could not
   *  price it (e.g. an activity with no prices set) — the message then carries no price block. */
  estimate?: InquiryEstimate | null;
}

/**
 * The price estimate an inquiry-only page shows for the customer's selection — option, party and
 * supplements (e.g. a lobster lunch) — carried into the WhatsApp/email message and the lead so the
 * customer and the owner read the same figures.
 *
 * Display only: every amount comes from the catalogue prices the page already renders, mirrored by
 * the same pricing.ts maths the booking widget uses (BookingProvider). Nothing here is ever posted
 * to a booking or payment endpoint, and the owner confirms the final price by hand.
 */
export interface InquiryEstimate {
  /** The chosen option's name, or null when it would only repeat the tour title. Owner's text. */
  optionName: string | null;
  /** Vehicle-priced tours: the vehicle the party needs (e.g. "Sedan"), else null. */
  vehicleName: string | null;
  /** Total headcount. */
  guests: number;
  /** Age-banded options: the chosen bands with a positive count, else null. */
  bands: Array<{ label: string; qty: number }> | null;
  /** The tour's own price for this party (option × party, the vehicle, or the private trip). */
  baseEur: number;
  /** Chosen supplements (positive counts only), each with the per-person price it was shown at. */
  supplements: Array<{ name: string; qty: number; unitEur: number }>;
  /** baseEur + every supplement. */
  totalEur: number;
}

/** EUR is the contract currency, so the hand-off text always quotes EUR whatever the visitor's
 *  display currency (formatMoney ignores the rate for EUR). */
function eurText(amountEur: number): string {
  return formatMoney(amountEur, 'EUR', 0);
}

/** The party as text: "2 × Adult, 1 × Child" for an age-banded party, else "3 people". */
export function inquiryPartyText(estimate: Pick<InquiryEstimate, 'guests' | 'bands'>): string {
  if (estimate.bands && estimate.bands.length > 0) {
    return estimate.bands.map((b) => `${b.qty} × ${b.label}`).join(', ');
  }
  return `${estimate.guests} ${estimate.guests === 1 ? 'person' : 'people'}`;
}

/** The estimate as plain-text lines — the price block of the WhatsApp/email message, and the lead's
 *  `message` so /admin/leads and the owner's alert show exactly what the customer was quoted. */
export function inquiryEstimateLines(estimate: InquiryEstimate): string[] {
  const tour = [estimate.optionName, estimate.vehicleName, inquiryPartyText(estimate)]
    .filter(Boolean)
    .join(' · ');
  return [
    'Price estimate (from the website):',
    `- ${tour}: ${eurText(estimate.baseEur)}`,
    ...estimate.supplements.map((s) =>
      s.unitEur > 0
        ? `- ${s.name} × ${s.qty} (${eurText(s.unitEur)} per person): ${eurText(supplementCost(s.qty, s.unitEur))}`
        : `- ${s.name} × ${s.qty}: included`,
    ),
    `Estimated total: ${eurText(estimate.totalEur)}`,
  ];
}

/** True once every field the request needs is present — gates the WhatsApp/email submit buttons. */
export function inquiryReady(d: Partial<InquiryDetails>): boolean {
  return Boolean(
    d.name?.trim() && d.email?.trim() && d.phone?.trim() && d.date && (d.people ?? 0) >= 1,
  );
}

/** Multi-line body shared by the WhatsApp message and the email fallback. */
export function buildInquiryMessage(d: InquiryDetails): string {
  return [
    `Trip request: ${d.activityTitle}`,
    '',
    `Name: ${d.name.trim()}`,
    `Preferred date: ${d.date || 'Flexible'}`,
    `People: ${d.people}`,
    `Phone: ${d.phone.trim()}`,
    `Email: ${d.email.trim()}`,
    ...(d.estimate ? ['', ...inquiryEstimateLines(d.estimate)] : []),
  ].join('\n');
}

/** Packs phone/email/date/party-size into the leads table's single free-text `contact` field
 *  (capped at the schema's 200 chars — name has its own field, so it isn't repeated here). */
export function packInquiryContact(
  d: Pick<InquiryDetails, 'phone' | 'email' | 'date' | 'people'>,
): string {
  return [
    d.phone.trim(),
    d.email.trim(),
    d.date ? `Date: ${d.date}` : null,
    `${d.people} ${d.people === 1 ? 'person' : 'people'}`,
  ]
    .filter(Boolean)
    .join(' · ')
    .slice(0, 200);
}
