'use client';

import { useBooking } from './BookingProvider';
import { OptionSelector } from './OptionSelector';
import { PartyPicker } from './PartyPicker';
import { SupplementRows } from './SupplementRows';
import { useT } from '@/components/site/PreferencesProvider';
import { Price } from '@/components/site/Price';
import type { InquiryEstimate } from '@/lib/catalogue/inquiry';

/**
 * The price estimate for the customer's selection on an inquiry-only page, or null when the page can't
 * price it (no option, no tier, a party outside the option's limits). Every figure is BookingProvider's
 * — the same pricing.ts mirror the booking widget charges from — so a request quotes exactly what an
 * online booking of the same selection would show. Child seats are not offered on an inquiry page, so
 * the total is the tour plus its supplements.
 */
export function useInquiryEstimate(): InquiryEstimate | null {
  const b = useBooking();
  if (b.baseTotal == null || b.totalGuests < 1) return null;
  const opt = b.selectedOption;
  const optionName = opt?.name && opt.name.trim() !== b.activity.title.trim() ? opt.name : null;
  return {
    optionName,
    vehicleName: b.activity.pricingMode === 'vehicle' ? b.vehicleName : null,
    guests: b.totalGuests,
    bands: b.isAgeBanded
      ? b.bandTiers
          .map((tier) => ({ label: tier.label, qty: b.bandCounts[tier.label] ?? 0 }))
          .filter((band) => band.qty > 0)
      : null,
    baseEur: b.baseTotal,
    supplements: b.chosenSupplements.map((s) => ({ name: s.name, qty: s.qty, unitEur: s.unitEur })),
    totalEur: Math.round((b.baseTotal + b.supplementExtra) * 100) / 100,
  };
}

/** One line naming what the estimate's tour price covers — "Private catamaran · Sedan · 4 people" or
 *  "… · 2 × Adult, 1 × Child" — translated for display. Option and band names are the owner's text. */
export function useInquiryTourLabel(estimate: InquiryEstimate | null, title: string): string {
  const t = useT();
  if (!estimate) return '';
  return [
    estimate.optionName ?? title,
    estimate.vehicleName ? t(estimate.vehicleName) : null,
    estimate.bands && estimate.bands.length > 0
      ? estimate.bands.map((band) => `${band.qty} × ${band.label}`).join(', ')
      : t(estimate.guests === 1 ? '{n} person' : '{n} people', { n: estimate.guests }),
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * The in-page price builder for an `extra.inquiryOnly` activity (a private tour booked by WhatsApp,
 * skydiving…). It sits where BookingOptionCard sits for a bookable tour and is always open: the
 * customer picks the option, the party and any supplements (e.g. the lobster lunch) and sees an
 * itemised estimate BEFORE sending the request. The sticky InquiryWidget repeats the total and puts
 * the same breakdown into the WhatsApp/email message and the lead, so the customer and the owner read
 * the same figures. Nothing here books or charges — the owner confirms the final price by hand.
 */
export function InquiryPriceCard() {
  const t = useT();
  const b = useBooking();
  const estimate = useInquiryEstimate();
  const tourLabel = useInquiryTourLabel(estimate, b.activity.title);
  // An activity with no option has nothing to price — InquiryWidget keeps its own party count then.
  if (b.activity.options.length === 0) return null;

  return (
    <section
      id="price-estimate"
      aria-labelledby="price-estimate-title"
      className="mt-6 mb-6 scroll-mt-6 rounded-2xl border-2 border-teal/30 bg-white p-5 shadow-[0_18px_40px_-30px_rgba(10,46,54,0.4)]"
    >
      <div className="text-[11px] font-bold uppercase tracking-wide text-teal">
        {t('Price estimate')}
      </div>
      <h2
        id="price-estimate-title"
        className="mb-4 mt-1 font-display text-[19px] font-semibold text-ink"
      >
        {t('See your price before you send your request')}
      </h2>

      {/* 2+ options only — each card shows that option's own price. */}
      <OptionSelector />

      <div className="rounded-lg border border-ink/10 px-3 py-2.5">
        <PartyPicker partyCap={b.maxParticipants} />
      </div>

      {/* Per-person extras the owner set on this tour (e.g. a lobster lunch), with their prices. */}
      <SupplementRows />

      {estimate ? (
        <>
          <dl className="mt-4 flex flex-col gap-1.5 border-t border-ink/10 pt-4 text-[13.5px]">
            <div className="flex items-start justify-between gap-3">
              <dt className="min-w-0 text-ink/80">{tourLabel}</dt>
              <dd className="shrink-0 font-semibold text-ink">
                <Price eur={estimate.baseEur} />
              </dd>
            </div>
            {estimate.supplements.map((s, i) => (
              <div key={`${s.name}-${i}`} className="flex items-start justify-between gap-3">
                {/* Supplement names are the owner's own text (French arrives resolved) — no t(). */}
                <dt className="min-w-0 text-ink/80">
                  {s.name} × {s.qty}
                </dt>
                <dd className="shrink-0 font-semibold text-ink">
                  {s.unitEur > 0 ? (
                    <Price eur={Math.round(s.unitEur * s.qty * 100) / 100} />
                  ) : (
                    t('Included')
                  )}
                </dd>
              </div>
            ))}
            <div className="mt-1.5 flex items-end justify-between gap-3 border-t border-ink/10 pt-2.5">
              <dt className="text-[13px] font-bold text-ink/80">{t('Estimated total')}</dt>
              <dd className="text-[22px] font-extrabold tracking-tight text-ink">
                <Price eur={estimate.totalEur} />
              </dd>
            </div>
          </dl>
          <p className="mt-2 text-[12px] leading-relaxed text-ink-muted">
            {t(
              'Based on our current prices. We confirm availability and the final price when we reply to your request.',
            )}
          </p>
        </>
      ) : (
        <p className="mt-4 text-[13px] text-ink-muted">
          {t('We’ll send you the price for your group when we reply.')}
        </p>
      )}

      {/* Phones: the request form sits at the end of the page — take them straight to it. The desktop
          form is the sticky sidebar beside this card, so the button is mobile-only. */}
      <a
        href="#book"
        className="gyt-press mt-4 flex w-full items-center justify-center rounded-xl bg-teal-dark px-4 py-3 text-sm font-bold text-white hover:bg-teal-dark/90 lg:hidden"
      >
        {t('Continue to your request')}
      </a>
    </section>
  );
}
