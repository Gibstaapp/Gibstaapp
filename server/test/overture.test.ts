import { describe, expect, it } from 'vitest';
import type { BeerVenue } from '@gib/shared';
import { gatePlace, mergeOverture, type OverturePlaceRow } from '../src/beer/overture.ts';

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
