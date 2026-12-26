import { describe, expect, it } from 'vitest';
import { catamaranSnippet } from '@/components/seo/CatamaranComparison';

describe('catamaranSnippet', () => {
  it('puts the cheapest shared seat and the private boat price in both languages', () => {
    const s = catamaranSnippet({
      sharedFullDay: { eur: 55 },
      sharedShort: { eur: 65, title: 'Catamaran Sunset Cruise' },
      privateBoat: { eur: 750, guests: 4 },
    })!;
    expect(s.en.title).toBe('Catamaran Mauritius from €55: Cruises & Day Trips');
    expect(s.en.description).toContain('Shared from €55, private boats from €750.');
    expect(s.fr.title).toBe('Catamaran à l’île Maurice dès 55 € : croisières et sorties');
    expect(s.fr.description).toContain('Partagées dès 55 €, bateau privé dès 750 €.');
  });

  it('uses the shorter cruise when it is the cheaper seat, and never rounds a price down', () => {
    const s = catamaranSnippet({
      sharedFullDay: { eur: 70 },
      sharedShort: { eur: 49.5, title: 'Sunset' },
      privateBoat: null,
    })!;
    expect(s.en.title).toContain('from €49.50');
    expect(s.en.description).not.toContain('private');
  });

  it('keeps titles and descriptions inside what Google shows', () => {
    const s = catamaranSnippet({
      sharedFullDay: { eur: 155 },
      sharedShort: null,
      privateBoat: { eur: 1250, guests: 4 },
    })!;
    for (const m of [s.en, s.fr]) {
      expect(m.title.length).toBeLessThanOrEqual(65);
      expect(m.description.length).toBeLessThanOrEqual(165);
    }
  });

  it('falls back to the fixed title when the catalogue has no shared price', () => {
    expect(
      catamaranSnippet({ sharedFullDay: null, sharedShort: null, privateBoat: null }),
    ).toBeNull();
  });
});
