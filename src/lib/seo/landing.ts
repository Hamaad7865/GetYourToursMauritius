import { publicServiceContext } from '@/lib/http/context';
import { searchActivities } from '@/lib/services/activities';
import { getLocale } from '@/lib/i18n/server';
import type { SearchToursQuery, TourSummary } from '@/lib/validation/tours';
import type { Locale } from '@/lib/i18n/config';
import { getLog } from '@/lib/log';

const slog = getLog('seo');

/**
 * Featured bookable activities for an SEO landing page.
 *
 * Resilient to category-name drift on the live catalogue: it tries the exact category first, then a
 * free-text query, and — only when neither was supplied (the broad "tours" hubs) — a general listing.
 * When a category/query IS supplied but matches nothing, it returns [] so the page can hide its grid
 * rather than show off-topic tours. Never throws: a catalogue/DB hiccup yields [] and the page still
 * renders its editorial content + links.
 */
export async function featuredActivities(
  opts: { category?: string; q?: string; limit?: number } = {},
): Promise<TourSummary[]> {
  const limit = opts.limit ?? 6;
  const ctx = publicServiceContext(await getLocale());

  const fetchPage = async (query: { category?: string; q?: string }): Promise<TourSummary[]> => {
    try {
      const { items } = await searchActivities(ctx, { ...query, page: 1, pageSize: limit });
      return items;
    } catch (error) {
      slog.error('landing_catalogue_fetch_failed', { err: error });
      return [];
    }
  };

  if (opts.category) {
    const byCategory = await fetchPage({ category: opts.category });
    if (byCategory.length > 0) return byCategory;
  }
  if (opts.q) {
    const byQuery = await fetchPage({ q: opts.q });
    if (byQuery.length > 0) return byQuery;
  }
  // Broad hubs (no category/query) get a general listing; a targeted page that matched nothing gets [].
  if (!opts.category && !opts.q) return fetchPage({});
  return [];
}

/**
 * The catalogue as cards, remembered for a few minutes per isolate and per language.
 *
 * `activitiesBySlug` runs on ~230 guide pages (every blog post, half the attraction pages), and its
 * first version asked the database for the whole catalogue on every one of those renders: measured
 * on production the day it shipped, an attraction page with tour cards answered in ~0.82 s against
 * ~0.32 s for one without. The catalogue is the same for every visitor and changes a few times a
 * week, so the answer is kept here instead.
 *
 * It stores the resolved rows, never the in-flight promise: on Cloudflare a promise created by one
 * request must not be awaited by another. A failed fetch is not remembered. The cost of the memory
 * is that a tour unpublished in /admin can keep its card on a guide page for up to five minutes —
 * the tour pages themselves are not cached and answer the truth immediately.
 */
const CATALOGUE_TTL_MS = 5 * 60_000;
const catalogueMemory = new Map<Locale, { at: number; items: TourSummary[] }>();

async function catalogueCards(locale: Locale): Promise<TourSummary[]> {
  const remembered = catalogueMemory.get(locale);
  if (remembered && Date.now() - remembered.at < CATALOGUE_TTL_MS) return remembered.items;
  const { items } = await searchActivities(publicServiceContext(locale), {
    page: 1,
    pageSize: 100,
  });
  catalogueMemory.set(locale, { at: Date.now(), items });
  return items;
}

/** Test seam: forget the remembered catalogue. */
export function __resetCatalogueMemory(): void {
  catalogueMemory.clear();
}

/**
 * The published tours among `slugs`, in the order given, capped at `limit`.
 *
 * For the hand-listed pairings in src/lib/content/tour-links.ts: a slug the catalogue no longer has
 * (unpublished, renamed) drops out, so a guide page can never render a dead tour link. Never throws —
 * a catalogue hiccup yields [] and the page simply shows no tour cards.
 *
 * Call it alongside the page's other reads (`Promise.all`), not after them: each read is a round
 * trip to the database, and a guide page that waits for them one by one is slower for every one.
 */
export async function activitiesBySlug(
  slugs: readonly string[],
  limit = 3,
): Promise<TourSummary[]> {
  if (slugs.length === 0) return [];
  try {
    const items = await catalogueCards(await getLocale());
    const bySlug = new Map(items.map((a) => [a.slug, a]));
    return slugs.flatMap((slug) => bySlug.get(slug) ?? []).slice(0, limit);
  } catch (error) {
    slog.error('landing_tours_by_slug_fetch_failed', { err: error });
    return [];
  }
}

export interface ActivityGroup {
  title: string;
  intro: string;
  activities: TourSummary[];
}

const BOAT_TRIP_CATEGORIES = ['Catamaran cruises', 'Private Cruises', 'Speedboat Tours'];
const SIGHTSEEING_CATEGORY = 'Taxi Sightseeing tours';

/**
 * Belle Mare / east-coast activities, grouped for the /things-to-do-in-belle-mare showcase:
 * "Boat trips & Île aux Cerfs" (East-region boat/cruise categories), "Sightseeing & day tours"
 * (every Private Sightseeing tour, any region — a flagship product line included regardless of which
 * part of the island it explores), and a "More ways to explore" catch-all for anything else tagged
 * East. A group is omitted entirely when empty, so a future catalogue change never renders a blank
 * heading. Never throws — a catalogue/DB hiccup yields [] for that fetch, same convention as
 * featuredActivities above.
 */
export async function belleMareActivityGroups(): Promise<ActivityGroup[]> {
  const ctx = publicServiceContext(await getLocale());

  const fetchAll = async (
    query: Pick<SearchToursQuery, 'region' | 'category'>,
  ): Promise<TourSummary[]> => {
    try {
      const { items } = await searchActivities(ctx, { ...query, page: 1, pageSize: 100 });
      return items;
    } catch (error) {
      slog.error('landing_belle_mare_fetch_failed', { err: error });
      return [];
    }
  };

  const [east, sightseeing] = await Promise.all([
    fetchAll({ region: 'East' }),
    fetchAll({ category: SIGHTSEEING_CATEGORY }),
  ]);

  const boatTrips = east.filter((a) => BOAT_TRIP_CATEGORIES.includes(a.category));
  const claimed = new Set([...boatTrips, ...sightseeing].map((a) => a.id));
  const catchAll = east.filter((a) => !claimed.has(a.id));

  return [
    {
      title: 'Boat trips & Île aux Cerfs',
      intro:
        "Catamarans, speedboats and private cruises that depart the east coast — Belle Mare's classic day on the water.",
      activities: boatTrips,
    },
    {
      title: 'Sightseeing & day tours',
      intro:
        'Private, door-to-door day tours with pickup from your Belle Mare hotel — see the rest of Mauritius at your own pace.',
      activities: sightseeing,
    },
    {
      title: 'More ways to explore',
      intro: 'A few more east-coast experiences worth adding to your Belle Mare itinerary.',
      activities: catchAll,
    },
  ].filter((g) => g.activities.length > 0);
}
