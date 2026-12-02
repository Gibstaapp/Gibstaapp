import { describe, expect, it } from 'vitest';
import type { BeerVenue } from '@gib/shared';
import { CHUNK, makePlaces, type PlacesDeps } from '../../web/src/placesApi.ts';
import type { CachedTile } from '../../web/src/areaCache.ts';

const DAY = 86_400_000;
const venue = (id: string, name = id): BeerVenue => ({ id, name, kind: 'bar', lat: 32.8, lng: -117.2, source: 'osm' });

/** A fake Worker plus a fake phone: records every request and every saved square. */
function setup(opts: { tiles?: Record<string, BeerVenue[]>; pendingRounds?: number; down?: boolean; disk?: CachedTile[]; now?: number } = {}) {
  const requests: string[][] = [];
  const saved: CachedTile[] = [];
  const sleeps: number[] = [];
  let rounds = opts.pendingRounds ?? 0;
  const now = opts.now ?? 1_700_000_000_000;
  const deps: PlacesDeps = {
    base: 'https://edge.example',
    now: () => now,
    sleep: async (ms) => { sleeps.push(ms); },
    cache: { load: async (ids) => (opts.disk ?? []).filter((t) => ids.includes(t.id)), save: async (rows) => { saved.push(...rows); } },
    fetch: async (url) => {
      const ids = decodeURIComponent(new URL(url).searchParams.get('tiles') ?? '').split(',');
      requests.push(ids);
      if (opts.down) throw new Error('offline');
      const tiles: Record<string, { venues: BeerVenue[]; fetchedAt: number }> = {};
      const pending: string[] = [];
      for (const id of ids) {
        if (rounds > 0) { pending.push(id); continue; }
        tiles[id] = { venues: opts.tiles?.[id] ?? [], fetchedAt: now };
      }
      rounds = Math.max(0, rounds - 1);
      return new Response(JSON.stringify({ tiles, pending }), { status: 200 });
    },
  };
  return { places: makePlaces(deps), requests, saved, sleeps };
}

describe('places from the edge cache', () => {
  it('asks the Worker for squares it has not got, and keeps them on the phone', async () => {
    const { places, requests, saved } = setup({ tiles: { '1_1': [venue('osm:node/1')], '1_2': [venue('osm:node/2')] } });
    const r = await places.tilesVenues(['1_1', '1_2']);
    expect(r.venues.map((v) => v.id).sort()).toEqual(['osm:node/1', 'osm:node/2']);
    expect(r).toMatchObject({ pending: [], failed: false, fromNetwork: true });
    expect(requests).toEqual([['1_1', '1_2']]);
    expect(saved.map((t) => t.id).sort()).toEqual(['1_1', '1_2']);
  });

  it('a second search for the same squares makes no request', async () => {
    const { places, requests } = setup({ tiles: { '1_1': [venue('osm:node/1')] } });
    await places.tilesVenues(['1_1']);
    const again = await places.tilesVenues(['1_1']);
    expect(again.venues).toHaveLength(1);
    expect(again.fromNetwork).toBe(false);
    expect(requests).toHaveLength(1);
  });

  it('squares saved on the phone earlier are used without a request', async () => {
    const now = 1_700_000_000_000;
    const { places, requests } = setup({ now, disk: [{ id: '1_1', fetchedAt: now - DAY, venues: [venue('osm:node/9')] }] });
    const r = await places.tilesVenues(['1_1']);
    expect(r.venues.map((v) => v.id)).toEqual(['osm:node/9']);
    expect(r.fromNetwork).toBe(false);
    expect(requests).toEqual([]);
  });

  it('a square over a week old is used at once and refreshed quietly', async () => {
    const now = 1_700_000_000_000;
    const { places, requests, saved } = setup({ now, tiles: { '1_1': [venue('osm:node/new')] }, disk: [{ id: '1_1', fetchedAt: now - 10 * DAY, venues: [venue('osm:node/old')] }] });
    const r = await places.tilesVenues(['1_1']);
    expect(r.venues.map((v) => v.id)).toEqual(['osm:node/old']); // not held up by the refresh
    expect(r.fromNetwork).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(requests).toEqual([['1_1']]);
    expect(saved.map((t) => t.venues[0].id)).toEqual(['osm:node/new']);
  });

  it('squares the Worker is still filling are tried once more, then reported as pending', async () => {
    const one = setup({ tiles: { '1_1': [venue('osm:node/1')] }, pendingRounds: 1 });
    const done = await one.places.tilesVenues(['1_1']);
    expect(done).toMatchObject({ pending: [], failed: false });
    expect(one.requests).toHaveLength(2);
    expect(one.sleeps).toHaveLength(1);

    const stuck = setup({ tiles: { '1_1': [venue('osm:node/1')] }, pendingRounds: 5 });
    const r = await stuck.places.tilesVenues(['1_1']);
    expect(r).toMatchObject({ pending: ['1_1'], failed: false, venues: [] });
    expect(stuck.requests).toHaveLength(2); // one retry, not a loop
  });

  it('keeps asking for the rest while the Worker fills a few squares per request, and stops when nothing new comes', async () => {
    const ids = Array.from({ length: 8 }, (_, i) => `1_${i}`);
    const served = new Set<string>();
    const requests: string[][] = [];
    const deps: PlacesDeps = {
      base: 'https://edge.example', now: () => 1, sleep: async () => {},
      cache: { load: async () => [], save: async () => {} },
      fetch: async (url) => {
        const asked = decodeURIComponent(new URL(url).searchParams.get('tiles') ?? '').split(',');
        requests.push(asked);
        const tiles: Record<string, { venues: BeerVenue[]; fetchedAt: number }> = {};
        for (const id of asked.filter((a) => !served.has(a)).slice(0, 3)) { served.add(id); tiles[id] = { venues: [venue(`osm:node/${id}`)], fetchedAt: 1 }; } // three new squares a request
        return new Response(JSON.stringify({ tiles }), { status: 200 });
      },
    };
    const r = await makePlaces(deps).tilesVenues(ids);
    expect(r.pending).toEqual([]);
    expect(r.venues).toHaveLength(8);
    expect(requests.map((q) => q.length)).toEqual([8, 5, 2]); // each round asks only for what is still missing

    // A service that never makes progress is given up on after one empty round (covered above: pendingRounds 5).
  });

  it('gives up after a few rounds even if it keeps trickling', async () => {
    const ids = Array.from({ length: 30 }, (_, i) => `1_${i}`);
    const served = new Set<string>();
    let calls = 0;
    const deps: PlacesDeps = {
      base: 'https://edge.example', now: () => 1, sleep: async () => {},
      cache: { load: async () => [], save: async () => {} },
      fetch: async (url) => {
        calls++;
        const asked = decodeURIComponent(new URL(url).searchParams.get('tiles') ?? '').split(',');
        const tiles: Record<string, { venues: BeerVenue[]; fetchedAt: number }> = {};
        for (const id of asked.filter((a) => !served.has(a)).slice(0, 1)) { served.add(id); tiles[id] = { venues: [], fetchedAt: 1 }; } // one square per request, forever
        return new Response(JSON.stringify({ tiles }), { status: 200 });
      },
    };
    const r = await makePlaces(deps).tilesVenues(ids);
    expect(r.pending.length).toBeGreaterThan(0);
    expect(calls).toBeLessThan(30); // bounded: the first round (3 chunks) + at most 4 retry rounds
  });

  it('a Worker that does not answer is reported as failed, so the caller can ask OpenStreetMap', async () => {
    const { places, requests } = setup({ down: true });
    const r = await places.tilesVenues(['1_1', '1_2']);
    expect(r).toMatchObject({ failed: true, venues: [], pending: ['1_1', '1_2'] });
    expect(requests).toHaveLength(1); // no retry storm against a dead service
  });

  it('splits a big search into requests of at most 12 squares', async () => {
    const ids = Array.from({ length: 30 }, (_, i) => `1_${i}`);
    const { places, requests } = setup();
    await places.tilesVenues(ids);
    expect(requests.map((r) => r.length)).toEqual([CHUNK, CHUNK, 6]);
    expect(requests.flat().sort()).toEqual([...ids].sort());
  });

  it('two searches at the same moment share one request', async () => {
    const { places, requests } = setup({ tiles: { '1_1': [venue('osm:node/1')] } });
    const [a, b] = await Promise.all([places.tilesVenues(['1_1']), places.tilesVenues(['1_1'])]);
    expect(a.venues).toHaveLength(1);
    expect(b.venues).toHaveLength(1);
    expect(requests).toHaveLength(1);
  });

  it('ignores squares and places the Worker should not have sent', async () => {
    const deps: PlacesDeps = {
      base: 'https://edge.example', now: () => 1, sleep: async () => {},
      cache: { load: async () => [], save: async () => {} },
      fetch: async () => new Response(JSON.stringify({ tiles: { '9_9': { venues: [venue('x')] }, '1_1': { venues: [venue('osm:node/1'), { id: 5 }, null, { id: 'bad', name: 'No spot' }] } } }), { status: 200 }),
    };
    const r = await makePlaces(deps).tilesVenues(['1_1']);
    expect(r.venues.map((v) => v.id)).toEqual(['osm:node/1']); // 9_9 was not asked for; broken entries dropped
  });

  it('a Worker error (not just a dropped connection) counts as not answering', async () => {
    const deps: PlacesDeps = {
      base: 'https://edge.example', now: () => 1, sleep: async () => {},
      cache: { load: async () => [], save: async () => {} },
      fetch: async () => new Response('boom', { status: 500 }),
    };
    expect(await makePlaces(deps).tilesVenues(['1_1'])).toMatchObject({ failed: true });
  });
});

describe('the nearest squares', () => {
  /** A Worker where each square is answered only when the test says so. */
  function held() {
    const requests: string[] = [];
    const release = new Map<string, (venues: BeerVenue[] | null) => void>();
    const now = 1_700_000_000_000;
    const places = makePlaces({
      base: 'https://edge.example', now: () => now, sleep: async () => {},
      cache: { load: async () => [], save: async () => {} },
      fetch: (url) => new Promise<Response>((resolve) => {
        const id = decodeURIComponent(new URL(url).searchParams.get('tiles') ?? '');
        requests.push(id);
        release.set(id, (venues) => resolve(new Response(JSON.stringify(venues ? { tiles: { [id]: { venues, fetchedAt: now } }, pending: [] } : { tiles: {}, pending: [id] }), { status: 200 })));
      }),
    });
    const answer = async (id: string, venues: BeerVenue[] | null) => { release.get(id)!(venues); release.delete(id); await tick(); };
    return { places, requests, answer };
  }
  const tick = () => new Promise((r) => setTimeout(r, 5));

  it('answers as soon as one square has places, and says when each later one arrives', async () => {
    const w = held();
    let more = 0;
    const first = w.places.firstTiles(['1_1', '1_2'], () => { more++; });
    await tick();
    expect(w.requests).toEqual(['1_1', '1_2']); // one request per square
    await w.answer('1_2', [venue('osm:node/2')]);
    const r = await first;
    expect(r).toMatchObject({ loading: ['1_1'], pending: [], failed: false, fromNetwork: true });
    expect(r.venues.map((v) => v.id)).toEqual(['osm:node/2']);
    expect(more).toBe(0);
    await w.answer('1_1', [venue('osm:node/1')]);
    await r.done;
    expect(more).toBe(1);
  });

  it('an empty square is not enough to answer with', async () => {
    const w = held();
    let answered = false;
    const first = w.places.firstTiles(['1_1', '1_2'], () => {}).then((r) => { answered = true; return r; });
    await tick();
    await w.answer('1_1', []);
    expect(answered).toBe(false);
    await w.answer('1_2', [venue('osm:node/2')]);
    expect((await first).loading).toEqual([]);
  });

  it('searches made while a square is loading share its request and announce it once', async () => {
    const w = held();
    let more = 0;
    const a = w.places.firstTiles(['1_1', '1_2'], () => { more++; });
    await tick();
    await w.answer('1_1', [venue('osm:node/1')]);
    await a;
    const b = await w.places.firstTiles(['1_1', '1_2'], () => { more++; });
    expect(b.loading).toEqual(['1_2']);
    expect(w.requests).toEqual(['1_1', '1_2']);
    await w.answer('1_2', [venue('osm:node/2')]);
    expect(more).toBe(1);
  });

  it('a square that could not be got is not waited for again for a minute', async () => {
    const w = held();
    let more = 0;
    const a = w.places.firstTiles(['1_1', '1_2'], () => { more++; });
    await tick();
    await w.answer('1_1', [venue('osm:node/1')]);
    await a;
    await w.answer('1_2', null); // still being filled...
    await w.answer('1_2', null); // ...and again on the retry
    expect(w.requests).toHaveLength(4); // the quiet follow-up has started
    const b = await w.places.firstTiles(['1_1', '1_2'], () => {});
    expect(b).toMatchObject({ loading: [], pending: ['1_2'] });
    expect(w.requests).toHaveLength(4); // answered at once, no extra request
    more = 0;
    await w.answer('1_2', [venue('osm:node/2')]); // the follow-up gets it
    await tick();
    expect(more).toBe(1);
    const c = await w.places.firstTiles(['1_1', '1_2'], () => {});
    expect(c).toMatchObject({ loading: [], pending: [] });
    expect(c.venues).toHaveLength(2);
  });

  it('the quiet follow-up stops after a few tries', async () => {
    const stuck = setup({ pendingRounds: 50 });
    await stuck.places.firstTiles(['1_1'], () => {});
    await tick();
    expect(stuck.requests.length).toBeLessThanOrEqual(8); // first ask and retry, then three follow-ups
    const after = stuck.requests.length;
    await tick();
    expect(stuck.requests.length).toBe(after);
  });

  it('squares the phone already has are never reported as loading', async () => {
    const { places, requests } = setup({ tiles: { '1_1': [venue('osm:node/1')], '1_2': [venue('osm:node/2')] } });
    await places.tilesVenues(['1_1', '1_2']);
    let more = 0;
    const r = await places.firstTiles(['1_1', '1_2'], () => { more++; });
    await tick();
    expect(r).toMatchObject({ loading: [], pending: [], fromNetwork: false });
    expect(r.venues).toHaveLength(2);
    expect(more).toBe(0);
    expect(requests).toHaveLength(1);
  });

  it('a server that does not answer is reported as failed', async () => {
    const down = setup({ down: true });
    const r = await down.places.firstTiles(['1_1', '1_2'], () => {});
    expect(r).toMatchObject({ failed: true, loading: [], venues: [] });
  });
});

