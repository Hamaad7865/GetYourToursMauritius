import type { Locale } from '@/lib/i18n/config';

/**
 * Helpers for /last-minute-tours-mauritius and the homepage's last-minute banner.
 *
 * SEASONAL: the dates below are for 2026–27. Update them before December 2027.
 */

/**
 * Days no operator has confirmed trips for (the Christmas page and the Christmas guide say the same):
 * on these the page must never promise that a trip runs, only send guests to us to confirm.
 */
const UNCONFIRMED_HOLIDAYS = new Set(['2026-12-25', '2026-12-31', '2027-01-01', '2027-01-02']);

export function isUnconfirmedHoliday(ymd: string): boolean {
  return UNCONFIRMED_HOLIDAYS.has(ymd);
}

/** "Tuesday 8 December" / "mardi 8 décembre" for a Mauritius calendar day (YYYY-MM-DD). */
export function formatTomorrow(ymd: string, locale: Locale): string {
  return new Date(`${ymd}T12:00:00Z`).toLocaleDateString(locale === 'fr' ? 'fr-FR' : 'en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });
}

/** The homepage banner's second link (Christmas & New Year tours) goes away after the festive fortnight. */
const FESTIVE_LINK_UNTIL_MS = Date.parse('2027-01-04T20:00:00Z'); // 05 Jan 2027 00:00, Mauritius

export function showFestiveLink(now: Date): boolean {
  return now.getTime() < FESTIVE_LINK_UNTIL_MS;
}
