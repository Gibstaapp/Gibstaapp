import { describe, expect, it } from 'vitest';
import type { BeerVenue } from '@gib/shared';
import { rankVenues } from '../src/beer/rank.ts';

// The map's "Search this area": places are found around the map's centre, distance and bearing still measure from the person.
const bar = (id: string, lat: number, lng: number): BeerVenue => ({ id, name: id, kind: 'bar', lat, lng, source: 'osm', openingHours: 'Mo-Su 10:00-23:00' });
const NOON = new Date(2026, 11, 2, 12);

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
