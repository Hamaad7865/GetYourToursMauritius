import { describe, expect, it } from 'vitest';
import nextConfig from '../../next.config.mjs';
import { ATTRACTION_MERGED_INTO } from '@/lib/content/attraction-merges';
import { attractionPath } from '@/lib/content/attractions';
import { getPost, localisedPost } from '@/lib/content/blog';
import { HANDWRITTEN_POSTS_FR } from '@/lib/content/blog-handwritten';
import { POSTS_FR } from '@/lib/content/_blog.fr.gen';
import { PLACES_MENU, THINGS_MENU_STATIC } from '@/lib/nav/mega-menu';

/**
 * A thin attraction page folded into its guide is expressed in two places that must agree: the map
 * in attraction-merges.ts (which attractionPath, the mega-menu and the sitemap read) and the 308
 * pair in next.config.mjs. Drop a redirect and the old URL serves a live, unlinked duplicate — the
 * very split the merge was for. Drop the map entry and every card and menu link points at a redirect.
 */

type Redirect = { source: string; destination: string; permanent?: boolean };

async function redirects(): Promise<Redirect[]> {
  return ((await nextConfig.redirects?.()) ?? []) as Redirect[];
}

const merges = Object.entries(ATTRACTION_MERGED_INTO);

describe('ATTRACTION_MERGED_INTO', () => {
  it('has merges to check', () => {
    expect(merges.length).toBeGreaterThan(0);
  });

  it.each(merges)('%s 308s to its guide in English and French', async (slug, guide) => {
    const all = await redirects();
    expect(all).toContainEqual({
      source: `/attractions/${slug}`,
      destination: guide,
      permanent: true,
    });
    expect(all).toContainEqual({
      source: `/fr/attractions/${slug}`,
      destination: `/fr${guide}`,
      permanent: true,
    });
  });

  it('next.config.mjs redirects no attraction that the map does not merge', async () => {
    const sources = (await redirects())
      .map((r) => r.source.match(/^\/attractions\/([a-z0-9-]+)$/)?.[1])
      .filter((s): s is string => s !== undefined);
    expect(sources.sort()).toEqual(Object.keys(ATTRACTION_MERGED_INTO).sort());
  });

  it.each(merges)('%s targets a guide that exists in both languages', (_slug, guide) => {
    const postSlug = guide.replace(/^\/blog\//, '');
    const post = getPost(postSlug);
    expect(post?.path).toBe(guide);
    // A French body of its own, not the English fallback.
    expect(HANDWRITTEN_POSTS_FR[postSlug] ?? POSTS_FR[postSlug]).toBeDefined();
    expect(localisedPost(post!, 'fr').title).not.toBe(post!.title);
  });

  it.each(merges)('every internal link to %s goes straight to the guide', (slug, guide) => {
    expect(attractionPath(slug)).toBe(guide);
    const menuHrefs = JSON.stringify([PLACES_MENU, THINGS_MENU_STATIC]);
    expect(menuHrefs).not.toContain(`/attractions/${slug}"`);
  });
});
