/**
 * "OpenStreetMap no longer lists this place" is not proof it is gone: an Overpass answer can silently miss about 5% of an area (a mirror cutting
 * a busy query short), and the refresh deleted real bars (Winnie's, The Layup, B Scene...) that way. So before a place is removed, ask
 * OpenStreetMap's own API about that one object. It is confirmed gone only when the object was deleted (410/404), lost every bar/shop/craft tag,
 * or carries a lifecycle tag (disused:, was:, abandoned:..., or an end_date in the past). Anything unclear, and any network failure, keeps the place.
 */
type Fetch = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ status: number; ok: boolean; json(): Promise<any> }>;

const LIFECYCLE = /^(?:disused|was|abandoned|razed|removed|demolished):/;

export function looksGone(tags: Record<string, string> | undefined, now = new Date()): boolean {
  if (!tags || !(tags.amenity || tags.shop || tags.craft || tags.office || tags.tourism || tags.leisure)) return true;
  if (Object.keys(tags).some((k) => LIFECYCLE.test(k))) return true;
  if (tags.end_date && /^\d{4}(-\d{2}(-\d{2})?)?$/.test(tags.end_date) && Date.parse(tags.end_date.length === 4 ? `${tags.end_date}-12-31` : tags.end_date.length === 7 ? `${tags.end_date}-28` : tags.end_date) < now.getTime()) return true;
  return false;
}

/** Of the place ids ("osm:node/123"), the ones OpenStreetMap itself says are gone. At most `max` are checked (the rest are kept). */
export async function confirmGone(ids: string[], opts: { fetch?: Fetch; max?: number; pauseMs?: number } = {}): Promise<string[]> {
  const f = (opts.fetch ?? (fetch as unknown as Fetch));
  const gone: string[] = [];
  for (const id of ids.slice(0, opts.max ?? 600)) {
    const m = /^osm:(node|way|relation)\/(\d+)$/.exec(id);
    if (!m) continue; // not an OpenStreetMap object we can ask about: keep
    try {
      const r = await f(`https://api.openstreetmap.org/api/0.6/${m[1]}/${m[2]}.json`, { headers: { 'User-Agent': 'gibstaapp-refresh/1.0 (place closure check)' }, signal: AbortSignal.timeout(10_000) });
      if (r.status === 410 || r.status === 404) gone.push(id);
      else if (r.ok) { const e = (await r.json())?.elements?.[0]; if (e && e.visible !== false && looksGone(e.tags)) gone.push(id); else if (e && e.visible === false) gone.push(id); }
    } catch { /* unreachable: keep the place */ }
    if (opts.pauseMs) await new Promise((res) => setTimeout(res, opts.pauseMs));
  }
  return gone;
}
