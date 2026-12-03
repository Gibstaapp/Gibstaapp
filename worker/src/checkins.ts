/**
 * Shared check-ins: who was first at a place, who goes most, and how many places a person has been to.
 * People pick a nickname (no account, no email). A nickname and the places checked in at are PUBLIC; the phone's own id is only
 * ever stored as a salted hash. Beer places only (weed check-ins stay on the phone).
 *
 *   POST /people                   { nick }                          claim or change this phone's nickname -> { nick } | 409 taken
 *   POST /checkins                 { venueId, name, kind, day, lat, lng, vlat, vlng }   -> { first, visits, ... }
 *   GET  /checkins/place?venue=ID  -> { first, top, total }   who was first, the most frequent visitors, distinct people
 *   GET  /checkins/person?nick=X   -> { nick, places, visits, since, top }
 *
 * Append-only like the reports: a check-in is one row per (place, phone, day), so a retry can't count twice.
 */
import type { Env } from './index.ts';
import { OFFENSIVE_NICK_MESSAGE, isOffensiveNick } from '../../shared/nickname.ts';

export const CHECKIN_LIMITS = {
  /** Check-ins one phone can make per hour / per day, and one network address per day. */
  deviceHour: 6, deviceDay: 20, ipDay: 120,
  /** How far from the place the phone said it was (the phone checks too; this stops a careless fake). */
  miles: 0.3,
  /** People listed for one place. */
  top: 5,
  /** A person's most-visited places listed. */
  topPlaces: 3,
  nickMin: 2, nickMax: 20,
};
const DAY = 86_400_000;
const enc = new TextEncoder();
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (t: string) => hex(await crypto.subtle.digest('SHA-256', enc.encode(t)));

const VENUE_ID = /^[\w:./-]{3,100}$/;
const DEVICE_ID = /^[A-Za-z0-9-]{16,64}$/;
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const KINDS = ['bar', 'brewery', 'store', 'restaurant'];
const NICK = /^[\p{L}\p{N}][\p{L}\p{N} _.'-]*$/u;
const CONTROL = /[\u0000-\u001f\u007f]/;
const SPAMMY = /https?:|www\.|\.com\b|\.net\b|@/i;
const RESERVED = new Set(['admin', 'administrator', 'gibstaapp', 'moderator', 'support', 'anonymous', 'everyone']);

/** The nickname as it is shown (spaces tidied), or the reason it can't be used. */
export function checkNick(input: unknown): { ok: true; nick: string } | { ok: false; error: string } {
  const nick = typeof input === 'string' ? input.normalize('NFKC').replace(/\s+/g, ' ').trim() : '';
  if (nick.length < CHECKIN_LIMITS.nickMin || nick.length > CHECKIN_LIMITS.nickMax) return { ok: false, error: `A nickname is ${CHECKIN_LIMITS.nickMin} to ${CHECKIN_LIMITS.nickMax} characters` };
  if (!NICK.test(nick) || CONTROL.test(nick) || SPAMMY.test(nick)) return { ok: false, error: 'Use letters, numbers, spaces and . _ - \' only (no links)' };
  if (RESERVED.has(nick.toLowerCase())) return { ok: false, error: 'That nickname is reserved' };
  return { ok: true, nick };
}

const miles = (a: number, b: number, c: number, d: number) => {
  const r = (x: number) => (x * Math.PI) / 180;
  const h = Math.sin(r(c - a) / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(r(d - b) / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(h));
};
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

type Reply = (body: unknown, status?: number, extra?: Record<string, string>) => Response;

async function readJson(req: Request, reply: Reply): Promise<Record<string, unknown> | Response> {
  if (!(req.headers.get('Content-Type') ?? '').includes('application/json')) return reply({ error: 'Send JSON' }, 415);
  const raw = await req.text();
  if (raw.length > 2048) return reply({ error: 'Too big' }, 413);
  try { const v = JSON.parse(raw); return v && typeof v === 'object' ? (v as Record<string, unknown>) : reply({ error: 'Send JSON' }, 400); } catch { return reply({ error: 'Send JSON' }, 400); }
}

async function deviceHashOf(req: Request, env: Env): Promise<string | null> {
  const id = req.headers.get('X-Device-Id') ?? '';
  return DEVICE_ID.test(id) ? sha256(`${env.IP_SALT}|device|${id}`) : null;
}

export async function handleCheckins(req: Request, env: Env, url: URL, path: string, now: number, reply: Reply): Promise<Response | null> {
  if (path === '/people' && req.method === 'POST') return claimNick(req, env, reply, now);
  if (path === '/checkins' && req.method === 'POST') return addCheckin(req, env, reply, now);
  if (path === '/checkins/place' && req.method === 'GET') return placeStats(env, url, reply);
  if (path === '/checkins/person' && req.method === 'GET') return personStats(env, url, reply);
  return null;
}

// ---- POST /people ----
/**
 * The recovery code for a nickname: worked out from the name, WHEN IT WAS CLAIMED (people.created_at) and the secret, so nothing extra is stored.
 * Tying it to the claim means a former owner's code stops working once the name is freed (renamed away, purged) and someone else claims it. Shown to its owner on the Badges
 * page; if the phone's data is cleared (a new device id), the name plus this code moves the nickname and its check-ins to the new phone.
 */
export const recoveryCode = async (env: Env, nickLc: string, claimedAt: number) => (await hmac(env.IP_SALT, `recover:${nickLc}:${claimedAt}`)).slice(0, 16).replace(/(.{4})(?=.)/g, '$1-');
async function hmac(key: string, text: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(text)));
}
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function claimNick(req: Request, env: Env, reply: Reply, now: number): Promise<Response> {
  const body = await readJson(req, reply); if (body instanceof Response) return body;
  const device = await deviceHashOf(req, env); if (!device) return reply({ error: 'Missing device id' }, 400);
  const c = checkNick(body.nick); if (!c.ok) return reply({ error: c.error }, 400);
  const lc = c.nick.toLowerCase();
  const done = async (claimedAt: number, status = 200) => reply({ nick: c.nick, code: await recoveryCode(env, lc, claimedAt) }, status);
  const mine = await env.DB.prepare('SELECT nick, nick_lc, created_at FROM people WHERE device_hash = ?1').bind(device).first<{ nick: string; nick_lc: string; created_at: number }>();
  if (mine?.nick_lc === lc) { // same name (maybe different capital letters)
    if (mine.nick !== c.nick) await env.DB.prepare('UPDATE people SET nick = ?2 WHERE device_hash = ?1').bind(device, c.nick).run();
    return done(mine.created_at);
  }
  const taken = await env.DB.prepare('SELECT device_hash, created_at FROM people WHERE nick_lc = ?1').bind(lc).first<{ device_hash: string; created_at: number }>();
  // Recovery: this phone's data was cleared. The name's code proves it is theirs; the name and all its check-ins move here.
  if (taken && taken.device_hash !== device && typeof body.code === 'string') {
    if (!sameText(body.code.trim().toLowerCase(), (await recoveryCode(env, lc, taken.created_at)).toLowerCase())) return reply({ error: 'That recovery code does not match' }, 403);
    await env.DB.prepare('UPDATE OR IGNORE checkins SET device_hash = ?2 WHERE device_hash = ?1').bind(taken.device_hash, device).run();
    await env.DB.prepare('DELETE FROM checkins WHERE device_hash = ?1').bind(taken.device_hash).run();
    // A name picked since clearing is dropped; this phone's check-ins since then are already under its device and join the recovered name.
    if (mine) await env.DB.prepare('DELETE FROM people WHERE device_hash = ?1').bind(device).run();
    await env.DB.prepare('UPDATE people SET device_hash = ?2 WHERE nick_lc = ?1').bind(lc, device).run();
    return done(taken.created_at);
  }
  // A slur or swear word is refused for a new name or a change (a name that already exists is never re-judged: recovery and lookups skip this).
  if (isOffensiveNick(c.nick)) return reply({ error: OFFENSIVE_NICK_MESSAGE }, 400);
  // A phone may rename itself at most once a day (stops name-swapping to dodge a ban or confuse the lists).
  if (mine) {
    const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM people WHERE device_hash = ?1 AND renamed_at > ?2').bind(device, now - DAY).first<{ n: number }>();
    if (recent?.n) return reply({ error: 'You can change your nickname once a day' }, 429);
  }
  if (taken && taken.device_hash !== device) return reply({ error: 'That nickname is taken. If it is yours from another phone or cleared data, use its recovery code.' }, 409);
  const ipHash = await sha256(`${env.IP_SALT}|ip|${req.headers.get('CF-Connecting-IP') ?? 'unknown'}`);
  // New names per address per day are capped, so one person can't claim a thousand.
  if (!mine) {
    const made = await env.DB.prepare('SELECT COUNT(*) AS n FROM people WHERE ip_hash = ?1 AND created_at > ?2').bind(ipHash, now - DAY).first<{ n: number }>();
    if ((made?.n ?? 0) >= 20) return reply({ error: 'Too many new nicknames from this network today' }, 429);
  }
  if (mine) await env.DB.prepare('UPDATE people SET nick = ?2, nick_lc = ?3, renamed_at = ?4 WHERE device_hash = ?1').bind(device, c.nick, lc, now).run();
  else {
    const res = await env.DB.prepare('INSERT INTO people (nick_lc, nick, device_hash, ip_hash, created_at, renamed_at) VALUES (?1, ?2, ?3, ?4, ?5, 0) ON CONFLICT DO NOTHING').bind(lc, c.nick, device, ipHash, now).run();
    if (!res.meta.changes) return reply({ error: 'That nickname is taken' }, 409); // two phones picked it at the same moment
  }
  return done(mine ? mine.created_at : now, mine ? 200 : 201);
}

// ---- POST /checkins ----
async function addCheckin(req: Request, env: Env, reply: Reply, now: number): Promise<Response> {
  const body = await readJson(req, reply); if (body instanceof Response) return body;
  const device = await deviceHashOf(req, env); if (!device) return reply({ error: 'Missing device id' }, 400);
  const me = await env.DB.prepare('SELECT nick FROM people WHERE device_hash = ?1').bind(device).first<{ nick: string }>();
  if (!me) return reply({ error: 'Pick a nickname first', needNick: true }, 403);
  const venueId = text(body.venueId, 120), name = text(body.name, 80), kind = text(body.kind, 20), day = text(body.day, 10);
  if (!VENUE_ID.test(venueId)) return reply({ error: 'Unknown place' }, 400);
  if (!name || CONTROL.test(name) || !KINDS.includes(kind)) return reply({ error: 'Bad place' }, 400);
  if (!DAY_KEY.test(day)) return reply({ error: 'Bad day' }, 400);
  // The phone's own calendar day: today in any time zone, give or take.
  const t = Date.parse(`${day}T12:00:00Z`);
  if (!Number.isFinite(t) || Math.abs(t - now) > 1.5 * DAY) return reply({ error: 'That day is not today' }, 400);
  const [lat, lng, vlat, vlng] = [body.lat, body.lng, body.vlat, body.vlng].map(Number);
  if (![lat, lng, vlat, vlng].every(Number.isFinite) || Math.abs(lat) > 90 || Math.abs(vlat) > 90 || Math.abs(lng) > 180 || Math.abs(vlng) > 180) return reply({ error: 'Bad location' }, 400);
  if (miles(lat, lng, vlat, vlng) > CHECKIN_LIMITS.miles) return reply({ error: 'You are not at that place' }, 400);

  const ipHash = await sha256(`${env.IP_SALT}|ip|${req.headers.get('CF-Connecting-IP') ?? 'unknown'}`);
  const L = CHECKIN_LIMITS;
  // One statement counts and inserts together (as the reports do), so limits can't be beaten by two requests at once.
  const res = await env.DB.prepare(
    `INSERT INTO checkins (venue_id, device_hash, day, name, kind, ip_hash, created_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7
     WHERE (SELECT COUNT(*) FROM checkins WHERE device_hash = ?2 AND created_at > ?8) < ?10
       AND (SELECT COUNT(*) FROM checkins WHERE device_hash = ?2 AND created_at > ?9) < ?11
       AND (SELECT COUNT(*) FROM checkins WHERE ip_hash = ?6 AND created_at > ?9) < ?12
     ON CONFLICT(venue_id, device_hash, day) DO NOTHING`,
  ).bind(venueId, device, day, name, kind, ipHash, now, now - 3_600_000, now - DAY, L.deviceHour, L.deviceDay, L.ipDay).run();
  const added = !!res.meta.changes;
  if (!added) {
    const have = await env.DB.prepare('SELECT 1 AS x FROM checkins WHERE venue_id = ?1 AND device_hash = ?2 AND day = ?3').bind(venueId, device, day).first();
    if (!have) return reply({ error: 'Too many check-ins right now. Try again a little later.' }, 429, { 'Retry-After': '3600' });
  }
  const first = await env.DB.prepare('SELECT device_hash FROM checkins WHERE venue_id = ?1 ORDER BY created_at, rowid LIMIT 1').bind(venueId).first<{ device_hash: string }>();
  const visits = await env.DB.prepare('SELECT COUNT(*) AS n FROM checkins WHERE venue_id = ?1 AND device_hash = ?2').bind(venueId, device).first<{ n: number }>();
  return reply({ nick: me.nick, added, first: first?.device_hash === device, visits: visits?.n ?? 1 }, added ? 201 : 200);
}

// ---- GET /checkins/place?venue=ID ----
async function placeStats(env: Env, url: URL, reply: Reply): Promise<Response> {
  const venueId = (url.searchParams.get('venue') ?? '').trim();
  if (!VENUE_ID.test(venueId)) return reply({ error: 'Unknown place' }, 400);
  const first = await env.DB.prepare(
    `SELECT p.nick AS nick, c.day AS day FROM checkins c JOIN people p ON p.device_hash = c.device_hash WHERE c.venue_id = ?1 ORDER BY c.created_at, c.rowid LIMIT 1`,
  ).bind(venueId).first<{ nick: string; day: string }>();
  const top = await env.DB.prepare(
    `SELECT p.nick AS nick, COUNT(*) AS visits FROM checkins c JOIN people p ON p.device_hash = c.device_hash WHERE c.venue_id = ?1 GROUP BY c.device_hash ORDER BY visits DESC, MIN(c.created_at) LIMIT ?2`,
  ).bind(venueId, CHECKIN_LIMITS.top).all<{ nick: string; visits: number }>();
  const total = await env.DB.prepare('SELECT COUNT(DISTINCT device_hash) AS n FROM checkins WHERE venue_id = ?1').bind(venueId).first<{ n: number }>();
  return reply({ first: first ?? null, top: top.results ?? [], total: total?.n ?? 0 }, 200, { 'Cache-Control': 'public, max-age=30' });
}

// ---- GET /checkins/person?nick=X ----
async function personStats(env: Env, url: URL, reply: Reply): Promise<Response> {
  const c = checkNick(url.searchParams.get('nick')); if (!c.ok) return reply({ error: c.error }, 400);
  const me = await env.DB.prepare('SELECT nick, device_hash FROM people WHERE nick_lc = ?1').bind(c.nick.toLowerCase()).first<{ nick: string; device_hash: string }>();
  if (!me) return reply({ error: 'Nobody has that nickname' }, 404);
  const sum = await env.DB.prepare('SELECT COUNT(*) AS visits, COUNT(DISTINCT venue_id) AS places, MIN(day) AS since FROM checkins WHERE device_hash = ?1').bind(me.device_hash).first<{ visits: number; places: number; since: string | null }>();
  const top = await env.DB.prepare('SELECT name, venue_id AS id, COUNT(*) AS visits FROM checkins WHERE device_hash = ?1 GROUP BY venue_id ORDER BY visits DESC, MAX(created_at) DESC LIMIT ?2').bind(me.device_hash, CHECKIN_LIMITS.topPlaces).all<{ name: string; id: string; visits: number }>();
  return reply({ nick: me.nick, places: sum?.places ?? 0, visits: sum?.visits ?? 0, since: sum?.since ?? null, top: top.results ?? [] }, 200, { 'Cache-Control': 'public, max-age=30' });
}

/** Nightly: check-ins are kept (history is the point); only a nickname that never checked in anywhere, after 30 days, is released. */
export async function purgeCheckins(env: Env, now: number): Promise<void> {
  await env.DB.prepare(
    `DELETE FROM people WHERE created_at < ?1 AND NOT EXISTS (SELECT 1 FROM checkins c WHERE c.device_hash = people.device_hash)`,
  ).bind(now - 30 * DAY).run();
}
