/**
 * The background browser layer of on-demand prices (admin only, for a job, not for phones).
 *
 * The Worker reads a place's website with plain fetch (prices.ts). That cannot read sites built by JavaScript or menus that
 * are PDFs, so those places are stored with `needs_browser = 1`. A job (scripts/browser-crawl/run.ts, run daily by
 * .github/workflows/browser-crawl.yml) reads them with the full crawler (a real browser, PDF text, OCR) and sends the result
 * back here, so the next phone that asks gets it:
 *
 *   GET  /admin/needs-browser?limit=100   the places to read (from the Worker's own stored places, website included)
 *   GET  /admin/unread?limit=100          places in recently searched squares with a website and no read yet (claimed for 45 min), with their squares
 *   POST /admin/demand                    { tiles: [...] } marks squares as wanted (the overnight seeding of cities uses it)
 *   GET  /admin/places-have?tiles=a,b     which of these map squares are stored, and when they were read
 *   POST /admin/places                    { tiles: { "<square>": [places] } } stores squares the PC fetched from OpenStreetMap itself (seeding)
 *   POST /admin/ingest                    { results: { "<venue id>": { prices, happyHours, status } } } -> { accepted, dropped }
 *
 * Both need the header X-Admin-Key equal to the ADMIN_KEY secret. With ADMIN_KEY unset the endpoints do not exist (404),
 * a wrong or missing key gets 403. Nothing is opened to browsers beyond the origin rules of index.ts.
 *
 * What the job sends is not trusted blindly: only places that already have a stored read are accepted, and every price and
 * happy hour is checked and rebuilt field by field (so a mistake in the job can't put odd data in front of every phone).
 */
import type { BeerPrice, BeerPriceKind, BeerVenue, HappyHour } from '../../shared/beer.ts';
import type { CacheLike, Env } from './index.ts';
import { dropEdge } from './places.ts';
import { READER_VERSION } from '../../server/src/beer/site-fetch.ts';
import { takeLease } from './prices.ts';
import { tileId } from '../../shared/tiles.ts';

/**
 * What the job's hours look (`h` in a stored read) stands for. Bump it whenever the hours reading rules change: reads marked with an older
 * number and still without hours are handed out again by /admin/hours-pass, so a parser fix reaches places already looked at.
 * 1 = first pass (Dec 4 2026); 2 = after the column-layout and "Sunday · Closed Thursday" fixes.
 */
export const HOURS_PASS_VERSION = 2;

export const ADMIN_LIMITS = {
  /** Places listed per call (default / most). */
  listDefault: 100, listMax: 300,
  /** Places and bytes per ingest call. */
  ingestVenues: 200, ingestBytes: 2_000_000,
  /** Per place: more than this is cut off (counted as dropped). */
  pricesPerVenue: 300, happyHoursPerVenue: 50,
  /** Rows of `site_browser` older than this are deleted by the nightly job. */
  keepMs: 60 * 86_400_000,
  /** /admin/unread: squares looked at per call, and how long a place handed out stays claimed (the PC and GitHub never read the same place together). */
  demandTiles: 200, placesBytes: 3_000_000, unreadTiles: 40, rescanMs: 6 * 3_600_000,
  /** /admin/wanted-squares: squares per call, how recent the asking must be, and how old a seed is before a new ask seeds the square again. */
  wantedDefault: 40, wantedMax: 60, wantedFreshMs: 14 * 86_400_000, reseedMs: 90 * 86_400_000,
  /** /admin/unread: how old a stored read must be before the place is handed out again. */
  rereadClaimMs: 24 * 3_600_000,
  rereadMs: { withData: 7 * 86_400_000, empty: 30 * 86_400_000, unreachable: 3 * 86_400_000 }, claimMs: 45 * 60_000,
};

const STATUSES = new Set(['ok', 'unreachable', 'refused', 'closed', 'wrong-site', 'skipped']);
const KINDS = new Set<BeerPriceKind>(['regular', 'happy_hour', 'special']);
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

/** Compare secrets without stopping at the first wrong character. */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** 'off' = no ADMIN_KEY or CRAWLER_KEY is set (the endpoints do not exist); 'denied' = wrong or missing key. Either key opens /admin/*; only ADMIN_KEY deletes reports (index.ts). */
export function adminAuth(req: Request, env: Env): 'off' | 'denied' | 'ok' {
  if (!env.ADMIN_KEY && !env.CRAWLER_KEY) return 'off';
  const given = req.headers.get('X-Admin-Key') ?? '';
  const ok = !!given && ((!!env.ADMIN_KEY && safeEqual(given, env.ADMIN_KEY)) || (!!env.CRAWLER_KEY && safeEqual(given, env.CRAWLER_KEY)));
  return ok ? 'ok' : 'denied';
}

// ---- what the job should read ----
interface ListRow { venue_id: string; tile: string }

/**
 * Places stored with needs_browser = 1, most recently asked-about squares first. A place the browser already read is left out
 * unless the Worker has since read it again (a plain read after 7 days sets needs_browser back, and would otherwise
 * replace the browser's richer result for good).
 */
export async function listNeedsBrowser(env: Env, limit: number): Promise<BeerVenue[]> {
  const rows = (await env.DB.prepare(
    `SELECT r.venue_id AS venue_id, r.tile AS tile FROM site_reads r
       LEFT JOIN site_browser b ON b.venue_id = r.venue_id
       LEFT JOIN site_demand d ON d.tile = r.tile
      WHERE r.needs_browser = 1 AND (b.venue_id IS NULL OR b.read_at < r.fetched_at)
      ORDER BY COALESCE(d.requested_at, 0) DESC, r.venue_id
      LIMIT ?1`,
  ).bind(limit).all<ListRow>()).results ?? [];
  if (!rows.length) return [];
  const tiles = [...new Set(rows.map((r) => r.tile))];
  const byId = new Map<string, BeerVenue>();
  for (let i = 0; i < tiles.length; i += 80) { // D1 allows 100 bound values per statement
    const part = tiles.slice(i, i + 80);
    const places = (await env.DB.prepare(`SELECT tile, json FROM places WHERE tile IN (${part.map((_, k) => `?${k + 1}`).join(',')})`).bind(...part).all<{ tile: string; json: string }>()).results ?? [];
    for (const p of places) for (const v of JSON.parse(p.json) as BeerVenue[]) byId.set(v.id, v);
  }
  // The website always comes from the stored place. A place that has left the stored squares is skipped.
  return rows.map((r) => byId.get(r.venue_id)).filter((v): v is BeerVenue => !!v && !!v.website);
}

/**
 * Places in the squares people searched most recently that have a website and no stored read at all: the work queue of the
 * free route (a phone searches somewhere new, the Worker notes the square, a job on the PC or on GitHub reads the places).
 * Each place handed out is claimed for ADMIN_LIMITS.claimMs so two jobs never take the same one. The squares come back in
 * the answer so the job can send them with its results.
 */
export async function listUnread(env: Env, limit: number, now: number): Promise<{ venues: BeerVenue[]; tiles: Record<string, string>; neverRead: string[] }> {
  // Squares in the order they were asked for (newest first), skipping the ones a scan found nothing to do in lately. A square that is
  // asked for again after its scan is looked at again. A few dozen are looked at per call, until there are enough places.
  const demanded = (await env.DB.prepare(
    `SELECT d.tile AS tile FROM site_demand d LEFT JOIN site_scans s ON s.tile = d.tile
      WHERE s.tile IS NULL OR d.requested_at > s.scanned_at OR s.scanned_at < ?1
      ORDER BY d.requested_at DESC LIMIT ?2`,
  ).bind(now - ADMIN_LIMITS.rescanMs, ADMIN_LIMITS.unreadTiles).all<{ tile: string }>()).results ?? [];
  const venues: BeerVenue[] = [];
  const tiles: Record<string, string> = {};
  const neverRead: string[] = [];
  type Read = { status: string; at: number; n: number };
  const squares: { tile: string; withSite: BeerVenue[]; reads: Map<string, Read>; work: boolean }[] = [];
  const take = async (v: BeerVenue, tile: string, first: boolean): Promise<boolean> => {
    // A re-read that fails leaves the stored result as it is, so the place stays claimed for a day instead of being handed out again and again.
    if (venues.length >= limit || (await takeLease(env, v.id, now, first ? ADMIN_LIMITS.claimMs : ADMIN_LIMITS.rereadClaimMs)) === null) return false;
    venues.push(v);
    tiles[v.id] = tile;
    if (first) neverRead.push(v.id);
    return true;
  };
  // 1. Places nobody has read yet, one square at a time, until there are enough.
  for (const { tile } of demanded) {
    if (venues.length >= limit) break;
    const row = await env.DB.prepare('SELECT json FROM places WHERE tile = ?1').bind(tile).first<{ json: string }>();
    if (!row) continue; // its places are not loaded yet: not a finished square
    const withSite = (JSON.parse(row.json) as BeerVenue[]).filter((v) => !!v.website);
    const rows = withSite.length ? (await env.DB.prepare(
      `SELECT venue_id, status, fetched_at, needs_browser,
              COALESCE(json_array_length(json_extract(json, '$.prices')), 0) + COALESCE(json_array_length(json_extract(json, '$.happyHours')), 0) AS n
         FROM site_reads WHERE tile = ?1`,
    ).bind(tile).all<{ venue_id: string; status: string; fetched_at: number; needs_browser: number; n: number }>()).results ?? [] : [];
    const reads = new Map<string, Read>(rows.filter((r) => !r.needs_browser).map((r) => [r.venue_id, { status: r.status, at: r.fetched_at, n: r.n }]));
    // A read that needs a browser is /admin/needs-browser's work, not this list's: it counts as read here.
    for (const r of rows) if (r.needs_browser) reads.set(r.venue_id, { status: 'browser', at: now, n: 0 });
    const sq = { tile, withSite, reads, work: false };
    squares.push(sq);
    for (const v of withSite) if (!reads.has(v.id)) { sq.work = true; await take(v, tile, true); }
  }
  // 2. Places whose read is due again: weekly when it found prices or a happy hour, monthly when it found nothing, every 3 days
  //    when the site did not answer. A site that turned the visit away, a closed place and a wrong site are never re-read.
  const due = ADMIN_LIMITS.rereadMs;
  for (const sq of squares) {
    for (const v of sq.withSite) {
      const r = sq.reads.get(v.id);
      if (!r) continue;
      const wait = r.status === 'ok' ? (r.n > 0 ? due.withData : due.empty) : r.status === 'unreachable' ? due.unreachable : null;
      if (wait !== null && now - r.at >= wait) { sq.work = true; await take(v, sq.tile, false); }
    }
  }
  // A square with nothing to read and nothing due is left alone for a few hours, so the next call goes on to the squares after it.
  for (const sq of squares) if (!sq.work) await env.DB.prepare('INSERT INTO site_scans (tile, scanned_at) VALUES (?1, ?2) ON CONFLICT(tile) DO UPDATE SET scanned_at = ?2').bind(sq.tile, now).run();
  return { venues, tiles, neverRead };
}

// ---- what the job sends back ----
const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null);

/** A price the job sent, rebuilt from known fields only, or null when anything about it is wrong. */
const VENUE_KINDS = new Set(['bar', 'brewery', 'store', 'restaurant']);
const text = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : undefined);
/** A place the PC fetched, rebuilt from known fields only; null when it is not a plausible place inside the square. */
export function cleanVenue(tile: string, v: unknown): BeerVenue | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const id = text(o.id, 80), name = text(o.name, 200);
  if (!id || !/^(osm|overture):/.test(id) || !name || typeof o.kind !== 'string' || !VENUE_KINDS.has(o.kind)) return null;
  if (typeof o.lat !== 'number' || typeof o.lng !== 'number' || !Number.isFinite(o.lat) || !Number.isFinite(o.lng) || tileId(o.lat, o.lng) !== tile) return null;
  const website = text(o.website, 300);
  const out: BeerVenue = { id, name, kind: o.kind as BeerVenue['kind'], lat: o.lat, lng: o.lng, source: o.source === 'overture' ? 'overture' : 'osm' };
  const address = text(o.address, 200), city = text(o.city, 100), phone = text(o.phone, 40), hours = text(o.openingHours, 500);
  if (address) out.address = address;
  if (city) out.city = city;
  if (website && /^https?:\/\//i.test(website)) { out.website = website; if (o.websiteSource === 'overture') out.websiteSource = 'overture'; }
  if (phone) out.phone = phone;
  if (hours) out.openingHours = hours;
  return out;
}

export function cleanPrice(venueId: string, p: unknown): BeerPrice | null {
  if (!p || typeof p !== 'object') return null;
  const b = p as Record<string, unknown>;
  const id = str(b.id, 300), item = str(b.item, 120);
  if (!id || !item || !id.startsWith(`web:${venueId}:`)) return null;
  if (b.venueId !== venueId || b.source !== 'website') return null;
  const price = b.price;
  if (typeof price !== 'number' || !Number.isFinite(price) || !(price > 0 && price < 100)) return null;
  const kind = (KINDS.has(b.kind as BeerPriceKind) ? b.kind : null) as BeerPriceKind | null;
  if (!kind) return null;
  const out: BeerPrice = { id, venueId, item, price: Math.round(price * 100) / 100, kind, source: 'website', reportedAt: str(b.reportedAt, 40) ?? new Date(0).toISOString() };
  if (b.currency === 'EUR') out.currency = 'EUR';
  const size = str(b.size, 40); if (size) out.size = size;
  if (Array.isArray(b.days)) { const d = [...new Set(b.days.filter((x): x is number => Number.isInteger(x) && x >= 0 && x <= 6))].sort(); if (d.length) out.days = d; }
  if (typeof b.start === 'string' && HHMM.test(b.start)) out.start = b.start;
  if (typeof b.end === 'string' && HHMM.test(b.end)) out.end = b.end;
  const url = str(b.sourceUrl, 500); if (url && /^https?:\/\//i.test(url)) out.sourceUrl = url;
  const snippet = str(b.snippet, 400); if (snippet) out.snippet = snippet;
  const menuDate = str(b.menuDate, 20); if (menuDate) out.menuDate = menuDate;
  if (b.category === 'food' || b.category === 'cocktail' || b.category === 'wine') out.category = b.category;
  if (b.withBeer === true) out.withBeer = true;
  if (b.addOn === true) out.addOn = true;
  return out;
}

/** A happy hour the job sent, or null. */
export function cleanHappyHour(venueId: string, h: unknown): HappyHour | null {
  if (!h || typeof h !== 'object') return null;
  const b = h as Record<string, unknown>;
  if (b.venueId !== venueId || b.source !== 'website') return null;
  if (typeof b.start !== 'string' || !HHMM.test(b.start) || typeof b.end !== 'string' || !HHMM.test(b.end)) return null;
  if (!Array.isArray(b.days)) return null;
  const days = [...new Set(b.days.filter((x): x is number => Number.isInteger(x) && x >= 0 && x <= 6))].sort();
  if (days.length !== b.days.length) return null; // a list with a bad day in it is wrong, not "every day"
  const out: HappyHour = { venueId, days, start: b.start, end: b.end, text: typeof b.text === 'string' ? b.text.slice(0, 300) : '', source: 'website' };
  const url = str(b.sourceUrl, 500); if (url && /^https?:\/\//i.test(url)) out.sourceUrl = url;
  return out;
}

/**
 * Opening hours from a job, or undefined. The Worker has no opening_hours parser (it must stay dependency-free), so this is a shape
 * check only: short, made of the characters that syntax uses, and with at least one time or "24/7". The job already refused hours it
 * could not prove were this place's own (several branches sharing one page).
 */
export function cleanOpeningHours(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const s = v.trim();
  if (s.length < 5 || s.length > 300 || !/^[A-Za-z0-9 :;,.\-+"()\/]+$/.test(s)) return undefined;
  return /\d{1,2}:\d{2}|24\/7/.test(s) ? s : undefined;
}

/** The hours re-read queue's query. Its WHERE terms match the partial index `site_reads_hpass` in schema.sql word for word; change both together. */
export const HOURS_PASS_SQL = `SELECT r.venue_id AS venue_id, r.tile AS tile FROM site_reads r
       LEFT JOIN site_demand d ON d.tile = r.tile
       LEFT JOIN site_leases l ON l.venue_id = r.venue_id AND l.until > ?2
      WHERE r.status IN ('ok', 'unreachable', 'refused') AND r.needs_browser = 0 AND l.venue_id IS NULL
        AND COALESCE(json_extract(r.json, '$.h'), 0) < ?3 AND json_extract(r.json, '$.openingHours') IS NULL
      ORDER BY (r.status <> 'ok'), COALESCE(d.requested_at, 0) DESC, r.tile, r.venue_id LIMIT ?1`;

/**
 * Places whose site answered when the job last read them but whose stored read has no `h` mark: they were read before the job
 * sent opening hours, so their hours were thrown away. Handed out (most recently asked-about squares first, a day's claim each) so
 * the job reads them once more; the ingest then sets `h`. Nothing here for a place that has been looked at since.
 */
export async function listHoursPass(env: Env, limit: number, now: number): Promise<BeerVenue[]> {
  const rows = (await env.DB.prepare(HOURS_PASS_SQL).bind(limit * 2, now, HOURS_PASS_VERSION).all<ListRow>()).results ?? [];
  if (!rows.length) return [];
  const tiles = [...new Set(rows.map((r) => r.tile))];
  const byId = new Map<string, BeerVenue>();
  // D1 allows 100 bound values per statement: the rows can span more squares than that once the busy squares are done.
  for (let i = 0; i < tiles.length; i += 80) {
    const part = tiles.slice(i, i + 80);
    const places = (await env.DB.prepare(`SELECT tile, json FROM places WHERE tile IN (${part.map((_, k) => `?${k + 1}`).join(',')})`).bind(...part).all<{ tile: string; json: string }>()).results ?? [];
    for (const p of places) for (const v of JSON.parse(p.json) as BeerVenue[]) byId.set(v.id, v);
  }
  const out: BeerVenue[] = [];
  for (const r of rows) {
    const v = byId.get(r.venue_id);
    if (!v || !v.website) {
      // A read with no place or no website to read again (an orphan row): park it for a day, or it would sit at the head of the queue
      // forever and every call would come back empty (the loop stalled on 8,500 waiting places this way, Dec 4 2026).
      await takeLease(env, r.venue_id, now, ADMIN_LIMITS.rereadClaimMs);
      continue;
    }
    if (out.length >= limit) continue;
    if ((await takeLease(env, v.id, now, ADMIN_LIMITS.rereadClaimMs)) === null) continue;
    out.push(v);
  }
  return out;
}

export interface IngestResult { accepted: number; dropped: number }

/**
 * Store the job's results. Only places that already have a stored read count; for them the stored result is replaced, the place
 * stops needing a browser, and `site_browser` remembers when. `dropped` counts everything refused: places that are not
 * stored, prices and happy hours that failed the checks or were over the cap, and results with an unknown status.
 */
export async function ingest(env: Env, results: Record<string, unknown>, now: number, tiles: Record<string, unknown> = {}): Promise<IngestResult> {
  const ids = Object.keys(results);
  let accepted = 0, dropped = 0;
  const known = new Set<string>();
  for (let i = 0; i < ids.length; i += 50) {
    const part = ids.slice(i, i + 50);
    const rows = (await env.DB.prepare(`SELECT venue_id FROM site_reads WHERE venue_id IN (${part.map((_, j) => `?${j + 1}`).join(',')})`).bind(...part).all<{ venue_id: string }>()).results ?? [];
    for (const r of rows) known.add(r.venue_id);
  }
  // A place with no stored read yet is accepted when the Worker itself has it, with a website, in the square the job names.
  // The id and square are only checked against the Worker's own stored places, never taken on trust.
  const storedSquares = new Map<string, Set<string>>();
  const isStored = async (id: string): Promise<string | null> => {
    const tile = tiles[id];
    if (typeof tile !== 'string' || !/^-?\d+_-?\d+$/.test(tile)) return null;
    if (!storedSquares.has(tile)) {
      const row = await env.DB.prepare('SELECT json FROM places WHERE tile = ?1').bind(tile).first<{ json: string }>();
      storedSquares.set(tile, new Set(row ? (JSON.parse(row.json) as BeerVenue[]).filter((v) => !!v.website).map((v) => v.id) : []));
    }
    return storedSquares.get(tile)!.has(id) ? tile : null;
  };
  for (const id of ids) {
    const r = results[id];
    let created: string | null = null;
    if (!known.has(id) && r && typeof r === 'object') created = await isStored(id);
    if ((!known.has(id) && !created) || !r || typeof r !== 'object') { dropped++; continue; }
    const body = r as { prices?: unknown; happyHours?: unknown; status?: unknown };
    const status = body.status === undefined ? 'ok' : typeof body.status === 'string' && STATUSES.has(body.status) ? body.status : null;
    if (!status) { dropped++; continue; }
    const rawPrices = Array.isArray(body.prices) ? body.prices : [];
    const rawHh = Array.isArray(body.happyHours) ? body.happyHours : [];
    const prices: BeerPrice[] = [];
    for (const p of rawPrices.slice(0, ADMIN_LIMITS.pricesPerVenue)) { const c = cleanPrice(id, p); if (c) prices.push(c); else dropped++; }
    dropped += Math.max(0, rawPrices.length - ADMIN_LIMITS.pricesPerVenue);
    const happyHours: HappyHour[] = [];
    for (const h of rawHh.slice(0, ADMIN_LIMITS.happyHoursPerVenue)) { const c = cleanHappyHour(id, h); if (c) happyHours.push(c); else dropped++; }
    dropped += Math.max(0, rawHh.length - ADMIN_LIMITS.happyHoursPerVenue);
    // Opening hours the site's own pages gave the job (opening_hours text). Only for a place whose site answered; a read with none
    // keeps the hours already stored (the Worker's own reader may have found them). `h: 1` = the job has looked for hours here.
    let openingHours = status === 'ok' ? cleanOpeningHours((r as { openingHours?: unknown }).openingHours) : undefined;
    if (openingHours === undefined && !created && status === 'ok') {
      const prev = await env.DB.prepare('SELECT json FROM site_reads WHERE venue_id = ?1').bind(id).first<{ json: string }>();
      try { openingHours = cleanOpeningHours((JSON.parse(prev?.json ?? '{}') as { openingHours?: unknown }).openingHours); } catch { /* unreadable old row: no hours */ }
    }
    const stored = JSON.stringify({ v: READER_VERSION, prices, happyHours, ...(openingHours ? { openingHours } : {}), h: HOURS_PASS_VERSION });
    if (created) await env.DB.prepare('INSERT OR IGNORE INTO site_reads (venue_id, tile, json, status, needs_browser, fetched_at) VALUES (?1, ?2, ?3, ?4, 0, ?5)').bind(id, created, stored, status, now).run();
    else await env.DB.prepare('UPDATE site_reads SET json = ?2, status = ?3, needs_browser = 0, fetched_at = ?4 WHERE venue_id = ?1').bind(id, stored, status, now).run();
    await env.DB.prepare('INSERT INTO site_browser (venue_id, read_at) VALUES (?1, ?2) ON CONFLICT(venue_id) DO UPDATE SET read_at = excluded.read_at').bind(id, now).run();
    accepted++;
  }
  return { accepted, dropped };
}

/** The router for /admin/*: called from index.ts after its origin check. */
export async function handleAdmin(req: Request, env: Env, url: URL, path: string, now: number): Promise<Response> {
  const auth = adminAuth(req, env);
  if (auth === 'off') return json({ error: 'Not found' }, 404);
  if (auth === 'denied') return json({ error: 'Not allowed' }, 403);
  try {
    if (path === '/admin/needs-browser' && req.method === 'GET') {
      const asked = Number(url.searchParams.get('limit') ?? ADMIN_LIMITS.listDefault);
      const limit = Math.min(ADMIN_LIMITS.listMax, Math.max(1, Number.isFinite(asked) ? Math.floor(asked) : ADMIN_LIMITS.listDefault));
      return json({ venues: await listNeedsBrowser(env, limit) });
    }
    if (path === '/admin/hours-pass' && req.method === 'GET') {
      const asked = Number(url.searchParams.get('limit') ?? ADMIN_LIMITS.listDefault);
      const limit = Math.min(ADMIN_LIMITS.listMax, Math.max(1, Number.isFinite(asked) ? Math.floor(asked) : ADMIN_LIMITS.listDefault));
      return json({ venues: await listHoursPass(env, limit, now) });
    }
    if (path === '/admin/unread' && req.method === 'GET') {
      const asked = Number(url.searchParams.get('limit') ?? ADMIN_LIMITS.listDefault);
      const limit = Math.min(ADMIN_LIMITS.listMax, Math.max(1, Number.isFinite(asked) ? Math.floor(asked) : ADMIN_LIMITS.listDefault));
      return json(await listUnread(env, limit, now));
    }
    if (path === '/admin/demand' && req.method === 'POST') {
      const raw = await req.text();
      let body: { tiles?: unknown } | null = null;
      try { body = JSON.parse(raw) as { tiles?: unknown }; } catch { return json({ error: 'Send JSON' }, 400); }
      if (!Array.isArray(body?.tiles) || body!.tiles.length > ADMIN_LIMITS.demandTiles) return json({ error: `Send { "tiles": [up to ${ADMIN_LIMITS.demandTiles} map square ids] }` }, 400);
      const tiles = [...new Set(body!.tiles.filter((t): t is string => typeof t === 'string' && /^-?\d{1,5}_-?\d{1,6}$/.test(t)))];
      for (const t of tiles) await env.DB.prepare('INSERT INTO site_demand (tile, requested_at, requests) VALUES (?1, ?2, 1) ON CONFLICT(tile) DO UPDATE SET requested_at = ?2').bind(t, now).run();
      return json({ marked: tiles.length, ignored: body!.tiles.length - tiles.length });
    }
    // Squares people searched (phones outside the daily areas) that the PC has not filled in yet, most asked-for first: the work queue of
    // scripts/browser-crawl/seed-demand.ts. Seeded squares come back only when they were asked for again after a long time.
    if (path === '/admin/wanted-squares' && req.method === 'GET') {
      const asked = Number(url.searchParams.get('limit') ?? ADMIN_LIMITS.wantedDefault);
      const limit = Math.min(ADMIN_LIMITS.wantedMax, Math.max(1, Number.isFinite(asked) ? Math.floor(asked) : ADMIN_LIMITS.wantedDefault));
      const rows = (await env.DB.prepare(
        `SELECT d.tile AS tile, d.requests AS requests FROM site_demand d LEFT JOIN place_seeds s ON s.tile = d.tile
          WHERE d.requested_at > ?1 AND (s.tile IS NULL OR (d.requested_at > s.seeded_at AND s.seeded_at < ?2))
          ORDER BY d.requests DESC, d.requested_at DESC LIMIT ?3`,
      ).bind(now - ADMIN_LIMITS.wantedFreshMs, now - ADMIN_LIMITS.reseedMs, limit).all<{ tile: string; requests: number }>()).results ?? [];
      return json({ tiles: rows.map((r) => r.tile), requests: Object.fromEntries(rows.map((r) => [r.tile, r.requests])) });
    }
    // The places stored for some squares, so the PC adds to them instead of asking OpenStreetMap again.
    if (path === '/admin/places-list' && req.method === 'GET') {
      const tiles = (url.searchParams.get('tiles') ?? '').split(',').filter((t) => /^-?\d{1,5}_-?\d{1,6}$/.test(t)).slice(0, 12);
      const out: Record<string, BeerVenue[]> = {};
      for (const t of tiles) {
        const row = await env.DB.prepare('SELECT json FROM places WHERE tile = ?1').bind(t).first<{ json: string }>();
        if (row) { try { out[t] = JSON.parse(row.json) as BeerVenue[]; } catch { /* an unreadable row counts as not stored */ } }
      }
      return json({ tiles: out });
    }
    if (path === '/admin/places-have' && req.method === 'GET') {
      const tiles = (url.searchParams.get('tiles') ?? '').split(',').filter((t) => /^-?\d{1,5}_-?\d{1,6}$/.test(t)).slice(0, 60);
      const have: Record<string, number> = {};
      const withOverture: string[] = [];
      for (const t of tiles) {
        const row = await env.DB.prepare("SELECT fetched_at, json LIKE '%\"source\":\"overture\"%' AS ov FROM places WHERE tile = ?1").bind(t).first<{ fetched_at: number; ov: number }>();
        if (row) { have[t] = row.fetched_at; if (row.ov) withOverture.push(t); }
      }
      return json({ have, withOverture });
    }
    if (path === '/admin/places' && req.method === 'POST') {
      if (Number(req.headers.get('Content-Length') ?? 0) > ADMIN_LIMITS.placesBytes) return json({ error: 'Too big' }, 413);
      const raw = await req.text();
      if (raw.length > ADMIN_LIMITS.placesBytes) return json({ error: 'Too big' }, 413);
      let body: { tiles?: unknown } | null = null;
      try { body = JSON.parse(raw) as { tiles?: unknown }; } catch { return json({ error: 'Send JSON' }, 400); }
      const given = body?.tiles;
      if (!given || typeof given !== 'object' || Array.isArray(given)) return json({ error: 'Send { "tiles": { "<map square>": [places] } }' }, 400);
      let stored = 0, rejected = 0, places = 0;
      for (const [tile, list] of Object.entries(given as Record<string, unknown>).slice(0, 12)) {
        if (!/^-?\d{1,5}_-?\d{1,6}$/.test(tile) ||!Array.isArray(list)) { rejected++; continue; }
        const clean = list.map((v) => cleanVenue(tile, v)).filter((v): v is BeerVenue => v !== null);
        // A square where most of what was sent is not usable is a bad answer, not a quiet square: keep nothing.
        if (list.length > 0 && clean.length < list.length * 0.8) { rejected++; continue; }
        await env.DB.prepare('INSERT INTO places (tile, json, fetched_at, venue_count) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(tile) DO UPDATE SET json = excluded.json, fetched_at = excluded.fetched_at, venue_count = excluded.venue_count')
          .bind(tile, JSON.stringify(clean), now, clean.length).run();
        // Remembered even when the square is empty (sea, desert), so the demand queue does not hand it out again and again.
        await env.DB.prepare('INSERT INTO place_seeds (tile, seeded_at, places) VALUES (?1, ?2, ?3) ON CONFLICT(tile) DO UPDATE SET seeded_at = excluded.seeded_at, places = excluded.places')
          .bind(tile, now, clean.length).run();
        await dropEdge((globalThis as { caches?: { default?: CacheLike } }).caches?.default ?? null, tile);
        stored++; places += clean.length;
      }
      return json({ stored, rejected, places });
    }
    if (path === '/admin/ingest' && req.method === 'POST') {
      if (Number(req.headers.get('Content-Length') ?? 0) > ADMIN_LIMITS.ingestBytes) return json({ error: 'Too big' }, 413);
      const raw = await req.text();
      if (raw.length > ADMIN_LIMITS.ingestBytes) return json({ error: 'Too big' }, 413);
      let body: unknown;
      try { body = JSON.parse(raw); } catch { return json({ error: 'Send JSON' }, 400); }
      const results = (body as { results?: unknown } | null)?.results;
      if (!results || typeof results !== 'object' || Array.isArray(results)) return json({ error: 'Send { "results": { "<venue id>": { prices, happyHours, status } } }' }, 400);
      if (Object.keys(results).length > ADMIN_LIMITS.ingestVenues) return json({ error: `At most ${ADMIN_LIMITS.ingestVenues} places per call` }, 400);
      const tiles = (body as { tiles?: unknown } | null)?.tiles;
      return json(await ingest(env, results as Record<string, unknown>, now, tiles && typeof tiles === 'object' && !Array.isArray(tiles) ? (tiles as Record<string, unknown>) : {}));
    }
  } catch (e) {
    // Most likely the new table is missing (the code was deployed but schema.sql was not run again).
    console.error('[admin]', (e as Error).message);
    return json({ error: 'Not set up yet (run schema.sql on the database)' }, 503);
  }
  return json({ error: 'Not found' }, 404);
}

/** Nightly clean-up: the record of which places the browser read, once it is old. */
export async function purgeAdmin(env: Env, now: number): Promise<void> {
  await env.DB.prepare('DELETE FROM site_browser WHERE read_at < ?1').bind(now - ADMIN_LIMITS.keepMs).run();
}
