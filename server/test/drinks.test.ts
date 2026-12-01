import { describe, expect, it } from 'vitest';
import type { BeerPrice, BeerVenue } from '@gib/shared';
import { parseOtherDrinks } from '../src/beer/extract.ts';
import { rankVenues } from '../src/beer/rank.ts';

describe('cocktails and wine from menu sections', () => {
  const items = (t: string) => parseOtherDrinks(t).map((d) => `${d.category}:${d.item}:${d.price}`);

  it('reads items under a cocktail or wine heading, name and price on one line or two', () => {
    expect(items(`Cocktails\nOld Fashioned $14\nPaloma\n$16\nRed Wine\nPinot Noir $11\nHouse red or white $9`))
      .toEqual(['cocktail:Old Fashioned:14', 'cocktail:Paloma:16', 'wine:Pinot Noir:11', 'wine:House red or white:9']);
  });

  it('food, shots, headings, junk and mocktails are not drinks of the section they sit in', () => {
    const t = `Pub Classics\nFish N Chips $23\nBison Meatloaf $30\nCocktails\nSPECIALTY COCKTAILS $18\nMocktown Mule $12\nBurger $15\nWine\nFernet shot $5\nBUBBLES $13\n/ $40\nChardonnay $9`;
    expect(items(t)).toEqual(['wine:Chardonnay:9']);
  });

  it('no heading, no guess: a price in a sentence is nothing', () => {
    expect(items('Come try our old fashioned for $14 this week, or a glass of wine $9.')).toEqual([]);
  });

  it('a non-alcoholic drink in the cocktail section does not count', () => {
    expect(items('Cocktails\nMargarita $12\nVirgin Mojito $7 zero-proof, mint, lime')).toEqual(['cocktail:Margarita:12']);
  });
});

describe('ranking by drink', () => {
  const v = (id: string): BeerVenue => ({ id, name: id, kind: 'bar', lat: 32.8, lng: -117.2, source: 'osm' });
  const p = (venueId: string, item: string, price: number, category?: BeerPrice['category']): BeerPrice =>
    ({ id: `${venueId}:${item}`, venueId, item, price, kind: 'regular', source: 'website', reportedAt: '2026-12-01', ...(category ? { category } : {}) });
  const venues = [v('a'), v('b'), v('c')];
  const prices = [p('a', 'Calidad Lager', 6), p('a', 'Old Fashioned', 14, 'cocktail'), p('b', 'Margarita', 10, 'cocktail'), p('b', 'Pinot Noir', 11, 'wine'), p('c', 'Pale Ale', 7)];
  const q = { lat: 32.8, lng: -117.2, withPrices: true };
  const ids = (drink?: 'beer' | 'cocktail' | 'wine') => rankVenues({ ...q, drink, sort: 'cheapest' }, venues, prices, []).map((r) => r.venue.id);

  it('beer (the default) only counts beer prices, never a cocktail or wine', () => {
    expect(ids()).toEqual(['a', 'c']);
    expect(rankVenues({ ...q }, venues, prices, [])[0].best?.item).toBe('Calidad Lager');
  });
  it('cocktails: only places with a cocktail price, cheapest first, showing the cocktail', () => {
    const r = rankVenues({ ...q, drink: 'cocktail', sort: 'cheapest' }, venues, prices, []);
    expect(r.map((x) => [x.venue.id, x.best?.item])).toEqual([['b', 'Margarita'], ['a', 'Old Fashioned']]);
  });
  it('wine', () => { expect(ids('wine')).toEqual(['b']); });
});
