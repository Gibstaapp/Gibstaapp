import { describe, expect, it } from 'vitest';
import { dropNonBeerWebsitePrices, hasBeerEvidence, isNotBeer, keepEvidenced, unevidencedIds } from '../src/beer/not-beer.ts';
import { withoutShadowed } from '../src/beer/rank.ts';
import type { BeerPrice } from '@gib/shared';

// Real snippets from the live site (Dec 1): a restaurant's membership page read as beer prices.
describe('commerce lines are not drinks (Urban Plates "Plate Pass" page)', () => {
  it.each([
    ['Annual online dining credit', 'annual online dining credit $15 Plate Pass Platinum'],
    ['Only', 'only $3.75 per month with dining credit'],
    ['Plate Pass Gold', 'Plate Pass Gold $5 per month $30 billed every 6 months'],
  ])('%s', (item, snippet) => { expect(isNotBeer(item, snippet)).toBe(true); expect(hasBeerEvidence(item, snippet)).toBe(false); });
  it('a real beer is untouched', () => {
    expect(isNotBeer('Hazy IPA', 'Hazy IPA $8 16oz draft')).toBe(false);
    expect(isNotBeer('Nado', 'Coronado Brewing Co. Nado $8.50 5% ABV')).toBe(false);
  });
});

describe('what counts as evidence of a beer', () => {
  it('a style, a brewery, an ABV, a size or a draft word', () => {
    expect(hasBeerEvidence('Hazy IPA')).toBe(true);
    expect(hasBeerEvidence('Coronado Brewing Co. Nado')).toBe(true);
    expect(hasBeerEvidence('Calidad', 'Calidad $8.50 Mexican Lager / 5% ABV')).toBe(true);
    expect(hasBeerEvidence('Nado', 'Nado $8 16 oz')).toBe(true);
    expect(hasBeerEvidence('Pacifico', 'Pacifico $6 bottle')).toBe(true);
  });
  it('a price with nothing about drinks around it is not', () => {
    expect(hasBeerEvidence('Chicken Wrap', 'Chicken Wrap $12 avocado')).toBe(false);
    expect(hasBeerEvidence('Only', 'only $3.75 per month')).toBe(false);
  });
});

const p = (item: string, price: number, snippet: string, extra: Partial<BeerPrice> = {}): BeerPrice => ({
  id: `${item}:${price}`, venueId: 'v', item, price, kind: 'regular', source: 'website', snippet, reportedAt: '2026-12-01T00:00:00Z', ...extra,
} as BeerPrice);

// Monarch Ocean Pub: its Mon-Fri 4-6 PM drinks ($7 Calidad) were stored as an everyday price next to the $8.50 menu price.
describe('a happy-hour price filed as an everyday price (Monarch Ocean Pub)', () => {
  const menu = p('Calidad', 8.5, 'Calidad $8.50 Mexican Lager / 5% ABV');
  const deal = p('Calidad Mexican Lager', 7, 'idays and during specials events Drinks Calidad Mexican Lager $7.00 Select Glasses of Wine $7.00');
  it('with a happy-hour window, the lower copy of the same beer is not shown as regular', () => {
    expect(withoutShadowed([menu, deal], true).map((x) => x.price)).toEqual([8.5]);
  });
  it('happy-hour wording in its own text is enough', () => {
    expect(withoutShadowed([deal], true)).toEqual([]);
  });
  it('without a happy-hour window nothing is dropped (two prices is odd, but not a happy hour)', () => {
    expect(withoutShadowed([menu, deal], false)).toHaveLength(2);
  });
  it('different beers, a real windowed price and other sources are untouched', () => {
    const other = p('Pacifico', 6, 'Pacifico $6 bottle');
    const windowed = p('Calidad Mexican Lager', 7, 'Calidad Mexican Lager $7', { kind: 'happy_hour', days: [1, 2, 3, 4, 5], start: '16:00', end: '18:00' });
    const mine = p('Calidad', 5, 'Calidad $5', { source: 'user' });
    expect(withoutShadowed([menu, other, windowed, mine], true)).toHaveLength(4);
  });
});

describe('same-beer rule only joins generic extra words', () => {
  const h = p('Heineken', 8, 'Heineken $8');
  it('"Heineken 00" and "Heineken Light" are different beers, not a happy-hour copy', () => {
    expect(withoutShadowed([h, p('Heineken 00', 7, 'Heineken 00 $7')], true)).toHaveLength(2);
    expect(withoutShadowed([h, p('Heineken Light', 7, 'Heineken Light $7')], true)).toHaveLength(2);
  });
  it('"Lager" or "Mexican Lager" after the same name is the same beer', () => {
    expect(withoutShadowed([p('Calidad', 8.5, 'Calidad $8.50'), p('Calidad Mexican Lager', 7, 'Calidad Mexican Lager $7')], true)).toHaveLength(1);
  });
});

describe('a restaurant page with a beer list vouches for its other prices', () => {
  const at = (item: string, snippet: string, sourceUrl: string) => ({ item, snippet, sourceUrl, source: 'website' });
  it('brand-only names on a page with a real beer list stay; a membership page keeps nothing', () => {
    const list = [at('Corona', 'Corona $7 Heineken', '/menu'), at('Heineken', 'Heineken $7 Stella', '/menu'), at('Hazy IPA', 'Hazy IPA $8', '/menu'), at('Bright Eyes', 'Bright Eyes $6 Lime', '/menu')];
    expect([...keepEvidenced(list)].map((x) => x.item).sort()).toEqual(['Corona', 'Bright Eyes', 'Heineken', 'Hazy IPA'].sort());
    const pass = [at('Plate Pass', 'Plate Pass $5 per month', '/plate-pass'), at('Perk', 'Perk $4 something', '/plate-pass')];
    expect(keepEvidenced(pass).size).toBe(0);
  });
});

describe('the export filter matches prices by id, not by object (regression: all restaurant beer prices once vanished)', () => {
  const row = (id: string, venueId: string, item: string, snippet: string) => ({ id, venueId, item, snippet, sourceUrl: '/menu', source: 'website', price: 8.5 });
  const monarch = () => [
    row('a', 'osm:node/1', 'Calidad', 'Calidad $8.50 Mexican Lager / 5% ABV'),
    row('b', 'osm:node/1', 'Coronado Brewing Co. Nado', 'Coronado Brewing Co. Nado $8.50 Japanese Lager / 4.5%ABV'),
    row('c', 'osm:node/1', 'Annual online dining credit', 'annual online dining credit $15 Plate Pass Platinum'),
    row('d', 'osm:node/1', 'Only', 'only $3.75 per month with dining credit'),
  ];
  it('drops only what shows no beer, and the same answer comes from a fresh copy of the same rows', () => {
    const isRestaurant = (v: string) => v === 'osm:node/1';
    const first = unevidencedIds(monarch(), isRestaurant, () => true);
    expect([...first].sort()).toEqual([]); // the commerce lines are already "not beer" and handled elsewhere, the beers stay
    // a menu line with a bare name and a price: no evidence of its own, no beer list vouching for it
    const plain = [row('x', 'osm:node/2', 'Chicken Wrap', 'Chicken Wrap $12 avocado'), row('y', 'osm:node/2', 'Soup', 'Soup $9 tomato')];
    const dropped = unevidencedIds(plain, () => true, () => true);
    expect([...dropped].sort()).toEqual(['x', 'y']);
    // the prices read again later are different objects with the same ids: the filter must still give the same ids
    const again = plain.map((p) => ({ ...p }));
    expect(again.filter((p) => dropped.has(p.id)).map((p) => p.id)).toEqual(['x', 'y']);
  });
  it('a restaurant whose beers show evidence keeps every one of them (nothing dropped for a copy)', () => {
    const rows = monarch().filter((r) => r.id === 'a' || r.id === 'b');
    const drop = unevidencedIds(rows, () => true, () => true);
    expect(rows.map((p) => ({ ...p })).filter((p) => !drop.has(p.id)).map((p) => p.id)).toEqual(['a', 'b']);
  });
  it('bars are not touched at all', () => {
    expect(unevidencedIds([row('z', 'osm:node/3', 'Chicken Wrap', 'Chicken Wrap $12')], () => false, () => true).size).toBe(0);
  });
});

describe('dropNonBeerWebsitePrices: the whole export filter in one pass', () => {
  const mk = (id: string, venueId: string, item: string, snippet: string, extra: object = {}) => ({ id, venueId, item, snippet, sourceUrl: '/m', source: 'website', price: 8.5, ...extra });
  // rows as the database hands them back: JSON copies, every call a new set of objects
  const fromDb = () => JSON.parse(JSON.stringify([
    mk('1', 'monarch', 'Calidad', 'Calidad $8.50 Mexican Lager / 5% ABV'),
    mk('2', 'monarch', 'Calidad Mexican Lager', 'Calidad Mexican Lager $7.00', { kind: 'happy_hour' }),
    mk('3', 'monarch', 'Chips', 'Chips $19', { category: 'food' }),
    mk('4', 'plates', 'Annual online dining credit', 'annual online dining credit $15 Plate Pass'),
    mk('5', 'plates', 'Chicken Wrap', 'Chicken Wrap $12 avocado'),
    mk('6', 'bar', 'Chicken Wrap', 'Chicken Wrap $12'),
    mk('7', 'monarch', 'Reported', 'x', { source: 'user' }),
  ]));
  const isBeer = (p: any) => p.category !== 'food';
  const rest = (v: string) => v === 'monarch' || v === 'plates';
  it('keeps a restaurant\'s evidenced beers (every call on a fresh copy), drops commerce lines and bare menu items, leaves bars and other sources alone', () => {
    for (let i = 0; i < 2; i++) {
      const r = dropNonBeerWebsitePrices(fromDb(), rest, isBeer);
      expect(r.kept.map((p: any) => p.id)).toEqual(['1', '2', '3', '6', '7']);
      expect(r).toMatchObject({ considered: 5, notBeer: 1, noEvidence: 1 });
    }
  });
});
