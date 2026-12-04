import { describe, expect, it } from 'vitest';
import type { BeerVenue } from '@gib/shared';
import { buildOpeningHours, sameEveryDay, withReportedHours, type WeekHours } from '../../shared/hours-report.ts';
import { rankVenues } from '../src/beer/rank.ts';

const day = (open: string, close: string) => ({ open, close });
const week = (o: Partial<Record<number, { open?: string; close?: string; closed?: boolean }>>, base: { open?: string; close?: string; closed?: boolean } = day('11:00', '23:00')): WeekHours =>
  Array.from({ length: 7 }, (_, i) => o[i] ?? { ...base });

describe('withReportedHours: a report fills a gap and never overrides', () => {
  const rep = (id: string, venueId: string, hours: string, at: string) => ({ id, venueId, hours, reportedAt: at });
  const bare: BeerVenue = { id: 'v1', name: 'Bare Bar', kind: 'bar', lat: 32.7157, lng: -117.1611, source: 'osm' };

  it('is used only for a place with no hours; map or site hours are never replaced', () => {
    const reports = [rep('hrs:aaaaaaaa1', 'v1', 'Mo-Su 12:00-22:00', '2026-12-01T00:00:00Z'), rep('hrs:aaaaaaaa2', 'v2', 'Mo-Su 12:00-22:00', '2026-12-01T00:00:00Z')];
    const out = withReportedHours([bare, { ...bare, id: 'v2', openingHours: 'Mo-Su 09:00-17:00' }], reports);
    expect(out[0]).toMatchObject({ openingHours: 'Mo-Su 12:00-22:00', hoursReportId: 'hrs:aaaaaaaa1' });
    expect(out[1].openingHours).toBe('Mo-Su 09:00-17:00');
    expect(out[1].hoursReportId).toBeUndefined();
  });
  it('the newest report for a place wins', () => {
    const out = withReportedHours([bare], [rep('hrs:old00000', 'v1', 'Mo-Su 10:00-20:00', '2026-11-01T00:00:00Z'), rep('hrs:new00000', 'v1', 'Mo-Su 11:00-21:00', '2026-12-01T00:00:00Z')]);
    expect(out[0]).toMatchObject({ openingHours: 'Mo-Su 11:00-21:00', hoursReportId: 'hrs:new00000' });
  });
  it('ignores anything that is not the shape the builder writes', () => {
    const out = withReportedHours([bare], [rep('hrs:evil0000', 'v1', 'Mo-Su 10:00-20:00; <script>', '2026-12-01T00:00:00Z'), rep('hrs:evil0001', 'v1', '24/7', '2026-12-02T00:00:00Z')]);
    expect(out[0].openingHours).toBeUndefined();
  });
  it('accepts exactly what buildOpeningHours writes', () => {
    const w = week({ 0: { closed: true }, 5: day('11:00', '02:00'), 6: day('10:00', '02:00') });
    const built = buildOpeningHours(w) as { hours: string };
    expect(withReportedHours([bare], [rep('hrs:built000', 'v1', built.hours, '2026-12-01T00:00:00Z')])[0].openingHours).toBe(built.hours);
  });
  it('a reported place is ranked open or closed like any other, and a place without any stays unknown', () => {
    const hours = (buildOpeningHours(sameEveryDay(day('16:00', '23:00'))) as { hours: string }).hours;
    const [v] = withReportedHours([bare], [rep('hrs:rank0000', 'v1', hours, '2026-12-01T00:00:00Z')]);
    const q = { lat: bare.lat, lng: bare.lng, maxMiles: 5 };
    expect(rankVenues(q, [v], [], [], new Date(2026, 11, 4, 20, 0))[0].isOpen).toBe(true);
    expect(rankVenues(q, [v], [], [], new Date(2026, 11, 4, 12, 0))[0].isOpen).toBe(false);
    expect(rankVenues(q, [bare], [], [], new Date(2026, 11, 4, 20, 0))[0].isOpen).toBeNull();
  });
});
