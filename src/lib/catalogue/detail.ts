import { categoryHref } from './category-hubs';
import { SITE } from '@/lib/seo/site';
import { cancellationPolicyText, languageName } from './policy-text';
import type { Review, TourDetail, TourSummary } from '@/lib/validation/tours';

/** Human duration label: "min" under an hour, otherwise "h" with at most one decimal. */
export function durationLabel(minutes: number | null): string | null {
  if (minutes == null) return null;
  if (minutes >= 60) {
    const h = Math.round((minutes / 60) * 10) / 10;
    return `${h % 1 === 0 ? h : h.toFixed(1)} h`;
  }
  return `${minutes} min`;
}

export interface Crumb {
  label: string;
  href: string;
}

/**
 * The private catamaran charters sit in the mixed "Private Cruises" category (catamarans, speedboats
 * and dolphin trips together), so their category crumb led to a filtered listing — and they were the
 * only catamaran tours with no link to /mauritius-catamaran-cruise, the page that lists them. Matched
 * on the slug, as that page does: it does not change with the language.
 */
function isPrivateCatamaran(activity: { category: string; slug?: string }): boolean {
  return activity.category === 'Private Cruises' && /catamaran/i.test(activity.slug ?? '');
}

/** Breadcrumb links (Home → section → category). The page renders the title separately. */
export function breadcrumbTrail(
  activity: Pick<TourDetail, 'type' | 'category'> & { slug?: string },
): Crumb[] {
  const category = isPrivateCatamaran(activity) ? 'Catamaran cruises' : activity.category;
  return [
    { label: 'Home', href: '/' },
    {
      label: activity.type === 'transport' ? 'Transfers' : 'Activities',
      href: activity.type === 'transport' ? '/activities?type=transport' : '/activities',
    },
    // The category's landing page where it has one (see category-hubs.ts) — every catamaran tour's
    // breadcrumb then links /mauritius-catamaran-cruise rather than a filter of /activities.
    { label: category, href: categoryHref(category) },
  ];
}

export interface QuickFact {
  label: string;
  sub: string;
}

/**
 * Six at-a-glance facts derived strictly from real activity fields — no invented
 * copy. Order mirrors the design's quick-facts grid.
 */
export function quickFacts(activity: TourDetail): QuickFact[] {
  const facts: QuickFact[] = [];
  const duration = durationLabel(activity.durationMinutes);
  if (duration) facts.push({ label: 'Duration', sub: duration });
  if (activity.languages.length > 0) {
    facts.push({ label: 'Live guide', sub: activity.languages.join(', ') });
  }
  facts.push(
    activity.pickupAvailable
      ? { label: 'Hotel pickup', sub: 'Available on request' }
      : { label: 'Meeting point', sub: activity.meetingPoint ?? 'Shared on your voucher' },
  );
  if (activity.cancellationPolicy) {
    facts.push({ label: 'Free cancellation', sub: 'Up to 24h before' });
  }
  facts.push({ label: 'Instant confirmation', sub: 'Voucher by email' });
  if (activity.options.length > 0) {
    facts.push({
      label: activity.type === 'transport' ? 'Vehicles' : 'Options',
      sub: `${activity.options.length} to choose from`,
    });
  }
  return facts.slice(0, 6);
}

export interface Faq {
  q: string;
  a: string;
}

type Translate = (key: string, vars?: Record<string, string | number>) => string;

/** Identity translator: English is the source language, so untranslated callers get English back. */
const english: Translate = (key, vars) =>
  Object.entries(vars ?? {}).reduce((out, [k, v]) => out.split(`{${k}}`).join(String(v)), key);

/**
 * FAQ assembled from real fields (cancellation, pickup, languages) + fixed policy answers.
 *
 * Translated HERE rather than in the <Faq> component because the same list feeds the FAQPage JSON-LD:
 * translating only at render time left /fr tour pages with French questions on screen but English
 * structured data, and every answer that interpolates a field (pickup, languages) missed its key.
 */
export function buildFaq(activity: TourDetail, t: Translate = english): Faq[] {
  const faqs: Faq[] = [];
  if (activity.cancellationPolicy) {
    faqs.push({
      q: t('What is the cancellation policy?'),
      a: t(cancellationPolicyText(activity.cancellationPolicy)),
    });
  }
  // An inquiry-only activity (extra.inquiryOnly) has no checkout, voucher or online payment — the
  // InquiryWidget collects trip details and staff reply by WhatsApp or email. Its answers must say so:
  // this list is also the page's FAQPage JSON-LD, and "confirmed instantly" there is false.
  const inquiryOnly = activity.extra.inquiryOnly === true;
  faqs.push({
    q: t('How will I receive my confirmation?'),
    a: inquiryOnly
      ? t(
          'Send us your trip details and we’ll confirm availability and the final price directly, by WhatsApp or email.',
        )
      : t(
          'Your booking is confirmed instantly and a voucher is emailed to you. Show it on the day — printed or on your phone.',
        ),
  });
  // Labelled: a bare place name dropped mid-answer read as a stray fragment ("…at checkout. Grand
  // Baie. Add your pickup…").
  const meeting = activity.meetingPoint
    ? `${t('Meeting point: {place}.', { place: activity.meetingPoint })} `
    : '';
  if (activity.pickupAvailable && inquiryOnly) {
    faqs.push({
      q: t('Is hotel pickup available?'),
      a: t(
        'Yes — hotel pickup and drop-off can be arranged. {meeting}Include your hotel in your trip details and we’ll confirm the pickup along with the final price.',
        { meeting },
      ),
    });
  } else if (activity.pickupAvailable) {
    // Sightseeing (flat per-vehicle price) includes transport; per-person / per-group price hotel
    // pickup as a region-based add-on at checkout — so don't answer a flat "yes, included" there.
    faqs.push(
      activity.pricingMode === 'vehicle'
        ? {
            q: t('Is hotel pickup included?'),
            a: t(
              'Yes — hotel pickup and drop-off are included in the price. {meeting}Add your pickup details after booking, up to 24 hours before you go.',
              { meeting },
            ),
          }
        : {
            q: t('Is hotel pickup available?'),
            a: t(
              'Yes — hotel pickup and drop-off are available at an additional cost, calculated from your pickup area at checkout. {meeting}Add your pickup details after booking, up to 24 hours before you go.',
              { meeting },
            ),
          },
    );
  } else if (activity.meetingPoint) {
    faqs.push({ q: t('Where do we meet?'), a: activity.meetingPoint });
  }
  if (activity.languages.length > 0) {
    faqs.push({
      q: t('Which languages are available?'),
      a: t('This experience is guided in {languages}.', {
        languages: activity.languages.map((l) => t(languageName(l))).join(t(' and ')),
      }),
    });
  }
  if (!inquiryOnly) {
    faqs.push({
      q: t('Can I pay securely online?'),
      a: t(
        'Yes. Payments are processed securely by Peach Payments — your card is encrypted and never stored by {operator}.',
        { operator: SITE.operator },
      ),
    });
  }
  return faqs;
}

export interface RatingBar {
  stars: number;
  count: number;
  /** Bar width as a percentage of the most common rating (0–100), for the histogram. */
  widthPct: number;
}

/** Star histogram (5→1) computed from the available review sample. */
export function ratingBreakdown(reviews: Review[]): RatingBar[] {
  const buckets = [5, 4, 3, 2, 1].map((stars) => ({
    stars,
    count: reviews.filter((r) => Math.round(r.rating) === stars).length,
  }));
  const max = Math.max(1, ...buckets.map((b) => b.count));
  return buckets.map((b) => ({ ...b, widthPct: Math.round((b.count / max) * 100) }));
}

/** Same-context suggestions for "you might also like" (excludes the current activity). */
export function relatedActivities(
  candidates: TourSummary[],
  currentSlug: string,
  limit = 3,
): TourSummary[] {
  return candidates.filter((t) => t.slug !== currentSlug).slice(0, limit);
}

/** Money-safe line total (rounded to cents) for the booking-panel quote. */
export function lineTotalEur(unitEur: number, quantity: number): number {
  return Math.round(unitEur * quantity * 100) / 100;
}

/** Initials for an avatar / image fallback. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
}

/** BreadcrumbList structured data (absolute URLs) for the detail page. */
export function breadcrumbJsonLd(
  activity: Pick<TourDetail, 'type' | 'category' | 'title' | 'slug'>,
): Record<string, unknown> {
  const trail: Crumb[] = [
    ...breadcrumbTrail(activity),
    { label: activity.title, href: `/activities/${activity.slug}` },
  ];
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: trail.map((crumb, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: crumb.label,
      item: `${SITE.url}${crumb.href}`,
    })),
  };
}
