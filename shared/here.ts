/** "Where you are": when a new GPS position matters. Pure logic, browser-safe. */
import { AREAS, localRules } from './areas.ts';

export interface Point { lat: number; lng: number }
/** `at` = the position the app is using; `anchor` = where the downloaded data was last renewed. */
export interface HereState { at: Point | null; anchor: Point | null }

/** Smaller moves change nothing (GPS jitter, walking around the block). */
export const MOVED_MILES = 0.5;
/** This far from where the data was last renewed (or in another city's rules) counts as a new location. */
export const NEW_PLACE_MILES = 5;

export function milesBetween(a: Point, b: Point): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * 3958.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export type Step = 'same' | 'moved' | 'new-place';

export function locationStep(s: HereState, p: Point): { state: HereState; step: Step } {
  // The first fix of a visit: the data was only just downloaded, so there is nothing to renew.
  if (!s.at || !s.anchor) return { state: { at: p, anchor: p }, step: 'moved' };
  const was = localRules(s.at), is = localRules(p);
  const crossed = is.id !== was.id || is.units !== was.units || is.weedLegal !== was.weedLegal || is.weedCity !== was.weedCity;
  if (crossed || milesBetween(s.anchor, p) >= NEW_PLACE_MILES) return { state: { at: p, anchor: p }, step: 'new-place' };
  if (milesBetween(s.at, p) >= MOVED_MILES) return { state: { at: p, anchor: s.anchor }, step: 'moved' };
  return { state: s, step: 'same' };
}

/** The closest area code you can pick, if one is within `maxMiles` (null = you're somewhere we have none). */
export function nearestAreaCode(p: Point, maxMiles = 60): string | null {
  let best: string | null = null, bestMiles = maxMiles;
  for (const [code, a] of Object.entries(AREAS)) {
    const d = milesBetween(p, a);
    if (d <= bestMiles) { best = code; bestMiles = d; }
  }
  return best;
}
