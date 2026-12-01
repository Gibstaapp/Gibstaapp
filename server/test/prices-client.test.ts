import { describe, expect, it } from 'vitest';
import type { BeerPrice } from '@gib/shared';
import { MAX_TILES, PARALLEL, makePrices, type PricesDeps } from '../../web/src/pricesApi.ts';

const price = (venueId: string, p = 5): BeerPrice => ({ id: `web:${venueId}:reg:Draft:${p}`, venueId, item: 'Draft', price: p, kind: 'regular', source: 'website', reportedAt: '2026-12-01T00:00:00Z' });
const result = (venueId: string) => ({ prices: [price(venueId)], happyHours: [], status: 'ok', fetchedAt: 1 });
const NEAR = { lat: 47.66, lng: -122.31 };

/**
 * A fake Worker that answers `perCall` new venues per request out of `all`, and reports the rest as pending,
 * recording every request and every time the page was told to look again.
 */
function setup(opts: { all?: string[]; perCall?: number; down?: boolean; status?: number } = {}) {
  const all = opts.all ?? [];
  const perCall = opts.perCall ?? 100;
  const served = new Set<string>();
  const requests: URL[] = [];
  let emits = 0, sleeps = 0;
  const deps: PricesDeps = {
    base: 'https://edge.example',
    now: () => 1_000,
    sleep: async () => { sleeps++; },
    emit: () => { emits++; },
    fetch: async (url) => {
      requests.push(new URL(url));
      if (opts.down) throw new Error('offline');
      if (opts.status) return new Response('x', { status: opts.status });
      const fresh = all.filter((v) => !served.has(v)).slice(0, perCall);
      const venues: Record<string, unknown> = {};
      for (const v of fresh) { served.add(v); venues[v] = result(v); }
      // The Worker reports every venue it has a result for (it does not know what this phone already holds).
      for (const v of served) venues[v] = result(v);
      const pending = all.filter((v) => !served.has(v));
      return new Response(JSON.stringify({ venues, pending, total: all.length, checked: served.size }), { status: 200 });
    },
  };
  return { prices: makePrices(deps), requests, get emits() { return emits; }, get sleeps() { return sleeps; } };
}

describe('on-demand prices on the phone', () => {
  it('asks for the squares around you, nearest places first, and keeps what comes back', async () => {
    const t = setup({ all: ['osm:node/1', 'osm:node/2'] });
    t.prices.start(['1_1', '1_2'], NEAR);
    await t.prices.idle();
    expect(t.requests.length).toBeLessThanOrEqual(PARALLEL); // the loops start side by side; everything is found at once, so that is all
    expect(t.requests.every((r) => r.searchParams.get('tiles') === '1_1,1_2')).toBe(true);
    expect(t.requests[0].searchParams.get('near')).toBe('47.6600,-122.3100');
    const s = t.prices.snapshot();
    expect(s.prices.map((p) => p.venueId).sort()).toEqual(['osm:node/1', 'osm:node/2']);
    expect(s.state).toMatchObject({ total: 2, checked: 2, running: false });
  });

  it('keeps asking while the Worker fills a few places per request, and stops when all are done', async () => {
    const t = setup({ all: Array.from({ length: 10 }, (_, i) => `osm:node/${i}`), perCall: 3 });
    t.prices.start(['1_1'], NEAR);
    await t.prices.idle();
    expect(t.requests.length).toBeLessThanOrEqual(10); // 3 + 3 + 3 + 1 new places across the loops, then it stops: nothing is pending
    expect(t.prices.snapshot().prices).toHaveLength(10);
    expect(t.prices.snapshot().state.running).toBe(false);
  });

  it('gives up after a few rounds that bring nothing new (a stuck Worker is not waited on forever)', async () => {
    const t = setup({ all: ['osm:node/1', 'osm:node/2'], perCall: 0 });
    t.prices.start(['1_1'], NEAR);
    await t.prices.idle();
    expect(t.requests.length).toBeLessThanOrEqual(PARALLEL * 3); // every loop gives up after 3 empty rounds
    expect(t.prices.snapshot().state.running).toBe(false);
  });

  it('a Worker that is down or errors is not retried in a storm, and never throws', async () => {
    for (const o of [{ down: true }, { status: 500 }, { status: 503 }]) {
      const t = setup(o);
      t.prices.start(['1_1'], NEAR);
      await t.prices.idle();
      expect(t.requests.length).toBeLessThanOrEqual(PARALLEL * 3);
      expect(t.prices.snapshot().prices).toEqual([]);
    }
  });

  it('the same squares are not priced twice at once, nor again right after', async () => {
    const t = setup({ all: ['osm:node/1'] });
    t.prices.start(['1_1', '1_2'], NEAR);
    t.prices.start(['1_2', '1_1'], NEAR); // same squares, other order, while running
    await t.prices.idle();
    const before = t.requests.length;
    t.prices.start(['1_1', '1_2'], NEAR); // again, just after it finished
    await t.prices.idle();
    expect(t.requests.length).toBe(before); // nothing new asked
    expect(before).toBeLessThanOrEqual(PARALLEL); // and the first run was one run (its loops side by side), not two
  });

  it('only says "look again" when something new arrived, or once when finished: it can never feed itself', async () => {
    const t = setup({ all: ['osm:node/1', 'osm:node/2', 'osm:node/3'], perCall: 1 });
    t.prices.start(['1_1'], NEAR);
    await t.prices.idle();
    const after = t.emits;
    expect(after).toBeLessThanOrEqual(3 + PARALLEL + 1); // a look for each new result, plus the one at the end
    // The page searching again (which calls start() again) must not cause more requests or more announcements.
    const requestsBefore = t.requests.length;
    for (let i = 0; i < 20; i++) t.prices.start(['1_1'], NEAR);
    await t.prices.idle();
    expect(t.requests.length).toBe(requestsBefore);
    expect(t.emits).toBe(after);
  });

  it('asks about at most 12 squares at a time, the ones it was given first', async () => {
    const tiles = Array.from({ length: 30 }, (_, i) => `1_${i}`);
    const t = setup({ all: ['osm:node/1'] });
    t.prices.start(tiles, NEAR);
    await t.prices.idle();
    expect(t.requests[0].searchParams.get('tiles')!.split(',')).toEqual(tiles.slice(0, MAX_TILES));
  });

  it('ignores answers it does not understand', async () => {
    const deps: PricesDeps = {
      base: 'https://edge.example', now: () => 1, sleep: async () => {}, emit: () => {},
      fetch: async () => new Response(JSON.stringify({ venues: { a: null, b: { prices: 'no' }, c: { prices: [], happyHours: [], status: 'ok' } }, pending: [] }), { status: 200 }),
    };
    const p = makePrices(deps);
    p.start(['1_1'], NEAR);
    await p.idle();
    expect(p.snapshot().prices).toEqual([]);
  });
});
