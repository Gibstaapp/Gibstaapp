import { describe, expect, it } from 'vitest';
import { coverageLosses, coverageRows, type CoverageRow } from '../src/beer/coverage.ts';

const row = (i: number, o: Partial<CoverageRow> = {}): CoverageRow => ({ id: `v${i}`, kind: 'bar', lat: 32.7, lng: -117.1, info: true, hours: true, ...o });
const city = (n: number, o: Partial<CoverageRow> = {}) => Array.from({ length: n }, (_, i) => row(i, o));

describe('coverage guard', () => {
  it('a normal day (small changes) passes', () => {
    const prev = city(200);
    expect(coverageLosses(prev, [...prev.slice(0, 195), ...city(12).map((r) => ({ ...r, id: `n${r.id}` }))])).toEqual([]);
  });
  it('a filter that strips information from many places is caught (the restaurant-prices bug)', () => {
    const prev = city(200);
    const next = prev.map((r, i) => (i < 120 ? { ...r, info: false } : r));
    const l = coverageLosses(prev, next);
    expect(l.map((x) => x.what)).toEqual(['with prices']);
    expect(l[0]).toMatchObject({ before: 200, after: 80 });
    expect(l[0].lostIds).toHaveLength(120);
  });
  it('hours wiped by a rebuild are caught', () => {
    const prev = city(100);
    expect(coverageLosses(prev, prev.map((r, i) => (i < 50 ? { ...r, hours: false } : r))).map((x) => x.what)).toEqual(['with hours']);
  });
  it('places that disappear are caught, per area: growth elsewhere does not hide a city loss', () => {
    const sd = city(100), ny = Array.from({ length: 100 }, (_, i) => row(i, { id: `ny${i}`, lat: 40.7, lng: -74 }));
    const grown = Array.from({ length: 400 }, (_, i) => row(i, { id: `ny-new${i}`, lat: 40.7, lng: -74 }));
    const l = coverageLosses([...sd, ...ny], [...sd.slice(0, 60), ...ny, ...grown]);
    expect(l.find((x) => x.what === 'places')).toMatchObject({ area: '32.5,-117.5', before: 100, after: 60 });
    expect(l.find((x) => x.what === 'places')!.lostIds).toHaveLength(40);
  });
  it('restaurants hidden for having no beer info do not count as lost places', () => {
    const prev = [...city(60), ...Array.from({ length: 60 }, (_, i) => row(i, { id: `r${i}`, kind: 'restaurant', info: true }))];
    expect(coverageLosses(prev, prev.filter((r) => r.kind !== 'restaurant')).map((x) => x.what)).toEqual(['with prices']);
  });
  it('builds rows from a snapshot', () => {
    const rows = coverageRows([{ id: 'a', kind: 'bar', lat: 1, lng: 2, openingHours: 'Mo 10:00-12:00' }, { id: 'b', kind: 'bar', lat: 1, lng: 2 }], [{ venueId: 'a' }, { venueId: 'b', category: 'food' }], []);
    expect(rows).toEqual([{ id: 'a', kind: 'bar', lat: 1, lng: 2, info: true, hours: true }, { id: 'b', kind: 'bar', lat: 1, lng: 2, info: false, hours: false }]);
  });
});
