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

/**
 * Of the place ids ("osm:node/123"), the ones OpenStreetMap itself says are gone. Asked in batches (the API's multi-object reads, 100 ids each),
 * as its usage policy asks, so 250 places take 3 requests. At most `max` are checked (the rest are kept). An id missing from a batch answer, or
 * an object marked deleted, is gone; a failed batch keeps all its places.
 */
export async function confirmGone(ids: string[], opts: { fetch?: Fetch; max?: number; pauseMs?: number } = {}): Promise<string[]> {
  const f = (opts.fetch ?? (fetch as unknown as Fetch));
  const gone: string[] = [];
  const byType: Record<string, string[]> = { node: [], way: [], relation: [] };
  for (const id of ids.slice(0, opts.max ?? 600)) { const m = /^osm:(node|way|relation)\/(\d+)$/.exec(id); if (m) byType[m[1]].push(m[2]); }
  // One request for a chunk. When the API refuses a whole batch because one object in it is deleted (404/410), split it in halves until the
  // deleted one stands alone; any other failure keeps the chunk.
  const check = async (type: string, chunk: string[]): Promise<void> => {
    try {
      const r = await f(`https://api.openstreetmap.org/api/0.6/${type}s.json?${type}s=${chunk.join(',')}`, { headers: { 'User-Agent': 'gibstaapp-refresh/1.0 (place closure check)' }, signal: AbortSignal.timeout(20_000) });
      if (r.status === 404 || r.status === 410) {
        if (chunk.length === 1) gone.push(`osm:${type}/${chunk[0]}`);
        else { const h = chunk.length >> 1; await check(type, chunk.slice(0, h)); await check(type, chunk.slice(h)); }
        return;
      }
      if (!r.ok) return;
      const seen = new Map(((await r.json())?.elements ?? []).map((e: any) => [String(e.id), e]));
      for (const n of chunk) { const e: any = seen.get(n); if (!e || e.visible === false || looksGone(e.tags)) gone.push(`osm:${type}/${n}`); }
    } catch { /* unreachable: keep */ }
    if (opts.pauseMs) await new Promise((res) => setTimeout(res, opts.pauseMs));
  };
  for (const [type, nums] of Object.entries(byType)) for (let i = 0; i < nums.length; i += 100) await check(type, nums.slice(i, i + 100));
  return gone;
}
