import { describe, expect, it } from 'vitest';
import { hasData, keepGood, sourceHealth, type RefreshStatus, type SourceStatus } from '@gib/shared';

const NOW = Date.parse('2026-12-01T00:00:00Z');
const line = (source: SourceStatus['source'], over: Partial<SourceStatus> = {}): SourceStatus =>
  ({ source, ok: true, stores: 10, products: 100, finishedAt: '2026-11-30T12:00:00Z', ...over });
const status = (...sources: SourceStatus[]): RefreshStatus => ({ running: false, sources });

describe('source freshness', () => {
  it('flags data older than a week, however fresh the other sources are', () => {
    expect(sourceHealth(line('jane'), NOW)).toBe('ok');
    expect(sourceHealth(line('dutchie', { finishedAt: '2026-11-13T02:07:00Z' }), NOW)).toBe('stale');
    expect(sourceHealth(line('jane', { ok: false }), NOW)).toBe('failed');
  });
  it('a weed source that listed shops but no products is not fine (Weedmaps)', () => {
    expect(sourceHealth(line('weedmaps', { stores: 82, products: 0 }), NOW)).toBe('empty');
  });
  it('place lists count places only', () => {
    for (const s of ['osm', 'nyc-places', 'athens-places'] as const) expect(hasData(line(s, { products: 0 }))).toBe(true);
    expect(hasData(line('bar-websites', { products: 0 }))).toBe(false);
  });
});

describe('keepGood', () => {
  const failed = line('dutchie', { ok: false, stores: 0, products: 0, error: 'HTTP 403', finishedAt: '2026-11-30T23:00:00Z' });
  it("keeps the old data's own time and says the new try failed", () => {
    const old = line('dutchie', { finishedAt: '2026-11-13T02:07:00Z' });
    expect(keepGood(status(failed), status(old)).sources[0]).toEqual({ ...old, lastTriedAt: failed.finishedAt, lastError: 'HTTP 403' });
  });
  it('a later success clears the note', () => {
    const before = status({ ...line('dutchie'), lastTriedAt: '2026-11-29T00:00:00Z', lastError: 'HTTP 403' });
    expect(keepGood(status(line('dutchie')), before).sources[0].lastTriedAt).toBeUndefined();
  });
  it('an old line that read nothing never hides a failure', () => {
    const now = line('weedmaps', { ok: false, products: 0, error: 'read no menus' });
    expect(keepGood(status(now), status(line('weedmaps', { products: 0 }))).sources[0]).toEqual(now);
  });
  it("never borrows another city's line", () => {
    const nyc = line('dutchie', { region: 'nyc' });
    expect(keepGood(status(failed), status(nyc)).sources[0]).toEqual(failed);
  });
});
