import { useSyncExternalStore } from 'react';

/**
 * How far the beer search really is: index read, each map square downloaded, ranking. Only moves forward during one search;
 * `null` when no search reports progress (the bar then falls back to a time-based guess). Updates only when a step finishes, so it costs nothing.
 */
let frac: number | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export const loadProgress = {
  begin() { frac = 0.1; emit(); },
  /** Moves the bar forward to `f` (0..1); never back. */
  to(f: number) { if (frac !== null && f > frac) { frac = Math.min(f, 0.99); emit(); } },
  end() { frac = null; emit(); },
};

export function useRealProgress(): number | null {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb); }; }, () => frac);
}
