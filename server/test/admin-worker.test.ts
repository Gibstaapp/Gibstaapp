import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import type { BeerPrice, BeerVenue, HappyHour } from '@gib/shared';
import { handle, purge, type Env } from '../../worker/src/index.ts';
import { applySchema, d1FromSqlite } from '../../worker/src/d1-node.ts';
import { ADMIN_LIMITS, HOURS_PASS_VERSION, cleanHappyHour, cleanPrice } from '../../worker/src/admin.ts';
import { tileId } from '../../shared/tiles.ts';
import { READER_VERSION } from '../src/beer/site-fetch.ts';

// The admin side of the background browser layer (worker/src/admin.ts) against an in-memory SQLite standing in for D1.
const NOW = Date.UTC(2026, 10, 30, 20, 0);
const DAY = 86_400_000;
const KEY = 'admin-secret-key';

const venue = (n: number, over: Partial<BeerVenue> = {}): BeerVenue => ({ id: `osm:node/${n}`, name: `Bar ${n}`, kind: 'bar', lat: 47.66 + 0.0001 * (n % 50), lng: -122.3133, website: `https://bar${n}.example.com/`, source: 'osm', ...over });
const tileOf = (v: BeerVenue) => tileId(v.lat, v.lng);
const price = (v: BeerVenue, n = 1, over: Record<string, unknown> = {}): BeerPrice => ({ id: `web:${v.id}:reg:Draft ${n}:${4 + n}`, venueId: v.id, item: `Draft ${n}`, price: 4 + n, kind: 'regular', source: 'website', sourceUrl: v.website, snippet: 'Draft $5', reportedAt: new Date(NOW).toISOString(), ...over } as BeerPrice);
const hh = (v: BeerVenue, over: Record<string, unknown> = {}): HappyHour => ({ venueId: v.id, days: [1, 2, 3, 4, 5], start: '15:00', end: '18:00', text: 'Happy hour 3-6', source: 'website', ...over } as HappyHour);

function setup(adminKey: string | null = KEY) {
  const sqlite = new DatabaseSync(':memory:');
  applySchema(sqlite);
  const env: Env = { DB: d1FromSqlite(sqlite), IP_SALT: 'test-salt', ...(adminKey ? { ADMIN_KEY: adminKey } : {}) };
  const placed = new Map<string, BeerVenue[]>();
  /** A place the Worker knows (in its stored squares). */
  const place = (v: BeerVenue) => {
    const t = tileOf(v);
    placed.set(t, [...(placed.get(t) ?? []), v]);
    sqlite.prepare('INSERT OR REPLACE INTO places (tile, json, fetched_at, venue_count) VALUES (?, ?, ?, ?)').run(t, JSON.stringify(placed.get(t)), NOW, placed.get(t)!.length);
  };
  /** A stored website read of a place. */
  const read = (v: BeerVenue, o: { needsBrowser?: boolean; status?: string; fetchedAt?: number; prices?: BeerPrice[]; hh?: HappyHour[] } = {}) =>
    sqlite.prepare('INSERT OR REPLACE INTO site_reads (venue_id, tile, json, status, needs_browser, fetched_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(v.id, tileOf(v), JSON.stringify({ v: READER_VERSION, prices: o.prices ?? [], happyHours: o.hh ?? [] }), o.status ?? 'ok', o.needsBrowser === false ? 0 : 1, o.fetchedAt ?? NOW - DAY);
  const demand = (tile: string, at: number) => sqlite.prepare('INSERT OR REPLACE INTO site_demand (tile, requested_at, requests) VALUES (?, ?, 1)').run(tile, at);
  const browserRead = (v: BeerVenue, at: number) => sqlite.prepare('INSERT OR REPLACE INTO site_browser (venue_id, read_at) VALUES (?, ?)').run(v.id, at);
  const call = (path: string, o: { method?: string; key?: string | null; body?: unknown; raw?: string; origin?: string; headers?: Record<string, string> } = {}) =>
    handle(new Request(`https://w.test${path}`, {
      method: o.method ?? (o.body !== undefined || o.raw !== undefined ? 'POST' : 'GET'),
      headers: { ...(o.key === null ? {} : { 'X-Admin-Key': o.key ?? adminKey ?? KEY }), ...(o.origin ? { Origin: o.origin } : {}), ...(o.body !== undefined || o.raw !== undefined ? { 'Content-Type': 'application/json' } : {}), ...o.headers },
      ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : o.raw !== undefined ? { body: o.raw } : {}),
    }), env, { now: NOW, cache: null, prices: { fetch: async () => { throw new Error('the website must not be fetched'); } } });
  const table = (name: string) => sqlite.prepare(`SELECT * FROM ${name}`).all() as any[];
  return { sqlite, env, place, read, demand, browserRead, call, table };
}
const j = async (r: Response) => (await r.json()) as any;
const ingestBody = (results: Record<string, unknown>) => ({ results });

describe('admin: who may call', () => {
  it('does not exist without an ADMIN_KEY (404, even with a key sent)', async () => {
    const s = setup(null);
    expect((await s.call('/admin/needs-browser', { key: 'anything' })).status).toBe(404);
    expect((await s.call('/admin/ingest', { key: 'anything', body: ingestBody({}) })).status).toBe(404);
  });

  it('a missing or wrong key gets 403, the right key gets in', async () => {
    const s = setup();
    expect((await s.call('/admin/needs-browser', { key: null })).status).toBe(403);
    expect((await s.call('/admin/needs-browser', { key: 'wrong' })).status).toBe(403);
    expect((await s.call('/admin/needs-browser', { key: KEY + 'x' })).status).toBe(403);
    expect((await s.call('/admin/needs-browser', { key: KEY.slice(0, -1) })).status).toBe(403);
    expect((await s.call('/admin/ingest', { key: 'wrong', body: ingestBody({}) })).status).toBe(403);
    expect((await s.call('/admin/needs-browser', { key: KEY })).status).toBe(200);
  });

  it('a wrong key changes nothing', async () => {
    const s = setup();
    const v = venue(1); s.place(v); s.read(v);
    await s.call('/admin/ingest', { key: 'wrong', body: ingestBody({ [v.id]: { prices: [price(v)], happyHours: [] } }) });
    expect(JSON.parse(s.table('site_reads')[0].json).prices).toEqual([]);
    expect(s.table('site_browser')).toEqual([]);
  });

  it('other paths and methods under /admin are 404, and a website that is not ours is turned away before the key is looked at', async () => {
    const s = setup();
    expect((await s.call('/admin/nothing')).status).toBe(404);
    expect((await s.call('/admin/needs-browser', { method: 'POST', body: {} })).status).toBe(404);
    expect((await s.call('/admin/ingest', { method: 'GET' })).status).toBe(404);
    expect((await s.call('/admin/needs-browser', { origin: 'https://evil.example' })).status).toBe(403);
  });

  it('opens no CORS to browsers', async () => {
    const s = setup();
    const res = await s.call('/admin/needs-browser', { origin: 'https://gibstaapp.github.io' });
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });
});

describe('admin: the narrower crawler key (for the PC that runs the crawler)', () => {
  const only = (env: Partial<Env>) => {
    const sqlite = new DatabaseSync(':memory:');
    applySchema(sqlite);
    const full: Env = { DB: d1FromSqlite(sqlite), IP_SALT: 'test-salt', ...env };
    const get = (path: string, key: string | null, method = 'GET') => handle(new Request(`https://w.test${path}`, { method, headers: key ? { 'X-Admin-Key': key } : {} }), full, { now: NOW, cache: null });
    return { get, sqlite };
  };
  it('opens /admin/* next to the admin key, and a wrong key still gets 403', async () => {
    const { get } = only({ ADMIN_KEY: 'the-admin-key', CRAWLER_KEY: 'the-crawler-key' });
    expect((await get('/admin/unread', 'the-crawler-key')).status).toBe(200);
    expect((await get('/admin/unread', 'the-admin-key')).status).toBe(200);
    expect((await get('/admin/unread', 'neither')).status).toBe(403);
    expect((await get('/admin/unread', null)).status).toBe(403);
  });
  it('works on its own too (the endpoints exist when only the crawler key is set)', async () => {
    const { get } = only({ CRAWLER_KEY: 'the-crawler-key' });
    expect((await get('/admin/unread', 'the-crawler-key')).status).toBe(200);
  });
  it('can NOT delete a shared report: that stays with the admin key and the report owner', async () => {
    const { get, sqlite } = only({ ADMIN_KEY: 'the-admin-key', CRAWLER_KEY: 'the-crawler-key' });
    const id = 'user:00000000-0000-4000-8000-000000000001';
    sqlite.prepare("INSERT INTO reports (id, tile, venue_id, json, device_hash, ip_hash, created_at, expires_at) VALUES (?, '1_1', 'osm:node/1', '{}', 'h', 'i', ?, ?)").run(id, NOW, NOW + DAY);
    expect((await get(`/reports/${encodeURIComponent(id)}`, 'the-crawler-key', 'DELETE')).status).toBe(403);
    expect((sqlite.prepare('SELECT deleted_at FROM reports WHERE id = ?').get(id) as any).deleted_at).toBeNull();
    expect((await get(`/reports/${encodeURIComponent(id)}`, 'the-admin-key', 'DELETE')).status).toBeLessThan(300);
  });
  it('with neither key set the endpoints do not exist', async () => {
    const { get } = only({});
    expect((await get('/admin/unread', 'anything')).status).toBe(404);
  });
});

describe('admin: GET /admin/needs-browser', () => {
  it('lists the places stored as needing a browser, with the website from the stored place', async () => {
    const s = setup();
    const a = venue(1), b = venue(2), c = venue(3);
    for (const v of [a, b, c]) s.place(v);
    s.read(a); s.read(b, { needsBrowser: false }); s.read(c);
    const body = await j(await s.call('/admin/needs-browser'));
    expect(body.venues.map((v: BeerVenue) => v.id).sort()).toEqual([a.id, c.id]);
    expect(body.venues.find((v: BeerVenue) => v.id === a.id)).toEqual(a); // the whole stored place, website included
  });

  it('leaves out places the browser already read, until the Worker reads them again', async () => {
    const s = setup();
    const done = venue(1), again = venue(2), fresh = venue(3);
    for (const v of [done, again, fresh]) s.place(v);
    s.read(done, { fetchedAt: NOW - 2 * DAY }); s.browserRead(done, NOW - DAY);   // browser read it after the last plain read: done
    s.read(again, { fetchedAt: NOW - DAY }); s.browserRead(again, NOW - 5 * DAY); // plain re-read since: needs the browser again
    s.read(fresh);
    const ids = (await j(await s.call('/admin/needs-browser'))).venues.map((v: BeerVenue) => v.id).sort();
    expect(ids).toEqual([again.id, fresh.id]);
  });

  it('most recently asked-about squares first, places nobody asked about last', async () => {
    const s = setup();
    // three squares a tenth of a degree of latitude apart
    const old = venue(1, { lat: 47.55 }), recent = venue(2, { lat: 47.65 }), cold = venue(3, { lat: 47.75 }), recent2 = venue(4, { lat: 47.65 });
    for (const v of [old, recent, cold, recent2]) { s.place(v); s.read(v); }
    s.demand(tileOf(old), NOW - 3 * DAY); s.demand(tileOf(recent), NOW - 1000);
    const ids = (await j(await s.call('/admin/needs-browser'))).venues.map((v: BeerVenue) => v.id);
    expect(ids.slice(0, 2).sort()).toEqual([recent.id, recent2.id]);
    expect(ids[2]).toBe(old.id);
    expect(ids[3]).toBe(cold.id);
  });

  it('limit: default 100, honoured, capped at 300, nonsense falls back, never below 1', async () => {
    const s = setup();
    for (let n = 1; n <= 310; n++) { const v = venue(n); s.place(v); s.read(v); }
    const count = async (q: string) => (await j(await s.call(`/admin/needs-browser${q}`))).venues.length;
    expect(await count('')).toBe(100);
    expect(await count('?limit=7')).toBe(7);
    expect(await count('?limit=9999')).toBe(ADMIN_LIMITS.listMax);
    expect(await count('?limit=abc')).toBe(100);
    expect(await count('?limit=0')).toBe(1);
    expect(await count('?limit=-5')).toBe(1);
  });

  it('skips a place that has left the stored squares, and one without a website', async () => {
    const s = setup();
    const gone = venue(1), nosite = venue(2, { website: undefined }), ok = venue(3);
    s.place(nosite); s.place(ok);
    for (const v of [gone, nosite, ok]) s.read(v);
    const ids = (await j(await s.call('/admin/needs-browser'))).venues.map((v: BeerVenue) => v.id);
    expect(ids).toEqual([ok.id]);
  });

  it('an empty list is a normal answer', async () => {
    const s = setup();
    expect(await j(await s.call('/admin/needs-browser'))).toEqual({ venues: [] });
  });
});

describe('admin: GET /admin/unread (the queue for places nobody has read yet)', () => {
  it('lists places with a website and no read in squares people searched, newest search first, with their square', async () => {
    const s = setup();
    const a = venue(1), b = venue(2), c = venue(3, { lat: 48.9 }); // c is in another square
    for (const v of [a, b, c]) s.place(v);
    s.demand(tileOf(a), NOW - 1000); s.demand(tileOf(c), NOW - 5000);
    const out = await j(await s.call('/admin/unread'));
    expect(out.venues.map((v: BeerVenue) => v.id)).toEqual([a.id, b.id, c.id]);
    expect(out.tiles).toEqual({ [a.id]: tileOf(a), [b.id]: tileOf(b), [c.id]: tileOf(c) });
  });
  it('leaves out places already read, places without a website, and squares nobody searched', async () => {
    const s = setup();
    const read = venue(1), nosite = venue(2, { website: undefined }), todo = venue(3), unsearched = venue(4, { lat: 48.9 });
    for (const v of [read, nosite, todo, unsearched]) s.place(v);
    s.read(read, { needsBrowser: false });
    s.demand(tileOf(todo), NOW);
    expect((await j(await s.call('/admin/unread'))).venues.map((v: BeerVenue) => v.id)).toEqual([todo.id]);
  });
  it('claims what it hands out: a second job gets nothing until the claim runs out', async () => {
    const s = setup();
    const v = venue(1); s.place(v); s.demand(tileOf(v), NOW);
    expect((await j(await s.call('/admin/unread'))).venues).toHaveLength(1);
    expect((await j(await s.call('/admin/unread'))).venues).toHaveLength(0);
    s.sqlite.prepare('UPDATE site_leases SET until = ?').run(NOW - 1); // the claim ran out (the job crashed)
    expect((await j(await s.call('/admin/unread'))).venues).toHaveLength(1);
  });
  it('hands out reads that are due again: weekly with prices, monthly with nothing, every 3 days when unreachable; never refused, closed or wrong-site', async () => {
    const s = setup();
    const vs = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => venue(n));
    for (const v of vs) s.place(v);
    s.demand(tileOf(vs[0]), NOW);
    const rd = (v: BeerVenue, o: Parameters<typeof s.read>[1]) => s.read(v, { needsBrowser: false, ...o });
    rd(vs[0], { prices: [price(vs[0])], fetchedAt: NOW - 8 * DAY });  // had a price, 8 days old: due
    rd(vs[1], { prices: [price(vs[1])], fetchedAt: NOW - 6 * DAY });  // had a price, 6 days old: not yet
    rd(vs[2], { fetchedAt: NOW - 20 * DAY });                          // found nothing, 20 days: not yet
    rd(vs[3], { fetchedAt: NOW - 31 * DAY });                          // found nothing, 31 days: due
    rd(vs[4], { status: 'unreachable', fetchedAt: NOW - 4 * DAY });   // unreachable 4 days: due
    rd(vs[5], { status: 'refused', fetchedAt: NOW - 90 * DAY });      // turned the visit away: never
    rd(vs[6], { status: 'closed', fetchedAt: NOW - 90 * DAY });       // closed: never
    rd(vs[7], { status: 'wrong-site', fetchedAt: NOW - 90 * DAY });   // wrong site: never
    const ids = (await j(await s.call('/admin/unread'))).venues.map((v: BeerVenue) => v.id).sort();
    expect(ids).toEqual([vs[0].id, vs[3].id, vs[4].id].sort());
  });
  it('never-read places come before re-reads, and a place waiting for the browser is not listed here', async () => {
    const s = setup();
    const due = venue(1), fresh = venue(2), browser = venue(3);
    for (const v of [due, fresh, browser]) s.place(v);
    s.demand(tileOf(due), NOW);
    s.read(due, { needsBrowser: false, prices: [price(due)], fetchedAt: NOW - 20 * DAY });
    s.read(browser, { needsBrowser: true, fetchedAt: NOW - 90 * DAY });
    expect((await j(await s.call('/admin/unread?limit=1'))).venues.map((v: BeerVenue) => v.id)).toEqual([fresh.id]);
    expect((await j(await s.call('/admin/unread'))).venues.map((v: BeerVenue) => v.id)).toEqual([due.id]);
  });
  it('says which places were never read, and keeps a failed re-read from coming straight back (claimed a day, not 45 minutes)', async () => {
    const s = setup();
    const first = venue(1), again = venue(2);
    s.place(first); s.place(again); s.demand(tileOf(first), NOW);
    s.read(again, { needsBrowser: false, prices: [price(again)], fetchedAt: NOW - 10 * DAY });
    const out = await j(await s.call('/admin/unread'));
    expect(out.venues.map((v: BeerVenue) => v.id).sort()).toEqual([first.id, again.id].sort());
    expect(out.neverRead).toEqual([first.id]);
    const until = Object.fromEntries(s.table('site_leases').map((r) => [r.venue_id, r.until]));
    expect(until[first.id]).toBe(NOW + ADMIN_LIMITS.claimMs);
    expect(until[again.id]).toBe(NOW + ADMIN_LIMITS.rereadClaimMs);
  });
  it('goes on past squares with nothing left to read, so a city asked for earlier is still reached, and remembers the finished ones', async () => {
    const s = setup();
    // 30 squares, newest asked-for first: the 25 newest are fully read already; the 5 oldest still have places nobody has read.
    const done = Array.from({ length: 25 }, (_, i) => venue(100 + i, { lat: 20 + i * 0.5 }));
    const todo = Array.from({ length: 5 }, (_, i) => venue(200 + i, { lat: 60 + i * 0.5 }));
    done.forEach((v, i) => { s.place(v); s.read(v, { needsBrowser: false, prices: [price(v)], fetchedAt: NOW - DAY }); s.demand(tileOf(v), NOW - i * 1000); });
    todo.forEach((v, i) => { s.place(v); s.demand(tileOf(v), NOW - 10 * DAY - i * 1000); });
    const out = await j(await s.call('/admin/unread?limit=100'));
    expect(out.venues.map((v: BeerVenue) => v.id).sort()).toEqual(todo.map((v) => v.id).sort());
    // the 25 finished squares are remembered, the 5 with work are not
    expect(s.table('site_scans').map((r) => r.tile).sort()).toEqual(done.map(tileOf).sort());
  });
  it('a remembered square is looked at again when it is asked for again, or after a few hours', async () => {
    const s = setup();
    const v = venue(1); s.place(v); s.read(v, { needsBrowser: false, prices: [price(v)], fetchedAt: NOW - DAY }); s.demand(tileOf(v), NOW - 2000);
    expect((await j(await s.call('/admin/unread'))).venues).toHaveLength(0);
    expect(s.table('site_scans')).toHaveLength(1);
    const w = venue(2); s.place(w); // a new place appears in the square, and someone asks for the square again
    s.demand(tileOf(v), NOW - 1000); s.sqlite.prepare('UPDATE site_scans SET scanned_at = ?').run(NOW - 3000);
    expect((await j(await s.call('/admin/unread'))).venues.map((x: BeerVenue) => x.id)).toEqual([w.id]);
  });
  it('honours limit and needs the key', async () => {
    const s = setup();
    for (const n of [1, 2, 3]) s.place(venue(n));
    s.demand(tileOf(venue(1)), NOW);
    expect((await j(await s.call('/admin/unread?limit=2'))).venues).toHaveLength(2);
    expect((await s.call('/admin/unread', { key: 'nope' })).status).toBe(403);
  });
});

describe('admin: POST /admin/demand (squares a job wants read, e.g. the overnight city seeding)', () => {
  it('marks squares as wanted, renewing the time, and ignores things that are not squares', async () => {
    const s = setup();
    s.demand('476_-1224', NOW - 9 * DAY);
    const out = await j(await s.call('/admin/demand', { body: { tiles: ['476_-1224', '477_-1224', 'x', "1'; DROP TABLE site_demand;--", 5] } }));
    expect(out).toEqual({ marked: 2, ignored: 3 });
    const rows = Object.fromEntries(s.table('site_demand').map((r) => [r.tile, r]));
    expect(Object.keys(rows).sort()).toEqual(['476_-1224', '477_-1224']);
    expect(rows['476_-1224'].requested_at).toBe(NOW);
  });
  it('needs the key, JSON with a list, and at most 200 squares', async () => {
    const s = setup();
    expect((await s.call('/admin/demand', { key: 'nope', body: { tiles: [] } })).status).toBe(403);
    expect((await s.call('/admin/demand', { raw: 'not json' })).status).toBe(400);
    expect((await s.call('/admin/demand', { body: { tiles: 'a' } })).status).toBe(400);
    expect((await s.call('/admin/demand', { body: { tiles: Array.from({ length: 201 }, (_, i) => `${i}_1`) } })).status).toBe(400);
    expect((await s.call('/admin/demand', { body: { tiles: Array.from({ length: 200 }, (_, i) => `${i}_1`) } })).status).toBe(200);
  });
  it('what it marks is what /admin/unread then works through', async () => {
    const s = setup();
    const v = venue(1); s.place(v);
    expect((await j(await s.call('/admin/unread'))).venues).toHaveLength(0);
    await s.call('/admin/demand', { body: { tiles: [tileOf(v)] } });
    expect((await j(await s.call('/admin/unread'))).venues.map((x: BeerVenue) => x.id)).toEqual([v.id]);
  });
});

describe('admin: POST /admin/ingest', () => {
  it('stores the first read of a place the Worker has in a stored square, when the job names that square', async () => {
    const s = setup();
    const v = venue(1), other = venue(2), nosite = venue(3, { website: undefined });
    for (const x of [v, other, nosite]) s.place(x);
    const body = {
      results: { [v.id]: { prices: [price(v)], happyHours: [hh(v)] }, [other.id]: { prices: [price(other)], happyHours: [] }, [nosite.id]: { prices: [], happyHours: [] } },
      tiles: { [v.id]: tileOf(v), [other.id]: '1_1', [nosite.id]: tileOf(nosite) }, // other: the wrong square; nosite: no website
    };
    expect(await j(await s.call('/admin/ingest', { body }))).toEqual({ accepted: 1, dropped: 2 });
    const [row] = s.table('site_reads');
    expect(row).toMatchObject({ venue_id: v.id, tile: tileOf(v), status: 'ok', needs_browser: 0 });
    expect(JSON.parse(row.json).prices).toHaveLength(1);
  });
  it('a square name that is not a square, or a place the Worker never stored, creates nothing', async () => {
    const s = setup();
    const v = venue(1); s.place(v);
    const ghost = venue(2);
    const body = { results: { [v.id]: { prices: [], happyHours: [] }, [ghost.id]: { prices: [], happyHours: [] } }, tiles: { [v.id]: "1; DROP TABLE site_reads", [ghost.id]: tileOf(v) } };
    expect(await j(await s.call('/admin/ingest', { body }))).toEqual({ accepted: 0, dropped: 2 });
    expect(s.table('site_reads')).toEqual([]);
  });


  it('replaces the stored read, clears needs_browser, notes the browser read', async () => {
    const s = setup();
    const v = venue(1);
    s.place(v); s.read(v, { status: 'ok', prices: [price(v, 9)], fetchedAt: NOW - 3 * DAY });
    const res = await s.call('/admin/ingest', { body: ingestBody({ [v.id]: { prices: [price(v, 1), price(v, 2)], happyHours: [hh(v)], status: 'ok' } }) });
    expect(res.status).toBe(200);
    expect(await j(res)).toEqual({ accepted: 1, dropped: 0 });
    const [row] = s.table('site_reads');
    expect(row).toMatchObject({ venue_id: v.id, tile: tileOf(v), status: 'ok', needs_browser: 0, fetched_at: NOW });
    const stored = JSON.parse(row.json);
    expect(stored.prices.map((p: BeerPrice) => p.item)).toEqual(['Draft 1', 'Draft 2']); // replaced, not merged
    expect(stored.happyHours).toHaveLength(1);
    expect(s.table('site_browser')).toEqual([{ venue_id: v.id, read_at: NOW }]);
  });

  it('is repeatable: the same ingest twice leaves the same state', async () => {
    const s = setup();
    const v = venue(1); s.place(v); s.read(v);
    const body = ingestBody({ [v.id]: { prices: [price(v)], happyHours: [] } });
    await s.call('/admin/ingest', { body });
    const once = JSON.stringify(s.table('site_reads'));
    expect(await j(await s.call('/admin/ingest', { body }))).toEqual({ accepted: 1, dropped: 0 });
    expect(JSON.stringify(s.table('site_reads'))).toBe(once);
    expect(s.table('site_browser')).toHaveLength(1);
  });

  it('a status is stored; no status means ok; an unknown one drops the place', async () => {
    const s = setup();
    const [a, b, c] = [venue(1), venue(2), venue(3)];
    for (const v of [a, b, c]) { s.place(v); s.read(v); }
    const out = await j(await s.call('/admin/ingest', { body: ingestBody({ [a.id]: { prices: [], happyHours: [], status: 'closed' }, [b.id]: { prices: [price(b)], happyHours: [] }, [c.id]: { prices: [price(c)], happyHours: [], status: 'weird' } }) }));
    expect(out).toEqual({ accepted: 2, dropped: 1 });
    const byId = new Map(s.table('site_reads').map((r) => [r.venue_id, r]));
    expect(byId.get(a.id).status).toBe('closed');
    expect(byId.get(b.id).status).toBe('ok');
    expect(byId.get(c.id).needs_browser).toBe(1); // untouched: still waiting
  });

  it('places the Worker has no stored read for are refused (nothing is created)', async () => {
    const s = setup();
    const known = venue(1), stranger = venue(2);
    s.place(known); s.place(stranger); s.read(known);
    const out = await j(await s.call('/admin/ingest', { body: ingestBody({ [known.id]: { prices: [price(known)], happyHours: [] }, [stranger.id]: { prices: [price(stranger)], happyHours: [] }, 'osm:node/424242': { prices: [], happyHours: [] } }) }));
    expect(out).toEqual({ accepted: 1, dropped: 2 });
    expect(s.table('site_reads').map((r) => r.venue_id)).toEqual([known.id]);
    expect(s.table('site_browser').map((r) => r.venue_id)).toEqual([known.id]);
  });

  describe('every price is checked', () => {
    const v = venue(1);
    const cases: [string, Record<string, unknown>][] = [
      ['an id that is not this place\'s', { id: 'web:osm:node/2:reg:Draft:5' }],
      ['an id that is not a website id', { id: 'user:abc' }],
      ['another venueId', { venueId: 'osm:node/2' }],
      ['a source that is not website', { source: 'user' }],
      ['a price of zero', { price: 0 }],
      ['a price of a hundred', { price: 100 }],
      ['a negative price', { price: -3 }],
      ['a price that is a string', { price: '5' }],
      ['a price that is not finite', { price: null }],
      ['no item', { item: '' }],
      ['an item that is not text', { item: 5 }],
      ['an item far too long', { item: 'x'.repeat(500) }],
      ['an unknown kind', { kind: 'free' }],
    ];
    for (const [name, patch] of cases) {
      it(`drops ${name}`, async () => {
        const s = setup();
        s.place(v); s.read(v);
        const out = await j(await s.call('/admin/ingest', { body: ingestBody({ [v.id]: { prices: [price(v, 1), price(v, 2, patch)], happyHours: [] } }) }));
        expect(out).toEqual({ accepted: 1, dropped: 1 });
        expect(JSON.parse(s.table('site_reads')[0].json).prices.map((p: BeerPrice) => p.item)).toEqual(['Draft 1']);
      });
    }

    it('rebuilds a price from known fields only: odd extras are not stored', async () => {
      const s = setup();
      s.place(v); s.read(v);
      const dirty = { ...price(v), evil: '<script>', constructor: 'x', start: '25:99', end: '18:00', days: [1, 9, 'x', 3, 3], size: 5, currency: 'BTC', sourceUrl: 'javascript:alert(1)', category: 'beer' };
      await s.call('/admin/ingest', { body: ingestBody({ [v.id]: { prices: [dirty], happyHours: [] } }) });
      const [p] = JSON.parse(s.table('site_reads')[0].json).prices;
      expect(p).toEqual({ id: price(v).id, venueId: v.id, item: 'Draft 1', price: 5, kind: 'regular', source: 'website', reportedAt: new Date(NOW).toISOString(), days: [1, 3], end: '18:00', snippet: 'Draft $5' });
    });

    it('keeps the good fields of a food deal and a euro price', async () => {
      const s = setup();
      s.place(v); s.read(v);
      const food = price(v, 1, { category: 'food', withBeer: true, addOn: true, currency: 'EUR', menuDate: '2026-05' });
      await s.call('/admin/ingest', { body: ingestBody({ [v.id]: { prices: [food], happyHours: [] } }) });
      expect(JSON.parse(s.table('site_reads')[0].json).prices[0]).toMatchObject({ category: 'food', withBeer: true, addOn: true, currency: 'EUR', menuDate: '2026-05' });
    });
  });

  describe('every happy hour is checked', () => {
    const v = venue(1);
    const bad: [string, Record<string, unknown>][] = [
      ['another venueId', { venueId: 'osm:node/2' }],
      ['a source that is not website', { source: 'user' }],
      ['a start that is not a time', { start: '3pm' }],
      ['an end past 23:59', { end: '24:30' }],
      ['days that are not a list', { days: '1,2' }],
      ['a list with a bad day in it', { days: [1, 8] }],
    ];
    for (const [name, patch] of bad) {
      it(`drops ${name}`, async () => {
        const s = setup();
        s.place(v); s.read(v);
        const out = await j(await s.call('/admin/ingest', { body: ingestBody({ [v.id]: { prices: [], happyHours: [hh(v), hh(v, patch)] } }) }));
        expect(out).toEqual({ accepted: 1, dropped: 1 });
        expect(JSON.parse(s.table('site_reads')[0].json).happyHours).toHaveLength(1);
      });
    }
    it('keeps "days not listed" (an empty list) and cuts long text', async () => {
      const s = setup();
      s.place(v); s.read(v);
      await s.call('/admin/ingest', { body: ingestBody({ [v.id]: { prices: [], happyHours: [hh(v, { days: [], text: 'y'.repeat(900) })] } }) });
      const [h] = JSON.parse(s.table('site_reads')[0].json).happyHours;
      expect(h.days).toEqual([]);
      expect(h.text).toHaveLength(300);
    });
  });

  it('cuts a place at 300 prices and 50 happy hours (the rest counts as dropped)', async () => {
    const s = setup();
    const v = venue(1); s.place(v); s.read(v);
    const prices = Array.from({ length: 305 }, (_, i) => price(v, i + 1, { price: 5 }));
    const happy = Array.from({ length: 53 }, () => hh(v));
    const out = await j(await s.call('/admin/ingest', { body: ingestBody({ [v.id]: { prices, happyHours: happy } }) }));
    expect(out).toEqual({ accepted: 1, dropped: 5 + 3 });
    const stored = JSON.parse(s.table('site_reads')[0].json);
    expect(stored.prices).toHaveLength(300);
    expect(stored.happyHours).toHaveLength(50);
  });

  it('an empty result is accepted: the browser looked and found nothing', async () => {
    const s = setup();
    const v = venue(1); s.place(v); s.read(v, { prices: [price(v)] });
    expect(await j(await s.call('/admin/ingest', { body: ingestBody({ [v.id]: { prices: [], happyHours: [] } }) }))).toEqual({ accepted: 1, dropped: 0 });
    expect(JSON.parse(s.table('site_reads')[0].json)).toEqual({ v: READER_VERSION, prices: [], happyHours: [], h: HOURS_PASS_VERSION }); // h: the job has looked for hours here
  });

  describe('size and shape', () => {
    it('more than 200 places in one call is refused, 200 is fine', async () => {
      const s = setup();
      const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`osm:node/${i}`, { prices: [], happyHours: [] }]));
      const res = await s.call('/admin/ingest', { body: ingestBody(many(201)) });
      expect(res.status).toBe(400);
      expect((await j(res)).error).toMatch(/200/);
      expect((await s.call('/admin/ingest', { body: ingestBody(many(200)) })).status).toBe(200);
    });

    it('a body over 2 MB is refused (by its declared size, and by its real size)', async () => {
      const s = setup();
      const big = JSON.stringify({ results: { 'osm:node/1': { prices: [], happyHours: [], pad: 'x'.repeat(ADMIN_LIMITS.ingestBytes) } } });
      expect((await s.call('/admin/ingest', { raw: big })).status).toBe(413);
      expect((await s.call('/admin/ingest', { raw: '{}', headers: { 'Content-Length': String(ADMIN_LIMITS.ingestBytes + 1) } })).status).toBe(413);
    });

    it('not JSON, or the wrong shape, is 400', async () => {
      const s = setup();
      expect((await s.call('/admin/ingest', { raw: 'not json' })).status).toBe(400);
      expect((await s.call('/admin/ingest', { body: {} })).status).toBe(400);
      expect((await s.call('/admin/ingest', { body: { results: [] } })).status).toBe(400);
      expect((await s.call('/admin/ingest', { body: { results: 'x' } })).status).toBe(400);
      expect((await s.call('/admin/ingest', { raw: 'null' })).status).toBe(400);
    });

    it('a place whose result is not an object, or has junk lists, is handled without failing the call', async () => {
      const s = setup();
      const a = venue(1), b = venue(2); s.place(a); s.place(b); s.read(a); s.read(b);
      const out = await j(await s.call('/admin/ingest', { body: ingestBody({ [a.id]: 'nope', [b.id]: { prices: 'x', happyHours: { a: 1 } } }) }));
      expect(out).toEqual({ accepted: 1, dropped: 1 });
    });

    it('an empty set of results is fine', async () => {
      const s = setup();
      expect(await j(await s.call('/admin/ingest', { body: ingestBody({}) }))).toEqual({ accepted: 0, dropped: 0 });
    });
  });
});

describe('admin: what phones get after an ingest', () => {
  it('GET /prices serves the browser\'s prices, needsBrowser false, without fetching any website', async () => {
    const s = setup();
    const v = venue(1);
    s.place(v);
    s.read(v, { needsBrowser: true, status: 'ok', fetchedAt: NOW - DAY }); // a plain read found nothing and flagged the site
    const before = await j(await s.call(`/prices?tiles=${tileOf(v)}`, { key: null }));
    expect(before.venues[v.id]).toMatchObject({ needsBrowser: true, prices: [] });

    await s.call('/admin/ingest', { body: ingestBody({ [v.id]: { prices: [price(v, 1), price(v, 2)], happyHours: [hh(v)] } }) });
    const after = await j(await s.call(`/prices?tiles=${tileOf(v)}`, { key: null }));
    expect(after.venues[v.id].needsBrowser).toBe(false);
    expect(after.venues[v.id].prices.map((p: BeerPrice) => p.item)).toEqual(['Draft 1', 'Draft 2']);
    expect(after.venues[v.id].happyHours).toHaveLength(1);
    expect(after.venues[v.id].fetchedAt).toBe(NOW);
    expect(after.pending).toEqual([]);
  });

  it('an ingested place is no longer listed for the browser', async () => {
    const s = setup();
    const v = venue(1); s.place(v); s.read(v);
    expect((await j(await s.call('/admin/needs-browser'))).venues).toHaveLength(1);
    await s.call('/admin/ingest', { body: ingestBody({ [v.id]: { prices: [price(v)], happyHours: [] } }) });
    expect((await j(await s.call('/admin/needs-browser'))).venues).toEqual([]);
  });
});

describe('admin: housekeeping', () => {
  it('the nightly purge forgets browser reads older than 60 days', async () => {
    const s = setup();
    const old = venue(1), recent = venue(2);
    s.browserRead(old, NOW - 61 * DAY); s.browserRead(recent, NOW - 10 * DAY);
    await purge(s.env, NOW);
    expect(s.table('site_browser').map((r) => r.venue_id)).toEqual([recent.id]);
  });

  it('without the new table every other endpoint keeps working and admin says why', async () => {
    const sqlite = new DatabaseSync(':memory:');
    applySchema(sqlite);
    sqlite.exec('DROP TABLE site_browser');
    const env: Env = { DB: d1FromSqlite(sqlite), IP_SALT: 'x', ADMIN_KEY: KEY };
    const res = await handle(new Request('https://w.test/admin/needs-browser', { headers: { 'X-Admin-Key': KEY } }), env, { now: NOW, cache: null });
    expect(res.status).toBe(503);
    expect((await res.json() as { error: string }).error).toMatch(/schema/);
    expect((await handle(new Request('https://w.test/health'), env, { now: NOW, cache: null })).status).toBe(200);
  });
});

describe('the field-by-field checks themselves', () => {
  const v = venue(1);
  it('cleanPrice / cleanHappyHour return null for things that are not objects', () => {
    for (const x of [null, undefined, 5, 'x', [], true]) { expect(cleanPrice(v.id, x)).toBeNull(); expect(cleanHappyHour(v.id, x)).toBeNull(); }
  });
  it('a price is rounded to cents', () => {
    expect(cleanPrice(v.id, price(v, 1, { price: 5.555 }))?.price).toBe(5.56);
  });
});

describe('admin: storing map squares the PC fetched (seeding)', () => {
  const T = '326_-1171';
  const good = (n: number, extra: object = {}) => ({ id: `osm:node/${n}`, name: `Bar ${n}`, kind: 'bar', lat: 32.65 + n * 0.0001, lng: -117.05, source: 'osm', ...extra });
  it('stores a square, rebuilt from known fields, and says which squares it has', async () => {
    const s = setup();
    const out = await s.call('/admin/places', { body: { tiles: { [T]: [good(1, { website: 'https://a.example', junk: 'x' }), good(2)] } } });
    expect(await out.json()).toEqual({ stored: 1, rejected: 0, places: 2 });
    const row = s.sqlite.prepare('SELECT json, venue_count FROM places WHERE tile = ?').get(T) as any;
    expect(row.venue_count).toBe(2);
    expect(JSON.parse(row.json)[0]).toEqual({ ...good(1), website: 'https://a.example' }); // "junk" is gone
    expect(await (await s.call(`/admin/places-have?tiles=${T},1_1,not-a-tile`)).json()).toEqual({ have: { [T]: NOW }, withOverture: [] });
  });
  it('says which stored squares already include Overture places (so seeding adds them once)', async () => {
    const s = setup();
    const o = good(5, { id: 'overture:abc', source: 'overture', website: 'https://o.example', websiteSource: 'overture' });
    await s.call('/admin/places', { body: { tiles: { [T]: [good(1), o] } } });
    const have = await (await s.call(`/admin/places-have?tiles=${T}`)).json() as any;
    expect(have.withOverture).toEqual([T]);
    expect(JSON.parse((s.sqlite.prepare('SELECT json FROM places WHERE tile = ?').get(T) as any).json)[1]).toMatchObject({ id: 'overture:abc', source: 'overture', websiteSource: 'overture' });
  });
  it('rejects a square where most places are unusable (a bad answer is not a quiet square) and keeps what it had', async () => {
    const s = setup();
    await s.call('/admin/places', { body: { tiles: { [T]: [good(1)] } } });
    const bad = [good(1), { id: 'x', name: 'no prefix', kind: 'bar', lat: 32.65, lng: -117.05 }, good(3, { lat: 10 }), good(4, { kind: 'zoo' })];
    expect(await (await s.call('/admin/places', { body: { tiles: { [T]: bad } } })).json()).toEqual({ stored: 0, rejected: 1, places: 0 });
    expect((s.sqlite.prepare('SELECT venue_count FROM places WHERE tile = ?').get(T) as any).venue_count).toBe(1);
  });
  it('an empty square is a real answer; a non-http website is dropped; the key is required', async () => {
    const s = setup();
    expect(await (await s.call('/admin/places', { body: { tiles: { [T]: [] } } })).json()).toEqual({ stored: 1, rejected: 0, places: 0 });
    await s.call('/admin/places', { body: { tiles: { [T]: [good(1, { website: 'javascript:alert(1)' })] } } });
    expect(JSON.parse((s.sqlite.prepare('SELECT json FROM places WHERE tile = ?').get(T) as any).json)[0].website).toBeUndefined();
    expect((await s.call('/admin/places', { key: 'wrong', body: { tiles: {} } })).status).toBe(403);
  });
});

describe('/admin/places drops the data centre\'s cached copy of a square it stores (Mammoth showed 8 places for a day)', () => {
  it('deletes the edge-cache entry of every stored square', async () => {
    const deleted: string[] = [];
    (globalThis as any).caches = { default: { match: async () => undefined, put: async () => {}, delete: async (k: string) => { deleted.push(k); return true; } } };
    try {
      const s = setup();
      const v = venue(7);
      const out = await s.call('/admin/places', { body: { tiles: { [tileOf(v)]: [{ id: v.id, name: v.name, kind: v.kind, lat: v.lat, lng: v.lng, source: 'osm' }] } } });
      expect(await out.json()).toMatchObject({ stored: 1 });
      expect(deleted).toEqual([`https://places-cache.invalid/v2/tile/${tileOf(v)}`]);
    } finally { delete (globalThis as any).caches; }
  });
});

describe('demand seeding: /admin/wanted-squares, /admin/places-list and place_seeds', () => {
  const body = (v: BeerVenue) => ({ id: v.id, name: v.name, kind: v.kind, lat: v.lat, lng: v.lng, source: 'osm' });
  it('hands out searched squares nobody filled in yet, most asked-for first, and only needs the crawler key scope', async () => {
    const s = setup();
    s.demand('1_1', NOW - DAY); s.demand('2_2', NOW - DAY); s.demand('3_3', NOW - 20 * DAY);
    s.sqlite.prepare('UPDATE site_demand SET requests = 9 WHERE tile = ?').run('2_2');
    const r = await j(await s.call('/admin/wanted-squares'));
    expect(r.tiles).toEqual(['2_2', '1_1']); // 3_3 was asked for too long ago
    expect(r.requests).toEqual({ '2_2': 9, '1_1': 1 });
    expect((await s.call('/admin/wanted-squares', { key: 'wrong' })).status).toBe(403);
  });
  it('a square stored through /admin/places is seeded (even empty) and not handed out again; asking again after 90 days is', async () => {
    const s = setup();
    const v = venue(3);
    s.demand(tileOf(v), NOW - DAY); s.demand('9_9', NOW - DAY);
    await s.call('/admin/places', { body: { tiles: { [tileOf(v)]: [body(v)], '9_9': [] } } });
    expect((await j(await s.call('/admin/wanted-squares'))).tiles).toEqual([]);
    expect(s.table('place_seeds').map((x) => [x.tile, x.places]).sort()).toEqual([['9_9', 0], [tileOf(v), 1]].sort());
    s.sqlite.prepare('UPDATE place_seeds SET seeded_at = ?').run(NOW - 100 * DAY);
    s.demand(tileOf(v), NOW - 1000); // asked for again, long after its seed
    expect((await j(await s.call('/admin/wanted-squares'))).tiles.sort()).toEqual([tileOf(v), '9_9'].sort()); // both were asked for after their old seeds
  });
  it('lists the places stored for squares, nothing for squares that are not stored', async () => {
    const s = setup();
    const v = venue(4); s.place(v);
    const r = await j(await s.call(`/admin/places-list?tiles=${tileOf(v)},1_1,not-a-tile`));
    expect(Object.keys(r.tiles)).toEqual([tileOf(v)]);
    expect(r.tiles[tileOf(v)][0]).toMatchObject({ id: v.id });
  });
  it('the schema marks squares that already hold Overture places as seeded', () => {
    const s = setup();
    const v = venue(5, { id: 'overture:abc', source: 'overture' });
    s.place(v);
    applySchema(s.sqlite); // run again, as after every deploy
    expect(s.table('place_seeds').map((x) => x.tile)).toEqual([tileOf(v)]);
  });
});

describe('admin: opening hours from the job (they used to be thrown away)', () => {
  const HOURS = 'Mo-Fr 11:00-22:00; Sa-Su 10:00-23:00';
  it('stores the hours a job found, with the h mark, and phones get them from /prices', async () => {
    const s = setup();
    const v = venue(1); s.place(v); s.read(v, { needsBrowser: false });
    expect(await j(await s.call('/admin/ingest', { body: ingestBody({ [v.id]: { prices: [], happyHours: [], status: 'ok', openingHours: HOURS } }) }))).toEqual({ accepted: 1, dropped: 0 });
    const stored = JSON.parse(s.table('site_reads')[0].json);
    expect(stored.openingHours).toBe(HOURS);
    expect(stored.h).toBe(HOURS_PASS_VERSION);
  });
  it('refuses hours that are not opening-hours text, and keeps hours already stored when the job found none', async () => {
    const s = setup();
    const v = venue(1); s.place(v); s.read(v, { needsBrowser: false });
    await s.call('/admin/ingest', { body: ingestBody({ [v.id]: { prices: [], happyHours: [], status: 'ok', openingHours: '<script>alert(1)</script> 11:00' } }) });
    expect(JSON.parse(s.table('site_reads')[0].json).openingHours).toBeUndefined();
    await s.call('/admin/ingest', { body: ingestBody({ [v.id]: { prices: [], happyHours: [], status: 'ok', openingHours: HOURS } }) });
    await s.call('/admin/ingest', { body: ingestBody({ [v.id]: { prices: [price(v)], happyHours: [], status: 'ok' } }) }); // a later read with no hours
    expect(JSON.parse(s.table('site_reads')[0].json).openingHours).toBe(HOURS);
  });
  it('a place that is closed or unreachable keeps no hours', async () => {
    const s = setup();
    const v = venue(1); s.place(v); s.read(v, { needsBrowser: false });
    await s.call('/admin/ingest', { body: ingestBody({ [v.id]: { prices: [], happyHours: [], status: 'closed', openingHours: HOURS } }) });
    expect(JSON.parse(s.table('site_reads')[0].json).openingHours).toBeUndefined();
  });
  it('/admin/hours-pass and /admin/needs-browser work when the rows span more than 100 squares (D1 allows 100 bound values per statement)', async () => {
    const s = setup();
    const vs = Array.from({ length: 130 }, (_, i) => venue(5000 + i, { lat: 10 + i * 0.2, lng: 20 }));
    for (const v of vs) {
      s.place(v);
      s.sqlite.prepare('INSERT OR REPLACE INTO site_reads (venue_id, tile, json, status, needs_browser, fetched_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(v.id, tileOf(v), JSON.stringify({ v: READER_VERSION, prices: [], happyHours: [] }), 'ok', v.id.endsWith('0') ? 1 : 0, NOW - DAY);
    }
    expect((await j(await s.call('/admin/hours-pass?limit=250'))).venues.length).toBeGreaterThan(100);
    expect((await j(await s.call('/admin/needs-browser?limit=250'))).venues).toHaveLength(13);
  });

  it('/admin/hours-pass query uses the partial index, so a call reads the waiting places and not the whole table (D1 Free counts scanned rows)', async () => {
    const s = setup();
    const sql = (await import('../../worker/src/admin.ts')).HOURS_PASS_SQL;
    const plan = s.sqlite.prepare('EXPLAIN QUERY PLAN ' + sql).all(10, 1, HOURS_PASS_VERSION).map((r) => String(r.detail)).join(' ');
    expect(plan).toMatch(/USING INDEX site_reads_hpass/);
  });

  it('/admin/hours-pass parks reads that have no place to read, so they cannot block the queue head', async () => {
    const s = setup();
    const a = venue(1);
    s.place(a);
    const put = (id: string, tile: string) => s.sqlite.prepare('INSERT OR REPLACE INTO site_reads (venue_id, tile, json, status, needs_browser, fetched_at) VALUES (?, ?, ?, ?, 0, ?)')
      .run(id, tile, JSON.stringify({ v: READER_VERSION, prices: [], happyHours: [], h: 1 }), 'ok', NOW - DAY);
    put(a.id, tileOf(a));
    put('osm:node/0001', tileOf(a)); put('osm:node/0002', tileOf(a)); // reads whose place is gone; they sort first
    const first = (await j(await s.call('/admin/hours-pass?limit=1'))).venues;
    expect(first).toHaveLength(0);                                    // the head was all orphans: parked now
    const second = (await j(await s.call('/admin/hours-pass?limit=1'))).venues.map((v: BeerVenue) => v.id);
    expect(second).toEqual([a.id]);                                   // the real place is reached on the next call
  });

  it('/admin/hours-pass hands a read out again when its h mark is older than HOURS_PASS_VERSION (a parser fix reaches places already looked at)', async () => {
    const s = setup();
    const a = venue(1), b = venue(2);
    for (const v of [a, b]) s.place(v);
    const put = (v: BeerVenue, h: number) => s.sqlite.prepare('INSERT OR REPLACE INTO site_reads (venue_id, tile, json, status, needs_browser, fetched_at) VALUES (?, ?, ?, ?, 0, ?)')
      .run(v.id, tileOf(v), JSON.stringify({ v: READER_VERSION, prices: [], happyHours: [], h }), 'ok', NOW - DAY);
    put(a, HOURS_PASS_VERSION - 1); // looked at under older rules
    put(b, HOURS_PASS_VERSION);     // looked at under the current rules
    expect((await j(await s.call('/admin/hours-pass'))).venues.map((v: BeerVenue) => v.id)).toEqual([a.id]);
  });

  it('/admin/hours-pass hands out answered reads (not unreachable ones: from the PC only about 2% answer, and listing them cost D1 45,000 row reads a call) that were never looked at for hours, once, and not after the ingest', async () => {
    const s = setup();
    const a = venue(1), b = venue(2), c = venue(3), d = venue(4);
    for (const v of [a, b, c, d]) s.place(v);
    s.read(a, { needsBrowser: false });                       // answered, no hours looked for: listed
    s.read(b, { needsBrowser: false, status: 'unreachable' }); // did not answer the Worker: not listed
    s.read(c, { needsBrowser: true });                         // waiting for the browser: that queue's work
    s.sqlite.prepare('INSERT OR REPLACE INTO site_reads (venue_id, tile, json, status, needs_browser, fetched_at) VALUES (?, ?, ?, ?, 0, ?)')
      .run(d.id, tileOf(d), JSON.stringify({ v: READER_VERSION, prices: [], happyHours: [], openingHours: HOURS }), 'ok', NOW - DAY); // already has hours: not listed
    expect((await j(await s.call('/admin/hours-pass'))).venues.map((v: BeerVenue) => v.id)).toEqual([a.id]);
    expect((await j(await s.call('/admin/hours-pass'))).venues).toHaveLength(0); // claimed
    s.sqlite.prepare('DELETE FROM site_leases').run();
    await s.call('/admin/ingest', { body: ingestBody({ [a.id]: { prices: [], happyHours: [], status: 'ok' }, [b.id]: { prices: [], happyHours: [], status: 'unreachable' } }) }); // looked at: no hours found, still marked
    expect((await j(await s.call('/admin/hours-pass'))).venues).toHaveLength(0);
    expect((await s.call('/admin/hours-pass', { key: 'nope' })).status).toBe(403);
  });
});
