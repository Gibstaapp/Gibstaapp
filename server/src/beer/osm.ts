import type { BeerVenue, BeerVenueKind } from '@gib/shared';

/**
 * Bars, pubs, breweries, liquor stores, and restaurants with a website, from OpenStreetMap (free, legal, no key).
 * Overpass servers are busy sometimes, so we try a few mirrors.
 */
const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

/** Bounding box around a point: 'south,west,north,east'. */
export function bboxAround(lat: number, lng: number, miles: number): string {
  const dLat = miles / 69;
  const dLng = miles / (69 * Math.cos((lat * Math.PI) / 180));
  return [lat - dLat, lng - dLng, lat + dLat, lng + dLng].map((x) => x.toFixed(4)).join(',');
}

export const queryFor = (bbox: string, restaurants = true, timeoutSec = 120) => `[out:json][timeout:${timeoutSec}];
(
  nwr["amenity"~"^(bar|pub|biergarten)$"](${bbox});
  nwr["craft"="brewery"](${bbox});
  nwr["microbrewery"="yes"](${bbox});
  nwr["shop"~"^(alcohol|beverages)$"](${bbox});${restaurants ? `
  // Restaurants and grills that list a website: kept only if that site shows beer prices or a happy hour.
  nwr["amenity"~"^(restaurant|fast_food)$"]["website"](${bbox});
  nwr["amenity"~"^(restaurant|fast_food)$"]["contact:website"](${bbox});` : ''}
);
out center tags;`;

interface OsmEl { type: string; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> }

export function kindOf(t: Record<string, string>): BeerVenueKind {
  if (t.craft === 'brewery' || t.microbrewery === 'yes' || /brew/i.test(t.name ?? '')) return 'brewery';
  if (t.shop) return 'store';
  if (t.amenity === 'restaurant' || t.amenity === 'fast_food') return 'restaurant';
  return 'bar';
}

/** OpenStreetMap's ways of saying a place doesn't exist anymore. */
export function isClosed(t: Record<string, string>, today = new Date()): boolean {
  if (t.disused || t.opening_hours === 'closed' || t.opening_hours === 'off') return true;
  if (Object.keys(t).some((k) => /^(?:disused|was|abandoned|demolished|removed|closed|razed):/.test(k))) return true;
  const end = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(t.end_date ?? '');
  if (end && new Date(+end[1], (+(end[2] ?? 12)) - 1, +(end[3] ?? 28)) < today) return true;
  return /\((?:permanently )?closed\)|\bpermanently closed\b/i.test(t.name ?? '');
}

export function toVenue(e: OsmEl): BeerVenue | null {
  const t = e.tags ?? {};
  const lat = e.lat ?? e.center?.lat, lng = e.lon ?? e.center?.lon;
  if (!t.name || lat == null || lng == null) return null;
  if (isClosed(t)) return null;
  const street = [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' ');
  const city = t['addr:city'];
  let website = t.website ?? t['contact:website'] ?? t.url;
  if (website && !/^https?:\/\//i.test(website)) website = `https://${website}`;
  return {
    id: `osm:${e.type}/${e.id}`,
    name: t.name,
    kind: kindOf(t),
    lat, lng,
    address: street ? [street, city].filter(Boolean).join(', ') : undefined,
    city,
    website,
    phone: t.phone ?? t['contact:phone'],
    openingHours: t.opening_hours,
    source: 'osm',
  };
}

export interface OsmOptions {
  /** Also load restaurants / fast food with a website. Only the daily crawl needs them (default true). */
  restaurants?: boolean;
  /** Give up on one mirror after this long (default 150 s; a phone waiting for places wants far less). */
  timeoutMs?: number;
  /** Go through the mirrors this many times, with a pause between rounds (default 2). */
  rounds?: number;
  /** Ask all mirrors at the same time and take the first answer (a phone waiting). Default: one after the other. */
  parallel?: boolean;
  /** Pause between rounds (default 20 s, kind to busy servers; a phone waiting uses less). */
  pauseMs?: number;
  /** With `parallel`: start mirror number i only after i * staggerMs, and not at all if one has answered by then (default 0 = all at once). */
  staggerMs?: number;
}

/** One mirror's answer: the places, or a short error ("map server busy (504)"; the server's HTML error page is not shown). */
async function askMirror(url: string, query: string, timeoutMs: number, abort?: AbortSignal): Promise<BeerVenue[]> {
  // Cancelled by the timeout or by the caller (older phones have no AbortSignal.any, so wire it by hand).
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  abort?.addEventListener('abort', () => ctl.abort());
  try {
    const res = await fetch(url, {
      method: 'POST',
      body: new URLSearchParams({ data: query }),
      headers: { 'User-Agent': 'gibstaapp/0.1 (personal deal finder)' },
      signal: ctl.signal,
    });
    const text = await res.text();
    if (!res.ok || !text.startsWith('{')) throw new Error(`map server busy (${res.status})`);
    const body = JSON.parse(text) as { elements?: OsmEl[]; remark?: unknown };
    // A server that ran out of time or memory still answers 200, with whatever it had found so far and a "remark" saying so.
    // That is a partial list, not an empty area: taking it would hide places (and be kept for days), so try another server.
    if (typeof body.remark === 'string' && /runtime error|timed out|out of memory|too many|rate.?limit|exceeded/i.test(body.remark)) throw new Error('map server gave a partial answer');
    const els = (body.elements ?? []) as OsmEl[];
    return dedupe(els.map(toVenue).filter((v): v is BeerVenue => !!v));
  } catch (e) {
    // A timeout or a cancel shows up as a bare AbortError: say what happened.
    if ((e as Error).name === 'AbortError' || ctl.signal.aborted) throw new Error('map server too slow');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** All beer places within ~miles of a point (works anywhere OpenStreetMap has data, which is most places). */
export function fetchOsmVenues(area: { lat: number; lng: number; miles: number }, log: (m: string) => void = () => {}, opts: OsmOptions = {}): Promise<BeerVenue[]> {
  return fetchByBbox(bboxAround(area.lat, area.lng, area.miles), log, opts);
}

/** All beer places in an exact box (a map square for the edge cache, worker/src/places.ts). A place on the border may come back too: the caller filters. */
export function fetchOsmVenuesIn(box: { south: number; west: number; north: number; east: number }, log: (m: string) => void = () => {}, opts: OsmOptions = {}): Promise<BeerVenue[]> {
  return fetchByBbox([box.south, box.west, box.north, box.east].map((x) => x.toFixed(4)).join(','), log, opts);
}

async function fetchByBbox(bbox: string, log: (m: string) => void, opts: OsmOptions): Promise<BeerVenue[]> {
  const timeoutMs = opts.timeoutMs ?? 150_000;
  // The server's own limit sits just under ours, so a slow mirror is dropped by both sides at about the same time.
  const query = queryFor(bbox, opts.restaurants ?? true, opts.timeoutMs ? Math.max(10, Math.floor(timeoutMs / 1000) - 5) : 120);
  let lastErr: unknown;
  // Overpass servers are often busy for a minute: go through the mirrors (twice by default), with a pause.
  const rounds = Math.max(1, opts.rounds ?? 2);
  for (let round = 0; round < rounds; round++) {
    if (round > 0) await new Promise((r) => setTimeout(r, opts.pauseMs ?? 20_000));
    if (opts.parallel) {
      // Ask the mirrors side by side, each starting `staggerMs` after the one before; the first good answer wins and the
      // rest are cancelled (or never start). With many users, asking every mirror at once would multiply the load on
      // volunteer servers, so the usual case is one request and the others are only a backup.
      const stop = new AbortController();
      const stagger = opts.staggerMs ?? 0;
      try {
        const venues = await Promise.any(MIRRORS.map(async (url, i) => {
          if (i > 0 && stagger > 0) {
            await new Promise<void>((resolve) => {
              const timer = setTimeout(resolve, i * stagger);
              stop.signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); });
            });
          }
          if (stop.signal.aborted) throw new Error('not needed');
          const v = await askMirror(url, query, timeoutMs, stop.signal);
          log(`${url}: ${v.length} venues`);
          return v;
        }));
        stop.abort();
        return venues;
      } catch (e) {
        lastErr = (e as AggregateError).errors?.[0] ?? e;
        log(`all mirrors failed: ${(lastErr as Error)?.message}`);
      }
      continue;
    }
    for (const url of MIRRORS) {
      try {
        const venues = await askMirror(url, query, timeoutMs);
        log(`${url}: ${venues.length} venues`);
        return venues;
      } catch (e) {
        lastErr = e;
        log(`${url} failed: ${(e as Error).message}`);
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('all Overpass mirrors failed');
}

/** The same place is often mapped as both a node and a building; keep the one with more info. */
export function dedupe(vs: BeerVenue[]): BeerVenue[] {
  const out: BeerVenue[] = [];
  const score = (v: BeerVenue) => +!!v.website + +!!v.openingHours + +!!v.address;
  // Letters in any alphabet: Greek names ("Μπυραρία") would otherwise all reduce to "" and be merged.
  const keyOf = (name: string) => name.toLowerCase().normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '');
  for (const v of vs) {
    const key = keyOf(v.name);
    const i = out.findIndex((o) => keyOf(o.name) === key && Math.abs(o.lat - v.lat) < 0.002 && Math.abs(o.lng - v.lng) < 0.002);
    if (i < 0) out.push(v);
    else if (score(v) > score(out[i])) out[i] = v;
  }
  return out;
}
