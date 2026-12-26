import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Locale } from '@/lib/i18n/config';
import type { TourSummary } from '@/lib/validation/tours';

/* /rainy-day-tours-mauritius: the wet-day booking page. Pins the two hand-picked grids (tours by car
 * and under the sea), the fallback when the catalogue no longer has any of the picks, and FAQ text
 * identical in the accordion and the FAQPage JSON-LD in both languages. */

const localeRef = vi.hoisted(() => ({ current: 'en' as Locale }));
const landing = vi.hoisted(() => ({
  activitiesBySlug: vi.fn(),
  featuredActivities: vi.fn(),
}));

vi.mock('@/lib/i18n/server', () => ({
  getT: async () => (key: string) => key,
  getLocale: async () => localeRef.current,
}));
vi.mock('@/lib/seo/landing', () => landing);

const tour = (slug: string) => ({ slug, title: slug }) as TourSummary;

const { default: RainyPage } = await import('../../app/(site)/rainy-day-tours-mauritius/page');
const { FaqAccordion, FeaturedTours } = await import('@/components/seo/LandingSections');
const { JsonLd } = await import('@/components/seo/JsonLd');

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
  return RainyPage();
}

const gridSlugs = (tree: unknown) =>
  findAll(tree, FeaturedTours).map((el) =>
    (el.props.activities as TourSummary[]).map((a) => a.slug),
  );

beforeEach(() => {
  landing.activitiesBySlug.mockReset();
  landing.featuredActivities.mockReset();
  landing.featuredActivities.mockResolvedValue([tour('fallback-tour')]);
});

describe('Rainy-day tours page', () => {
  it('splits the picks into tours by car and trips under the sea', async () => {
    landing.activitiesBySlug.mockResolvedValue([
      tour('port-louis-city-tour'),
      tour('blue-safari-submarine-subscooter'),
      tour('tea-tasting-tour'),
    ]);
    const [land, undersea] = gridSlugs(await render('en'));
    expect(land).toEqual(['port-louis-city-tour', 'tea-tasting-tour']);
    expect(undersea).toEqual(['blue-safari-submarine-subscooter']);
    expect(landing.featuredActivities).not.toHaveBeenCalled();
  });

  it('falls back to a general listing when none of the picks are published', async () => {
    landing.activitiesBySlug.mockResolvedValue([]);
    const [favourites, treats] = gridSlugs(await render('en'));
    expect(favourites).toEqual(['fallback-tour']);
    expect(treats).toEqual([]);
  });

  it.each(['en', 'fr'] as const)(
    'keeps the FAQ accordion and its JSON-LD identical (%s)',
    async (locale) => {
      landing.activitiesBySlug.mockResolvedValue([]);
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
});
