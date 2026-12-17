'use client';

import { useState } from 'react';
import { SITE, whatsappUrl } from '@/lib/seo/site';
import { useT } from '@/components/site/PreferencesProvider';
import { useWhatsAppNumber } from '@/components/site/WhatsAppNumberProvider';
import { useToast } from '@/components/site/ToastProvider';
import { Price } from '@/components/site/Price';
import {
  buildInquiryMessage,
  inquiryEstimateLines,
  inquiryReady,
  packInquiryContact,
} from '@/lib/catalogue/inquiry';
import { activityFromPriceEur } from '@/lib/catalogue/options';
import { VEHICLE_BANDS } from '@/lib/services/pricing';
import { IconCalendar, IconChat, IconMail } from '@/components/ui/icons';
import { DatePicker } from '@/components/ui/DatePicker';
import { useBooking } from './BookingProvider';
import { PartyPicker } from './PartyPicker';
import { useInquiryEstimate, useInquiryTourLabel } from './InquiryPriceCard';

/**
 * Replaces BookingWidget for `extra.inquiryOnly` activities (a private tour booked over WhatsApp,
 * skydiving…) that need personal planning instead of an instant slot pick: no hold, no availability
 * check, no payment. Collects trip details and hands them to the customer's own WhatsApp/email app to
 * send — a lead row is also captured (POST /api/v1/leads, best-effort) so the request shows up in
 * /admin/leads even if the customer's send fails or they never follow through.
 *
 * The party, option and supplements are picked in InquiryPriceCard (in the page body, like the
 * booking flow's option card) — both read BookingProvider, so this widget shows the same estimated
 * total and writes the same itemised price into the message and the lead. The customer sees what
 * their request costs before sending it; the owner sees what they were quoted.
 */
export function InquiryWidget({ activityId }: { activityId: string }) {
  const t = useT();
  const waNumber = useWhatsAppNumber();
  const { showToast } = useToast();
  const b = useBooking();
  const estimate = useInquiryEstimate();
  const tourLabel = useInquiryTourLabel(estimate, b.activity.title);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [date, setDate] = useState('');
  const [company, setCompany] = useState(''); // honeypot — must stay empty for real users
  const [touched, setTouched] = useState(false);
  const todayStr = new Date().toISOString().slice(0, 10);

  // "From" headline: falls back to a private option's base when the activity has no tier prices
  // (private-only), so it reads "From €X per private trip" instead of "On request".
  const headlineFrom = activityFromPriceEur(b.activity);
  // Same unit wording as BookingWidget / MobileBookBar for the option the page opens on.
  const unitLabelText =
    b.activity.pricingMode === 'vehicle' && b.activity.type !== 'transport'
      ? t('per group up to {n} people', { n: VEHICLE_BANDS[0]!.max })
      : b.groupSize != null
        ? t('per group up to {n} people', { n: b.groupSize })
        : t(b.unitLabel);
  // No option means no InquiryPriceCard (nothing to price) — the party count then lives here.
  const hasPriceCard = b.activity.options.length > 0;

  const details = {
    activityTitle: b.activity.title,
    name,
    email,
    phone,
    date,
    people: b.totalGuests,
    estimate,
  };
  const ready = inquiryReady(details);
  const message = buildInquiryMessage(details);
  const mailHref = `mailto:${SITE.email}?subject=${encodeURIComponent(
    `Trip request — ${b.activity.title}`,
  )}&body=${encodeURIComponent(message)}`;

  function submitLead() {
    fetch('/api/v1/leads', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: name.trim(),
        contact: packInquiryContact(details),
        interestActivityId: activityId,
        source: 'activity_inquiry',
        // The itemised estimate the customer was shown — /admin/leads and the owner's alert print it
        // as the enquiry's message. Text only: no price is ever posted to a booking endpoint.
        message: estimate ? inquiryEstimateLines(estimate).join('\n') : undefined,
        company,
      }),
    }).catch(() => {
      /* best-effort — the WhatsApp/email message the customer is about to send is the real channel */
    });
    showToast({
      title: t('Request noted'),
      description: t('Continue in the app that just opened — we’ll also follow up directly.'),
    });
  }

  function handleSubmitClick(e: React.MouseEvent<HTMLAnchorElement>) {
    if (!ready) {
      e.preventDefault();
      setTouched(true);
      return;
    }
    submitLead();
  }

  const inputClass =
    'w-full rounded-xl border border-ink/15 px-3.5 py-2.5 text-sm outline-none focus:border-teal';
  const labelClass = 'mb-1 block text-[12.5px] font-bold text-ink';

  return (
    <div className="rounded-2xl border border-ink/10 bg-white shadow-[0_24px_50px_-30px_rgba(10,46,54,0.45)]">
      <div className="flex items-center gap-2 rounded-t-2xl bg-teal px-5 py-2.5 text-[12.5px] font-bold text-white">
        <IconCalendar width={15} height={15} /> {t('Needs personal planning')}
      </div>

      <div className="p-5">
        <div className="flex items-baseline gap-2">
          <span className="text-[13px] text-ink-muted">{t('From')}</span>
          <span className="text-[30px] font-extrabold tracking-tight text-ink">
            {headlineFrom != null ? <Price eur={headlineFrom} /> : t('On request')}
          </span>
        </div>
        <div className="text-[13px] text-ink-muted">
          {unitLabelText}
          {b.privateCfg != null && <> · {t('up to {n} people', { n: b.privateCfg.included })}</>}
        </div>

        {/* The live estimate for the selection made in the price card (or below, with no options). */}
        {estimate && (
          <div className="mt-4 rounded-xl bg-teal/5 px-3.5 py-3" aria-live="polite">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-[12.5px] font-bold text-teal-dark">
                {t('Your estimated price')}
              </span>
              <span className="text-[20px] font-extrabold tracking-tight text-ink">
                <Price eur={estimate.totalEur} />
              </span>
            </div>
            <div className="mt-0.5 text-[12px] leading-snug text-ink/70">
              {tourLabel}
              {estimate.supplements.map((s, i) => (
                <span key={`${s.name}-${i}`}>
                  {' '}
                  + {s.name} × {s.qty}
                </span>
              ))}
            </div>
            {hasPriceCard && (
              <a
                href="#price-estimate"
                className="mt-1 inline-block text-[12px] font-bold text-teal-dark underline underline-offset-2"
              >
                {t('Change options or extras')}
              </a>
            )}
          </div>
        )}

        <p className="mt-3 text-[13px] leading-relaxed text-ink/70">
          {t(
            'This experience needs personal planning. Send us your trip details and we’ll confirm availability and the final price directly.',
          )}
        </p>

        <div className="mt-4 flex flex-col gap-2.5">
          {/* Honeypot: off-screen, not for humans. Bots that auto-fill every field trip it. */}
          <div
            aria-hidden="true"
            className="absolute left-[-9999px] top-[-9999px] h-0 w-0 overflow-hidden"
          >
            <label>
              {t('Company (leave this empty)')}
              <input
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={company}
                onChange={(e) => setCompany(e.target.value)}
              />
            </label>
          </div>

          <label className="block">
            <span className={labelClass}>{t('Name')}</span>
            <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="block">
            <span className={labelClass}>{t('Preferred date')}</span>
            <DatePicker value={date} min={todayStr} onChange={setDate} className={inputClass} />
          </label>
          {!hasPriceCard && (
            <div className="rounded-xl border border-ink/15 px-3.5 py-2.5">
              <PartyPicker partyCap={b.maxParticipants} />
            </div>
          )}
          <label className="block">
            <span className={labelClass}>{t('Phone / WhatsApp number')}</span>
            <input
              type="tel"
              className={inputClass}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </label>
          <label className="block">
            <span className={labelClass}>{t('Email')}</span>
            <input
              type="email"
              className={inputClass}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
        </div>

        {touched && !ready && (
          <p className="mt-3 text-[12.5px] font-medium text-coral-dark">
            {t('Fill in your name, email, phone, date and party size first.')}
          </p>
        )}

        <div className="mt-4 flex flex-col gap-2.5">
          <a
            href={ready ? whatsappUrl(message, waNumber) : undefined}
            target="_blank"
            rel="noopener noreferrer"
            aria-disabled={!ready}
            onClick={handleSubmitClick}
            className={`gyt-press flex w-full items-center justify-center gap-2 rounded-xl px-4 py-[15px] text-base font-bold text-white ${
              ready ? 'bg-teal-dark hover:bg-teal-dark/90' : 'cursor-not-allowed bg-teal-dark/50'
            }`}
          >
            <IconChat width={18} height={18} /> {t('Send via WhatsApp')}
          </a>
          <a
            href={ready ? mailHref : undefined}
            aria-disabled={!ready}
            onClick={handleSubmitClick}
            className={`flex w-full items-center justify-center gap-2 rounded-xl border px-4 py-[15px] text-base font-bold ${
              ready
                ? 'border-ink/15 text-ink hover:border-teal hover:text-teal'
                : 'cursor-not-allowed border-ink/10 text-ink/40'
            }`}
          >
            <IconMail width={18} height={18} /> {t('Send by email')}
          </a>
        </div>
      </div>
    </div>
  );
}
