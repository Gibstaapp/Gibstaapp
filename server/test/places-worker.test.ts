import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import type { BeerVenue } from '@gib/shared';
import { handle, purge, type Env } from '../../worker/src/index.ts';
import { applySchema, d1FromSqlite, memoryCache } from '../../worker/src/d1-node.ts';
import { PLACE_LIMITS, parseTiles } from '../../worker/src/places.ts';
import { tileBounds, tileId } from '../../shared/tiles.ts';
import { fetchOsmVenues, fetchOsmVenuesIn } from '../src/beer/osm.ts';

// The edge cache of OpenStreetMap places (worker/src/places.ts) against an in-memory SQLite standing in for D1.
const NOW = Date.UTC(2026, 10, 30, 20, 0);
const HOUR = 3_600_000, DAY = 24 * HOUR;
const SD = { lat: 32.7157, lng: -117.1611 };
const A = tileId(SD.lat, SD.lng);
/** The squares east of A: "327_-1171", "327_-1170", ... */
const east = (n: number) => { const [y, x] = A.split('_').map(Number); return `${y}_${x + n}`; };

const venue = (id: number, name = `Bar ${id}`, at = SD): BeerVenue => ({ id: `osm:node/${id}`, name, kind: 'bar', lat: at.lat, lng: at.lng, source: 'osm' });

function setup() {
  const sqlite = new DatabaseSync(':memory:');
  applySchema(sqlite);
  const env: Env = { DB: d1FromSqlite(sqlite), IP_SALT: 'test-salt', ADMIN_KEY: 'admin-secret-key' };
  const cache = memoryCache();
  const asked: string[] = [];
  const waits: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => { waits.push(p); } };
  let impl: (tile: string) => Promise<BeerVenue[]> = async () => [venue(1)];
  const fetchTile = async (tile: string) => { asked.push(tile); return impl(tile); };
  const call = (tiles: string, o: { ip?: string; now?: number; origin?: string; limits?: Partial<typeof PLACE_LIMITS>; sleep?: (ms: number) => Promise<void>; cache?: ReturnType<typeof memoryCache> | null; method?: string } = {}) =>
    handle(new Request(`https://w.test/places?tiles=${tiles}`, { method: o.method ?? 'GET', headers: { 'CF-Connecting-IP': o.ip ?? '1.2.3.4', ...(o.origin ? { Origin: o.origin } : {}) } }), env, {
      now: o.now ?? NOW, cache: o.cache === undefined ? cache : o.cache, ctx,
      places: { fetchTile, sleep: o.sleep ?? (async () => {}), limits: o.limits },
    });
  const settle = () => Promise.all(waits.splice(0));
  return { sqlite, env, cache, asked, call, settle, setFetch: (f: (tile: string) => Promise<BeerVenue[]>) => { impl = f; } };
}
const json = async (r: Response) => (await r.json()) as any;
const rows = (s: ReturnType<typeof setup>, table: string) => s.sqlite.prepare(`SELECT * FROM ${table}`).all() as any[];

afterEach(() => vi.unstubAllGlobals());

describe('places edge cache: filling and reusing', () => {
  it('a cold square is fetched once, stored in D1 and the edge cache, and answered', async () => {
    const s = setup();
    const res = await s.call(A);
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.pending).toEqual([]);
    expect(Object.keys(body.tiles)).toEqual([A]);
    expect(body.tiles[A].fetchedAt).toBe(NOW);
    expect(body.tiles[A].venues.map((v: BeerVenue) => v.name)).toEqual(['Bar 1']);
    await s.settle();
    expect(s.asked).toEqual([A]);
    expect(rows(s, 'places')).toMatchObject([{ tile: A, fetched_at: NOW, venue_count: 1 }]);
    expect(s.cache.size()).toBe(1);
    expect(rows(s, 'place_leases')).toEqual([]); // the lease was given back
  });

  it('the second request makes zero OpenStreetMap calls (edge cache), and neither does one after the edge cache forgot (D1)', async () => {
    const s = setup();
    await s.call(A); await s.settle();
    const again = await json(await s.call(A));
    expect(again.tiles[A].venues).toHaveLength(1);
    expect(s.asked).toHaveLength(1);
    // A different data centre / an emptied cache: D1 answers, and the edge cache is filled again.
    const fresh = memoryCache();
    const viaD1 = await json(await s.call(A, { cache: fresh }));
    await s.settle();
    expect(viaD1.tiles[A].venues).toHaveLength(1);
    expect(s.asked).toHaveLength(1);
    expect(fresh.size()).toBe(1);
    // And with no cache at all (not running on Cloudflare).
    expect((await json(await s.call(A, { cache: null }))).tiles[A].venues).toHaveLength(1);
    expect(s.asked).toHaveLength(1);
  });

  it('an empty square is stored too, so an empty sea is not asked about again', async () => {
    const s = setup();
    s.setFetch(async () => []);
    const body = await json(await s.call(A));
    expect(body.tiles[A].venues).toEqual([]);
    expect(rows(s, 'places')[0]).toMatchObject({ json: '[]', venue_count: 0 });
    await s.call(A); await s.call(A, { cache: null });
    expect(s.asked).toHaveLength(1);
  });

  it('several squares come back together, each with its own places', async () => {
    const s = setup();
    s.setFetch(async (t) => [venue(Number(t.replace(/\D/g, '')) % 1000, `Bar in ${t}`)]);
    const body = await json(await s.call(`${east(1)},${A}`));
    expect(Object.keys(body.tiles).sort()).toEqual([A, east(1)].sort());
    expect(body.tiles[A].venues[0].name).toBe(`Bar in ${A}`);
    expect(body.tiles[east(1)].venues[0].name).toBe(`Bar in ${east(1)}`);
  });
});

describe('places edge cache: which places belong to a square', () => {
  const overpass = (elements: unknown[]) => { const bodies: string[] = []; vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: { body?: unknown }) => { bodies.push(decodeURIComponent(String(init?.body).replace(/\+/g, ' '))); return new Response(JSON.stringify({ elements })); })); return bodies; };
  const b = tileBounds(A);
  const mid = { lat: (b.south + b.north) / 2, lng: (b.west + b.east) / 2 };
  const el = (id: number, name: string, lat: number, lng: number) => ({ type: 'node', id, lat, lon: lng, tags: { name, amenity: 'bar' } });

  it('only places whose own position is inside the square are kept, and no restaurants are asked for', async () => {
    const bodies = overpass([el(1, 'Inside', mid.lat, mid.lng), el(2, 'Next door north', b.north + 0.004, mid.lng), el(3, 'Next door west', mid.lat, b.west - 0.004)]);
    const sqlite = new DatabaseSync(':memory:'); applySchema(sqlite);
    const env: Env = { DB: d1FromSqlite(sqlite), IP_SALT: 's' };
    const res = await handle(new Request(`https://w.test/places?tiles=${A}`), env, { now: NOW, cache: null }); // the real OpenStreetMap path, fetch faked
    const body = await json(res);
    expect(body.tiles[A].venues.map((v: BeerVenue) => v.name)).toEqual(['Inside']);
    expect(bodies).toHaveLength(1); // the first server answered, the others never started
    expect(bodies[0]).not.toContain('restaurant');
    expect(bodies[0]).toContain([b.south, b.west, b.north, b.east].map((x) => x.toFixed(4)).join(','));
  });

  it('the box variant leaves fetchOsmVenues alone: same query for the same area', async () => {
    const bodies = overpass([]);
    await fetchOsmVenues({ lat: 32.8, lng: -117.2, miles: 5 }, () => {}, { rounds: 1 });
    await fetchOsmVenuesIn({ south: 32.7, west: -117.2, north: 32.8, east: -117.1 }, () => {}, { rounds: 1 });
    await fetchOsmVenuesIn({ south: 32.7, west: -117.2, north: 32.8, east: -117.1 }, () => {}, { rounds: 1, restaurants: false });
    expect(bodies[0]).toContain('restaurant|fast_food'); // as before: the daily crawl wants them
    expect(bodies[1]).toContain('32.7000,-117.2000,32.8000,-117.1000');
    expect(bodies[1]).toContain('restaurant|fast_food');
    expect(bodies[2]).not.toContain('restaurant');
  });
});

describe('places edge cache: many phones, one query', () => {
  it('two requests for the same cold square at the same moment make exactly one OpenStreetMap call', async () => {
    const s = setup();
    s.setFetch(async () => { await new Promise((r) => setTimeout(r, 40)); return [venue(1)]; });
    const [one, two] = await Promise.all([s.call(A, { ip: '1.1.1.1', sleep: () => new Promise((r) => setTimeout(r, 5)) }), s.call(A, { ip: '2.2.2.2', sleep: () => new Promise((r) => setTimeout(r, 5)) })]);
    expect((await json(one)).tiles[A].venues).toHaveLength(1);
    expect((await json(two)).tiles[A].venues).toHaveLength(1);
    expect(s.asked).toHaveLength(1);
  });

  it('twenty phones at once still make one call', async () => {
    const s = setup();
    s.setFetch(async () => { await new Promise((r) => setTimeout(r, 60)); return [venue(1)]; });
    const all = await Promise.all(Array.from({ length: 20 }, (_, i) => s.call(A, { ip: `10.0.0.${i}`, sleep: () => new Promise((r) => setTimeout(r, 5)) })));
    for (const r of all) expect((await json(r)).tiles[A].venues).toHaveLength(1);
    expect(s.asked).toHaveLength(1);
  });

  it('a lease that is held gives "pending" once the waiting time is used up, and is left alone', async () => {
    const s = setup();
    s.sqlite.prepare('INSERT INTO place_leases (tile, until) VALUES (?, ?)').run(A, NOW + 60_000);
    let slept = 0;
    const body = await json(await s.call(A, { limits: { pollMaxMs: 3000, pollEveryMs: 1000 }, sleep: async (ms) => { slept += ms; } }));
    expect(body).toEqual({ tiles: {}, pending: [A] });
    expect(slept).toBe(3000);
    expect(s.asked).toEqual([]);
    expect(rows(s, 'place_leases')).toEqual([{ tile: A, until: NOW + 60_000 }]);
  });

  it('a lease that ran out (a crashed fetch) is taken over', async () => {
    const s = setup();
    s.sqlite.prepare('INSERT INTO place_leases (tile, until) VALUES (?, ?)').run(A, NOW - 1);
    const body = await json(await s.call(A));
    expect(body.tiles[A].venues).toHaveLength(1);
    expect(s.asked).toEqual([A]);
  });

  it('a waiting request takes the square over when the holder failed and gave the lease back', async () => {
    const s = setup();
    s.sqlite.prepare('INSERT INTO place_leases (tile, until) VALUES (?, ?)').run(A, NOW + 60_000);
    let polls = 0;
    // After the first wait the holder "fails": its lease disappears without data.
    const sleep = async () => { if (++polls === 1) s.sqlite.prepare('DELETE FROM place_leases').run(); };
    const body = await json(await s.call(A, { sleep }));
    expect(body.tiles[A].venues).toHaveLength(1);
    expect(s.asked).toEqual([A]);
  });
});

describe('places edge cache: stale and old squares', () => {
  const seed = (s: ReturnType<typeof setup>, tile: string, fetchedAt: number, names = ['Old bar']) =>
    s.sqlite.prepare('INSERT INTO places (tile, json, fetched_at, venue_count) VALUES (?, ?, ?, ?)').run(tile, JSON.stringify(names.map((n, i) => venue(100 + i, n))), fetchedAt, names.length);

  it('a square between 14 and 60 days old is answered at once, then refreshed once in the background', async () => {
    const s = setup();
    seed(s, A, NOW - 20 * DAY);
    let release!: () => void;
    s.setFetch(() => new Promise<BeerVenue[]>((r) => { release = () => r([venue(7, 'New bar')]); }));
    const body = await json(await s.call(A)); // returns while the refresh is still waiting for OpenStreetMap
    expect(body.tiles[A].venues.map((v: BeerVenue) => v.name)).toEqual(['Old bar']);
    expect(body.tiles[A].fetchedAt).toBe(NOW - 20 * DAY);
    expect(body.pending).toEqual([]);
    await vi.waitFor(() => expect(s.asked).toEqual([A]));
    release();
    await s.settle();
    expect(rows(s, 'places')[0]).toMatchObject({ fetched_at: NOW });
    expect(JSON.parse(rows(s, 'places')[0].json)[0].name).toBe('New bar');
    // The next phone gets the new data.
    expect((await json(await s.call(A))).tiles[A].venues[0].name).toBe('New bar');
  });

  it('two phones asking for the same stale square start only one refresh', async () => {
    const s = setup();
    seed(s, A, NOW - 30 * DAY);
    s.setFetch(async () => { await new Promise((r) => setTimeout(r, 30)); return [venue(7)]; });
    await Promise.all([s.call(A, { ip: '1.1.1.1', cache: null }), s.call(A, { ip: '2.2.2.2', cache: null })]);
    await s.settle();
    expect(s.asked).toHaveLength(1);
  });

  it('a fresh square (under 14 days) is not refreshed', async () => {
    const s = setup();
    seed(s, A, NOW - 13 * DAY);
    await s.call(A); await s.settle();
    expect(s.asked).toEqual([]);
  });

  it('a refresh keeps the Overture places the PC stored in the square, and drops one OpenStreetMap lists now', async () => {
    const s = setup();
    const ov = (id: number, name: string): BeerVenue => ({ id: `overture:${id}`, name, kind: 'bar', lat: SD.lat, lng: SD.lng, source: 'overture' });
    s.sqlite.prepare('INSERT INTO places (tile, json, fetched_at, venue_count) VALUES (?, ?, ?, ?)').run(A, JSON.stringify([venue(100, 'Old bar'), ov(1, 'Ski Tavern'), ov(2, 'Now Listed')]), NOW - 20 * DAY, 3);
    s.setFetch(async () => [venue(100, 'Old bar'), venue(7, 'Now Listed')]);
    await s.call(A); await s.settle();
    const stored = JSON.parse(rows(s, 'places')[0].json) as BeerVenue[];
    expect(stored.map((v) => v.name).sort()).toEqual(['Now Listed', 'Old bar', 'Ski Tavern']);
    expect(stored.find((v) => v.name === 'Now Listed')!.source).toBe('osm');
    expect(stored.find((v) => v.name === 'Ski Tavern')!.source).toBe('overture');
  });

  it('a failed refresh keeps the old data', async () => {
    const s = setup();
    seed(s, A, NOW - 20 * DAY);
    s.setFetch(async () => { throw new Error('map server busy (504)'); });
    const body = await json(await s.call(A)); await s.settle();
    expect(body.tiles[A].venues[0].name).toBe('Old bar');
    expect(rows(s, 'places')[0]).toMatchObject({ fetched_at: NOW - 20 * DAY });
    expect(rows(s, 'place_leases')).toEqual([]);
  });

  it('a square older than 60 days counts as missing and is fetched before answering', async () => {
    const s = setup();
    seed(s, A, NOW - 70 * DAY);
    s.setFetch(async () => [venue(9, 'Fresh bar')]);
    const body = await json(await s.call(A));
    expect(body.tiles[A].venues.map((v: BeerVenue) => v.name)).toEqual(['Fresh bar']);
    expect(body.tiles[A].fetchedAt).toBe(NOW);
  });
});

describe('places edge cache: failures and limits', () => {
  it('a failed OpenStreetMap query is reported as pending and never cached; the next request tries again', async () => {
    const s = setup();
    s.setFetch(async () => { throw new Error('map server busy (504)'); });
    const body = await json(await s.call(A));
    await s.settle();
    expect(body).toEqual({ tiles: {}, pending: [A] });
    expect(rows(s, 'places')).toEqual([]);
    expect(rows(s, 'place_leases')).toEqual([]);
    expect(s.cache.size()).toBe(0);
    s.setFetch(async () => [venue(1)]);
    expect((await json(await s.call(A))).tiles[A].venues).toHaveLength(1);
    expect(s.asked).toHaveLength(2);
  });

  it('a failed fetch gives its allowance back, so failures cannot use up the hour', async () => {
    const s = setup();
    s.setFetch(async () => { throw new Error('map server busy (504)'); });
    const lim = { coldPerIpHour: 2 };
    for (let i = 0; i < 6; i++) await s.call(A, { limits: lim }); // six failures against an allowance of two
    expect(rows(s, 'place_counters').every((r) => r.n === 0)).toBe(true);
    s.setFetch(async () => [venue(1)]);
    expect((await json(await s.call(A, { limits: lim }))).tiles[A].venues).toHaveLength(1); // and it still works afterwards
  });

  it('a request fetches at most 3 cold squares, and says which are still pending', async () => {
    const s = setup();
    const five = [0, 1, 2, 3, 4].map(east).join(',');
    const body = await json(await s.call(five));
    // The first three asked for (phones list the nearest first) are fetched; the rest wait, in the order asked.
    expect(Object.keys(body.tiles).sort()).toEqual([0, 1, 2].map(east).sort());
    expect(body.pending).toEqual([3, 4].map(east));
    expect(s.asked).toHaveLength(3);
    // Asking again fetches the next ones; the first three are cached.
    const more = await json(await s.call(five));
    expect(Object.keys(more.tiles)).toHaveLength(5);
    expect(s.asked).toHaveLength(5);
  });

  it('cold fetches per network address are capped per hour; cached squares are still served', async () => {
    const s = setup();
    const lim = { coldPerIpHour: 2 };
    await s.call(east(0), { limits: lim }); await s.call(east(1), { limits: lim });
    const capped = await json(await s.call(east(2), { limits: lim }));
    expect(capped).toEqual({ tiles: {}, pending: [east(2)] });
    expect(rows(s, 'place_leases')).toEqual([]);
    // Another address is not held back by it, and the first one now sees all of it, cached.
    expect((await json(await s.call(east(2), { limits: lim, ip: '9.9.9.9' }))).tiles[east(2)].venues).toHaveLength(1);
    const all = await json(await s.call([0, 1, 2].map(east).join(','), { limits: lim }));
    expect(Object.keys(all.tiles)).toHaveLength(3);
    expect(all.pending).toEqual([]);
    // An hour later the allowance is back.
    expect((await json(await s.call(east(3), { limits: lim, now: NOW + HOUR }))).tiles[east(3)]).toBeTruthy();
    const counts = rows(s, 'place_counters').filter((r) => r.key.startsWith('ip:'));
    expect(Math.max(...counts.map((r) => r.n))).toBeLessThanOrEqual(2);
  });

  it('a global cap per UTC day, which starts over the next day', async () => {
    const s = setup();
    const lim = { coldPerDay: 2 };
    await s.call(east(0), { limits: lim, ip: '1.1.1.1' }); await s.call(east(1), { limits: lim, ip: '2.2.2.2' });
    expect(await json(await s.call(east(2), { limits: lim, ip: '3.3.3.3' }))).toEqual({ tiles: {}, pending: [east(2)] });
    expect((await json(await s.call(east(0), { limits: lim, ip: '3.3.3.3' }))).tiles[east(0)]).toBeTruthy(); // cached: still served
    const tomorrow = Date.UTC(2026, 11, 1, 1, 0);
    expect((await json(await s.call(east(2), { limits: lim, ip: '3.3.3.3', now: tomorrow }))).tiles[east(2)]).toBeTruthy();
    expect(rows(s, 'place_counters').filter((r) => r.key.startsWith('day:')).map((r) => r.key).sort()).toEqual(['day:2026-11-30', 'day:2026-12-01']);
  });

  it('the address is only stored as a salted hash', async () => {
    const s = setup();
    await s.call(A, { ip: '203.0.113.9' });
    expect(JSON.stringify(rows(s, 'place_counters'))).not.toContain('203.0.113.9');
  });
});

describe('places edge cache: what a phone may ask', () => {
  it('no squares: an empty answer', async () => {
    const s = setup();
    expect(await json(await s.call(''))).toEqual({ tiles: {}, pending: [] });
  });
  it('rejects bad squares, too many squares, and squares off the map', async () => {
    const s = setup();
    for (const bad of ['abc', '1_2_3', `${A},drop table`, '328_-1173;--', '999999_1']) expect((await s.call(bad)).status).toBe(400);
    expect((await s.call(Array.from({ length: 13 }, (_, i) => east(i)).join(','))).status).toBe(400);
    expect((await s.call(Array.from({ length: 12 }, (_, i) => east(i)).join(','))).status).toBe(200);
    expect((await s.call('900_0')).status).toBe(400); // 90 degrees north
    expect((await s.call('-900_0')).status).toBe(400);
    expect((await s.call('0_1900')).status).toBe(400); // past 180 east
    expect(parseTiles('849_0').ok).toBe(true); // 84.9: inside +-85
    expect(s.asked.length).toBeLessThanOrEqual(3 + 0); // only the one valid 12-square request fetched (3 cold at most)
  });
  it('the same square twice is one square', async () => {
    const s = setup();
    const body = await json(await s.call(`${A},${A}, ${A}`));
    expect(Object.keys(body.tiles)).toEqual([A]);
    expect(s.asked).toHaveLength(1);
  });
  it('says plainly (503, readable by the website) when the tables were never created', async () => {
    const sqlite = new DatabaseSync(':memory:'); // no schema applied
    const env: Env = { DB: d1FromSqlite(sqlite), IP_SALT: 's' };
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await handle(new Request(`https://w.test/places?tiles=${A}`, { headers: { Origin: 'https://gibstaapp.github.io' } }), env, { now: NOW, cache: null });
    quiet.mockRestore();
    expect(res.status).toBe(503);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://gibstaapp.github.io');
    expect((await json(res)).error).toContain('schema.sql');
  });
  it('only GET is allowed', async () => {
    const s = setup();
    expect((await s.call(A, { method: 'POST' })).status).toBe(404);
  });
});

describe('places edge cache: headers and CORS', () => {
  it('lets the website and localhost read it, and nobody else', async () => {
    const s = setup();
    const ok = await s.call(A, { origin: 'https://gibstaapp.github.io' });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('Access-Control-Allow-Origin')).toBe('https://gibstaapp.github.io');
    expect((await s.call(A, { origin: 'http://localhost:5173' })).headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');
    const bad = await s.call(A, { origin: 'https://evil.example' });
    expect(bad.status).toBe(403);
    expect(bad.headers.get('Access-Control-Allow-Origin')).toBeNull();
    const pre = await handle(new Request('https://w.test/places?tiles=1_1', { method: 'OPTIONS', headers: { Origin: 'https://gibstaapp.github.io', 'Access-Control-Request-Method': 'GET' } }), s.env, { now: NOW, cache: null });
    expect(pre.status).toBe(204);
  });
  it('a finished answer may be kept for 5 minutes; one with pending squares only for a moment', async () => {
    const s = setup();
    expect((await s.call(A)).headers.get('Cache-Control')).toBe('public, max-age=300');
    s.setFetch(async () => { throw new Error('busy'); });
    expect((await s.call(east(5))).headers.get('Cache-Control')).toBe('public, max-age=5');
  });
});

describe('places edge cache: clean-up', () => {
  it('the nightly purge drops squares older than 90 days, ended leases and old counters', async () => {
    const s = setup();
    const put = (tile: string, at: number) => s.sqlite.prepare('INSERT INTO places (tile, json, fetched_at, venue_count) VALUES (?, ?, ?, 0)').run(tile, '[]', at);
    put('1_1', NOW - 100 * DAY); put('1_2', NOW - 89 * DAY); put('1_3', NOW - 5 * DAY);
    s.sqlite.prepare('INSERT INTO place_leases (tile, until) VALUES (?, ?), (?, ?)').run('1_1', NOW - 1, '1_2', NOW + 30_000);
    s.sqlite.prepare('INSERT INTO place_counters (key, n, at) VALUES (?, 1, ?), (?, 1, ?)').run('day:old', NOW - 4 * DAY, 'day:new', NOW - HOUR);
    await purge(s.env, NOW);
    expect(rows(s, 'places').map((r) => r.tile).sort()).toEqual(['1_2', '1_3']);
    expect(rows(s, 'place_leases').map((r) => r.tile)).toEqual(['1_2']);
    expect(rows(s, 'place_counters').map((r) => r.key)).toEqual(['day:new']);
  });
});
