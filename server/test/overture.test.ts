import { describe, expect, it } from 'vitest';
import type { BeerVenue } from '@gib/shared';
import { collapseTwins, gatePlace, mergeOverture, overtureForSquare, withKeptOverture, type OverturePlaceRow } from '../src/beer/overture.ts';

const row = (o: Partial<OverturePlaceRow> = {}): OverturePlaceRow => ({
  id: 'abc', name: 'The Rusty Anchor', category: 'bar', status: 'open', confidence: 0.92, nsources: 2, websites: ['https://rustyanchor.com/'], lat: 47.61, lng: -122.33, ...o,
});
const osm = (o: Partial<BeerVenue> = {}): BeerVenue => ({ id: 'osm:node/1', name: 'Rusty Anchor', kind: 'bar', lat: 47.6101, lng: -122.3301, source: 'osm', ...o });

describe('which Overture places are shown at all', () => {
  it('an open, confident bar with its own website passes, and is read as an Overture-matched website', () => {
    expect(gatePlace(row())).toMatchObject({ id: 'overture:abc', name: 'The Rusty Anchor', kind: 'bar', website: 'https://rustyanchor.com' });
  });
  it('closed, unknown status, low confidence: never', () => {
    for (const o of [{ status: 'closed' }, { status: 'permanently_closed' }, { status: null }, { confidence: 0.79 }, { confidence: null }]) expect(gatePlace(row(o as Partial<OverturePlaceRow>)), JSON.stringify(o)).toBeNull();
  });
  it('without its own website it needs three independent datasets listing it', () => {
    expect(gatePlace(row({ websites: null, nsources: 2 }))).toBeNull();
    expect(gatePlace(row({ websites: ['https://www.facebook.com/rustyanchor'], nsources: 2 }))).toBeNull(); // a social page is not its own site
    expect(gatePlace(row({ websites: null, nsources: 3 }))).toMatchObject({ id: 'overture:abc' });
  });
  it('only places that sell beer: no wineries, pizza chains, smoothie or salad bars, barbecue', () => {
    for (const category of ['winery', 'distillery', 'pizza_restaurant', 'smoothie_juice_bar', 'salad_bar', 'barbecue_restaurant', 'barber']) expect(gatePlace(row({ category })), category).toBeNull();
    expect(gatePlace(row({ category: 'brewery' }))?.kind).toBe('brewery');
    expect(gatePlace(row({ category: 'liquor_store' }))?.kind).toBe('store');
  });
});

describe('the same place listed twice is shown once', () => {
  const at = (id: string, name: string, o: Record<string, unknown> = {}) => ({ id, name, lat: 32.7106, lng: -117.1589, source: 'osm', ...o });
  const none = () => 0;

  it('a map point and its building outline (same name, a few metres apart) become one', () => {
    const { venues, moved } = collapseTwins([at('osm:node/1', 'Tivoli Bar and Grill'), at('osm:way/2', 'Tivoli Bar and Grill', { lat: 32.71062 })], none);
    expect(venues).toHaveLength(1);
    expect(moved.size).toBe(1);
  });
  it('keeps the copy that has the prices, and says where the other one went so its prices follow', () => {
    const a = at('osm:node/1', 'Resident Brewing'), b = at('osm:way/2', 'Resident Brewing', { website: 'https://x.com' });
    const r = collapseTwins([a, b], (id) => (id === 'osm:node/1' ? 3 : 0)); // the node has prices, the way has the website
    expect(r.venues.map((v) => v.id)).toEqual(['osm:node/1']);
    expect(r.moved.get('osm:way/2')).toBe('osm:node/1');
  });
  it('with nothing to tell them apart, the one with more facts stays, and OpenStreetMap beats Overture', () => {
    expect(collapseTwins([at('a', 'Pub X'), at('b', 'Pub X', { website: 'https://pubx.com' })], none).venues.map((v) => v.id)).toEqual(['b']);
    expect(collapseTwins([at('overture:1', 'Pub X', { source: 'overture' }), at('osm:node/1', 'Pub X')], none).venues.map((v) => v.id)).toEqual(['osm:node/1']);
  });
  it('is the same answer whichever order they come in', () => {
    const x = at('osm:node/1', 'Pub Y'), y = at('osm:way/2', 'Pub Y');
    expect(collapseTwins([x, y], none).venues.map((v) => v.id)).toEqual(collapseTwins([y, x], none).venues.map((v) => v.id));
  });
  it('different places stay: another name, or the same name farther than 60 m', () => {
    expect(collapseTwins([at('a', 'Pub X'), at('b', 'Pub Z')], none).venues).toHaveLength(2);
    expect(collapseTwins([at('a', 'Pub X'), at('b', 'Pub X', { lat: 32.7116 })], none).venues).toHaveLength(2); // about 110 m
    expect(collapseTwins([at('a', 'Bar'), at('b', 'Bar')], none).venues).toHaveLength(2); // a name that is only "bar" says nothing
  });
  it('two Overture records for one place are added once', () => {
    const a = gatePlace(row({ id: 'one' }))!, b = gatePlace(row({ id: 'two', lat: 47.61001 }))!;
    expect(mergeOverture([], [a, b]).add).toHaveLength(1);
  });
});

describe('adding them next to OpenStreetMap places', () => {
  const g = (o: Partial<OverturePlaceRow> = {}) => gatePlace(row(o))!;

  it('a place OpenStreetMap already has is not added again (same name, within 150 m), however it is spelled', () => {
    expect(mergeOverture([osm()], [g()]).add).toEqual([]);
    expect(mergeOverture([osm({ name: 'Rusty Anchor Pub' })], [g()]).add).toEqual([]);
  });
  it('a different place nearby, or the same name far away, is added', () => {
    expect(mergeOverture([osm({ name: 'Golden Spoon' })], [g()]).add).toHaveLength(1);
    expect(mergeOverture([osm({ lat: 47.7 })], [g()]).add).toHaveLength(1);
  });
  it('what is added is an Overture place with a website that the crawl will check by name', () => {
    const [v] = mergeOverture([], [g()]).add;
    expect(v).toMatchObject({ id: 'overture:abc', source: 'overture', kind: 'bar', website: 'https://rustyanchor.com', websiteSource: 'overture' });
  });
  it('the id is stable from one import to the next', () => {
    expect(mergeOverture([], [g()]).add[0].id).toBe(mergeOverture([], [g({ confidence: 0.95 })]).add[0].id);
  });
  it('once OpenStreetMap lists the place, the earlier Overture copy is removed; one Overture dropped from the file goes too', () => {
    const copy = mergeOverture([], [g()]).add[0];
    expect(mergeOverture([copy, osm()], [g()]).remove).toEqual([copy.id]);
    expect(mergeOverture([copy], []).remove).toEqual([copy.id]);
    expect(mergeOverture([copy], [g()]).remove).toEqual([]);
  });
  it('never touches OpenStreetMap or hand-entered places', () => {
    const mine = [osm(), osm({ id: 'seed:1', name: 'Hand Entered', source: 'seed' })];
    expect(mergeOverture(mine, []).remove).toEqual([]);
  });
});

describe('Overture places inside one map square (the PC stores them for the Worker)', () => {
  const inA = (lat: number, lng: number) => lat < 37.7;
  const g = (id: string, name: string, lat: number, lng: number) => ({ id: `overture:${id}`, name, kind: 'bar' as const, lat, lng, website: 'https://x.test' });
  const osm = (id: string, name: string, lat: number, lng: number) => ({ id: `osm:node/${id}`, name, kind: 'bar' as const, lat, lng, source: 'osm' as const });
  it('adds what OpenStreetMap lacks, in this square only, and lets OpenStreetMap win a tie', () => {
    const add = overtureForSquare(inA, [g('1', 'Mammoth Tavern', 37.64, -118.97), g('2', 'Other Square Bar', 37.9, -118.97), g('3', 'Dos Bar', 37.641, -118.971)], [osm('9', 'Dos Bar', 37.641, -118.971)]);
    expect(add.map((v) => v.name)).toEqual(['Mammoth Tavern']);
    expect(add[0]).toMatchObject({ source: 'overture', website: 'https://x.test', websiteSource: 'overture' });
  });
  it('a fresh OpenStreetMap answer keeps the Overture places the square had, unless it lists them now', () => {
    const old = [osm('1', 'Old Bar', 37.6, -118.9), { ...g('1', 'Mammoth Tavern', 37.64, -118.97), source: 'overture' as const }, { ...g('2', 'Now Listed', 37.65, -118.96), source: 'overture' as const }];
    const fresh = [osm('2', 'Old Bar', 37.6, -118.9), osm('3', 'Now Listed', 37.65, -118.96)];
    const out = withKeptOverture(fresh as any, old as any);
    expect(out.map((v) => v.name).sort()).toEqual(['Mammoth Tavern', 'Now Listed', 'Old Bar']);
    expect(out.find((v) => v.name === 'Now Listed')!.source).toBe('osm');
  });
  it('nothing to keep leaves the fresh answer as it is', () => {
    const fresh = [osm('2', 'Bar', 37.6, -118.9)];
    expect(withKeptOverture(fresh as any, [osm('1', 'Bar', 37.6, -118.9)] as any)).toBe(fresh);
  });
});
