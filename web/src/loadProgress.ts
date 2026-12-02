import { useSyncExternalStore } from 'react';

/**
 * How far the beer search really is, as the sum of its parts (each worth a share of the bar): the index, the map squares (by bytes),
 * places from the map servers, other people's reports, the opening-hours library. It only moves forward during one search; `null`
 * when no search reports progress (the bar then falls back to a time-based guess). It changes only when a part moves, so it costs nothing.
 */
const WEIGHT = { index: 0.03, tiles: 0.8, area: 0.04, reports: 0.03, hours: 0.05 } as const;
export type Part = keyof typeof WEIGHT;
const START = 0.02; // you are located
let parts: Record<Part, number> = { index: 0, tiles: 0, area: 0, reports: 0, hours: 0 };
let frac: number | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export const loadProgress = {
  begin() { parts = { index: 0, tiles: 0, area: 0, reports: 0, hours: 0 }; frac = START; emit(); },
  /** Part `p` is `f` (0..1) done. */
  part(p: Part, f: number) {
    if (frac === null) return;
    parts[p] = Math.max(parts[p], Math.min(1, f));
    const v = START + (Object.keys(WEIGHT) as Part[]).reduce((n, k) => n + WEIGHT[k] * parts[k], 0);
    if (v > frac) { frac = Math.min(v, 0.99); emit(); }
  },
  end() { frac = null; emit(); },
};

export function useRealProgress(): number | null {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb); }; }, () => frac);
}
