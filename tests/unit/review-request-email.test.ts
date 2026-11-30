import { describe, expect, it } from 'vitest';
import { renderReviewRequestEmail, starReviewUrl } from '@/lib/email/review-request';

const GOOGLE_URL = 'https://g.page/r/test-review-link/review';

describe('renderReviewRequestEmail', () => {
  it('includes both buttons, worded identically regardless of any known rating', () => {
    const email = renderReviewRequestEmail({
      customerName: 'Alex Guest',
      activityTitle: 'Dolphin Swim',
      siteReviewUrl: 'https://bellemaretours.com/reviews/write?token=abc123',
      googleReviewUrl: GOOGLE_URL,
    });
    expect(email.subject).toContain('Dolphin Swim');
    expect(email.html).toContain('Review us on our site');
    expect(email.html).toContain('Review us on Google');
    expect(email.html).toContain('https://bellemaretours.com/reviews/write?token=abc123');
    expect(email.html).toContain(GOOGLE_URL);
    expect(email.text).toContain(GOOGLE_URL);
  });

  it('offers five one-tap stars that only open the form, above the same two buttons', () => {
    const site = 'https://bellemaretours.com/reviews/write?token=abc123';
    const email = renderReviewRequestEmail({
      customerName: 'Alex Guest',
      activityTitle: 'Dolphin Swim',
      siteReviewUrl: site,
      googleReviewUrl: GOOGLE_URL,
    });
    for (const n of [1, 2, 3, 4, 5]) expect(email.html).toContain(`href="${site}&amp;rating=${n}"`);
    expect(email.html).not.toContain('rating=6');
    expect(email.html).toContain('Tap a star to rate your trip');
    // The stars sit before both buttons; the Google button appears exactly once, for everyone.
    expect(email.html.indexOf('rating=5')).toBeLessThan(email.html.indexOf('Review us on Google'));
    expect(email.html.split(GOOGLE_URL)).toHaveLength(2);
    expect(starReviewUrl('https://x.test/reviews/write', 3)).toBe(
      'https://x.test/reviews/write?rating=3',
    );
  });

  it('localises the star row', () => {
    const email = renderReviewRequestEmail({
      customerName: 'Alex',
      activityTitle: 'Dauphins',
      siteReviewUrl: 'https://bellemaretours.com/reviews/write?token=x',
      googleReviewUrl: GOOGLE_URL,
      locale: 'fr',
    });
    expect(email.html).toContain('Touchez une étoile pour noter votre sortie');
    expect(email.html).toContain('5 étoiles sur 5');
  });

  it('escapes a hostile activity title so it cannot break out of the HTML', () => {
    const email = renderReviewRequestEmail({
      customerName: 'X',
      activityTitle: '<script>alert(1)</script>',
      siteReviewUrl: 'https://bellemaretours.com/reviews/write?token=x',
      googleReviewUrl: GOOGLE_URL,
    });
    expect(email.html).not.toContain('<script>');
    expect(email.html).toContain('&lt;script&gt;');
  });
});
