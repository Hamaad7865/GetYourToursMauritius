import { describe, expect, it } from 'vitest';
import { clampMonth } from '@/lib/calendar/month';

const ym = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

describe('clampMonth (the month a date picker opens on)', () => {
  it('opens on the min month when today is before min, even across a year end', () => {
    // BMT3B16CB8BBCE7E: booked 2026-12-12, arrival 2027-01-05. The old year-only clamp: Dec 2027.
    expect(ym(clampMonth(new Date(2026, 11, 12), '2027-01-05'))).toBe('2027-01');
    // BMT88A28D9BA2BF4: booked 2026-11-20, arrival 2027-04-16. The old clamp opened Nov 2027.
    expect(ym(clampMonth(new Date(2026, 10, 20), '2027-04-16'))).toBe('2027-04');
  });

  it('keeps the current month when it is inside the bounds', () => {
    expect(ym(clampMonth(new Date(2026, 11, 15), '2026-12-01', '2027-06-30'))).toBe('2026-12');
    expect(ym(clampMonth(new Date(2026, 11, 15)))).toBe('2026-12');
  });

  it('opens on the max month when the date is after max', () => {
    expect(ym(clampMonth(new Date(2027, 8, 1), undefined, '2027-03-10'))).toBe('2027-03');
  });

  it('ignores empty or malformed bounds', () => {
    expect(ym(clampMonth(new Date(2026, 4, 9), '', 'nope'))).toBe('2026-05');
  });
});
