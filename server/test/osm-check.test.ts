import { describe, expect, it } from 'vitest';
import { confirmGone, looksGone } from '../src/beer/osm-check.ts';

type R = { status: number; ok: boolean; json(): Promise<any> };
const res = (status: number, elements: unknown[] = []): R => ({ status, ok: status >= 200 && status < 300, json: async () => ({ elements }) });
/** A fake of the multi-object read: ids in `deleted` make the whole request 410, ids not in `known` are simply missing. */
const api = (known: Record<string, any>, deleted: string[] = []) => async (url: string): Promise<R> => {
  const ids = new URL(url).searchParams.get(/nodes=|ways=|relations=/.exec(url)![0].slice(0, -1))!.split(',');
  if (ids.some((i) => deleted.includes(i))) return res(410);
  return res(200, ids.filter((i) => known[i]).map((i) => ({ id: Number(i), ...known[i] })));
};

describe('a place missing from an OpenStreetMap answer is removed only when OpenStreetMap itself says it is gone', () => {
  it('still-a-bar objects are kept', async () => {
    expect(await confirmGone(['osm:node/1'], { fetch: api({ 1: { visible: true, tags: { amenity: 'bar' } } }) })).toEqual([]);
  });
  it('deleted (alone in a batch or hidden among others), missing, lifecycle-tagged and tag-less objects are gone', async () => {
    const known = { 1: { tags: { amenity: 'bar' } }, 2: { tags: { 'disused:amenity': 'bar' } }, 3: { tags: { name: 'X' } }, 5: { tags: { amenity: 'bar', end_date: '2020-05-01' } }, 6: { visible: false } };
    const out = await confirmGone(['node/1', 'node/2', 'node/3', 'node/4', 'node/5', 'node/6', 'node/7'].map((x) => `osm:${x}`), { fetch: api(known, ['7']) });
    expect(out.sort()).toEqual(['osm:node/2', 'osm:node/3', 'osm:node/4', 'osm:node/5', 'osm:node/6', 'osm:node/7']);
  });
  it('batches: 250 ids are 3 requests', async () => {
    let calls = 0; const known: Record<string, any> = {}; const ids: string[] = [];
    for (let i = 1; i <= 250; i++) { known[i] = { tags: { amenity: 'bar' } }; ids.push(`osm:node/${i}`); }
    const inner = api(known);
    expect(await confirmGone(ids, { fetch: async (u) => { calls++; return inner(u); } })).toEqual([]);
    expect(calls).toBe(3);
  });
  it('a network failure, a server error, or a non-OpenStreetMap id keeps the place', async () => {
    expect(await confirmGone(['osm:node/7'], { fetch: async () => { throw new Error('offline'); } })).toEqual([]);
    expect(await confirmGone(['osm:node/8'], { fetch: async () => res(500) })).toEqual([]);
    expect(await confirmGone(['overture:abc'], { fetch: async () => res(410) })).toEqual([]);
  });
  it('looksGone: a future end_date or normal tags are not gone', () => {
    expect(looksGone({ amenity: 'pub', end_date: '2999-01-01' })).toBe(false);
    expect(looksGone({ shop: 'alcohol' })).toBe(false);
  });
});
