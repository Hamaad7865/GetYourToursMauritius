/** Shared month-grid maths for the app's calendars (booking widget + trip range picker), so both
 *  lay out weeks identically. Monday-first, matching the WEEKDAYS row they render. */

/**
 * One month as calendar cells: leading `null`s pad the first row to the correct weekday, then a Date
 * per day. Monday-first (JS `getDay()` is Sunday-first, hence the `+ 6) % 7` rotation).
 */
export function monthCells(year: number, month: number): Array<Date | null> {
  const firstWeekday = (new Date(year, month, 1).getDay() + 6) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  const cells: Array<Date | null> = Array.from({ length: firstWeekday }, () => null);
  for (let d = 1; d <= days; d += 1) cells.push(new Date(year, month, d));
  return cells;
}

/**
 * The month a date picker should show (as the 1st of that month) for a Date `d`, kept inside the
 * picker's own `min`/`max` bounds ('YYYY-MM-DD' or ''). A day before `min` shows `min`'s month and a
 * day after `max` shows `max`'s month, so the panel always opens on bookable days.
 *
 * Clamp the whole month, never the year alone: keeping today's month and only lifting the year put a
 * return-date picker in December 2026 with min 2027-01-05 on December 2027, and guests who paged
 * forward from there picked a return day a year late (bookings BMT3B16CB8BBCE7E, BMT88A28D9BA2BF4).
 */
export function clampMonth(d: Date, min?: string, max?: string): Date {
  const month = new Date(d.getFullYear(), d.getMonth(), 1);
  const lo = monthOfKey(min);
  const hi = monthOfKey(max);
  if (lo && month < lo) return lo;
  if (hi && month > hi) return hi;
  return month;
}

function monthOfKey(key: string | undefined): Date | null {
  const m = /^(\d{4})-(\d{2})-\d{2}$/.exec((key ?? '').trim());
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, 1) : null;
}
