import { describe, expect, it } from 'vitest';
import type { BeerVenue } from '@gib/shared';
import { fillFromStored } from '../src/beer/overture.ts';

const base = { name: 'X', lat: 1, lng: 1, kind: 'bar' as const, source: 'osm' as const };
describe('fillFromStored marks hours the map does not have as the site\'s', () => {
  it('a fresh record without hours + stored hours -> flagged site', () => {
    const [out] = fillFromStored([{ ...base, id: 'osm:1' } as BeerVenue], [{ ...base, id: 'osm:1', openingHours: 'Mo 11:00-21:00' } as BeerVenue]);
    expect(out.openingHours).toBe('Mo 11:00-21:00');
    expect(out.hoursFrom).toBe('site');
  });
  it('a fresh record with hours keeps the map\'s hours, unflagged', () => {
    const [out] = fillFromStored([{ ...base, id: 'osm:1', openingHours: 'Mo 09:00-17:00' } as BeerVenue], [{ ...base, id: 'osm:1', openingHours: 'Mo 11:00-21:00', hoursFrom: 'site' } as BeerVenue]);
    expect(out.openingHours).toBe('Mo 09:00-17:00');
    expect(out.hoursFrom).toBeUndefined();
  });
});

describe('fillFromStored keeps the map hours as the fallback (Mr B Meadery and Local Tide: tagged on OpenStreetMap, shown with no hours)', () => {
  const base = { name: 'Place', kind: 'bar', lat: 47.6, lng: -122.3, source: 'osm' } as const;
  it('carries mapHours across a re-read that lacks hours', () => {
    const [out] = fillFromStored([{ ...base, id: 'osm:1' } as BeerVenue], [{ ...base, id: 'osm:1', openingHours: 'Mo 17:00-22:00', hoursFrom: 'site', mapHours: 'Mo-Th 17:00-22:00' } as BeerVenue]);
    expect(out.openingHours).toBe('Mo 17:00-22:00');
    expect(out.mapHours).toBe('Mo-Th 17:00-22:00');
  });
  it('unmarked stored hours become the fallback when the re-read has none', () => {
    const [out] = fillFromStored([{ ...base, id: 'osm:1' } as BeerVenue], [{ ...base, id: 'osm:1', openingHours: 'Tu-Th 12:00-21:00' } as BeerVenue]);
    expect(out.hoursFrom).toBe('site');
    expect(out.mapHours).toBe('Tu-Th 12:00-21:00');
  });
  it('a re-read that has hours wins and adds no fallback', () => {
    const [out] = fillFromStored([{ ...base, id: 'osm:1', openingHours: 'Mo 09:00-17:00' } as BeerVenue], [{ ...base, id: 'osm:1', openingHours: 'Mo 11:00-21:00', hoursFrom: 'site' } as BeerVenue]);
    expect(out.openingHours).toBe('Mo 09:00-17:00');
    expect(out.mapHours).toBeUndefined();
  });
});
