import { readFileSync } from 'node:fs';
import { READER_VERSION } from '../src/beer/site-fetch.ts';
import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import type { BeerVenue } from '@gib/shared';
import { handle, purge, type Env } from '../../worker/src/index.ts';
import { applySchema, d1FromSqlite } from '../../worker/src/d1-node.ts';
import { PRICE_LIMITS, parseNear, type PricesOptions } from '../../worker/src/prices.ts';
import type { FetchLike } from '../src/beer/site-fetch.ts';
import { tileId } from '../../shared/tiles.ts';

// On-demand prices (worker/src/prices.ts) against an in-memory SQLite standing in for D1, and recorded real pages
// standing in for the internet (server/test/fixtures/sites.json, the same pages the crawler's golden test uses).
const NOW = Date.UTC(2026, 10, 30, 20, 0);
const HOUR = 3_600_000, DAY = 24 * HOUR;
const pages = JSON.parse(readFileSync(new URL('./fixtures/sites.json', import.meta.url), 'utf8')) as Record<string, { status: number; type: string; body: string }>;
const byHref = new Map(Object.entries(pages).map(([k, v]) => [new URL(k).href, v]));

const EARLS: BeerVenue = { id: 'osm:node/9001', name: "Earl's on the Ave", kind: 'bar', lat: 47.6608, lng: -122.3133, website: 'https://www.earlsontheave.com/', source: 'osm' };
const T = tileId(EARLS.lat, EARLS.lng); // the square the test places live in
const SYNTH_PAGE = '<html><body>Welcome. Happy hour Monday-Friday 3pm-6pm $5 drafts</body></html>';

/** Bars with a website of their own (a made-up host each), all in square T, a little north of each other. */
const synth = (n: number, over: Partial<BeerVenue> = {}): BeerVenue => ({ id: `osm:node/${1000 + n}`, name: `Synth Bar ${n}`, kind: 'bar', lat: 47.66 + 0.0002 * n, lng: -122.3133, website: `https://synth${n}.example.com/`, source: 'osm', ...over });

function setup(opts: { schema?: boolean } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  if (opts.schema !== false) applySchema(sqlite);
  const env: Env = { DB: d1FromSqlite(sqlite, (sql) => hooks.onPrepare?.(sql)), IP_SALT: 'test-salt', ADMIN_KEY: 'admin-secret-key' };
  const hooks: { onPrepare?: (sql: string) => void } = {};
  const waits: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => { waits.push(p); } };
  const fetched: string[] = [];
  const state = { delay: 0, active: 0, maxActive: 0, byHost: new Map<string, number>(), maxByHost: new Map<string, number>(), failHosts: new Set<string>(), statusFor: new Map<string, number>(), bodies: new Map<string, string>() };
  const fakeFetch: FetchLike = async (url) => {
    const href = new URL(url).href;
    const host = new URL(url).hostname;
    fetched.push(href);
    state.active++; state.maxActive = Math.max(state.maxActive, state.active);
    state.byHost.set(host, (state.byHost.get(host) ?? 0) + 1);
    state.maxByHost.set(host, Math.max(state.maxByHost.get(host) ?? 0, state.byHost.get(host)!));
    try {
      if (state.delay) await new Promise((r) => setTimeout(r, state.delay));
      if (state.failHosts.has(host)) throw new Error('offline');
      const status = state.statusFor.get(host);
      const custom = state.bodies.get(host);
      if (status) return new Response('x', { status, headers: { 'content-type': 'text/html' } });
      if (custom !== undefined) return new Response(custom, { status: 200, headers: { 'content-type': 'text/html' } });
      const hit = byHref.get(href);
      if (hit) return new Response(hit.body, { status: hit.status, headers: { 'content-type': hit.type } });
      if (/\.example\.com$/.test(host)) return new Response(SYNTH_PAGE, { status: 200, headers: { 'content-type': 'text/html' } });
      return new Response('', { status: 404, headers: { 'content-type': 'text/html' } });
    } finally {
      state.active--; state.byHost.set(host, state.byHost.get(host)! - 1);
    }
  };
  const addPlaces = (venues: BeerVenue[], at = NOW) => {
    const by = new Map<string, BeerVenue[]>();
    for (const v of venues) (by.get(tileId(v.lat, v.lng)) ?? by.set(tileId(v.lat, v.lng), []).get(tileId(v.lat, v.lng))!).push(v);
    for (const [tile, list] of by) sqlite.prepare('INSERT INTO places (tile, json, fetched_at, venue_count) VALUES (?, ?, ?, ?)').run(tile, JSON.stringify(list), at, list.length);
  };
  type CallOpts = { near?: string; ip?: string; now?: number; origin?: string; query?: string; method?: string; limits?: PricesOptions["limits"]; clock?: () => number; fetch?: FetchLike };
  const call = (tiles: string, o: CallOpts = {}) =>
    handle(new Request(`https://w.test/prices?tiles=${tiles}${o.near ? `&near=${o.near}` : ''}${o.query ?? ''}`, { method: o.method ?? 'GET', headers: { 'CF-Connecting-IP': o.ip ?? '1.2.3.4', ...(o.origin ? { Origin: o.origin } : {}) } }), env, {
      now: o.now ?? NOW, cache: null, ctx, prices: { fetch: o.fetch ?? fakeFetch, limits: o.limits, clock: o.clock },
    });
  const settle = () => Promise.all(waits.splice(0));
  return { sqlite, env, hooks, fetched, state, fakeFetch, addPlaces, call, settle };
}
const json = async (r: Response) => (await r.json()) as any;
const rows = (s: ReturnType<typeof setup>, table: string) => s.sqlite.prepare(`SELECT * FROM ${table}`).all() as any[];
const beerPrices = (v: { prices: { category?: string }[] }) => v.prices.filter((p) => p.category !== 'food');

describe('on-demand prices: reading a place for the first time', () => {
  it("a cold request reads the website and answers with Earl's real prices", async () => {
    const s = setup();
    s.addPlaces([EARLS]);
    const res = await s.call(T);
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body).toMatchObject({ pending: [], total: 1, checked: 1 });
    const earls = body.venues[EARLS.id];
    expect(earls.status).toBe('ok');
    expect(beerPrices(earls).length).toBeGreaterThanOrEqual(15);
    expect(earls.happyHours).toEqual([]); // no real happy hour on Earl's pages (the old 1 PM - 12 AM "happy hour" was its opening hours)
    expect(earls.fetchedAt).toBe(NOW);
    expect(earls.needsBrowser).toBe(false);
    expect(earls.prices[0].venueId).toBe(EARLS.id);
    expect(s.fetched.length).toBeGreaterThan(0);
    expect(new Set(s.fetched.map((u) => new URL(u).hostname))).toEqual(new Set(['www.earlsontheave.com']));
    // Stored, lease given back, demand recorded.
    expect(rows(s, 'site_reads')).toMatchObject([{ venue_id: EARLS.id, tile: T, status: 'ok', needs_browser: 0, fetched_at: NOW }]);
    expect(rows(s, 'site_leases')).toEqual([]);
    expect(rows(s, 'site_demand')).toMatchObject([{ tile: T, requested_at: NOW, requests: 1 }]);
  });

  it('the second identical request makes zero website requests', async () => {
    const s = setup();
    s.addPlaces([EARLS]);
    const first = await json(await s.call(T));
    const before = s.fetched.length;
    const second = await json(await s.call(T));
    await s.settle();
    expect(s.fetched.length).toBe(before);
    expect(second.venues[EARLS.id]).toEqual(first.venues[EARLS.id]);
    expect(rows(s, 'site_demand')[0].requests).toBe(2);
  });

  it('only bars, breweries and restaurants with a website are read (not shops, not places without one)', async () => {
    const s = setup();
    s.addPlaces([synth(1), synth(2, { kind: 'store' }), synth(3, { website: undefined }), synth(4, { kind: 'brewery' }), synth(5, { kind: 'restaurant' })]);
    const body = await json(await s.call(T));
    expect(Object.keys(body.venues).sort()).toEqual([synth(1).id, synth(4).id, synth(5).id]);
    expect(body.total).toBe(3);
  });

  it('a tile the Worker has no places for contributes nothing (the phone asks for places first)', async () => {
    const s = setup();
    const body = await json(await s.call(T));
    expect(body).toEqual({ venues: {}, pending: [], total: 0, checked: 0 });
    expect(s.fetched).toEqual([]);
  });

  it('records that a site needs a real browser (built by JavaScript or a PDF menu)', async () => {
    const s = setup();
    s.addPlaces([synth(1), synth(2)]);
    s.state.bodies.set('synth1.example.com', '<html><body>Menu: <a href="/drinks.pdf">Drinks</a></body></html>');
    const body = await json(await s.call(T));
    expect(body.venues[synth(1).id].needsBrowser).toBe(true);
    expect(body.venues[synth(2).id].needsBrowser).toBe(false);
    expect(rows(s, 'site_reads').find((r) => r.venue_id === synth(1).id)!.needs_browser).toBe(1);
  });

  it('a place outside the U.S. and Athens is never read: its "$" menu would be stored as U.S. dollars', async () => {
    const s = setup();
    const toronto = synth(7, { lat: 43.65, lng: -79.38 }), athens = synth(8, { lat: 37.98, lng: 23.73 });
    s.addPlaces([toronto, athens]);
    const body = await json(await s.call('436_-794,379_237'));
    expect(body.venues[toronto.id].status).toBe('skipped');
    expect(body.venues[athens.id].status).toBe('skipped'); // this reader is dollars only. Athens menus come from the daily Athens step (refreshAthensMenus), not from here
    expect(s.fetched).toEqual([]);
  });

  it('a website that is a social page is recorded as skipped: no fetch, no cost', async () => {
    const s = setup();
    s.addPlaces([synth(1, { website: 'https://www.facebook.com/synthbar' }), synth(2, { website: 'http://192.168.1.5/' })]);
    const body = await json(await s.call(T, { limits: { readsPerIpHour: 0 } })); // even with the budget at zero
    expect(body.venues[synth(1).id].status).toBe('skipped');
    expect(body.venues[synth(2).id].status).toBe('skipped');
    expect(body.pending).toEqual([]);
    expect(s.fetched).toEqual([]);
    expect(rows(s, 'place_counters')).toEqual([]);
  });
});

describe('on-demand prices: sharing the work', () => {
  it('two simultaneous requests for the same cold place read it once', async () => {
    const s = setup();
    s.addPlaces([EARLS]);
    s.state.delay = 30; // the first read is still going when the second request arrives
    const [a, b] = await Promise.all([s.call(T), s.call(T, { ip: '5.6.7.8' })]);
    const [x, y] = [await json(a), await json(b)];
    const readers = [x, y].filter((r) => r.venues[EARLS.id]);
    const waiters = [x, y].filter((r) => !r.venues[EARLS.id]);
    expect(readers).toHaveLength(1);
    expect(waiters).toHaveLength(1);
    expect(waiters[0].pending).toEqual([EARLS.id]); // it does not wait; the phone asks again
    const oneRead = s.fetched.length;
    // Reading it alone costs the same number of requests.
    const alone = setup();
    alone.addPlaces([EARLS]);
    await alone.call(T);
    expect(oneRead).toBe(alone.fetched.length);
    // And the retry gets the stored result for free.
    const again = await json(await s.call(T));
    expect(again.venues[EARLS.id].status).toBe('ok');
    expect(s.fetched.length).toBe(oneRead);
  });

  it('requests that arrive together share a big city between them instead of fighting over the same nearest dozen', async () => {
    // The phone asks side by side. If each took the nearest 12 and only then tried the leases, all of them would pick the
    // same 12, one would win each lease and the rest would read almost nothing.
    const s = setup();
    s.addPlaces(Array.from({ length: 40 }, (_, i) => synth(i + 1)));
    s.state.delay = 20;
    const near = '47.66,-122.3133';
    const answers = await Promise.all([0, 1, 2, 3].map((i) => s.call(T, { near, ip: `9.9.9.${i}` }).then(json)));
    // Between them the four requests read 40 places... or at least far more than the 12 one request reads.
    const read = new Set(answers.flatMap((a) => Object.keys(a.venues)));
    expect(read.size).toBeGreaterThan(PRICE_LIMITS.readsPerRequest * 2);
    // And no place was read twice: not at the same moment (the leases), and not one after the other either (a request whose
    // list was made before another one finished reading a place must notice the stored result and skip it).
    const homepages = s.fetched.filter((u) => /^https:\/\/synth\d+\.example\.com\/$/.test(u));
    expect(new Set(homepages).size).toBe(homepages.length);
    const perHost = [...s.state.maxByHost.values()];
    expect(Math.max(...perHost)).toBe(1);
    expect(rows(s, 'site_reads').length).toBe(read.size);
    // Each request stops once it has read its dozen (it does not read the whole city by itself).
    for (const a of answers) expect(Object.keys(a.venues).length).toBeLessThanOrEqual(PRICE_LIMITS.readsPerRequest + PRICE_LIMITS.concurrency);
  });

  it('a lease somebody else holds means pending, not waiting and not reading', async () => {
    const s = setup();
    s.addPlaces([EARLS]);
    s.sqlite.prepare('INSERT INTO site_leases (venue_id, until) VALUES (?, ?)').run(EARLS.id, NOW + 30_000);
    const body = await json(await s.call(T));
    expect(body.pending).toEqual([EARLS.id]);
    expect(body.checked).toBe(0);
    expect(s.fetched).toEqual([]);
    // A lease that ran out is taken over.
    const later = await json(await s.call(T, { now: NOW + 61_000 }));
    expect(later.venues[EARLS.id].status).toBe('ok');
  });

  it('two places on one host are never read at the same moment (chains share a website)', async () => {
    const s = setup();
    s.addPlaces([synth(1, { website: 'https://chain.example.com/a' }), synth(2, { website: 'https://chain.example.com/b' }), synth(3, { website: 'https://chain.example.com/c' }), synth(4), synth(5), synth(6)]);
    s.state.delay = 15;
    const body = await json(await s.call(T));
    expect(body.checked).toBe(6);
    expect(s.state.maxByHost.get('chain.example.com')).toBe(1);
    expect(s.state.maxActive).toBeGreaterThan(1); // other places did overlap
    expect(s.state.maxActive).toBeLessThanOrEqual(PRICE_LIMITS.concurrency * 2);
  });
});

describe('on-demand prices: budgets', () => {
  it('reads at most 12 places per request; the rest are pending and come next time', async () => {
    const s = setup();
    s.addPlaces(Array.from({ length: 20 }, (_, i) => synth(i)));
    const first = await json(await s.call(T));
    expect(first.checked).toBe(12);
    expect(first.pending).toHaveLength(8);
    expect(first.total).toBe(20);
    expect(first.venues && Object.keys(first.venues)).toHaveLength(12);
    const second = await json(await s.call(T));
    expect(second.checked).toBe(20);
    expect(second.pending).toEqual([]);
  });

  it('stops starting new places once the time budget is spent, and returns what finished', async () => {
    const s = setup();
    s.addPlaces(Array.from({ length: 6 }, (_, i) => synth(i)));
    let t = 0; // a hand-moved clock: every page fetched takes 25 s of it
    const body = await json(await s.call(T, {
      limits: { concurrency: 1 }, clock: () => t,
      fetch: async (url, init) => { t += 25_000; return s.fakeFetch(url, init); },
    }));
    expect(body.checked).toBe(1); // the first took 25 s; none was started after that
    expect(body.pending).toHaveLength(5);
    // With the budget not spent, the same request reads them all.
    const fast = await json(await s.call(T, { limits: { concurrency: 1 }, clock: () => 0, now: NOW + 1 }));
    expect(fast.checked).toBe(6);
  });

  it('reads the places nearest to the searcher first', async () => {
    const s = setup();
    s.addPlaces(Array.from({ length: 20 }, (_, i) => synth(i)));
    const at = synth(15);
    const body = await json(await s.call(T, { near: `${at.lat},${at.lng}`, limits: { readsPerRequest: 3 } }));
    expect(Object.keys(body.venues).sort()).toEqual([synth(14).id, synth(15).id, synth(16).id].sort());
    expect(Object.keys(body.venues)[0]).toBe(synth(15).id); // and the answer lists nearest first
    expect(body.pending).toHaveLength(17);
  });

  it('a bad or missing "near" is just ignored', async () => {
    expect(parseNear('47.6,-122.3')).toEqual({ lat: 47.6, lng: -122.3 });
    expect(parseNear('abc')).toBeNull();
    expect(parseNear('99,0')).toBeNull();
    expect(parseNear(null)).toBeNull();
    const s = setup();
    s.addPlaces([synth(1), synth(2)]);
    expect((await json(await s.call(T, { near: 'nonsense' }))).checked).toBe(2);
  });
});

describe('on-demand prices: stale and failing sites', () => {
  it('a recent result read by older parsing rules is renewed too, so a parser fix reaches places already read', async () => {
    const s = setup();
    s.addPlaces([synth(1)]);
    const recent = (v?: number) => JSON.stringify({ ...(v ? { v } : {}), prices: [{ id: 'web:osm:node/1001:reg:Old:5', venueId: synth(1).id, item: 'Old Lager', price: 5, kind: 'regular', source: 'website', reportedAt: 'x' }], happyHours: [] });
    const put = (json: string) => s.sqlite.prepare('INSERT OR REPLACE INTO site_reads (venue_id, tile, json, status, needs_browser, fetched_at) VALUES (?, ?, ?, ?, ?, ?)').run(synth(1).id, T, json, 'ok', 0, NOW - 1000);
    put(recent()); // no version = read before versions existed
    const body = await json(await s.call(T));
    expect(body.venues[synth(1).id].prices[0].item).toBe('Old Lager'); // still served at once
    await s.settle();
    expect(s.fetched.length).toBeGreaterThan(0); // and read again
    expect(JSON.parse(rows(s, 'site_reads')[0].json).v).toBe(READER_VERSION);
    const before = s.fetched.length;
    put(recent(READER_VERSION)); // current version and recent: left alone
    await s.call(T); await s.settle();
    expect(s.fetched.length).toBe(before);
  });

  it('a result past its date is served at once, and one background read renews it', async () => {
    const s = setup();
    s.addPlaces([synth(1)]);
    const old = { prices: [{ id: 'web:osm:node/1001:reg:Old:5', venueId: synth(1).id, item: 'Old Lager', price: 5, kind: 'regular', source: 'website', reportedAt: 'x' }], happyHours: [] };
    s.sqlite.prepare('INSERT INTO site_reads (venue_id, tile, json, status, needs_browser, fetched_at) VALUES (?, ?, ?, ?, ?, ?)').run(synth(1).id, T, JSON.stringify(old), 'ok', 0, NOW - 8 * DAY);
    s.state.delay = 150; // a read takes a while: the answer must not wait for it
    const t0 = Date.now();
    const body = await json(await s.call(T));
    expect(Date.now() - t0).toBeLessThan(120); // not held up
    expect(body.venues[synth(1).id].prices[0].item).toBe('Old Lager');
    expect(body.pending).toEqual([]);
    await s.settle();
    expect(s.fetched.length).toBeGreaterThan(0);
    const row = rows(s, 'site_reads')[0];
    expect(row.fetched_at).toBe(NOW);
    expect(JSON.parse(row.json).prices.map((p: { item: string }) => p.item)).not.toContain('Old Lager');
    // Fresh again: the next request reads nothing.
    const before = s.fetched.length;
    await s.call(T); await s.settle();
    expect(s.fetched.length).toBe(before);
  });

  it('a fresh result (inside its week) is not read again', async () => {
    const s = setup();
    s.addPlaces([synth(1)]);
    await s.call(T);
    const before = s.fetched.length;
    await s.call(T, { now: NOW + 6 * DAY }); await s.settle();
    expect(s.fetched.length).toBe(before);
    await s.call(T, { now: NOW + 8 * DAY }); await s.settle();
    expect(s.fetched.length).toBeGreaterThan(before);
  });

  it('a site that does not answer does not break the request, and is not retried for a day', async () => {
    const s = setup();
    s.addPlaces([synth(1), synth(2)]);
    s.state.failHosts.add('synth1.example.com');
    const res = await s.call(T);
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.venues[synth(1).id]).toMatchObject({ status: 'unreachable', prices: [], happyHours: [] });
    expect(body.venues[synth(2).id].status).toBe('ok');
    const before = s.fetched.filter((u) => u.includes('synth1')).length;
    expect(before).toBeGreaterThan(0);
    await s.call(T, { now: NOW + 20 * HOUR }); await s.settle();
    expect(s.fetched.filter((u) => u.includes('synth1')).length).toBe(before); // inside its day
    await s.call(T, { now: NOW + 26 * HOUR }); await s.settle();
    expect(s.fetched.filter((u) => u.includes('synth1')).length).toBeGreaterThan(before); // a day later: tried again
  });

  it('a good stored read is kept when its renewal fails (site down), and the retry waits the usual day', async () => {
    const s = setup();
    s.addPlaces([synth(1)]);
    const old = { v: READER_VERSION, prices: [{ id: 'web:osm:node/1001:reg:Keep:5', venueId: synth(1).id, item: 'Keep Lager', price: 5, kind: 'regular', source: 'website', reportedAt: 'x' }], happyHours: [] };
    s.sqlite.prepare('INSERT INTO site_reads (venue_id, tile, json, status, needs_browser, fetched_at) VALUES (?, ?, ?, ?, ?, ?)').run(synth(1).id, T, JSON.stringify(old), 'ok', 0, NOW - 8 * DAY);
    s.state.failHosts.add('synth1.example.com');
    const body = await json(await s.call(T)); await s.settle();
    expect(body.venues[synth(1).id].prices[0].item).toBe('Keep Lager');
    const row = rows(s, 'site_reads')[0];
    expect(row.status).toBe('ok');
    expect(JSON.parse(row.json).prices[0].item).toBe('Keep Lager');
    const tried = s.fetched.filter((u) => u.includes('synth1')).length;
    await s.call(T, { now: NOW + 20 * HOUR }); await s.settle();
    expect(s.fetched.filter((u) => u.includes('synth1')).length).toBe(tried); // inside the day: not tried again
    await s.call(T, { now: NOW + 26 * HOUR }); await s.settle();
    expect(s.fetched.filter((u) => u.includes('synth1')).length).toBeGreaterThan(tried);
    expect(JSON.parse(rows(s, 'site_reads')[0].json).prices[0].item).toBe('Keep Lager');
  });

  it('a site that turns visitors away is remembered for six hours (many "refusals" are only a burst tripping a rate limit)', async () => {
    const s = setup();
    s.addPlaces([synth(1)]);
    s.state.statusFor.set('synth1.example.com', 403);
    expect((await json(await s.call(T))).venues[synth(1).id].status).toBe('refused');
    const before = s.fetched.length;
    await s.call(T, { now: NOW + 5 * HOUR }); await s.settle();
    expect(s.fetched.length).toBe(before);
    await s.call(T, { now: NOW + 7 * HOUR }); await s.settle();
    expect(s.fetched.length).toBeGreaterThan(before);
  });

  it('a failure inside a read (the database refusing the write) is not stored, gives the lease back, and never fails the request', async () => {
    const s = setup();
    s.addPlaces([synth(1), synth(2)]);
    s.hooks.onPrepare = (sql) => { if (sql.includes('INSERT INTO site_reads')) throw new Error('disk full'); };
    const res = await s.call(T);
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.pending.sort()).toEqual([synth(1).id, synth(2).id].sort());
    expect(rows(s, 'site_reads')).toEqual([]);
    expect(rows(s, 'site_leases')).toEqual([]);
    s.hooks.onPrepare = undefined;
    expect((await json(await s.call(T))).checked).toBe(2); // fine next time
  });
});

describe('on-demand prices: cost limits', () => {
  it('per network address per hour: reads stop at the limit, cached results are still served', async () => {
    const s = setup();
    s.addPlaces(Array.from({ length: 5 }, (_, i) => synth(i)));
    const first = await json(await s.call(T, { limits: { readsPerIpHour: 2 } }));
    expect(first.checked).toBe(2);
    expect(first.pending).toHaveLength(3);
    const reads = s.fetched.length;
    const second = await json(await s.call(T, { limits: { readsPerIpHour: 2 } }));
    expect(second.checked).toBe(2); // the two read before are served
    expect(second.pending).toHaveLength(3);
    expect(s.fetched.length).toBe(reads); // nothing more was read: the address is used up
    // Another address, or the next hour, gets its own allowance.
    expect((await json(await s.call(T, { limits: { readsPerIpHour: 2 }, ip: '9.9.9.9' }))).checked).toBe(4);
    expect((await json(await s.call(T, { limits: { readsPerIpHour: 2 }, now: NOW + HOUR + 1 }))).checked).toBe(5);
  });

  it('per day in total: when the whole day is used up nobody reads more, but everything stored is still served', async () => {
    const s = setup();
    s.addPlaces(Array.from({ length: 5 }, (_, i) => synth(i)));
    expect((await json(await s.call(T, { limits: { readsPerDay: 3 } }))).checked).toBe(3);
    const reads = s.fetched.length;
    const other = await json(await s.call(T, { limits: { readsPerDay: 3 }, ip: '8.8.8.8' }));
    expect(other.checked).toBe(3);
    expect(other.pending).toHaveLength(2);
    expect(s.fetched.length).toBe(reads);
    // The next day counts afresh.
    expect((await json(await s.call(T, { limits: { readsPerDay: 3 }, now: NOW + DAY, ip: '8.8.8.8' }))).checked).toBe(5);
  });

  it('the address allowance is spent before the day\'s, so one address cannot drain the day', async () => {
    const s = setup();
    s.addPlaces(Array.from({ length: 6 }, (_, i) => synth(i)));
    await s.call(T, { limits: { readsPerIpHour: 1, readsPerDay: 10 } });
    await s.call(T, { limits: { readsPerIpHour: 1, readsPerDay: 10 } });
    const day = rows(s, 'place_counters').find((r) => String(r.key).startsWith('rday:'));
    expect(day.n).toBe(1);
  });
});

describe('on-demand prices: what the request may and may not do', () => {
  it('never fetches an address taken from the request', async () => {
    const s = setup();
    s.addPlaces([EARLS]);
    const query = `&website=${encodeURIComponent('https://evil.example.org/steal')}&url=${encodeURIComponent('https://evil.example.org/x')}&venue=osm:node/1&path=/etc/passwd`;
    const res = await s.call(T, { query });
    expect(res.status).toBe(200);
    expect(s.fetched.length).toBeGreaterThan(0);
    expect(s.fetched.every((u) => new URL(u).hostname === 'www.earlsontheave.com')).toBe(true);
    // A place that is not stored cannot be asked for by id either.
    const s2 = setup();
    const unknown = await json(await s2.call(T, { query: `&venue=${encodeURIComponent(EARLS.id)}&website=${encodeURIComponent(EARLS.website!)}` }));
    expect(unknown.total).toBe(0);
    expect(s2.fetched).toEqual([]);
  });

  it('checks the map squares like /places', async () => {
    const s = setup();
    expect((await s.call('nope')).status).toBe(400);
    expect((await s.call('1_1,2_2,3_3,4_4,5_5,6_6,7_7,8_8,9_9,10_10,11_11,12_12,13_13')).status).toBe(400);
    expect((await s.call('9999_1')).status).toBe(400); // outside the world's map
    expect((await s.call('')).status).toBe(200);
    expect(await json(await s.call(''))).toEqual({ venues: {}, pending: [], total: 0, checked: 0 });
    // Twelve is fine; the same square twice counts once.
    expect((await s.call(`${T},${T}`)).status).toBe(200);
  });

  it('answers cross-origin calls from the website and local development only', async () => {
    const s = setup();
    s.addPlaces([synth(1)]);
    expect((await s.call(T, { origin: 'https://evil.example.org' })).status).toBe(403);
    const ok = await s.call(T, { origin: 'https://gibstaapp.github.io' });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('Access-Control-Allow-Origin')).toBe('https://gibstaapp.github.io');
    expect((await s.call(T, { origin: 'http://localhost:5173' })).status).toBe(200);
    const pre = await handle(new Request('https://w.test/prices', { method: 'OPTIONS', headers: { Origin: 'https://gibstaapp.github.io' } }), s.env, { cache: null });
    expect(pre.status).toBe(204);
  });

  it('is GET only', async () => {
    const s = setup();
    expect((await s.call(T, { method: 'POST' })).status).toBe(404);
  });

  it('caches a complete answer for five minutes and one with pending places for five seconds', async () => {
    const s = setup();
    s.addPlaces(Array.from({ length: 14 }, (_, i) => synth(i)));
    expect((await s.call(T)).headers.get('Cache-Control')).toBe('public, max-age=5');
    expect((await s.call(T)).headers.get('Cache-Control')).toBe('public, max-age=300');
  });

  it('returns at most 600 places with nothing to show in one answer, nearest first, and still counts them all', async () => {
    const s = setup();
    for (const n of [1, 2, 3]) s.state.bodies.set(`synth${n}.example.com`, '<html><body>Welcome</body></html>'); // read fine, nothing on the page
    s.addPlaces([synth(1), synth(2), synth(3)]);
    await s.call(T);
    const body = await json(await s.call(T, { limits: { maxReturned: 2 }, near: `${synth(3).lat},${synth(3).lng}` }));
    expect(Object.keys(body.venues)).toEqual([synth(3).id, synth(2).id]);
    expect(body.checked).toBe(3);
  });

  it('always returns places that have a price or happy hour, even past the 600 limit (a dense city cut them off)', async () => {
    const s = setup();
    s.state.bodies.set('synth1.example.com', '<html><body>Welcome</body></html>'); // nearest to the phone, nothing to show
    s.addPlaces([synth(1), synth(2), synth(3)]); // 2 and 3 have a happy hour (the default test page)
    await s.call(T);
    const body = await json(await s.call(T, { limits: { maxReturned: 1 }, near: `${synth(1).lat},${synth(1).lng}` }));
    expect(Object.keys(body.venues).sort()).toEqual([synth(2).id, synth(3).id].sort());
    expect(body.checked).toBe(3);
  });

  it('says so, readably, when the tables are missing (deployed before schema.sql was run again)', async () => {
    const s = setup({ schema: false });
    const res = await s.call(T);
    expect(res.status).toBe(503);
    expect((await json(res)).error).toMatch(/schema\.sql/);
    expect(res.headers.get('Retry-After')).toBe('60');
  });
});

describe('on-demand prices: clean-up', () => {
  it('the nightly job drops old results, old demand and leases that ran out', async () => {
    const s = setup();
    const ins = s.sqlite.prepare('INSERT INTO site_reads (venue_id, tile, json, status, needs_browser, fetched_at) VALUES (?, ?, ?, ?, ?, ?)');
    ins.run('osm:node/1', T, '{}', 'ok', 0, NOW - 61 * DAY);
    ins.run('osm:node/2', T, '{}', 'ok', 0, NOW - 59 * DAY);
    s.sqlite.prepare('INSERT INTO site_leases (venue_id, until) VALUES (?, ?)').run('osm:node/1', NOW - 1);
    s.sqlite.prepare('INSERT INTO site_leases (venue_id, until) VALUES (?, ?)').run('osm:node/2', NOW + 60_000);
    s.sqlite.prepare('INSERT INTO site_demand (tile, requested_at, requests) VALUES (?, ?, ?)').run('1_1', NOW - 61 * DAY, 3);
    s.sqlite.prepare('INSERT INTO site_demand (tile, requested_at, requests) VALUES (?, ?, ?)').run('2_2', NOW - DAY, 3);
    await purge(s.env, NOW);
    expect(rows(s, 'site_reads').map((r) => r.venue_id)).toEqual(['osm:node/2']);
    expect(rows(s, 'site_leases').map((r) => r.venue_id)).toEqual(['osm:node/2']);
    expect(rows(s, 'site_demand').map((r) => r.tile)).toEqual(['2_2']);
  });
});
