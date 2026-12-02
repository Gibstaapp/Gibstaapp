import { fixedCurrencyAt, type OpenStatus } from '@gib/shared';
import { openStateDetail } from '../hours.ts';

/**
 * "Open" for a place that sells alcohol means more than its listed hours: across most of the U.S. no alcohol is sold between
 * 2 AM and 6 AM, so a bar or store listed as "24/7" (or open until 4 AM) is capped at the cutoff. A place whose hours already
 * end before the cutoff is left as it is.
 *
 * The cutoffs are approximate and only used to cap listings (a few U.S. cities serve later). Outside the U.S. no rule is known
 * here, so hours are left exactly as listed. Browser-safe.
 */
interface Cutoff { from: number; to: number } // minutes after midnight: no alcohol sales from `from` until `to`
const DEFAULT_US: Cutoff = { from: 2 * 60, to: 6 * 60 };
const LATE: Cutoff = { from: 4 * 60, to: 8 * 60 };

/** Cities with their own rule: a circle (center, miles) and the cutoff there (null = none, such as Las Vegas). */
const CITIES: { name: string; lat: number; lng: number; miles: number; cutoff: Cutoff | null }[] = [
  { name: 'Las Vegas', lat: 36.17, lng: -115.14, miles: 30, cutoff: null },
  { name: 'Reno', lat: 39.53, lng: -119.81, miles: 15, cutoff: null },
  { name: 'New Orleans', lat: 29.95, lng: -90.07, miles: 20, cutoff: null },
  { name: 'New York', lat: 40.73, lng: -73.99, miles: 30, cutoff: LATE },
  { name: 'Chicago', lat: 41.88, lng: -87.63, miles: 20, cutoff: LATE },
];

function miles(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(bLat - aLat) / 2) ** 2 + Math.cos(r(aLat)) * Math.cos(r(bLat)) * Math.sin(r(bLng - aLng) / 2) ** 2;
  return 2 * 3958.8 * Math.asin(Math.sqrt(h));
}

/** When alcohol can't be sold at this spot, or null when there is no cutoff (or no rule known). */
export function alcoholCutoff(where: { lat: number; lng: number }): Cutoff | null {
  if (fixedCurrencyAt(where) !== 'USD') return null;
  for (const c of CITIES) if (miles(c.lat, c.lng, where.lat, where.lng) <= c.miles) return c.cutoff;
  return DEFAULT_US;
}

const fmt = (minutes: number) => {
  const h = Math.floor(minutes / 60) % 24, m = minutes % 60;
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
};

/** Open right now for a place that sells alcohol: its listed hours, cut off at the local no-alcohol hours. `now` is the place's wall clock. */
export function alcoholOpenState(value: string | undefined, now: Date, where: { lat: number; lng: number }): OpenStatus {
  const { minsLeft, ...s } = openStateDetail(value, now, where);
  const cut = alcoholCutoff(where);
  const mins = now.getHours() * 60 + now.getMinutes();
  // Hours not listed: no alcohol is sold in the cutoff window anywhere that has one, so it is shut for beer whatever its hours say.
  if (s.isOpen === null || s.isOpen === undefined) return cut && mins >= cut.from && mins < cut.to ? { isOpen: false, label: `No alcohol sales until ${fmt(cut.to)}` } : s;
  if (!cut) return s;
  if (mins >= cut.from && mins < cut.to) return { isOpen: false, label: `No alcohol sales until ${fmt(cut.to)}` };
  if (!s.isOpen) return s;
  const untilCutoff = (cut.from - mins + 1440) % 1440;
  // Open past the cutoff (or "24/7"): it closes for alcohol at the cutoff instead.
  if (minsLeft == null || minsLeft > untilCutoff) {
    const soon = untilCutoff <= 60;
    return { isOpen: true, label: soon ? `Closes ${fmt(cut.from)}` : `Open until ${fmt(cut.from)}`, ...(soon ? { closingSoon: true } : {}) };
  }
  return s;
}
