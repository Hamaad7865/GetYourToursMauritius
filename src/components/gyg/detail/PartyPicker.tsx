'use client';

import { useBooking } from './BookingProvider';
import { useT } from '@/components/site/PreferencesProvider';
import { Price } from '@/components/site/Price';
import { ageBandLabel } from '@/lib/services/pricing';
import { IconMinus, IconPlus } from '@/components/ui/icons';

/**
 * The party steppers: one row per age band (Adult / Child / Infant, each with its own price) on an
 * age-banded option, else a single participants / group-size / passengers count. All state lives in
 * BookingProvider. Shared by BookingWidget's participants popover and the WhatsApp/email request form
 * (InquiryWidget), so the party that prices a request is picked exactly the way a booking's is.
 *
 * `partyCap` is the most guests the caller lets the stepper reach (the provider's `maxParticipants`,
 * possibly lowered further by the caller).
 */
export function PartyPicker({ partyCap }: { partyCap: number }) {
  const t = useT();
  const {
    activity,
    participants,
    setParticipants,
    isAgeBanded,
    bandTiers,
    bandCounts,
    setBand,
    totalGuests,
    groupSize,
    touch,
  } = useBooking();
  const isGroup = groupSize != null;
  // The full-price (adult) age band — kept ≥1 so a party is never all-free / infant-only.
  const primaryBandLabel = bandTiers.length
    ? bandTiers.reduce((a, t2) => (t2.amountEur > a.amountEur ? t2 : a)).label
    : null;

  return (
    <>
      {isAgeBanded ? (
        <div className="flex flex-col divide-y divide-ink/[0.08]">
          {bandTiers.map((tier) => {
            const count = bandCounts[tier.label] ?? 0;
            const range = ageBandLabel(tier.minAge, tier.maxAge);
            const atCap =
              totalGuests >= partyCap || (tier.maxGuests != null && count >= tier.maxGuests);
            // The full-price (adult) band always keeps ≥1 — no €0 / infant-only bookings.
            const isPrimary = tier.label === primaryBandLabel;
            return (
              <div key={tier.id} className="flex items-center justify-between gap-3 py-2">
                <div>
                  <p className="text-sm font-bold text-ink">{tier.label}</p>
                  <p className="text-[12px] text-ink-muted">
                    {range && <span>{range} · </span>}
                    {tier.amountEur > 0 ? (
                      <Price eur={tier.amountEur} />
                    ) : (
                      <span className="font-bold text-teal-dark">{t('Free')}</span>
                    )}
                  </p>
                </div>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    aria-label={`${t('Remove')} ${tier.label}`}
                    onClick={() => setBand(tier.label, count - 1)}
                    disabled={isPrimary ? count <= 1 : count <= 0}
                    className="grid h-11 w-11 place-items-center text-teal disabled:opacity-40"
                  >
                    <span className="grid h-9 w-9 place-items-center rounded-full border border-ink/20 hover:border-teal">
                      <IconMinus width={15} height={15} />
                    </span>
                  </button>
                  <span className="w-6 text-center text-[15px] font-bold tabular-nums text-ink">
                    {count}
                  </span>
                  <button
                    type="button"
                    aria-label={`${t('Add')} ${tier.label}`}
                    onClick={() => setBand(tier.label, count + 1)}
                    disabled={atCap}
                    className="grid h-11 w-11 place-items-center text-teal disabled:opacity-40"
                  >
                    <span className="grid h-9 w-9 place-items-center rounded-full border border-ink/20 hover:border-teal">
                      <IconPlus width={15} height={15} />
                    </span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-bold text-ink">
              {activity.pricingMode === 'vehicle'
                ? t('Passengers')
                : isGroup
                  ? t('Group size')
                  : t('Participants')}
            </p>
            <p className="text-[12px] text-ink-muted">{t('All ages welcome')}</p>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              aria-label={t('Remove participant')}
              onClick={() => {
                setParticipants(Math.max(1, participants - 1));
                touch();
              }}
              disabled={participants <= 1}
              className="grid h-11 w-11 place-items-center text-teal disabled:opacity-40"
            >
              <span className="grid h-9 w-9 place-items-center rounded-full border border-ink/20 hover:border-teal">
                <IconMinus width={15} height={15} />
              </span>
            </button>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={partyCap}
              value={participants}
              aria-label={t('Number of participants')}
              onChange={(e) => {
                const n = parseInt(e.target.value, 10);
                if (!Number.isNaN(n)) setParticipants(Math.max(1, Math.min(partyCap, n)));
                touch();
              }}
              className="h-9 w-14 rounded-lg border border-ink/15 text-center text-[15px] font-bold tabular-nums text-ink outline-none focus:border-teal [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
            />
            <button
              type="button"
              aria-label={t('Add participant')}
              onClick={() => {
                setParticipants(Math.min(partyCap, participants + 1));
                touch();
              }}
              disabled={participants >= partyCap}
              className="grid h-11 w-11 place-items-center text-teal disabled:opacity-40"
            >
              <span className="grid h-9 w-9 place-items-center rounded-full border border-ink/20 hover:border-teal">
                <IconPlus width={15} height={15} />
              </span>
            </button>
          </div>
        </div>
      )}
    </>
  );
}
