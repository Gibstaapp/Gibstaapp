import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchOsmVenues } from '../src/beer/osm.ts';

const AREA = { lat: 32.85, lng: -117.2, miles: 5 };
const GOOD = JSON.stringify({ elements: [{ type: 'node', id: 1, lat: 32.85, lon: -117.2, tags: { name: 'Pete\'s Place', amenity: 'bar' } }] });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A fake fetch: each call (in order) answers with the next scripted reply after its delay. */
function fakeFetch(script: { status: number; body: string; delay?: number }[]) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { signal?: AbortSignal }) => {
    const step = script[calls.length] ?? script[script.length - 1];
    calls.push(String(url));
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, step.delay ?? 0);
      init?.signal?.addEventListener('abort', () => { clearTimeout(t); reject(Object.assign(new Error('aborted'), { name: 'AbortError' })); });
    });
    return new Response(step.body, { status: step.status });
  }));
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('asking the map servers', () => {
  it('one after another by default: the second is only asked when the first fails', async () => {
    const calls = fakeFetch([{ status: 502, body: '<html>busy</html>' }, { status: 200, body: GOOD }]);
    const venues = await fetchOsmVenues(AREA);
    expect(venues.map((v) => v.name)).toEqual(["Pete's Place"]);
    expect(calls).toHaveLength(2);
  });

  it('a "200" that says it timed out is a partial list, not an empty area: the next server is asked', async () => {
    const PARTIAL = JSON.stringify({ remark: 'runtime error: Query timed out in "query" at line 3 after 26 seconds.', elements: [{ type: 'node', id: 9, lat: 32.85, lon: -117.2, tags: { name: 'Only One', amenity: 'bar' } }] });
    const calls = fakeFetch([{ status: 200, body: PARTIAL }, { status: 200, body: GOOD }]);
    const venues = await fetchOsmVenues(AREA);
    expect(venues.map((v) => v.name)).toEqual(["Pete's Place"]);
    expect(calls).toHaveLength(2);
  });

  it('when every server only gives partial lists, nothing is returned (so nothing partial is cached)', async () => {
    const PARTIAL = JSON.stringify({ remark: 'runtime error: Query ran out of memory', elements: [] });
    fakeFetch([{ status: 200, body: PARTIAL }]);
    await expect(fetchOsmVenues(AREA, () => {}, { rounds: 1 })).rejects.toThrow('partial answer');
  });

  it('staggered: when the first server answers, the others are never asked', async () => {
    const calls = fakeFetch([{ status: 200, body: GOOD }]);
    const venues = await fetchOsmVenues(AREA, () => {}, { parallel: true, staggerMs: 60, rounds: 1, timeoutMs: 5_000 });
    expect(venues).toHaveLength(1);
    await wait(250); // longer than every stagger delay
    expect(calls).toHaveLength(1);
  });

  it('staggered: a slow first server is backed up by the second, and the loser is cancelled', async () => {
    const calls = fakeFetch([{ status: 200, body: GOOD, delay: 2_000 }, { status: 200, body: GOOD }]);
    const t0 = Date.now();
    const venues = await fetchOsmVenues(AREA, () => {}, { parallel: true, staggerMs: 150, rounds: 1, timeoutMs: 5_000 });
    expect(venues).toHaveLength(1);
    expect(Date.now() - t0).toBeLessThan(1_000); // did not wait for the 2 s server
    expect(calls.length).toBeGreaterThanOrEqual(2);
    await wait(150);
    expect(calls.length).toBeLessThanOrEqual(2); // the third and fourth were not needed
  });

  it('says plainly when every server is busy (no HTML error page)', async () => {
    fakeFetch([{ status: 504, body: '<?xml version="1.0"?><!DOCTYPE html PUBLIC>...' }]);
    await expect(fetchOsmVenues(AREA, () => {}, { parallel: true, staggerMs: 5, rounds: 1, timeoutMs: 2_000 })).rejects.toThrow('map server busy (504)');
  });

  it('a mirror that is too slow is reported as slow', async () => {
    fakeFetch([{ status: 200, body: GOOD, delay: 3_000 }]);
    await expect(fetchOsmVenues(AREA, () => {}, { parallel: true, rounds: 1, timeoutMs: 80 })).rejects.toThrow('map server too slow');
  });
});
