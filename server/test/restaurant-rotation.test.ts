import { describe, expect, it } from 'vitest';
import { restaurantsSkippedToday, PAST_CAP_DAYS, RESTAURANT_DAYS } from '../src/beer/refresh.ts';

describe('who is read today: past the cap is a slow rotation, never "never"', () => {
  const ids = Array.from({ length: 400 }, (_, i) => 'r' + i);
  const rest = ids.map((id) => ({ id, source: 'osm' }));
  it('a past-cap restaurant that shows prices is read every day', () => {
    for (let day = 0; day < 20; day++) expect(restaurantsSkippedToday(rest, new Set(ids), new Set(['r7']), day).has('r7')).toBe(false);
  });
  it('a past-cap restaurant with nothing to show is read exactly once in each window', () => {
    const past = new Set(ids);
    for (const id of ids.slice(0, 40)) {
      const reads = Array.from({ length: PAST_CAP_DAYS }, (_, d) => d + 1000).filter((d) => !restaurantsSkippedToday(rest, past, new Set(), d).has(id));
      expect(reads.length).toBe(1);
    }
  });
  it('inside the cap the old 4-day rotation holds, and non-OSM places are read daily', () => {
    const mixed = [...rest, { id: 'seed1', source: 'seed' }];
    for (let day = 0; day < 8; day++) expect(restaurantsSkippedToday(mixed, new Set(), new Set(), day).has('seed1')).toBe(false);
    const reads = Array.from({ length: RESTAURANT_DAYS }, (_, d) => d).filter((d) => !restaurantsSkippedToday(rest, new Set(), new Set(), d).has('r3'));
    expect(reads.length).toBe(1);
  });
  it('about 1/8 of the past-cap places are read on a day', () => {
    const read = ids.length - restaurantsSkippedToday(rest, new Set(ids), new Set(), 5).size;
    expect(read).toBeGreaterThan((ids.length / PAST_CAP_DAYS) * 0.6);
    expect(read).toBeLessThan((ids.length / PAST_CAP_DAYS) * 1.4);
  });
});
