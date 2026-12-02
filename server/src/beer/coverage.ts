/**
 * Coverage guard: a build that has lost a large share of what the live site shows must not replace it. Every regression so far (prices
 * dropped by a filter, hours wiped by a rebuild, places collapsed or deleted) looked fine to the tests and showed up only as fewer places
 * with information. Compared per area (half-degree squares, about 35 miles) so a loss in one city is not hidden by growth in another.
 * Browser-safe, no imports.
 */
export interface CoverageRow { id: string; kind: string; lat: number; lng: number; info: boolean; hours: boolean }

const cell = (r: { lat: number; lng: number }) => `${Math.floor(r.lat * 2) / 2},${Math.floor(r.lng * 2) / 2}`;

/** Rows from a published snapshot: which places have beer prices or a happy hour, and which have opening hours. */
export function coverageRows(
  venues: { id: string; kind: string; lat: number; lng: number; openingHours?: string }[],
  prices: { venueId: string; category?: string }[],
  happyHours: { venueId: string }[],
): CoverageRow[] {
  const info = new Set<string>();
  for (const p of prices) if (p.category !== 'food') info.add(p.venueId);
  for (const h of happyHours) info.add(h.venueId);
  return venues.map((v) => ({ id: v.id, kind: v.kind, lat: v.lat, lng: v.lng, info: info.has(v.id), hours: !!v.openingHours }));
}

export interface CoverageLoss { area: string; what: 'places' | 'with prices' | 'with hours'; before: number; after: number; lostIds: string[] }

/**
 * Areas whose count fell by more than `maxDrop` (15%) and by at least 10 places. Restaurants are left out of the place count (they are
 * listed only when they show beer information, so their number follows the information count) but counted in "with prices".
 */
export function coverageLosses(prev: CoverageRow[], next: CoverageRow[], maxDrop = 0.15): CoverageLoss[] {
  const nextById = new Map(next.map((r) => [r.id, r]));
  const areas = new Map<string, CoverageRow[]>();
  for (const r of prev) (areas.get(cell(r)) ?? areas.set(cell(r), []).get(cell(r))!).push(r);
  const out: CoverageLoss[] = [];
  const count = (rows: CoverageRow[], what: CoverageLoss['what']) =>
    rows.filter((r) => (what === 'places' ? r.kind !== 'restaurant' : what === 'with prices' ? r.info : r.hours && r.kind !== 'restaurant')).length;
  for (const [area, before] of areas) {
    const after = before.map((r) => nextById.get(r.id)).filter((r): r is CoverageRow => !!r);
    for (const what of ['places', 'with prices', 'with hours'] as const) {
      const b = count(before, what);
      // 'places' counts what is gone; the other two count what is no longer true of the places that remain, plus those that vanished.
      const a = what === 'places' ? count(after, what) : count(after, what);
      if (b >= 25 && b - a >= 10 && a < b * (1 - maxDrop)) {
        const lostIds = before.filter((r) => { const n = nextById.get(r.id); return what === 'places' ? !n && r.kind !== 'restaurant' : r.info && what === 'with prices' ? !n?.info : r.hours && !n?.hours; }).map((r) => r.id);
        out.push({ area, what, before: b, after: a, lostIds });
      }
    }
  }
  return out;
}
