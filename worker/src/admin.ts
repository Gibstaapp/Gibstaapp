/**
 * The background browser layer of on-demand prices (admin only, for a job, not for phones).
 *
 * The Worker reads a place's website with plain fetch (prices.ts). That cannot read sites built by JavaScript or menus that
 * are PDFs, so those places are stored with `needs_browser = 1`. A job (scripts/browser-crawl/run.ts, run daily by
 * .github/workflows/browser-crawl.yml) reads them with the full crawler (a real browser, PDF text, OCR) and sends the result
 * back here, so the next phone that asks gets it:
 *
 *   GET  /admin/needs-browser?limit=100   the places to read (from the Worker's own stored places, website included)
 *   POST /admin/ingest                    { results: { "<venue id>": { prices, happyHours, status } } } -> { accepted, dropped }
 *
 * Both need the header X-Admin-Key equal to the ADMIN_KEY secret. With ADMIN_KEY unset the endpoints do not exist (404),
 * a wrong or missing key gets 403. Nothing is opened to browsers beyond the origin rules of index.ts.
 *
 * What the job sends is not trusted blindly: only places that already have a stored read are accepted, and every price and
 * happy hour is checked and rebuilt field by field (so a mistake in the job can't put odd data in front of every phone).
 */
import type { BeerPrice, BeerPriceKind, BeerVenue, HappyHour } from '../../shared/beer.ts';
import type { Env } from './index.ts';
import { READER_VERSION } from '../../server/src/beer/site-fetch.ts';

export const ADMIN_LIMITS = {
  /** Places listed per call (default / most). */
  listDefault: 100, listMax: 300,
  /** Places and bytes per ingest call. */
  ingestVenues: 200, ingestBytes: 2_000_000,
  /** Per place: more than this is cut off (counted as dropped). */
  pricesPerVenue: 300, happyHoursPerVenue: 50,
  /** Rows of `site_browser` older than this are deleted by the nightly job. */
  keepMs: 60 * 86_400_000,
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

/** 'off' = no ADMIN_KEY is set (the endpoints do not exist); 'denied' = wrong or missing key. */
export function adminAuth(req: Request, env: Env): 'off' | 'denied' | 'ok' {
  if (!env.ADMIN_KEY) return 'off';
  const given = req.headers.get('X-Admin-Key') ?? '';
  return given && safeEqual(given, env.ADMIN_KEY) ? 'ok' : 'denied';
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
  const places = (await env.DB.prepare(`SELECT tile, json FROM places WHERE tile IN (${tiles.map((_, i) => `?${i + 1}`).join(',')})`).bind(...tiles).all<{ tile: string; json: string }>()).results ?? [];
  const byId = new Map<string, BeerVenue>();
  for (const p of places) for (const v of JSON.parse(p.json) as BeerVenue[]) byId.set(v.id, v);
  // The website always comes from the stored place. A place that has left the stored squares is skipped.
  return rows.map((r) => byId.get(r.venue_id)).filter((v): v is BeerVenue => !!v && !!v.website);
}

// ---- what the job sends back ----
const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null);

/** A price the job sent, rebuilt from known fields only, or null when anything about it is wrong. */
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

export interface IngestResult { accepted: number; dropped: number }

/**
 * Store the job's results. Only places that already have a stored read count; for them the stored result is replaced, the place
 * stops needing a browser, and `site_browser` remembers when. `dropped` counts everything refused: places that are not
 * stored, prices and happy hours that failed the checks or were over the cap, and results with an unknown status.
 */
export async function ingest(env: Env, results: Record<string, unknown>, now: number): Promise<IngestResult> {
  const ids = Object.keys(results);
  let accepted = 0, dropped = 0;
  const known = new Set<string>();
  for (let i = 0; i < ids.length; i += 50) {
    const part = ids.slice(i, i + 50);
    const rows = (await env.DB.prepare(`SELECT venue_id FROM site_reads WHERE venue_id IN (${part.map((_, j) => `?${j + 1}`).join(',')})`).bind(...part).all<{ venue_id: string }>()).results ?? [];
    for (const r of rows) known.add(r.venue_id);
  }
  for (const id of ids) {
    const r = results[id];
    if (!known.has(id) || !r || typeof r !== 'object') { dropped++; continue; }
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
    await env.DB.prepare('UPDATE site_reads SET json = ?2, status = ?3, needs_browser = 0, fetched_at = ?4 WHERE venue_id = ?1').bind(id, JSON.stringify({ v: READER_VERSION, prices, happyHours }), status, now).run();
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
    if (path === '/admin/ingest' && req.method === 'POST') {
      if (Number(req.headers.get('Content-Length') ?? 0) > ADMIN_LIMITS.ingestBytes) return json({ error: 'Too big' }, 413);
      const raw = await req.text();
      if (raw.length > ADMIN_LIMITS.ingestBytes) return json({ error: 'Too big' }, 413);
      let body: unknown;
      try { body = JSON.parse(raw); } catch { return json({ error: 'Send JSON' }, 400); }
      const results = (body as { results?: unknown } | null)?.results;
      if (!results || typeof results !== 'object' || Array.isArray(results)) return json({ error: 'Send { "results": { "<venue id>": { prices, happyHours, status } } }' }, 400);
      if (Object.keys(results).length > ADMIN_LIMITS.ingestVenues) return json({ error: `At most ${ADMIN_LIMITS.ingestVenues} places per call` }, 400);
      return json(await ingest(env, results as Record<string, unknown>, now));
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
