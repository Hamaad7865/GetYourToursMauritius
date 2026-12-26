import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Locale } from '@/lib/i18n/config';
import type { TourSummary } from '@/lib/validation/tours';

/* /january-tours-mauritius: the January booking page. Pins the two hand-picked grids (sea mornings and
 * the showery-day plan B), the fallback when the catalogue no longer has any of the picks, FAQ text
 * identical in the accordion and the FAQPage JSON-LD in both languages, and the owner's answer that
 * snorkel gear is not included on the shared catamaran. */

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

const { default: JanuaryPage } = await import('../../app/(site)/january-tours-mauritius/page');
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
  return JanuaryPage();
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

describe('January tours page', () => {
  it('splits the picks into sea mornings and the showery-day plan B', async () => {
    landing.activitiesBySlug.mockResolvedValue([
      tour('catamaran-cruise-ile-aux-cerfs'),
      tour('tea-tasting-tour'),
      tour('seaplane'),
    ]);
    const [sea, showery] = gridSlugs(await render('en'));
    expect(sea).toEqual(['catamaran-cruise-ile-aux-cerfs', 'seaplane']);
    expect(showery).toEqual(['tea-tasting-tour']);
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

  it.each(['en', 'fr'] as const)(
    'never promises snorkel gear on the shared catamaran (%s)',
    async (locale) => {
      landing.activitiesBySlug.mockResolvedValue([]);
      const tree = await render(locale);
      const items = findAll(tree, FaqAccordion)[0]!.props.items as { q: string; a: string }[];
      const gear = items.find((i) => /snorkel/i.test(i.q))!;
      expect(
        gear.a.startsWith(
          locale === 'fr' ? 'Pas sur le catamaran partagé' : 'Not on the shared catamaran',
        ),
      ).toBe(true);
    },
  );
});
