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
