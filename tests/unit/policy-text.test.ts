import { describe, expect, it } from 'vitest';
import {
  cancellationPolicyText,
  FULL_REFUND_24H,
  isFreeCancellationPolicy,
  languageName,
} from '@/lib/catalogue/policy-text';
import { translate } from '@/lib/i18n/translate';

describe('cancellationPolicyText', () => {
  // Every spelling of the standard policy found in the catalogue on 2026-12-05.
  it.each([
    'Free cancellation up to 24 hours before your activity for a full refund.',
    'Full refund up to 24 hours',
    'Full Refund up to 24 Hours',
    'Full Refund up to 24 hours',
    'Full refund up to 24 Hours',
    'Full refund up to 24hours',
    'Free cancellation up to 24 hours before for a full refund.',
    'Cancel before 24hours for a full refund',
  ])('folds %j onto the canonical sentence, which has a French translation', (raw) => {
    expect(cancellationPolicyText(raw)).toBe(FULL_REFUND_24H);
    expect(translate('fr', cancellationPolicyText(raw))).not.toBe(FULL_REFUND_24H);
    expect(isFreeCancellationPolicy(raw)).toBe(true);
  });

  it('passes any other policy through as typed, and does not call it free', () => {
    const raw = '50% cancellation fees apply 24 hours in advance';
    expect(cancellationPolicyText(raw)).toBe(raw);
    expect(isFreeCancellationPolicy(raw)).toBe(false);
  });
});

describe('languageName', () => {
  it('turns language codes into the English names the translations are keyed by', () => {
    expect(languageName('en')).toBe('English');
    expect(languageName('fr')).toBe('French');
    expect(languageName('French')).toBe('French');
    expect(translate('fr', languageName('fr'))).toBe('français');
  });
});
