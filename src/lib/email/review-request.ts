import { escapeHtml } from './booking-confirmation';
import { translate } from '@/lib/i18n/translate';
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/lib/i18n/config';

/**
 * Post-trip review-request email. Mirrors booking-confirmation.ts's email-safe construction
 * (inline styles only, table layout, ~600px width). The two buttons are ALWAYS both present and
 * identically worded — this feature must never branch on a rating to decide whether the Google
 * button appears (Google's anti-gating policy; see the design spec §2e). No I/O, no Date.now().
 *
 * Localised (Task 16) via `input.locale` — the guest's booking locale, carried on the review_invites
 * outbox payload (this is sent days later by a cron sweep, off-request). An unrecognised/absent value
 * falls back to English rather than throwing.
 */

const ACCENT = '#0E8C92';
const INK = '#1f2937';
const MUTED = '#6b7280';
const BORDER = '#e5e7eb';

export interface ReviewRequestInput {
  customerName: string;
  activityTitle: string;
  siteReviewUrl: string;
  googleReviewUrl: string;
  locale?: Locale | string | null;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

function button(href: string, label: string): string {
  return `
              <table role="presentation" cellpadding="0" cellspacing="0" style="display:inline-block;margin:0 8px 8px 0;">
                <tr>
                  <td style="border-radius:6px;background:${ACCENT};">
                    <a href="${escapeHtml(href)}" style="display:inline-block;padding:12px 20px;color:#ffffff;font-size:14px;font-weight:bold;text-decoration:none;border-radius:6px;">${escapeHtml(label)}</a>
                  </td>
                </tr>
              </table>`;
}

/** The on-site form link with a star rating already chosen (`&rating=n`). */
export function starReviewUrl(siteReviewUrl: string, n: number): string {
  return `${siteReviewUrl}${siteReviewUrl.includes('?') ? '&' : '?'}rating=${n}`;
}

const STAR = '#F5A623'; // = --color-gold-light, the site's star colour

/**
 * One-tap rating (30 Nov 2026: 81 invites a month, only 11% used). Five tappable stars, each opening
 * the on-site form with that rating already chosen. Text glyphs, not images: most mail clients block
 * images until asked, and a blocked star row would be the one thing the guest can't see.
 *
 * A tap only OPENS the form; nothing is recorded until the guest submits it. Mail scanners (Outlook
 * Safe Links, Gmail) fetch every link in a message, so a GET that saved a rating would file five
 * ratings per email. The stars sit ABOVE both buttons and never change them: the Google button is the
 * same for every guest whatever star they might tap (no review gating).
 */
function starRow(siteReviewUrl: string, t: (key: string, vars?: Record<string, number>) => string) {
  const cells = [1, 2, 3, 4, 5]
    .map(
      (n) => `
                  <td align="center" style="padding:0 2px;">
                    <a href="${escapeHtml(starReviewUrl(siteReviewUrl, n))}" title="${escapeHtml(t('{n} out of 5 stars', { n }))}" aria-label="${escapeHtml(t('{n} out of 5 stars', { n }))}" style="display:block;width:48px;line-height:48px;font-size:40px;color:${STAR};text-decoration:none;">&#9733;</a>
                  </td>`,
    )
    .join('');
  return `
              <p style="margin:0 0 6px 0;color:${INK};font-size:15px;font-weight:bold;">${escapeHtml(t('Tap a star to rate your trip'))}</p>
              <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 4px 0;">
                <tr>${cells}
                </tr>
                <tr>
                  <td colspan="2" align="left" style="padding:0 4px;color:${MUTED};font-size:11px;">${escapeHtml(t('Poor'))}</td>
                  <td></td>
                  <td colspan="2" align="right" style="padding:0 4px;color:${MUTED};font-size:11px;">${escapeHtml(t('Excellent'))}</td>
                </tr>
              </table>
              <p style="margin:16px 0 12px 0;color:${MUTED};font-size:13px;">${escapeHtml(t('Or choose where to write your review:'))}</p>`;
}

export function renderReviewRequestEmail(input: ReviewRequestInput): RenderedEmail {
  const locale: Locale = isLocale(input.locale) ? input.locale : DEFAULT_LOCALE;
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, key, vars);
  const operator = 'Belle Mare Tours';

  const subject = t('How was your {activity}?', { activity: input.activityTitle });

  const html = `<!-- ${operator} review request -->
<div style="margin:0;padding:0;background:#f3f4f6;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:24px 0;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:600px;background:#ffffff;border-radius:8px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;">
          <tr>
            <td style="background:${ACCENT};padding:20px 28px;color:#ffffff;font-size:18px;font-weight:bold;">
              ${operator}
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <h1 style="margin:0 0 8px 0;color:${INK};font-size:22px;">${escapeHtml(t('How was your {activity}?', { activity: input.activityTitle }))}</h1>
              <p style="margin:0 0 20px 0;color:${MUTED};font-size:14px;line-height:1.5;">
                ${escapeHtml(
                  t(
                    "Hi {name}, thanks for touring with us. If you have a minute, we'd love to hear how it went — it helps other travellers find us too.",
                    { name: input.customerName },
                  ),
                )}
              </p>
              ${starRow(input.siteReviewUrl, t)}
              ${button(input.siteReviewUrl, t('Review us on our site'))}
              ${button(input.googleReviewUrl, t('Review us on Google'))}
              <p style="margin:20px 0 0 0;color:${MUTED};font-size:13px;line-height:1.6;">
                ${escapeHtml(t('Thanks again for choosing {operator}.', { operator }))}
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 28px;background:#f9fafb;border-top:1px solid ${BORDER};color:${MUTED};font-size:12px;">
              ${operator}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</div>`;

  const text = [
    t('Hi {name},', { name: input.customerName }),
    '',
    t("How was your {activity}? If you have a minute, we'd love to hear how it went.", {
      activity: input.activityTitle,
    }),
    '',
    `${t('Review us on our site')}: ${input.siteReviewUrl}`,
    `${t('Review us on Google')}: ${input.googleReviewUrl}`,
    '',
    t('Thanks again for choosing {operator}.', { operator }),
  ].join('\n');

  return { subject, html, text };
}
