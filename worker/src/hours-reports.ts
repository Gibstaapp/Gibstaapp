/**
 * Visitor-reported opening hours, for places that have none (the phone only ever uses one when the map and the place's own
 * website gave no hours). Same style as the price reports in index.ts: append-only, stateless, salted hashes (no raw address
 * or device id), limits per phone / address / place, 90-day expiry.
 *
 *   POST   /hours-reports              { id, venueId, lat, lng, week }  -> { report, token }   (keep the token to delete it later)
 *   GET    /hours-reports?tiles=a,b,c  -> { reports: [{ id, venueId, hours, reportedAt }] }  newest first
 *   DELETE /hours-reports/:id          the reporter's token (Authorization: Bearer) or the admin key
 *
 * The phone sends the weekly FORM, never text: the hours text is built here with the same code the phone uses
 * (shared/hours-report.ts), so nothing free-form is stored. The place must be one the Worker knows (the places table, or a
 * place whose website it has read), which keeps reports for made-up ids out.
 */
import type { Env } from './index.ts';
import { HOURS_REPORT_ID, buildOpeningHours, type HoursReport } from '../../shared/hours-report.ts';
import { tileId } from '../../shared/tiles.ts';

const DAY = 86_400_000;
export const HOURS_LIMITS = {
  /** A phone: reports per hour / per day. */
  deviceHour: 6, deviceDay: 20,
  /** One network address (a whole carrier or Wi-Fi can sit behind one). */
  ipHour: 60, ipDay: 200,
  /** Live reports one place can hold. */
  venueActive: 20,
  ttlMs: 90 * DAY,
  maxTiles: 25, maxRows: 3000,
  bodyBytes: 2048,
};

const enc = new TextEncoder();
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (t: string) => hex(await crypto.subtle.digest('SHA-256', enc.encode(t)));
async function hmac(key: string, text: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(text)));
}
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
const tokenFor = async (env: Env, id: string) => (await hmac(env.IP_SALT, `hours-delete-token:${id}`)).slice(0, 40);

const VENUE_ID = /^[\w:./-]{3,100}$/;
const DEVICE_ID = /^[A-Za-z0-9-]{16,64}$/;
const TILE_ID = /^-?\d{1,5}_-?\d{1,6}$/;

type Reply = (body: unknown, status?: number, extra?: Record<string, string>) => Response;
interface Row { id: string; tile: string; venue_id: string; hours: string; device_hash: string; created_at: number; deleted_at: number | null }
const toReport = (r: Row): HoursReport => ({ id: r.id, venueId: r.venue_id, hours: r.hours, reportedAt: new Date(r.created_at).toISOString() });

export async function handleHoursReports(req: Request, env: Env, url: URL, path: string, now: number, reply: Reply): Promise<Response | null> {
  if (path === '/hours-reports' && req.method === 'POST') return add(req, env, now, reply);
  if (path === '/hours-reports' && req.method === 'GET') return list(env, url, now, reply);
  const del = /^\/hours-reports\/(.+)$/.exec(path);
  if (del && req.method === 'DELETE') {
    let id: string;
    try { id = decodeURIComponent(del[1]); } catch { return reply({ error: 'Bad report id' }, 400); }
    return remove(req, env, id, now, reply);
  }
  return null;
}

/** Is this place one we know? (A report for an id nobody has heard of is refused.) */
async function knownVenue(env: Env, venueId: string, tile: string): Promise<boolean> {
  const inPlaces = await env.DB.prepare(
    `SELECT 1 AS ok FROM places, json_each(places.json) WHERE places.tile = ?1 AND json_extract(json_each.value, '$.id') = ?2 LIMIT 1`,
  ).bind(tile, venueId).first<{ ok: number }>();
  if (inPlaces) return true;
  const read = await env.DB.prepare('SELECT 1 AS ok FROM site_reads WHERE venue_id = ?1 AND tile = ?2').bind(venueId, tile).first<{ ok: number }>();
  if (read) return true;
  // A square that was never put in `places` (San Diego and the other daily-data areas live in the static files only): trust a well-formed
  // place id; the per-phone / per-address / per-place limits still apply. A square we DO hold refuses ids it does not list.
  const held = await env.DB.prepare('SELECT 1 AS ok FROM places WHERE tile = ?1 LIMIT 1').bind(tile).first<{ ok: number }>();
  return !held && /^(?:osm:(?:node|way|relation)\/\d{1,15}|overture:[0-9a-f-]{36}|seed:[A-Za-z0-9_-]{1,60})$/.test(venueId);
}

async function add(req: Request, env: Env, now: number, reply: Reply): Promise<Response> {
  if (!(req.headers.get('Content-Type') ?? '').includes('application/json')) return reply({ error: 'Send JSON' }, 415);
  if (Number(req.headers.get('Content-Length') ?? 0) > HOURS_LIMITS.bodyBytes) return reply({ error: 'Too big' }, 413);
  const raw = await req.text();
  if (raw.length > HOURS_LIMITS.bodyBytes) return reply({ error: 'Too big' }, 413);
  let b: Record<string, unknown>;
  try { const v = JSON.parse(raw); b = v && typeof v === 'object' ? v as Record<string, unknown> : {}; } catch { return reply({ error: 'Send JSON' }, 400); }

  const id = typeof b.id === 'string' ? b.id.trim() : '';
  if (!HOURS_REPORT_ID.test(id)) return reply({ error: 'Bad report id' }, 400);
  const venueId = typeof b.venueId === 'string' ? b.venueId.trim() : '';
  if (!VENUE_ID.test(venueId)) return reply({ error: 'Unknown place' }, 400);
  const lat = Number(b.lat), lng = Number(b.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return reply({ error: 'Bad location' }, 400);
  const built = buildOpeningHours(b.week);
  if (!built.ok) return reply({ error: built.error }, 400);
  const deviceId = req.headers.get('X-Device-Id') ?? '';
  if (!DEVICE_ID.test(deviceId)) return reply({ error: 'Missing device id' }, 400);

  const tile = tileId(lat, lng);
  const deviceHash = await sha256(`${env.IP_SALT}|device|${deviceId}`);
  const ipHash = await sha256(`${env.IP_SALT}|ip|${req.headers.get('CF-Connecting-IP') ?? 'unknown'}`);
  const token = await tokenFor(env, id);

  // A retry of a report we already have (the phone never saw our answer): same answer, nothing added.
  const existing = async (): Promise<Response | null> => {
    const row = await env.DB.prepare('SELECT id, tile, venue_id, hours, device_hash, created_at, deleted_at FROM hours_reports WHERE id = ?1').bind(id).first<Row>();
    if (!row) return null;
    if (row.device_hash !== deviceHash || row.deleted_at) return reply({ error: 'That report id is taken' }, 409);
    return reply({ report: toReport(row), token, duplicate: true }, 200);
  };
  const again = await existing();
  if (again) return again;

  if (!(await knownVenue(env, venueId, tile))) return reply({ error: 'We do not know that place yet. Try again after the map has loaded around it.' }, 404);

  // One statement counts and inserts, so two phones posting at the same moment can't both slip under a limit.
  const hourAgo = now - 3_600_000, dayAgo = now - DAY;
  const res = await env.DB.prepare(
    `INSERT INTO hours_reports (id, tile, venue_id, hours, device_hash, ip_hash, created_at, expires_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8
     WHERE (SELECT COUNT(*) FROM hours_reports WHERE device_hash = ?5 AND created_at > ?9)  < ?11
       AND (SELECT COUNT(*) FROM hours_reports WHERE device_hash = ?5 AND created_at > ?10) < ?12
       AND (SELECT COUNT(*) FROM hours_reports WHERE ip_hash = ?6 AND created_at > ?9)  < ?13
       AND (SELECT COUNT(*) FROM hours_reports WHERE ip_hash = ?6 AND created_at > ?10) < ?14
       AND (SELECT COUNT(*) FROM hours_reports WHERE venue_id = ?3 AND expires_at > ?7 AND deleted_at IS NULL) < ?15
     ON CONFLICT(id) DO NOTHING`,
  ).bind(id, tile, venueId, built.hours, deviceHash, ipHash, now, now + HOURS_LIMITS.ttlMs, hourAgo, dayAgo,
    HOURS_LIMITS.deviceHour, HOURS_LIMITS.deviceDay, HOURS_LIMITS.ipHour, HOURS_LIMITS.ipDay, HOURS_LIMITS.venueActive).run();
  if (!res.meta.changes) {
    const raced = await existing();
    if (raced) return raced;
    return reply({ error: 'Too many reports right now. Please try again a little later.' }, 429, { 'Retry-After': '3600' });
  }
  const report: HoursReport = { id, venueId, hours: built.hours, reportedAt: new Date(now).toISOString() };
  return reply({ report, token, duplicate: false }, 201);
}

async function list(env: Env, url: URL, now: number, reply: Reply): Promise<Response> {
  const tiles = [...new Set((url.searchParams.get('tiles') ?? '').split(',').map((t) => t.trim()).filter(Boolean))].sort();
  if (!tiles.length) return reply({ reports: [] });
  if (tiles.length > HOURS_LIMITS.maxTiles) return reply({ error: `At most ${HOURS_LIMITS.maxTiles} map squares at a time` }, 400);
  if (!tiles.every((t) => TILE_ID.test(t))) return reply({ error: 'Bad map square' }, 400);
  const rows = await env.DB.prepare(
    `SELECT id, tile, venue_id, hours, device_hash, created_at, deleted_at FROM hours_reports
      WHERE tile IN (${tiles.map((_, i) => `?${i + 2}`).join(',')}) AND expires_at > ?1 AND deleted_at IS NULL
      ORDER BY created_at DESC LIMIT ${HOURS_LIMITS.maxRows}`,
  ).bind(now, ...tiles).all<Row>();
  return reply({ reports: (rows.results ?? []).map(toReport) }, 200, { 'Cache-Control': 'public, max-age=30, s-maxage=60' });
}

async function remove(req: Request, env: Env, id: string, now: number, reply: Reply): Promise<Response> {
  if (!HOURS_REPORT_ID.test(id)) return reply({ error: 'Bad report id' }, 400);
  const bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.get('Authorization') ?? '')?.[1] ?? '';
  const admin = req.headers.get('X-Admin-Key') ?? '';
  const isAdmin = !!env.ADMIN_KEY && !!admin && safeEqual(admin, env.ADMIN_KEY);
  const isOwner = !!bearer && safeEqual(bearer, await tokenFor(env, id));
  if (!isAdmin && !isOwner) return reply({ error: 'Not yours to remove' }, 403);
  const row = await env.DB.prepare('SELECT id FROM hours_reports WHERE id = ?1').bind(id).first<{ id: string }>();
  if (!row) return reply({ error: 'Not found' }, 404);
  await env.DB.prepare('UPDATE hours_reports SET deleted_at = ?2 WHERE id = ?1 AND deleted_at IS NULL').bind(id, now).run();
  return reply({ ok: true });
}

/** Nightly: rows long past their date, and removed ones, go for good. */
export async function purgeHoursReports(env: Env, now: number): Promise<void> {
  await env.DB.prepare('DELETE FROM hours_reports WHERE expires_at < ?1 OR (deleted_at IS NOT NULL AND deleted_at < ?1)').bind(now - 7 * DAY).run();
}
