'use client';

import { useBooking } from './BookingProvider';
import { useT, useMoney } from '@/components/site/PreferencesProvider';
import { IconMinus, IconPlus } from '@/components/ui/icons';

/**
 * Owner-configured supplements (e.g. the lobster lunch upgrade), one row each, priced per person and
 * capped at the party size — api_book clamps every count the same way. Shared by the checkout option
 * card and the WhatsApp/email request form (InquiryWidget), so both show the same prices.
 *
 * The NAMES are the owner's own text, so they are deliberately NOT passed through t(): the translation
 * table keys on English source strings, and each label's French twin already arrived resolved from
 * the DB.
 */
export function SupplementRows() {
  const t = useT();
  const money = useMoney();
  const b = useBooking();
  if (!b.hasSupplement) return null;

  return (
    <>
      {b.activity.supplements.map((s) => {
        const qty = Math.min(b.supplementSel[s.id] ?? 0, b.totalGuests);
        const extra = Math.round(qty * s.priceEur * 100) / 100;
        return (
          <div
            key={s.id}
            className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-ink/10 px-3 py-2.5"
          >
            <div className="min-w-0">
              <div className="text-[13px] font-bold text-ink">{s.name}</div>
              <div className="text-[12px] text-ink-muted">
                {s.priceEur
                  ? t('{price} per person', { price: money(s.priceEur) })
                  : t('Included — tell us how many')}
                {extra > 0 && (
                  <span className="font-semibold text-teal-dark"> · +{money(extra)}</span>
                )}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                aria-label={t('One fewer supplement')}
                onClick={() => b.setSupplementQty(s.id, Math.max(0, qty - 1))}
                disabled={qty <= 0}
                className="grid h-8 w-8 place-items-center rounded-full border border-ink/20 text-teal hover:border-teal disabled:opacity-40"
              >
                <IconMinus width={14} height={14} />
              </button>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={b.totalGuests}
                value={qty}
                aria-label={t('How many guests want this supplement')}
                onChange={(e) => {
                  const n = parseInt(e.target.value, 10);
                  if (!Number.isNaN(n)) b.setSupplementQty(s.id, n);
                }}
                className="h-8 w-12 rounded-lg border border-ink/15 text-center text-[14px] font-bold tabular-nums text-ink outline-none focus:border-teal [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
              />
              <button
                type="button"
                aria-label={t('One more supplement')}
                onClick={() => b.setSupplementQty(s.id, qty + 1)}
                disabled={qty >= b.totalGuests}
                className="grid h-8 w-8 place-items-center rounded-full border border-ink/20 text-teal hover:border-teal disabled:opacity-40"
              >
                <IconPlus width={14} height={14} />
              </button>
            </div>
          </div>
        );
      })}
    </>
  );
}
