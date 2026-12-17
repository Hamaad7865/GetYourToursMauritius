import { describe, expect, it } from 'vitest';
import {
  buildInquiryMessage,
  inquiryEstimateLines,
  inquiryPartyText,
  inquiryReady,
  packInquiryContact,
  type InquiryDetails,
  type InquiryEstimate,
} from '@/lib/catalogue/inquiry';

const FULL: InquiryDetails = {
  activityTitle: 'Skydiving',
  name: 'Jane Doe',
  email: 'jane@example.com',
  phone: '+230 5555 5555',
  date: '2026-09-01',
  people: 2,
};

describe('inquiryReady', () => {
  it('is true once name, email, phone, date and a people count are all present', () => {
    expect(inquiryReady(FULL)).toBe(true);
  });

  it('is false when any required field is missing', () => {
    expect(inquiryReady({ ...FULL, name: '' })).toBe(false);
    expect(inquiryReady({ ...FULL, name: '   ' })).toBe(false);
    expect(inquiryReady({ ...FULL, email: '' })).toBe(false);
    expect(inquiryReady({ ...FULL, phone: '' })).toBe(false);
    expect(inquiryReady({ ...FULL, date: '' })).toBe(false);
  });

  it('is false when the party size is zero or unset', () => {
    expect(inquiryReady({ ...FULL, people: 0 })).toBe(false);
    expect(inquiryReady({ name: 'Jane', email: 'a@b.com', phone: '123', date: '2026-09-01' })).toBe(
      false,
    );
  });
});

describe('buildInquiryMessage', () => {
  it('includes the activity title and every field', () => {
    const msg = buildInquiryMessage(FULL);
    expect(msg).toContain('Trip request: Skydiving');
    expect(msg).toContain('Name: Jane Doe');
    expect(msg).toContain('Preferred date: 2026-09-01');
    expect(msg).toContain('People: 2');
    expect(msg).toContain('Phone: +230 5555 5555');
    expect(msg).toContain('Email: jane@example.com');
  });

  it('falls back to "Flexible" when no date is chosen', () => {
    expect(buildInquiryMessage({ ...FULL, date: '' })).toContain('Preferred date: Flexible');
  });
});

/** A private catamaran for 4 with two lobster lunches — the request the owner asked to be priced. */
const ESTIMATE: InquiryEstimate = {
  optionName: 'Private catamaran',
  vehicleName: null,
  guests: 4,
  bands: null,
  baseEur: 650,
  supplements: [{ name: 'Lobster lunch', qty: 2, unitEur: 35 }],
  totalEur: 720,
};

describe('inquiryPartyText', () => {
  it('counts heads with the right noun', () => {
    expect(inquiryPartyText({ guests: 4, bands: null })).toBe('4 people');
    expect(inquiryPartyText({ guests: 1, bands: null })).toBe('1 person');
  });

  it('lists the age bands when the option is age-banded', () => {
    expect(
      inquiryPartyText({
        guests: 3,
        bands: [
          { label: 'Adult', qty: 2 },
          { label: 'Child', qty: 1 },
        ],
      }),
    ).toBe('2 × Adult, 1 × Child');
  });
});

describe('inquiryEstimateLines', () => {
  it('itemises the tour, each supplement and the total, in EUR', () => {
    expect(inquiryEstimateLines(ESTIMATE)).toEqual([
      'Price estimate (from the website):',
      '- Private catamaran · 4 people: €650',
      '- Lobster lunch × 2 (€35 per person): €70',
      'Estimated total: €720',
    ]);
  });

  it('names the vehicle and drops a missing option name', () => {
    const lines = inquiryEstimateLines({
      ...ESTIMATE,
      optionName: null,
      vehicleName: 'Sedan',
      guests: 3,
      supplements: [],
      baseEur: 70,
      totalEur: 70,
    });
    expect(lines[1]).toBe('- Sedan · 3 people: €70');
  });

  it('keeps cents and marks a free supplement as included', () => {
    const lines = inquiryEstimateLines({
      ...ESTIMATE,
      supplements: [
        { name: 'Lobster lunch', qty: 3, unitEur: 32.5 },
        { name: 'Snorkelling gear', qty: 4, unitEur: 0 },
      ],
      totalEur: 747.5,
    });
    expect(lines).toContain('- Lobster lunch × 3 (€32.50 per person): €97.50');
    expect(lines).toContain('- Snorkelling gear × 4: included');
    expect(lines).toContain('Estimated total: €747.50');
  });
});

describe('buildInquiryMessage with an estimate', () => {
  it('appends the price block after the contact details', () => {
    const msg = buildInquiryMessage({ ...FULL, people: 4, estimate: ESTIMATE });
    expect(msg).toContain('Lobster lunch × 2 (€35 per person): €70');
    expect(msg).toContain('Estimated total: €720');
    expect(msg.indexOf('Email: jane@example.com')).toBeLessThan(msg.indexOf('Price estimate'));
  });

  it('carries no price block when the page could not price the request', () => {
    expect(buildInquiryMessage({ ...FULL, estimate: null })).not.toContain('Price estimate');
  });
});

describe('packInquiryContact', () => {
  it('joins phone, email, date and party size with " · "', () => {
    expect(packInquiryContact(FULL)).toBe(
      '+230 5555 5555 · jane@example.com · Date: 2026-09-01 · 2 people',
    );
  });

  it('omits the date segment when unset', () => {
    expect(packInquiryContact({ ...FULL, date: '' })).toBe(
      '+230 5555 5555 · jane@example.com · 2 people',
    );
  });

  it('uses singular "person" for a party of one', () => {
    const packed = packInquiryContact({ ...FULL, people: 1 });
    expect(packed).toContain('1 person');
    expect(packed).not.toContain('1 people');
  });

  it("stays within the leads schema's 200-char contact cap", () => {
    const long = { ...FULL, phone: 'x'.repeat(250) };
    expect(packInquiryContact(long).length).toBeLessThanOrEqual(200);
  });
});
