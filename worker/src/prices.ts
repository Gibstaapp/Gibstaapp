/**
 * On-demand prices: GET /prices?tiles=a,b,c&near=lat,lng
 *
 * The daily crawl only ever reads the websites of three cities. Anywhere else the places are known (the edge cache of
 * places.ts) but nobody has read their menus, so every place says "No price yet". Here the Worker reads those websites the
 * moment somebody searches near them, stores what it found, and serves it to everybody:
 *
 *   - the page reading is `readSite` (server/src/beer/site-fetch.ts), the very code the daily crawl's pages-to-prices step
 *     uses, so a place gets the same prices either way (ids are the same, so the two dedupe on the phone),
 *   - results live in the D1 table `site_reads` (one row per place) and are reused for days: a place is read once for
 *     all users, not once per search,
 *   - a request reads at most a dozen places, nearest to `near` first, a few at a time and never two on the same host at
 *     once; the rest come back as `pending` and the phone asks again,
 *   - a lease row per place (taken with one atomic statement) makes sure two requests never read the same place together,
 *   - the website to read always comes from the place's own stored record, never from the request.
 *
 * Costs are capped (per network address per hour, and in all per day); cached results are always served, caps or not.
 * Sites that need a real browser (built by JavaScript, PDF menus) are marked `needs_browser` for the daily crawl.
 */
import { fixedCurrencyAt } from '../../shared/areas.ts';
import type { BeerPrice, BeerVenue, HappyHour } from '../../shared/beer.ts';
import { READER_VERSION, readSite, safeWebsite, type FetchLike, type SiteStatus } from '../../server/src/beer/site-fetch.ts';
import { SKIP_HOST } from '../../server/src/beer/site-links.ts';
import { parseTiles } from './places.ts';
import type { Env } from './index.ts';

const HOUR = 3_600_000, DAY = 86_400_000;

/** Every number that decides cost, speed or freshness, in one place. */
export const PRICE_LIMITS = {
  /** Map squares per request (the same limit as /places). */
  maxTiles: 12,
  /** Places read for one request; the rest are pending. */
  readsPerRequest: 12,
  /** Places read side by side (Workers allow 6 simultaneous outgoing connections; each read uses up to 2). */
  concurrency: 3,
  /** No new place is started after this long into a request (a read that already started is finished). */
  budgetMs: 20_000,
  /** How long a stored result is fresh, by what happened. After that it is served as it is while one background read renews it. */
  freshMs: { ok: 7 * DAY, unreachable: 1 * DAY, refused: 6 * 3_600_000, closed: 14 * DAY, 'wrong-site': 14 * DAY, skipped: 14 * DAY } as Record<SiteStatus, number>,
  /** Stale results renewed in the background per request. */
  staleRefreshPerRequest: 4,
  /** A lease holds this long (longer than a read can take). */
  leaseMs: 60_000,
  /** Places read per network address per hour, and in all per UTC day. */
  // One address pricing a whole big city (a few hundred places) must fit, or its nearest places would be priced and the rest never.
  readsPerIpHour: 600, readsPerDay: 6000,
  /** Places answered per request (nearest first), so one dense square can't make a giant answer. */
  maxReturned: 600,
  /** Places that have something to show (a price, a happy hour or hours) are always answered, up to this many, even past maxReturned:
   *  in a dense city the nearest 600 are mostly empty, and the places beyond them with prices must not be cut. */
  maxWithInfo: 2500,
  /** Rows older than this are deleted by the nightly job. */
  keepMs: 60 * DAY,
};

export interface PricesOptions {
  /** How websites are fetched (tests pass a fake; default: the Worker's own fetch). */
  fetch?: FetchLike;
  /** The wall clock for the time budget (tests make it advance by hand). */
  clock?: () => number;
  /** Replace some limits (tests). */
  limits?: Partial<Omit<typeof PRICE_LIMITS, 'freshMs'>> & { freshMs?: Partial<typeof PRICE_LIMITS.freshMs> };
}

/** Does a stored read hold anything worth keeping (prices, happy hours or hours)? */
const hasData = (json: string): boolean => { try { const b = JSON.parse(json) as { prices?: unknown[]; happyHours?: unknown[]; openingHours?: string }; return !!(b.prices?.length || b.happyHours?.length || b.openingHours); } catch { return false; } };
export interface VenuePrices { prices: BeerPrice[]; happyHours: HappyHour[]; status: SiteStatus; needsBrowser: boolean; fetchedAt: number; /** hours the place's own site publishes (opening_hours text) */ openingHours?: string }
export interface PricesResult { venues: Record<string, VenuePrices>; pending: string[]; total: number; checked: number }

export interface PricesInput {
  tiles: string[];
  near: { lat: number; lng: number } | null;
  /** Salted hash of the caller's network address (the same hash the reports use). */
  ipHash: string;
  env: Env;
  now: number;
  ctx?: { waitUntil(p: Promise<unknown>): void };
  opts?: PricesOptions;
}

/** "lat,lng" or null. */
export function parseNear(param: string | null): { lat: number; lng: number } | null {
  const m = /^(-?\d{1,3}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)$/.exec((param ?? '').trim());
  if (!m) return null;
  const lat = Number(m[1]), lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

export { parseTiles };

const KINDS = new Set(['bar', 'brewery', 'restaurant']); // shops are not read, as in the daily crawl

function miles(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 3958.8, r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

// ---- leases and counters (D1) ----
export async function takeLease(env: Env, venueId: string, now: number, leaseMs: number): Promise<number | null> {
  const until = now + leaseMs;
  const r = await env.DB.prepare('INSERT INTO site_leases (venue_id, until) VALUES (?1, ?2) ON CONFLICT(venue_id) DO UPDATE SET until = excluded.until WHERE site_leases.until < ?3').bind(venueId, until, now).run();
  return (r.meta.changes ?? 0) > 0 ? until : null;
}
/** Only releases our own lease. */
async function releaseLease(env: Env, venueId: string, until: number): Promise<void> {
  try { await env.DB.prepare('DELETE FROM site_leases WHERE venue_id = ?1 AND until = ?2').bind(venueId, until).run(); } catch { /* it runs out by itself */ }
}
/** Count one read against a limit, atomically: false when the limit is already used up (nothing is counted then). */
async function spend(env: Env, key: string, limit: number, now: number): Promise<boolean> {
  if (limit <= 0) return false;
  const r = await env.DB.prepare('INSERT INTO place_counters (key, n, at) VALUES (?1, 1, ?2) ON CONFLICT(key) DO UPDATE SET n = n + 1, at = ?2 WHERE n < ?3').bind(key, now, limit).run();
  return (r.meta.changes ?? 0) > 0;
}

interface PlaceRow { tile: string; json: string }
interface ReadRow { venue_id: string; tile: string; json: string; status: SiteStatus; needs_browser: number; fetched_at: number }
interface Candidate { venue: BeerVenue; tile: string; host: string }

const hostOf = (website: string): string => { try { return new URL(website).hostname.replace(/^www\./, '').toLowerCase(); } catch { return website; } };
const toResult = (r: ReadRow): VenuePrices => {
  const body = JSON.parse(r.json) as { prices?: BeerPrice[]; happyHours?: HappyHour[]; openingHours?: string };
  return { prices: body.prices ?? [], happyHours: body.happyHours ?? [], status: r.status, needsBrowser: !!r.needs_browser, fetchedAt: r.fetched_at, openingHours: body.openingHours };
};

export async function getPrices(input: PricesInput): Promise<PricesResult> {
  const { env, now, ctx, ipHash, near } = input;
  const L = { ...PRICE_LIMITS, ...input.opts?.limits, freshMs: { ...PRICE_LIMITS.freshMs, ...input.opts?.limits?.freshMs } };
  const doFetch: FetchLike = input.opts?.fetch ?? ((url, init) => fetch(url, init));
  const clock = input.opts?.clock ?? (() => Date.now());
  const startedAt = clock();
  const tilesIn = input.tiles.map((_, i) => `?${i + 1}`).join(',');

  // Which tiles are being asked about (a later background job reads this to deep-crawl the busy ones).
  for (const t of input.tiles) {
    await env.DB.prepare('INSERT INTO site_demand (tile, requested_at, requests) VALUES (?1, ?2, 1) ON CONFLICT(tile) DO UPDATE SET requested_at = ?2, requests = requests + 1').bind(t, now).run();
  }

  // 1. The places the Worker already knows for these squares: the ones with a website of their own, of a kind we read.
  const placeRows = (await env.DB.prepare(`SELECT tile, json FROM places WHERE tile IN (${tilesIn})`).bind(...input.tiles).all<PlaceRow>()).results ?? [];
  const candidates: Candidate[] = [];
  for (const row of placeRows) {
    for (const v of JSON.parse(row.json) as BeerVenue[]) {
      if (v.website && KINDS.has(v.kind)) candidates.push({ venue: v, tile: row.tile, host: hostOf(v.website) });
    }
  }

  // 2. What has been read before.
  const readRows = (await env.DB.prepare(`SELECT venue_id, tile, json, status, needs_browser, fetched_at FROM site_reads WHERE tile IN (${tilesIn})`).bind(...input.tiles).all<ReadRow>()).results ?? [];
  const have = new Map(readRows.map((r) => [r.venue_id, r]));
  const out = new Map<string, VenuePrices>();
  const stale: Candidate[] = [];
  const todo: Candidate[] = [];
  const skippable: Candidate[] = [];
  for (const c of candidates) {
    const row = have.get(c.venue.id);
    if (row) {
      out.set(c.venue.id, toResult(row));
      const oldReader = ((JSON.parse(row.json) as { v?: number }).v ?? 0) < READER_VERSION; // read by older parsing rules
      if (oldReader || now - row.fetched_at >= (L.freshMs[row.status] ?? L.freshMs.ok)) stale.push(c);
    } else if (!safeWebsite(c.venue.website!) || SKIP_HOST.test(c.venue.website!) || fixedCurrencyAt(c.venue) !== 'USD') {
      // A social page, an address that isn't a website, or a place whose money is not dollars (this reader only understands "$":
      // a menu in Canadian or Australian dollars, pesos or yen must never be stored as U.S. dollars): recorded as skipped, no fetch, no cost.
      skippable.push(c);
    } else {
      todo.push(c);
    }
  }

  const store = async (c: Candidate, r: { status: SiteStatus; prices: BeerPrice[]; happyHours: HappyHour[]; needsBrowser: boolean; openingHours?: string }) => {
    const json = JSON.stringify({ v: READER_VERSION, prices: r.prices, happyHours: r.happyHours, openingHours: r.openingHours });
    await env.DB.prepare('INSERT INTO site_reads (venue_id, tile, json, status, needs_browser, fetched_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT(venue_id) DO UPDATE SET tile = excluded.tile, json = excluded.json, status = excluded.status, needs_browser = excluded.needs_browser, fetched_at = excluded.fetched_at')
      .bind(c.venue.id, c.tile, json, r.status, r.needsBrowser ? 1 : 0, now).run();
    out.set(c.venue.id, { prices: r.prices, happyHours: r.happyHours, status: r.status, needsBrowser: r.needsBrowser, fetchedAt: now, openingHours: r.openingHours });
  };
  for (const c of skippable) await store(c, { status: 'skipped', prices: [], happyHours: [], needsBrowser: false });

  /** Read one place's website if nobody else is, within the caps. Never throws: a place that can't be read stays pending. */
  // Places this request really took a lease on (it reads up to L.readsPerRequest of them), and places it tried at all.
  let acquired = 0, attempts = 0;
  const neverRead = new Set(todo.map((c) => c.venue.id));
  const readOne = async (c: Candidate): Promise<void> => {
    let until: number | null = null;
    try {
      attempts++;
      until = await takeLease(env, c.venue.id, now, L.leaseMs);
      if (until === null) return; // somebody is reading it right now: the next place in line is tried instead
      // The lease only lasts while a place is being read, and this request's list was made a moment ago: another request may
      // have read it and let go since. Look again, so a place is never read twice (measured: it was 28% of all reads).
      if (neverRead.has(c.venue.id) && (await env.DB.prepare('SELECT 1 AS x FROM site_reads WHERE venue_id = ?1').bind(c.venue.id).first())) return;
      acquired++;
      // The address first, so an abusive address cannot drain the whole day's allowance.
      const hour = Math.floor(now / HOUR), day = new Date(now).toISOString().slice(0, 10);
      if (!(await spend(env, `rip:${ipHash}:${hour}`, L.readsPerIpHour, now)) || !(await spend(env, `rday:${day}`, L.readsPerDay, now))) return;
      const r = await readSite(c.venue, doFetch, { concurrency: 2, now: new Date(now).toISOString() });
      // A good stored read is never replaced by a failed one (site down, turned us away): the old prices stay, and the next try waits as long as
      // that kind of failure normally does (confirmed places stay unless better data replaces them).
      const prev = have.get(c.venue.id);
      if (prev && prev.status === 'ok' && (r.status === 'unreachable' || r.status === 'refused') && hasData(prev.json)) {
        const retry = L.freshMs[r.status] ?? 0;
        await env.DB.prepare('UPDATE site_reads SET fetched_at = ?1 WHERE venue_id = ?2').bind(now - Math.max(0, (L.freshMs.ok ?? 0) - retry), c.venue.id).run();
        return;
      }
      await store(c, r);
    } catch (e) {
      console.error('[prices]', c.venue.id, (e as Error).message); // not stored: the place is simply pending until the next request
    } finally {
      if (until !== null) await releaseLease(env, c.venue.id, until);
    }
  };

  // 3. Places never read: nearest first, a dozen at most, three at a time, never two on one host at once, within the time budget.
  const dist = (c: Candidate) => (near ? miles(near, c.venue) : 0);
  // The whole nearest-first list is walked, not only its first dozen: when several requests arrive together (a phone asks
  // side by side) the nearest places are already leased by the others, and this one must go on to the next ones, or the
  // requests would all fight over the same dozen and read almost nothing.
  const queue = near ? [...todo].sort((a, b) => dist(a) - dist(b)) : [...todo];
  const running = new Map<string, Promise<void>>();
  for (;;) {
    while (queue.length && running.size < L.concurrency && acquired < L.readsPerRequest && attempts < L.readsPerRequest * 6 && clock() - startedAt < L.budgetMs) {
      const i = queue.findIndex((c) => !running.has(c.host));
      if (i < 0) break;
      const [c] = queue.splice(i, 1);
      running.set(c.host, readOne(c).finally(() => running.delete(c.host)));
    }
    if (!running.size) break;
    await Promise.race(running.values());
  }

  // 4. Results that are past their date are served as they are; a few are renewed in the background (the lease keeps it to one read each).
  const renew = (near ? [...stale].sort((a, b) => dist(a) - dist(b)) : stale).slice(0, L.staleRefreshPerRequest);
  if (renew.length) {
    const all = Promise.all(renew.map(readOne));
    ctx ? ctx.waitUntil(all) : await all;
  }

  // The answer: nearest first, and not more than maxReturned places.
  const ids = [...out.keys()];
  const where = new Map(candidates.map((c) => [c.venue.id, c]));
  if (near) ids.sort((a, b) => dist(where.get(a)!) - dist(where.get(b)!));
  const venues: Record<string, VenuePrices> = {};
  const hasInfo = (id: string) => { const r = out.get(id)!; return r.prices.length > 0 || r.happyHours.length > 0 || !!r.openingHours; };
  const withInfo = ids.filter(hasInfo).slice(0, L.maxWithInfo);
  for (const id of withInfo) venues[id] = out.get(id)!;
  let count = withInfo.length;
  for (const id of ids) { if (count >= L.maxReturned) break; if (!(id in venues)) { venues[id] = out.get(id)!; count++; } }
  const pending = candidates.filter((c) => !out.has(c.venue.id)).map((c) => c.venue.id);
  return { venues, pending, total: candidates.length, checked: out.size };
}

/** Nightly clean-up: results nobody has renewed for 60 days, leases that ran out, requests long gone. */
export async function purgePrices(env: Env, now: number): Promise<void> {
  await env.DB.prepare('DELETE FROM site_reads WHERE fetched_at < ?1').bind(now - PRICE_LIMITS.keepMs).run();
  await env.DB.prepare('DELETE FROM site_leases WHERE until < ?1').bind(now).run();
  await env.DB.prepare('DELETE FROM site_demand WHERE requested_at < ?1').bind(now - PRICE_LIMITS.keepMs).run();
}
