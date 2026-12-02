import { describe, expect, it } from 'vitest';
import type { BeerVenue } from '@gib/shared';
import { rankVenues } from '../src/beer/rank.ts';

// The map's "Search this area": places are found around the map's centre, distance and bearing still measure from the person.
const bar = (id: string, lat: number, lng: number): BeerVenue => ({ id, name: id, kind: 'bar', lat, lng, source: 'osm', openingHours: 'Mo-Su 10:00-23:00' });
const NOON = new Date(2026, 11, 2, 12);

describe('a reported cocktail or wine price', () => {
  const v = bar('b1', 32.7157, -117.1611);
  const report = (item: string, price: number, category?: 'cocktail' | 'wine') => ({
    id: `user:${item}`, venueId: 'b1', item, price, kind: 'regular' as const, source: 'user' as const, reportedAt: NOON.toISOString(), ...(category ? { category } : {}),
  });
  it('is ranked under its own drink and never becomes the beer price', () => {
    const prices = [report('Modelo', 6), report('House margarita', 11, 'cocktail'), report('House red', 9, 'wine')];
    const q = { lat: 32.7157, lng: -117.1611, maxMiles: 5 };
    expect(rankVenues(q, [v], prices, [], NOON)[0].best?.item).toBe('Modelo');
    expect(rankVenues({ ...q, drink: 'cocktail' }, [v], prices, [], NOON)[0].best?.item).toBe('House margarita');
    expect(rankVenues({ ...q, drink: 'wine' }, [v], prices, [], NOON)[0].best?.item).toBe('House red');
  });
  it('a cocktail alone does not make a place show a beer price', () => {
    const r = rankVenues({ lat: 32.7157, lng: -117.1611, maxMiles: 5 }, [v], [report('House margarita', 11, 'cocktail')], [], NOON);
    expect(r[0].best ?? null).toBeNull();
  });
});

describe('searching around another spot (query.from)', () => {
  const me = { lat: 32.7157, lng: -117.1611 };            // San Diego
  const there = { lat: 33.0, lng: -117.3 };                // about 20 miles north
  const nearMe = bar('near-me', 32.72, -117.16), nearThere = bar('near-there', 33.001, -117.301);

  it('without from, everything is measured from the search centre', () => {
    const r = rankVenues({ ...there, maxMiles: 5 }, [nearMe, nearThere], [], [], NOON);
    expect(r.map((x) => x.venue.id)).toEqual(['near-there']);
    expect(r[0].distanceMiles).toBeLessThan(1);
  });
  it('with from: places are chosen around the centre, but the distance shown is from the person', () => {
    const r = rankVenues({ ...there, maxMiles: 5, from: me }, [nearMe, nearThere], [], [], NOON);
    expect(r.map((x) => x.venue.id)).toEqual(['near-there']); // near-me is 20 miles from the centre: left out
    expect(r[0].distanceMiles).toBeGreaterThan(15);           // measured from San Diego, not from the centre
  });
  it('the compass bearing points from the person to the place', () => {
    const north = rankVenues({ ...there, maxMiles: 5, from: me }, [nearThere], [], [], NOON)[0];
    const fromCentre = rankVenues({ ...there, maxMiles: 5 }, [bar('x', 33.001, -117.301)], [], [], NOON)[0];
    expect(Math.abs(north.bearing - 345)).toBeLessThan(15);   // north-north-west of San Diego
    expect(north.bearing).not.toBe(fromCentre.bearing);
  });
});

describe('the result cap never cuts a place with prices in favour of places without', () => {
  it('a closed place with a price stays when "Open now" is off, even among many open places with no price', () => {
    const q = { lat: 32.7157, lng: -117.1611, maxMiles: 10, limit: 20 };
    const open = Array.from({ length: 40 }, (_, i) => bar(`open${i}`, 32.7157 + i * 0.0005, -117.1611));
    const closed = { ...bar('closed-priced', 32.76, -117.16), openingHours: 'Mo-Su 11:00-15:00' }; // closed at 6 pm, and farther than all of them
    const price = { id: 'p1', venueId: 'closed-priced', item: 'Modelo', price: 6, kind: 'regular' as const, source: 'website' as const, sourceUrl: 'https://x.test/menu', reportedAt: NOON.toISOString() };
    const evening = new Date(2026, 11, 2, 18);
    for (const sort of ['best', 'cheapest'] as const) {
      const r = rankVenues({ ...q, sort, openNow: false }, [...open, closed], [price], [], evening);
      expect(r).toHaveLength(20);
      expect(r.map((x) => x.venue.id)).toContain('closed-priced');
    }
  });
});

describe('a happy-hour price with no known hours', () => {
  it('is never claimed to be on right now', () => {
    const v = bar('hh-unknown', 32.7157, -117.1611);
    const p = { id: 'p', venueId: 'hh-unknown', item: 'Hamms', price: 5, kind: 'happy_hour' as const, source: 'website' as const, sourceUrl: 'https://x.test', reportedAt: NOON.toISOString() };
    const reg = { ...p, id: 'r', kind: 'regular' as const, price: 5.5 };
    const r = rankVenues({ lat: 32.7157, lng: -117.1611, maxMiles: 5 }, [v], [p, reg], [], NOON)[0];
    expect(r.happyHourNow).toBe(false);
    expect(r.best?.kind).toBe('regular');
    expect(r.best?.price).toBe(5.5);
  });
});
