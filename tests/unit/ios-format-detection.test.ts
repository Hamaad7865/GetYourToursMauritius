import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PhoneLinks } from '@/components/site/PhoneLinks';
import { SITE_PHONES } from '@/lib/seo/site';

/**
 * iPhone Safari rewrites a page BEFORE React hydrates it: a phone number, date, address or email that
 * is plain text gets wrapped in its own tappable `<a>`. React then finds DOM it never rendered and
 * throws hydration error #418 ("server rendered HTML didn't match the client").
 *
 * Production, 5 Nov – 4 Dec 2026: #418 was the most frequent error on the site — 35 of the 37 iPhone
 * occurrences were on the quote pages, the only customer pages printing `SITE.phone` as bare text,
 * next to line dates ("2026-08-23 09:00 MUT") and the owner's free-text intro note. Every other page
 * that shows the number links it with `tel:`, and iPhones there almost never hit it.
 *
 * Two guards: the whole site opts out of the data detectors (every number we want tappable is an
 * explicit link), and the quote pages link the phone like the rest of the site.
 */

const QUOTE_PAGES = [
  'app/(site)/quotes/[ref]/page.tsx',
  'app/(site)/quotes/[ref]/balance/page.tsx',
  'app/(site)/quotes/[ref]/i/[seq]/page.tsx',
];

describe('iOS Safari data detectors', () => {
  it('are switched off site-wide, so Safari cannot rewrite text before hydration', () => {
    const layout = readFileSync('app/layout.tsx', 'utf8');
    const block = layout.match(/formatDetection:\s*\{([^}]*)\}/);
    expect(block, 'app/layout.tsx metadata must set formatDetection').not.toBeNull();
    for (const kind of ['telephone', 'date', 'address', 'email']) {
      expect(block![1]).toMatch(new RegExp(`${kind}:\\s*false`));
    }
  });

  it.each(QUOTE_PAGES)('%s links the phone number instead of printing bare text', (file) => {
    const src = readFileSync(file, 'utf8');
    // A bare `{SITE.phone}` text node is exactly what Safari wraps in its own <a>.
    expect(src).not.toMatch(/\{SITE\.phone|\{SITE_PHONES/);
    expect(src).toContain('<PhoneLinks');
  });

  it('PhoneLinks wraps every number in its own tel: link', () => {
    const html = renderToStaticMarkup(createElement(PhoneLinks));
    for (const phone of SITE_PHONES) {
      expect(html).toContain(
        `<a href="tel:${phone.replace(/\s/g, '')}" class="whitespace-nowrap">${phone}</a>`,
      );
    }
  });
});
