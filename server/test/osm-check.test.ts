import { describe, expect, it } from 'vitest';
import { confirmGone, looksGone } from '../src/beer/osm-check.ts';

const reply = (status: number, el?: unknown) => async () => ({ status, ok: status >= 200 && status < 300, json: async () => ({ elements: el ? [el] : [] }) });

describe('a place missing from an OpenStreetMap answer is removed only when OpenStreetMap itself says it is gone', () => {
  it('still-a-bar objects are kept (Winnie\'s, The Layup...)', async () => {
    expect(await confirmGone(['osm:node/1'], { fetch: reply(200, { visible: true, tags: { amenity: 'bar', name: "Winnie's" } }) })).toEqual([]);
  });
  it('deleted objects (410/404), lifecycle tags and tag-less objects are confirmed gone', async () => {
    expect(await confirmGone(['osm:node/2'], { fetch: reply(410) })).toEqual(['osm:node/2']);
    expect(await confirmGone(['osm:way/3'], { fetch: reply(404) })).toEqual(['osm:way/3']);
    expect(await confirmGone(['osm:node/4'], { fetch: reply(200, { tags: { 'disused:amenity': 'bar', name: 'X' } }) })).toEqual(['osm:node/4']);
    expect(await confirmGone(['osm:node/5'], { fetch: reply(200, { tags: { name: 'X' } }) })).toEqual(['osm:node/5']);
    expect(await confirmGone(['osm:node/6'], { fetch: reply(200, { tags: { amenity: 'bar', end_date: '2020-05-01' } }) })).toEqual(['osm:node/6']);
  });
  it('a network failure, a server error, or an id that is not an OpenStreetMap object keeps the place', async () => {
    expect(await confirmGone(['osm:node/7'], { fetch: async () => { throw new Error('offline'); } })).toEqual([]);
    expect(await confirmGone(['osm:node/8'], { fetch: reply(500) })).toEqual([]);
    expect(await confirmGone(['overture:abc', 'team:x'], { fetch: reply(410) })).toEqual([]);
  });
  it('only checks as many as the cap (the rest are kept)', async () => {
    let calls = 0;
    const f = async () => { calls++; return { status: 410, ok: false, json: async () => ({}) }; };
    expect((await confirmGone(['osm:node/1', 'osm:node/2', 'osm:node/3'], { fetch: f, max: 2 })).length).toBe(2);
    expect(calls).toBe(2);
  });
  it('looksGone: a future end_date or normal tags are not gone', () => {
    expect(looksGone({ amenity: 'pub', end_date: '2999-01-01' })).toBe(false);
    expect(looksGone({ shop: 'alcohol' })).toBe(false);
  });
});
