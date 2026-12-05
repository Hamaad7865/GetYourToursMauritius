/**
 * Display text for two free-text activity fields that are typed by hand in the activity editor and
 * shown on every tour page (facts row, FAQ and its FAQPage JSON-LD).
 *
 * Both reach the page through `t()`, whose lookup is an EXACT string match. The catalogue holds the
 * same 24-hour policy spelled seven ways ("Full Refund up to 24 Hours", "Full refund up to 24hours",
 * …) and two activities list languages as `en`/`fr` codes, so French tour pages printed English
 * ("Annulation gratuite — Full refund up to 24 hours") and every variant needed its own key. These
 * fold the variants onto one canonical English sentence that has a French translation in
 * `src/lib/i18n/messages.ts`. Pure and import-free so client components can use it.
 */

/** The canonical wording of the standard policy (also the activity editor's default). */
export const FULL_REFUND_24H =
  'Free cancellation up to 24 hours before your activity for a full refund.';

/** Every spelling in the catalogue (Dec 2026) that means "cancel 24h+ ahead, full refund". */
const FULL_REFUND_24H_VARIANTS = new Set([
  'full refund up to 24 hours',
  'free cancellation up to 24 hours before your activity for a full refund',
  'free cancellation up to 24 hours before for a full refund',
  'cancel before 24 hours for a full refund',
]);

function normalise(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/24\s*hours?/g, '24 hours')
    .replace(/[.!]+$/, '');
}

/** The policy as a translation key: a known variant becomes the canonical sentence, anything else
 *  is passed through as typed (it then shows in English, as before). */
export function cancellationPolicyText(raw: string): string {
  return FULL_REFUND_24H_VARIANTS.has(normalise(raw)) ? FULL_REFUND_24H : raw.trim();
}

/** Whether the policy really is a free cancellation — "50% cancellation fees apply…" is not, and must
 *  not sit under a "Free cancellation" heading. */
export function isFreeCancellationPolicy(raw: string): boolean {
  const n = normalise(raw);
  return (
    FULL_REFUND_24H_VARIANTS.has(n) || n === 'full refund' || n.startsWith('free cancellation')
  );
}

const LANGUAGE_CODES: Record<string, string> = { en: 'English', fr: 'French' };

/** A guide language as an English name (the translation key): `en` → `English`. */
export function languageName(lang: string): string {
  return LANGUAGE_CODES[lang.trim().toLowerCase()] ?? lang.trim();
}
