import { describe, expect, it } from 'vitest';
import { tileBounds, tileId, tilesForCircle } from '../../shared/tiles.ts';
import { clusterTiles } from '../../scripts/browser-crawl/cluster.ts';
import { withOverture } from '../../scripts/browser-crawl/squares.ts';
import type { BeerVenue } from '../../shared/beer.ts';

describe('clusterTiles: one Overture query per town, not per square', () => {
  it('squares of one town form one cluster whose circle covers every square', () => {
    const tiles = tilesForCircle(37.6485, -118.9721, 8);
    const clusters = clusterTiles(tiles);
    expect(clusters.length).toBeLessThanOrEqual(4); // a town near a half-degree boundary can split, never into one per square
    expect(clusters.flatMap((c) => c.tiles).sort()).toEqual([...tiles].sort());
    for (const c of clusters) for (const t of c.tiles) {
      const b = tileBounds(t);
      for (const [lat, lng] of [[b.south, b.west], [b.north, b.east], [b.south, b.east], [b.north, b.west]]) {
        const miles = Math.hypot((lat - c.lat) * 69, (lng - c.lng) * 69 * Math.cos((c.lat * Math.PI) / 180));
        expect(miles).toBeLessThanOrEqual(c.miles);
      }
    }
  });
  it('far-apart towns are separate clusters; nothing in gives nothing out', () => {
    const tiles = [tileId(37.65, -118.97), tileId(47.6, -122.33), tileId(51.5, -0.12)];
    expect(clusterTiles(tiles)).toHaveLength(3);
    expect(clusterTiles([])).toEqual([]);
  });
});

describe('withOverture: a square\'s list is its OpenStreetMap places plus the Overture places OpenStreetMap lacks', () => {
  const osm = (id: number, name: string, over: Partial<BeerVenue> = {}): BeerVenue => ({ id: `osm:node/${id}`, name, kind: 'bar', lat: 37.645, lng: -118.97, source: 'osm', ...over });
  const gated = (id: string, name: string, lat = 37.646, lng = -118.971) => ({ id: `overture:${id}`, name, kind: 'bar' as const, lat, lng, website: 'https://x.test' });
  const tile = tileId(37.645, -118.97);
  it('adds a new Overture place, lets OpenStreetMap win a same-name twin', () => {
    const out = withOverture(tile, [osm(1, 'Mammoth Tavern')], [gated('a', 'Mammoth Tavern'), gated('b', 'Dos Locos')]);
    expect(out.map((v) => v.name)).toEqual(['Mammoth Tavern', 'Dos Locos']);
    expect(out[1]).toMatchObject({ source: 'overture', website: 'https://x.test' });
  });
  it('a stored list that already holds Overture places gives the same answer (running twice changes nothing)', () => {
    const first = withOverture(tile, [osm(1, 'Mammoth Tavern')], [gated('b', 'Dos Locos')]);
    expect(withOverture(tile, first, [gated('b', 'Dos Locos')])).toEqual(first);
  });
  it('an Overture place in another square is not added to this one', () => {
    expect(withOverture(tile, [osm(1, 'A')], [gated('c', 'Elsewhere', 40, -100)]).map((v) => v.name)).toEqual(['A']);
  });
});
