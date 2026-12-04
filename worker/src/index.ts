/**
 * Shared price reports for the always-on website (GitHub Pages has no server, so reports live here).
 * A Cloudflare Worker + D1 database. Built for many people at the same time:
 *  - stateless: every request stands alone, Cloudflare runs as many copies as needed (no Durable Objects),
 *  - writes only ever add a row (the phone's own id makes a retry harmless), nobody edits anybody's data,
 *  - reads are cached per map square for a minute, so a thousand phones in one city cost about one database read,
 *  - limits per phone, per network address and per place keep a few bad actors from flooding it.
 *
 *   POST   /reports              add a report            -> { report, token }   (keep the token to delete it later)
 *   GET    /reports?tiles=a,b,c  reports in those squares -> { reports }
 *   DELETE /reports/:id          remove one (reporter's token, or the admin key)
 *   GET    /places?tiles=a,b,c   OpenStreetMap places in those squares, cached for everybody (places.ts)
 *                                -> { tiles: { id: { venues, fetchedAt } }, pending: [id, ...] }
 *   POST/GET/DELETE /hours-reports   visitor-reported opening hours for places that have none (hours-reports.ts)
 *   POST   /people, POST /checkins, GET /checkins/place, GET /checkins/person   nicknames and shared check-ins (checkins.ts)
 *   GET    /health
 *
 * Reports are plain BeerPrice objects with source 'user', so the ranking code on the phones does not change.
 */
import { reportCategory, reportProblem, type BeerPrice, type BeerPriceKind, type Currency } from '../../shared/beer.ts';
import { tileId } from '../../shared/tiles.ts';
import { getPlaces, parseTiles, purgePlaces, type PlacesOptions } from './places.ts';
import { getPrices, parseNear, purgePrices, type PricesOptions } from './prices.ts';
import { handleAdmin, purgeAdmin } from './admin.ts';
import { handleCheckins, purgeCheckins } from './checkins.ts';
import { handleHoursReports, purgeHoursReports } from './hours-reports.ts';

// ---- the few parts of Cloudflare's runtime we use (no dependency: these are the shapes, nothing more) ----
export interface D1Result<T = unknown> { results?: T[]; success: boolean; meta: { changes?: number } }
export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = unknown>(): Promise<T | null>;
  all<T = unknown>(): Promise<D1Result<T>>;
  run(): Promise<D1Result>;
}
export interface D1Database { prepare(sql: string): D1PreparedStatement }
/** The bits of the Workers cache we use (tests pass a plain in-memory stand-in). */
export interface CacheLike {
  match(key: string): Promise<Response | undefined>;
  put(key: string, res: Response): Promise<void>;
  delete(key: string): Promise<boolean>;
}
export interface Env {
  DB: D1Database;
  /** Secret. Mixed into the hashes of addresses and device ids, and the key behind delete tokens. Don't change it casually. */
  IP_SALT: string;
  /** Secret. Lets the owner delete any report (header X-Admin-Key). Leave unset to switch admin deletes off. */
  ADMIN_KEY?: string;
  /** Secret. A narrower key for the computer that runs the crawler (scripts/browser-crawl): it works for /admin/* only and can NOT delete reports, so leaving it on a PC risks less. */
  CRAWLER_KEY?: string;
  /** Extra website addresses allowed to call this, comma separated (https://gibstaapp.github.io is built in). */
  ALLOWED_ORIGINS?: string;
}

// ---- limits (all in one place) ----
const DAY = 86_400_000;
export const LIMITS = {
  /** A phone: reports per hour / per day. */
  deviceHour: 20, deviceDay: 60,
  /** One network address (a whole carrier or Wi-Fi can sit behind one, so this is generous). */
  ipHour: 120, ipDay: 400,
  /** Live reports one place can hold, so one place can't be buried. */
  venueActive: 100,
  /** Reports are shown for this long. */
  ttlMs: 90 * DAY,
  /** Map squares per read, reports per square, reports per read. */
  maxTiles: 25, perTile: 300, maxRows: 3000,
  /** Biggest request body. */
  bodyBytes: 4096,
};
const TILE_CACHE_SECONDS = 60;
const DEFAULT_ORIGINS = ['https://gibstaapp.github.io'];

// ---- small helpers ----
const enc = new TextEncoder();
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
async function sha256(text: string): Promise<string> { return hex(await crypto.subtle.digest('SHA-256', enc.encode(text))); }
async function hmac(key: string, text: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(text)));
}
/** Compare secrets without stopping at the first wrong character. */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
/** The key to delete one report: worked out from its id, so a retried POST can be given the same one without storing it. */
const tokenFor = async (env: Env, id: string) => (await hmac(env.IP_SALT, `delete-token:${id}`)).slice(0, 40);

// ---- CORS: the website and local development only ----
function allowedOrigin(origin: string | null, env: Env): boolean {
  if (!origin) return true; // not a browser (curl, a script): CORS isn't what protects writes, the limits are
  if ([...DEFAULT_ORIGINS, ...(env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean)].includes(origin)) return true;
  return /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/.test(origin);
}
function corsHeaders(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get('Origin');
  const h: Record<string, string> = { Vary: 'Origin' };
  if (origin && allowedOrigin(origin, env)) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Access-Control-Allow-Methods'] = 'GET, POST, DELETE, OPTIONS';
    h['Access-Control-Allow-Headers'] = 'Content-Type, X-Device-Id, Authorization, X-Admin-Key';
    h['Access-Control-Max-Age'] = '86400';
  }
  return h;
}
function reply(req: Request, env: Env, body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...corsHeaders(req, env), ...extra } });
}

// ---- checking what a phone sends ----
const VENUE_ID = /^[\w:./-]{3,100}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const REPORT_ID = /^user:[A-Za-z0-9-]{8,64}$/;
const DEVICE_ID = /^[A-Za-z0-9-]{16,64}$/;
const TILE_ID = /^-?\d{1,5}_-?\d{1,6}$/;
const KINDS: BeerPriceKind[] = ['regular', 'happy_hour', 'special'];
/** Links and addresses in free text are how spam gets in. */
const SPAMMY = /https?:|www\.|\.com\b|\.net\b|@\w+\.\w/i;
const CONTROL = /[\u0000-\u001f\u007f]/;

interface Checked { report: BeerPrice; tile: string }
export function checkReport(input: unknown, now: number): { ok: true; value: Checked } | { ok: false; error: string } {
  const b = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const id = text(b.id, 80);
  if (!REPORT_ID.test(id)) return { ok: false, error: 'Bad report id' };
  const venueId = text(b.venueId, 120);
  if (!VENUE_ID.test(venueId)) return { ok: false, error: 'Unknown place' };
  const lat = Number(b.lat), lng = Number(b.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return { ok: false, error: 'Bad location' };
  const item = text(b.item, 60);
  const price = Number(b.price);
  // An unknown currency is refused: saving it without one would show it as dollars.
  const problem = reportProblem(item, price, b.currency);
  if (problem) return { ok: false, error: problem };
  const currency = (b.currency ?? 'USD') as Currency;
  const note = text(b.note, 200), size = text(b.size, 20);
  for (const s of [item, note, size]) if (CONTROL.test(s) || SPAMMY.test(s)) return { ok: false, error: 'Please leave links and addresses out' };
  const days = Array.isArray(b.days) ? [...new Set((b.days as unknown[]).filter((d): d is number => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6))].sort() : undefined;
  const start = typeof b.start === 'string' && HHMM.test(b.start) ? b.start : undefined;
  const end = typeof b.end === 'string' && HHMM.test(b.end) ? b.end : undefined;
  const report: BeerPrice = {
    id, venueId, item, price: Math.round(price * 100) / 100,
    ...(currency !== 'USD' ? { currency } : {}),
    ...(size ? { size } : {}),
    kind: KINDS.includes(b.kind as BeerPriceKind) ? (b.kind as BeerPriceKind) : 'regular',
    ...(reportCategory(b.category) ? { category: reportCategory(b.category) } : {}),
    ...(days?.length ? { days } : {}), ...(start ? { start } : {}), ...(end ? { end } : {}),
    source: 'user', ...(note ? { snippet: note } : {}),
    reportedAt: '', // filled in by the caller with the server's clock
  };
  return { ok: true, value: { report, tile: tileId(lat, lng) } };
}

// ---- tile cache ----
const tileKey = (tile: string) => `https://reports-cache.invalid/tile/${tile}`;
const getCache = (): CacheLike | null => ((globalThis as { caches?: { default?: CacheLike } }).caches?.default) ?? null;

interface Row { id: string; device_hash: string; json: string; deleted_at: number | null; tile: string }

export interface Options { now?: number; cache?: CacheLike | null; ctx?: { waitUntil(p: Promise<unknown>): void }; /** Tests: a fake OpenStreetMap, instant waiting, smaller limits. */ places?: PlacesOptions; /** Tests: fake websites, a hand-moved clock, smaller limits. */ prices?: PricesOptions }

/** The whole API. `now` and `cache` can be passed in so tests control the clock and see the database reads. */
export async function handle(req: Request, env: Env, opts: Options = {}): Promise<Response> {
  const now = opts.now ?? Date.now();
  const cache = opts.cache === undefined ? getCache() : opts.cache;
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const origin = req.headers.get('Origin');

  if (req.method === 'OPTIONS') return new Response(null, { status: allowedOrigin(origin, env) ? 204 : 403, headers: corsHeaders(req, env) });
  if (path === '/health') return reply(req, env, { ok: true });
  // A website that isn't ours may not read or write through a visitor's browser.
  if (!allowedOrigin(origin, env)) return reply(req, env, { error: 'Not allowed from this website' }, 403);

  // For the background browser job, not phones: needs the X-Admin-Key header (admin.ts). No ADMIN_KEY set = it does not exist.
  if (path.startsWith('/admin/')) return handleAdmin(req, env, url, path, now);
  // Nicknames and check-ins (checkins.ts)
  if (path === '/people' || path.startsWith('/checkins')) {
    const r = await handleCheckins(req, env, url, path, now, (body, status, extra) => reply(req, env, body, status, extra));
    if (r) return r;
  }
  // Visitor-reported opening hours (hours-reports.ts)
  if (path === '/hours-reports' || path.startsWith('/hours-reports/')) {
    const r = await handleHoursReports(req, env, url, path, now, (body, status, extra) => reply(req, env, body, status, extra));
    if (r) return r;
  }
  if (path === '/places' && req.method === 'GET') return listPlaces(req, env, url, now, cache, opts);
  if (path === '/prices' && req.method === 'GET') return listPrices(req, env, url, now, opts);
  if (path === '/reports' && req.method === 'GET') return listReports(req, env, url, now, cache, opts);
  if (path === '/reports' && req.method === 'POST') return addReport(req, env, now, cache, opts);
  const del = /^\/reports\/(.+)$/.exec(path);
  if (del && req.method === 'DELETE') {
    let id: string;
    try { id = decodeURIComponent(del[1]); } catch { return reply(req, env, { error: 'Bad report id' }, 400); }
    return deleteReport(req, env, id, now, cache, opts);
  }
  return reply(req, env, { error: 'Not found' }, 404);
}

// ---- GET /places?tiles=a,b,c (the work is in places.ts) ----
async function listPlaces(req: Request, env: Env, url: URL, now: number, cache: CacheLike | null, opts: Options): Promise<Response> {
  const parsed = parseTiles(url.searchParams.get('tiles'));
  if (!parsed.ok) return reply(req, env, { error: parsed.error }, 400);
  if (!parsed.tiles.length) return reply(req, env, { tiles: {}, pending: [] }, 200, { 'Cache-Control': 'public, max-age=300' });
  const ipHash = await sha256(`${env.IP_SALT}|ip|${req.headers.get('CF-Connecting-IP') ?? 'unknown'}`);
  let result;
  try {
    result = await getPlaces({ tiles: parsed.tiles, ipHash, env, now, cache, ctx: opts.ctx, opts: opts.places });
  } catch (e) {
    // Most likely the new tables are missing (the code was deployed but schema.sql was not run again). Say so, readably.
    console.error('[places]', (e as Error).message);
    return reply(req, env, { error: 'Places cache is not set up yet (run schema.sql on the database)' }, 503, { 'Retry-After': '60' });
  }
  // An answer with squares still pending is kept only briefly, so the retry is not served the same gap from a cache.
  return reply(req, env, result, 200, { 'Cache-Control': result.pending.length ? 'public, max-age=5' : 'public, max-age=300' });
}

// ---- GET /prices?tiles=a,b,c&near=lat,lng (the work is in prices.ts) ----
// The websites that get read are the ones stored with the places: nothing in the request (a `website` or `url` parameter,
// say) is ever fetched.
async function listPrices(req: Request, env: Env, url: URL, now: number, opts: Options): Promise<Response> {
  const parsed = parseTiles(url.searchParams.get('tiles'));
  if (!parsed.ok) return reply(req, env, { error: parsed.error }, 400);
  if (!parsed.tiles.length) return reply(req, env, { venues: {}, pending: [], total: 0, checked: 0 }, 200, { 'Cache-Control': 'public, max-age=300' });
  const ipHash = await sha256(`${env.IP_SALT}|ip|${req.headers.get('CF-Connecting-IP') ?? 'unknown'}`);
  let result;
  try {
    result = await getPrices({ tiles: parsed.tiles, near: parseNear(url.searchParams.get('near')), ipHash, env, now, ctx: opts.ctx, opts: opts.prices });
  } catch (e) {
    // Most likely the new tables are missing (the code was deployed but schema.sql was not run again). Say so, readably.
    console.error('[prices]', (e as Error).message);
    return reply(req, env, { error: 'Price reading is not set up yet (run schema.sql on the database)' }, 503, { 'Retry-After': '60' });
  }
  return reply(req, env, result, 200, { 'Cache-Control': result.pending.length ? 'public, max-age=5' : 'public, max-age=300' });
}

async function dropTile(cache: CacheLike | null, tile: string) { try { await cache?.delete(tileKey(tile)); } catch { /* the cache is only a speed-up */ } }

// ---- POST /reports ----
async function addReport(req: Request, env: Env, now: number, cache: CacheLike | null, opts: Options): Promise<Response> {
  if (!(req.headers.get('Content-Type') ?? '').includes('application/json')) return reply(req, env, { error: 'Send JSON' }, 415);
  if (Number(req.headers.get('Content-Length') ?? 0) > LIMITS.bodyBytes) return reply(req, env, { error: 'Too big' }, 413);
  const raw = await req.text();
  if (raw.length > LIMITS.bodyBytes) return reply(req, env, { error: 'Too big' }, 413);
  let input: unknown;
  try { input = JSON.parse(raw); } catch { return reply(req, env, { error: 'Send JSON' }, 400); }
  const checked = checkReport(input, now);
  if (!checked.ok) return reply(req, env, { error: checked.error }, 400);
  const deviceId = req.headers.get('X-Device-Id') ?? '';
  if (!DEVICE_ID.test(deviceId)) return reply(req, env, { error: 'Missing device id' }, 400);

  const { report, tile } = checked.value;
  report.reportedAt = new Date(now).toISOString();
  const deviceHash = await sha256(`${env.IP_SALT}|device|${deviceId}`);
  const ipHash = await sha256(`${env.IP_SALT}|ip|${req.headers.get('CF-Connecting-IP') ?? 'unknown'}`);
  const token = await tokenFor(env, report.id);

  // A retry of a report we already have (the phone never saw our answer): same answer, nothing added.
  const existing = async (): Promise<Response | null> => {
    const row = await env.DB.prepare('SELECT id, device_hash, json, deleted_at, tile FROM reports WHERE id = ?1').bind(report.id).first<Row>();
    if (!row) return null;
    if (row.device_hash !== deviceHash || row.deleted_at) return reply(req, env, { error: 'That report id is taken' }, 409);
    return reply(req, env, { report: JSON.parse(row.json) as BeerPrice, token, duplicate: true }, 200);
  };
  const again = await existing();
  if (again) return again;

  // One statement does the counting and the insert together, so two phones posting at the same moment can't both
  // slip under a limit (D1 runs a database's statements one at a time).
  const hourAgo = now - 3_600_000, dayAgo = now - DAY;
  const res = await env.DB.prepare(
    `INSERT INTO reports (id, tile, venue_id, json, device_hash, ip_hash, created_at, expires_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8
     WHERE (SELECT COUNT(*) FROM reports WHERE device_hash = ?5 AND created_at > ?9)  < ?11
       AND (SELECT COUNT(*) FROM reports WHERE device_hash = ?5 AND created_at > ?10) < ?12
       AND (SELECT COUNT(*) FROM reports WHERE ip_hash = ?6 AND created_at > ?9)  < ?13
       AND (SELECT COUNT(*) FROM reports WHERE ip_hash = ?6 AND created_at > ?10) < ?14
       AND (SELECT COUNT(*) FROM reports WHERE venue_id = ?3 AND expires_at > ?7 AND deleted_at IS NULL) < ?15
     ON CONFLICT(id) DO NOTHING`,
  ).bind(report.id, tile, report.venueId, JSON.stringify(report), deviceHash, ipHash, now, now + LIMITS.ttlMs, hourAgo, dayAgo,
    LIMITS.deviceHour, LIMITS.deviceDay, LIMITS.ipHour, LIMITS.ipDay, LIMITS.venueActive).run();

  if (!res.meta.changes) {
    const raced = await existing(); // the same report arrived twice at once
    if (raced) return raced;
    return reply(req, env, { error: 'Too many reports right now. Please try again a little later.' }, 429, { 'Retry-After': '3600' });
  }
  const done = dropTile(cache, tile);
  opts.ctx ? opts.ctx.waitUntil(done) : await done;
  return reply(req, env, { report, token, duplicate: false }, 201);
}

// ---- GET /reports?tiles=a,b,c ----
async function listReports(req: Request, env: Env, url: URL, now: number, cache: CacheLike | null, opts: Options): Promise<Response> {
  const tiles = [...new Set((url.searchParams.get('tiles') ?? '').split(',').map((t) => t.trim()).filter(Boolean))].sort();
  if (!tiles.length) return reply(req, env, { reports: [] });
  if (tiles.length > LIMITS.maxTiles) return reply(req, env, { error: `At most ${LIMITS.maxTiles} map squares at a time` }, 400);
  if (!tiles.every((t) => TILE_ID.test(t))) return reply(req, env, { error: 'Bad map square' }, 400);

  // Each square is cached by itself, so phones asking for different, overlapping areas still share the work.
  const byTile = new Map<string, BeerPrice[]>();
  const missing: string[] = [];
  for (const t of tiles) {
    let hit: BeerPrice[] | null = null;
    try { const c = await cache?.match(tileKey(t)); if (c) hit = (await c.json()) as BeerPrice[]; } catch { hit = null; }
    if (hit) byTile.set(t, hit); else missing.push(t);
  }
  if (missing.length) {
    const rows = await env.DB.prepare(
      `SELECT tile, json FROM reports WHERE tile IN (${missing.map((_, i) => `?${i + 2}`).join(',')}) AND expires_at > ?1 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT ${LIMITS.maxRows}`,
    ).bind(now, ...missing).all<{ tile: string; json: string }>();
    for (const t of missing) byTile.set(t, []);
    for (const r of rows.results ?? []) {
      const list = byTile.get(r.tile)!;
      if (list.length < LIMITS.perTile) list.push(JSON.parse(r.json) as BeerPrice);
    }
    const fill = Promise.all(missing.map(async (t) => {
      try { await cache?.put(tileKey(t), new Response(JSON.stringify(byTile.get(t)), { headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${TILE_CACHE_SECONDS}` } })); } catch { /* optional */ }
    }));
    opts.ctx ? opts.ctx.waitUntil(fill) : await fill;
  }
  return reply(req, env, { reports: tiles.flatMap((t) => byTile.get(t) ?? []) }, 200, { 'Cache-Control': `public, max-age=30, s-maxage=${TILE_CACHE_SECONDS}` });
}

// ---- DELETE /reports/:id ----
async function deleteReport(req: Request, env: Env, id: string, now: number, cache: CacheLike | null, opts: Options): Promise<Response> {
  if (!REPORT_ID.test(id)) return reply(req, env, { error: 'Bad report id' }, 400);
  const bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.get('Authorization') ?? '')?.[1] ?? '';
  const admin = req.headers.get('X-Admin-Key') ?? '';
  const isAdmin = !!env.ADMIN_KEY && !!admin && safeEqual(admin, env.ADMIN_KEY);
  const isOwner = !!bearer && safeEqual(bearer, await tokenFor(env, id));
  if (!isAdmin && !isOwner) return reply(req, env, { error: 'Not yours to remove' }, 403);
  const row = await env.DB.prepare('SELECT id, device_hash, json, deleted_at, tile FROM reports WHERE id = ?1').bind(id).first<Row>();
  if (!row) return reply(req, env, { error: 'Not found' }, 404);
  if (!row.deleted_at) {
    await env.DB.prepare('UPDATE reports SET deleted_at = ?2 WHERE id = ?1 AND deleted_at IS NULL').bind(id, now).run();
    const done = dropTile(cache, row.tile);
    opts.ctx ? opts.ctx.waitUntil(done) : await done;
  }
  return reply(req, env, { ok: true });
}

/** Nightly clean-up (cron in wrangler.toml): rows long past their date, and removed ones, go for good. */
export async function purge(env: Env, now = Date.now()): Promise<number> {
  const res = await env.DB.prepare('DELETE FROM reports WHERE expires_at < ?1 OR (deleted_at IS NOT NULL AND deleted_at < ?1)').bind(now - 7 * DAY).run();
  await purgePlaces(env, now);
  await purgePrices(env, now);
  await purgeAdmin(env, now);
  await purgeCheckins(env, now);
  await purgeHoursReports(env, now);
  return res.meta.changes ?? 0;
}

export default {
  fetch: (req: Request, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }) => handle(req, env, { ctx }),
  scheduled: (_event: unknown, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }) => { ctx.waitUntil(purge(env)); },
};
