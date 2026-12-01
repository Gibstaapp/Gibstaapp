import type { RefreshStatus, SourceStatus } from './types.ts';

/** How old each source's data really is. One fresh source must never make an old one look new. Browser-safe. */
export const STALE_DAYS = 7;

/** The place lists (OpenStreetMap) count places only; every other source is useless without prices. */
const isPlaceList = (source: string) => source === 'osm' || source.endsWith('-places');

/** Did this line's last successful read actually bring anything? */
export const hasData = (s: SourceStatus) => (isPlaceList(s.source) ? s.stores > 0 : s.products > 0);

export type SourceHealth = 'ok' | 'stale' | 'empty' | 'failed';

export const ageDays = (iso: string, now = Date.now()) => (now - new Date(iso).getTime()) / 86400_000;

export function sourceHealth(s: SourceStatus, now = Date.now()): SourceHealth {
  if (!s.ok) return 'failed';
  if (!hasData(s)) return 'empty';
  return ageDays(s.finishedAt, now) > STALE_DAYS ? 'stale' : 'ok';
}

/**
 * Status after a run. A source that failed is still shown with the data it already had, so its line keeps that
 * data's own time, and says when it was last tried and why that didn't work. A source with nothing to show
 * (never read anything) stays a failure.
 */
export function keepGood(now: RefreshStatus, before: RefreshStatus): RefreshStatus {
  return {
    ...now,
    sources: now.sources.map((x) => {
      if (x.ok) return x;
      const old = before.sources.find((b) => b.source === x.source && (b.region ?? 'us') === (x.region ?? 'us') && b.ok && hasData(b));
      return old ? { ...old, lastTriedAt: x.finishedAt, lastError: x.error } : x;
    }),
  };
}
