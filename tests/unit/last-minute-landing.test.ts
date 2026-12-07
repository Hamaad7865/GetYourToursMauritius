import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Locale } from '@/lib/i18n/config';
import type { TourSummary } from '@/lib/validation/tours';

/* /last-minute-tours-mauritius: the "free tomorrow" page. Pins that the grid is the live
 * api_home_picks answer in its own order, that a holiday never promises a trip, that an empty answer
 * still shows bookable tours, and FAQ text identical in the accordion and the FAQPage JSON-LD. */

const localeRef = vi.hoisted(() => ({ current: 'en' as Locale }));
const landing = vi.hoisted(() => ({
  activitiesBySlug: vi.fn(),
  featuredActivities: vi.fn(),
}));
const picksRef = vi.hoisted(() => ({ homePicks: vi.fn() }));

vi.mock('@/lib/i18n/server', () => ({
  getT: async () => (key: string, vars?: Record<string, string>) =>
    vars ? key.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? '') : key,
  getLocale: async () => localeRef.current,
}));
vi.mock('@/lib/seo/landing', () => landing);
vi.mock('@/lib/services/home-picks', () => picksRef);
vi.mock('@/lib/http/context', () => ({ publicServiceContext: () => ({}) }));

const tour = (slug: string) => ({ slug, title: slug }) as TourSummary;

const { default: LastMinutePage } =
  await import('../../app/(site)/last-minute-tours-mauritius/page');
const { FaqAccordion, FeaturedTours } = await import('@/components/seo/LandingSections');
const { JsonLd } = await import('@/components/seo/JsonLd');
const { PAGE_META_FR } = await import('@/lib/seo/page-meta-fr');
const { SEO_PAGES } = await import('@/lib/seo/page-registry');
const { SNIPPET_MAX } = await import('@/lib/seo/snippet');
const { formatTomorrow, isUnconfirmedHoliday, showFestiveLink } =
  await import('@/lib/seo/last-minute');

type El = { type: unknown; props: Record<string, unknown> };
const isEl = (n: unknown): n is El => !!n && typeof n === 'object' && 'type' in n && 'props' in n;
function findAll(node: unknown, target: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) {
    for (const c of node) findAll(c, target, out);
    return out;
  }
  if (!isEl(node)) return out;
  if (node.type === target) out.push(node);
  findAll(node.props?.children, target, out);
  return out;
}

async function render(locale: Locale) {
  localeRef.current = locale;
  return LastMinutePage();
}

const grid = (tree: unknown) => findAll(tree, FeaturedTours)[0]!.props;
const slugs = (tree: unknown) => (grid(tree).activities as TourSummary[]).map((a) => a.slug);

beforeEach(() => {
  landing.activitiesBySlug.mockReset();
  landing.featuredActivities.mockReset();
  picksRef.homePicks.mockReset();
  landing.featuredActivities.mockResolvedValue([tour('fallback-tour')]);
  landing.activitiesBySlug.mockImplementation(async (s: string[]) => s.map(tour));
  picksRef.homePicks.mockResolvedValue({
    date: '2026-12-08',
    mostBooked: [],
    freeTomorrow: ['catamaran-cruise-ile-aux-cerfs', 'north-tour'],
  });
});

describe('last-minute tours page', () => {
  it('lists the tours free tomorrow, best sellers first, under tomorrow’s date', async () => {
    picksRef.homePicks.mockResolvedValue({
      date: '2026-12-08',
      mostBooked: ['north-tour', 'catamaran-cruise-ile-aux-cerfs'],
      freeTomorrow: ['hiking-le-morne', 'catamaran-cruise-ile-aux-cerfs', 'north-tour'],
    });
    const tree = await render('en');
    // Ranked ones lead in rank order; an unranked tour (the hike) follows.
    expect(slugs(tree)).toEqual([
      'north-tour',
      'catamaran-cruise-ile-aux-cerfs',
      'hiking-le-morne',
    ]);
    expect(grid(tree).title).toBe('Free tomorrow, Tuesday 8 December');
    expect(landing.featuredActivities).not.toHaveBeenCalled();
  });

  it('writes tomorrow’s date in French on /fr', async () => {
    const tree = await render('fr');
    expect(grid(tree).title).toBe('Free tomorrow, mardi 8 décembre');
  });

  it('shows popular tours instead of an empty promise when nothing is free', async () => {
    picksRef.homePicks.mockResolvedValue({ date: '2026-12-08', mostBooked: [], freeTomorrow: [] });
    landing.activitiesBySlug.mockResolvedValue([]);
    const tree = await render('en');
    expect(slugs(tree)).toEqual(['fallback-tour']);
    expect(grid(tree).title).toBe('Popular trips');
  });

  it('still renders when the picks cannot be loaded', async () => {
    picksRef.homePicks.mockRejectedValue(new Error('db down'));
    const tree = await render('en');
    expect(slugs(tree)).toEqual(['fallback-tour']);
  });

  it.each(['2026-12-25', '2026-12-31', '2027-01-01', '2027-01-02'])(
    'never says a trip is free when tomorrow is %s',
    async (date) => {
      picksRef.homePicks.mockResolvedValue({
        date,
        mostBooked: [],
        freeTomorrow: ['catamaran-cruise-ile-aux-cerfs'],
      });
      const tree = await render('en');
      expect(grid(tree).title).toBe('Popular trips');
      expect(slugs(tree)).toEqual(['fallback-tour']);
      expect(landing.activitiesBySlug).not.toHaveBeenCalled();
    },
  );

  it.each(['en', 'fr'] as const)(
    'keeps the FAQ accordion and its JSON-LD identical (%s)',
    async (locale) => {
      const tree = await render(locale);
      const visible = findAll(tree, FaqAccordion)[0]!.props.items as { q: string; a: string }[];
      const faq = findAll(tree, JsonLd)
        .map((el) => el.props.data as { '@type': string; mainEntity?: unknown[] })
        .find((d) => d['@type'] === 'FAQPage')!;
      const fromJsonLd = (
        faq.mainEntity as { name: string; acceptedAnswer: { text: string } }[]
      ).map((m) => ({ q: m.name, a: m.acceptedAnswer.text }));
      expect(fromJsonLd).toEqual(visible);
      expect(visible.length).toBeGreaterThan(0);
      if (locale === 'fr') expect(visible[0]!.q.endsWith(' ?')).toBe(true);
    },
  );

  it('says the free-cancellation cut-off plainly in both languages', async () => {
    for (const locale of ['en', 'fr'] as const) {
      const visible = findAll(await render(locale), FaqAccordion)[0]!.props.items as {
        q: string;
        a: string;
      }[];
      const cancel = visible.find((f) => /cancel|annuler/i.test(f.q))!;
      expect(cancel.a).toMatch(/12:00 noon|12 h/);
    }
  });

  it('has an English and French snippet that fit the search result', () => {
    const page = SEO_PAGES.find((p) => p.path === '/last-minute-tours-mauritius')!;
    expect(page.defaultDescription.length).toBeLessThanOrEqual(SNIPPET_MAX);
    const fr = PAGE_META_FR['/last-minute-tours-mauritius']!;
    expect(fr.title.length).toBeLessThanOrEqual(60);
    expect(fr.title).toMatch(/[îÎ]le Maurice/);
    expect(fr.description.length).toBeLessThanOrEqual(SNIPPET_MAX);
  });
});

describe('last-minute helpers', () => {
  it('recognises only the four unconfirmed holiday dates', () => {
    expect(isUnconfirmedHoliday('2026-12-25')).toBe(true);
    expect(isUnconfirmedHoliday('2027-01-02')).toBe(true);
    expect(isUnconfirmedHoliday('2026-12-24')).toBe(false);
    expect(isUnconfirmedHoliday('2026-12-26')).toBe(false);
  });

  it('shows the festive banner link until 5 January Mauritius time', () => {
    expect(showFestiveLink(new Date('2027-01-04T19:59:00Z'))).toBe(true); // 23:59 on 4 Jan
    expect(showFestiveLink(new Date('2027-01-04T20:00:00Z'))).toBe(false); // 00:00 on 5 Jan
    expect(showFestiveLink(new Date('2026-12-07T00:00:00Z'))).toBe(true);
  });

  it('formats a Mauritius calendar day without drifting across the date line', () => {
    expect(formatTomorrow('2026-12-31', 'en')).toBe('Thursday 31 December');
    expect(formatTomorrow('2026-12-31', 'fr')).toBe('jeudi 31 décembre');
  });
});
