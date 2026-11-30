'use client';

import { useState } from 'react';
import { IconStar } from '@/components/ui/icons';
import { usePreferences, useT } from '@/components/site/PreferencesProvider';
import { formatLocaleDate } from '@/lib/i18n/format';

function errMessage(err: unknown, fallback: string): string {
  if (err instanceof Error) return err.message;
  return fallback;
}

export function ReviewWriteForm({
  token,
  activityTitle,
  tripDate,
  initialRating = 0,
  googleReviewUrl,
}: {
  token: string;
  activityTitle: string;
  /** ISO trip start date/time, or null when the booking's occurrence couldn't be resolved — disambiguates
   *  review links for a guest with multiple bookings of the same activity on different dates. */
  tripDate: string | null;
  /** The star tapped in the review email (1–5), or 0. Pre-selects only; nothing is sent until submit. */
  initialRating?: number;
  googleReviewUrl: string;
}) {
  const { language } = usePreferences();
  const t = useT();
  const [rating, setRating] = useState(initialRating);
  const [hover, setHover] = useState(0);
  const [name, setName] = useState('');
  const [body, setBody] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (rating < 1) {
      setError(t('Pick a star rating.'));
      return;
    }
    // The comment is optional (stars-only reviews, 20261130120000); if given it needs 5+ characters.
    const words = body.trim().length;
    if (words > 0 && words < 5) {
      setError(t('Add a few more words, or leave the comment empty.'));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/reviews/submit', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, rating, name, body }),
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(payload?.error?.message ?? t('Could not submit your review.'));
      }
      setDone(true);
    } catch (err) {
      setError(errMessage(err, t('Could not submit your review — please try again.')));
    } finally {
      setSubmitting(false);
    }
  }

  if (done) {
    return (
      <div className="rounded-2xl border border-ink/10 bg-white p-6 text-center">
        <h2 className="text-xl font-extrabold text-ink">{t('Thank you!')}</h2>
        <p className="mt-2 text-sm text-ink/70">
          {t(
            "Your review has been sent to our team. Enjoyed the experience? We'd love a Google review too — it takes a minute and really helps.",
          )}
        </p>
        <a
          href={googleReviewUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-5 inline-flex items-center gap-2 rounded-full bg-teal px-5 py-2.5 text-sm font-bold text-white hover:bg-teal-dark"
        >
          {t('Review us on Google')}
        </a>
      </div>
    );
  }

  const when = tripDate ? formatLocaleDate(tripDate, language) : null;

  return (
    <form onSubmit={submit} className="rounded-2xl border border-ink/10 bg-white p-6">
      <h2 className="text-xl font-extrabold text-ink">
        {t('Reviewing:')} {activityTitle}
        {when ? `, ${when}` : ''}
      </h2>
      <p id="review-rating-label" className="mt-4 text-sm font-bold text-ink">
        {t('Your rating')}
      </p>
      <div
        role="group"
        aria-labelledby="review-rating-label"
        className="mt-1 flex gap-0.5"
        onMouseLeave={() => setHover(0)}
      >
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => setRating(n)}
            onMouseEnter={() => setHover(n)}
            aria-label={t('{n} out of 5 stars', { n })}
            aria-pressed={n === rating}
            className="rounded-lg p-1 transition-transform focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal motion-safe:hover:scale-110"
          >
            <IconStar
              width={32}
              height={32}
              className={n <= (hover || rating) ? 'text-gold-light' : 'text-ink/15'}
            />
          </button>
        ))}
      </div>
      {initialRating > 0 && (
        <p className="mt-2 text-sm text-ink/70">
          {t('Your star rating is filled in. Add your name and submit; a comment is optional.')}
        </p>
      )}
      <label className="mt-4 block text-sm font-bold text-ink" htmlFor="review-name">
        {t('Your name')}
      </label>
      <input
        id="review-name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        required
        maxLength={120}
        className="mt-1 w-full rounded-xl border border-ink/15 px-3.5 py-2.5 text-sm outline-none focus:border-teal"
      />
      <label className="mt-4 block text-sm font-bold text-ink" htmlFor="review-body">
        {t('Your review')} <span className="font-normal text-ink/60">{t('(optional)')}</span>
      </label>
      <textarea
        id="review-body"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder={t('What did you enjoy? Anything we could do better?')}
        maxLength={2000}
        rows={5}
        className="mt-1 w-full rounded-xl border border-ink/15 px-3.5 py-2.5 text-sm outline-none focus:border-teal"
      />
      {error && (
        <p role="alert" className="mt-3 text-sm text-coral-dark">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={submitting}
        className="mt-5 rounded-full bg-teal px-6 py-2.5 text-sm font-bold text-white hover:bg-teal-dark disabled:opacity-50"
      >
        {submitting ? t('Submitting…') : t('Submit review')}
      </button>
    </form>
  );
}
