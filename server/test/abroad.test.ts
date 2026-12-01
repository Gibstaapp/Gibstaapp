import { describe, expect, it } from 'vitest';
import { fixedCurrencyAt, localRules, reportProblem, type BeerPrice, type BeerVenue } from '@gib/shared';
import { rankVenues } from '../src/beer/rank.ts';
import { checkReport } from '../../worker/src/index.ts';

const at = (lat: number, lng: number) => ({ lat, lng });
const SD = at(32.8566, -117.2091), OCEANSIDE = at(33.195, -117.37), NYC = at(40.73, -73.99), ATHENS = at(37.98, 23.73);
const SEATTLE = at(47.61, -122.33), DETROIT = at(42.38, -83.1), HONOLULU = at(21.31, -157.86), ANCHORAGE = at(61.22, -149.9);
const SHIBUYA = at(35.66, 139.70), TIJUANA = at(32.51, -117.03), TORONTO = at(43.65, -79.38), VANCOUVER = at(49.26, -123.11);
const LONDON = at(51.5, -0.12), BELFAST = at(54.6, -5.93), DUBLIN = at(53.35, -6.26), PARIS = at(48.86, 2.35);

describe('rules where you are', () => {
  it('weed only near the cities whose shops we track', () => {
    // Los Angeles, San Francisco and Seattle joined in Dec 2026 (they were "off" before).
    for (const p of [SD, OCEANSIDE, NYC, at(34.05, -118.24), at(37.77, -122.42), SEATTLE]) expect(localRules(p).weedLegal, JSON.stringify(p)).toBe(true);
    for (const p of [ATHENS, SHIBUYA, TIJUANA, LONDON, at(38.58, -121.49), at(45.52, -122.68)]) expect(localRules(p).weedLegal, JSON.stringify(p)).toBe(false);
  });
  it('miles in the U.S. and U.K., km elsewhere', () => {
    for (const p of [SD, NYC, SEATTLE, DETROIT, HONOLULU, ANCHORAGE, LONDON, BELFAST]) expect(localRules(p).units, JSON.stringify(p)).toBe('mi');
    for (const p of [ATHENS, SHIBUYA, TIJUANA, TORONTO, VANCOUVER, DUBLIN, PARIS]) expect(localRules(p).units, JSON.stringify(p)).toBe('km');
  });
  it('one currency in the U.S. and Greece, a choice elsewhere', () => {
    expect(fixedCurrencyAt(SEATTLE)).toBe('USD');
    expect(fixedCurrencyAt(ATHENS)).toBe('EUR');
    for (const p of [SHIBUYA, LONDON, TORONTO, TIJUANA]) expect(fixedCurrencyAt(p)).toBeNull();
  });
});

describe('prices in other money', () => {
  const venue = (id: string, p: { lat: number; lng: number }): BeerVenue => ({ id, name: id, kind: 'bar', source: 'osm', ...p });
  const price = (venueId: string, value: number, extra: Partial<BeerPrice> = {}): BeerPrice => ({ id: `${venueId}:${value}`, venueId, item: 'Lager', price: value, kind: 'regular', source: 'user', reportedAt: '', ...extra });
  it('a yen report counts in Japan and sorts on a comparable scale', () => {
    const r = rankVenues({ ...SHIBUYA, sort: 'cheapest' }, [venue('yen', SHIBUYA), venue('usd', SHIBUYA)], [price('yen', 600, { currency: 'JPY' }), price('usd', 7)], []);
    expect(r.map((x) => [x.venue.id, x.best!.price])).toEqual([['yen', 600], ['usd', 7]]);
  });
  it('keeps dollar and euro places to their own money', () => {
    const r = rankVenues(SD, [venue('a', SD)], [price('a', 600, { currency: 'JPY' })], []);
    expect(r[0].prices).toEqual([]);
  });
  it('limits depend on the currency, with a clear reason', () => {
    expect(reportProblem('Lager', 600, 'JPY')).toBeNull();
    expect(reportProblem('Lager', 150, 'USD')).toContain('under $100');
    expect(reportProblem('', 5, 'USD')).toBe('Need a name for the drink');
    expect(reportProblem('Lager', 5, 'XXX')).toBe('Choose a currency');
  });
  it('the shared service accepts them and refuses unknown ones', () => {
    const send = (price: number, currency?: string) => checkReport({ id: 'user:12345678-abcd', venueId: 'osm:node/1', ...SHIBUYA, item: 'Lager', price, currency }, 0);
    const yen = send(600, 'JPY');
    expect(yen.ok && yen.value.report.currency).toBe('JPY');
    const eur = send(5, 'EUR');
    expect(eur.ok && eur.value.report.currency).toBe('EUR');
    expect(send(150).ok).toBe(false);
    expect(send(5, 'XXX').ok).toBe(false);
  });
});
