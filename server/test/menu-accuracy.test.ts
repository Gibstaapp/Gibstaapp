import { describe, expect, it } from 'vitest';
import type { BeerPrice, BeerVenue } from '@gib/shared';
import { isNotBeer } from '../src/beer/not-beer.ts';
import { otherCityPage } from '../src/beer/other-city.ts';
import { parseMenuSections } from '../src/beer/extract.ts';
import { rankVenues } from '../src/beer/rank.ts';

describe('food and empty names are not beer (real rows from the live data)', () => {
  it('rejects dishes', () => {
    for (const n of ['Tuna Sashimi', 'Salmon Sashimi', 'Edamame', 'Split Cut Roll, No Lobster', 'Roasted Pork Steamed Buns 开口叉烧包', 'GROUnD BEEF', 'BEEF', 'Tuna', 'Salmon Eggs']) expect(isNotBeer(n), n).toBe(true);
  });
  it('rejects names that say nothing', () => {
    for (const n of ['/', 'G', '12oz 5% ABV', '20oz 4.2 % ABV']) expect(isNotBeer(n), n).toBe(true);
  });
  it('keeps beers', () => {
    for (const n of ['Pork Slap', 'Salmon River Lager', 'Sushi Ale', 'IPA', 'Mythos', 'PBR', 'Αλφα 500ml', 'Bissel Brothers Reciprocal Double IPA 12oz 7.3%', 'Cali Squeeze', '805', '1664']) expect(isNotBeer(n), n).toBe(false);
  });
  it('a dish under a beer heading ends the beer list', () => {
    const menu = ['Beer', 'Sapporo', '$7', 'Edamame', '$3.50', 'Albacore', '$6.25', 'Hirame', '$7'].join('\n');
    expect(parseMenuSections(menu).beer.map((p) => p.item)).toEqual(['Sapporo']);
  });
});

describe("another city's menu page", () => {
  it('is ruled out', () => {
    expect(otherCityPage('https://www.raysbarnyc.com/miami-menus/', 'nyc')).toBe(true);
    expect(otherCityPage('https://www.rubyscafe.com/dallas-menus/', 'nyc')).toBe(true);
    expect(otherCityPage('https://www.striphouse.com/las-vegas/', 'nyc')).toBe(true);
    expect(otherCityPage('https://example.com/new-york-menu/', 'us')).toBe(true);
  });
  it('keeps this city, streets and the listed website', () => {
    expect(otherCityPage('https://www.raysbarnyc.com/brooklyn/', 'nyc')).toBe(false);
    expect(otherCityPage('https://example.com/san-diego-crown-point-food-menu', 'us')).toBe(false);
    expect(otherCityPage('https://example.com/houston-menu', 'nyc')).toBe(false);
    expect(otherCityPage('https://example.com/menus/boston-lager', 'nyc')).toBe(false);
    expect(otherCityPage('https://example.com/boston/menu', 'nyc', 'https://example.com/boston/')).toBe(false);
  });
  it('drops its stored prices from the ranking', () => {
    const v: BeerVenue = { id: 'a', name: 'Rays', kind: 'bar', lat: 40.72, lng: -73.99, source: 'osm', website: 'https://www.raysbarnyc.com/' };
    const price = (id: string, url: string): BeerPrice => ({ id, venueId: 'a', item: `Lager ${id}`, price: id === 'x' ? 3 : 8, kind: 'regular', source: 'website', sourceUrl: url, reportedAt: '' });
    const [r] = rankVenues({ lat: 40.72, lng: -73.99 }, [v], [price('x', 'https://www.raysbarnyc.com/miami-menus/'), price('y', 'https://www.raysbarnyc.com/les/')], []);
    expect(r.prices.map((p) => p.id)).toEqual(['y']);
  });
});
