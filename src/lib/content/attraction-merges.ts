/**
 * Attraction pages folded into the long-form guide on the same place.
 *
 * Each of these was a thin templated page (no ATTRACTION_EXTRA editorial) with the SAME subject — and
 * for Grand Bassin the very same title — as a full blog guide. Search Console (18 Nov – 1 Dec 2026)
 * had the guide on page one or two and the attraction page at #13–#51 with no clicks: two URLs
 * splitting one topic. A link from the attraction to the guide (ATTRACTION_LINKS, Oct 2026) did not
 * settle it, so the attraction page now 308s to the guide and every internal link points there.
 *
 * This map is the SINGLE place a merge is expressed. `attractionPath()` (cards, nearby rails, the
 * planner), the mega-menu and the sitemap all read it, so nothing keeps linking or listing the old
 * URL. Each entry needs its two redirects in next.config.mjs (English AND /fr — config redirects run
 * before the locale middleware); tests/unit/attraction-merges.test.ts guards the pair.
 *
 * Import-free on purpose: the mega-menu reads it and must stay light.
 */
export const ATTRACTION_MERGED_INTO: Record<string, string> = {
  'grand-bassin-ganga-talao': '/blog/grand-bassin-guide',
  'tamarind-falls': '/blog/tamarind-falls-guide',
  'black-river-gorges-national-park': '/blog/black-river-gorges-guide',
};
