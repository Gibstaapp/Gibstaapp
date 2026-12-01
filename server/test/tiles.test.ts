import { describe, expect, it } from 'vitest';
import { TILE_DEG, tileBounds, tileFile, tileId, tilesForCircle } from '../../shared/tiles.ts';

describe('map tiles', () => {
  it('puts a point in the square that contains it, also for negative coordinates', () => {
    const id = tileId(32.8566, -117.2091);
    const b = tileBounds(id);
    expect(32.8566).toBeGreaterThanOrEqual(b.south); expect(32.8566).toBeLessThan(b.north);
    expect(-117.2091).toBeGreaterThanOrEqual(b.west); expect(-117.2091).toBeLessThan(b.east);
    expect(b.north - b.south).toBeCloseTo(TILE_DEG, 10);
    expect(tileFile(id)).toBe(`beer/${id}.json`);
  });
  it('a point on a square edge belongs to exactly one square', () => {
    expect(tileId(0, 0)).toBe('0_0');
    expect(tileId(-0.0001, -0.0001)).toBe('-1_-1');
    expect(tileId(TILE_DEG, TILE_DEG)).toBe('1_1');
  });
  it('lists every square a circle touches, and only those', () => {
    const lat = 32.8566, lng = -117.2091;
    const ids = tilesForCircle(lat, lng, 10);
    expect(ids).toContain(tileId(lat, lng));
    // The square holding the circle's northern, southern, eastern and western tips is in the list.
    for (const [la, lo] of [[lat + 10 / 69, lng], [lat - 10 / 69, lng], [lat, lng + 10 / (69 * Math.cos(lat * Math.PI / 180))], [lat, lng - 10 / (69 * Math.cos(lat * Math.PI / 180))]]) {
      expect(ids).toContain(tileId(la - Math.sign(la - lat) * 1e-6, lo - Math.sign(lo - lng) * 1e-6));
    }
    expect(new Set(ids).size).toBe(ids.length);
    // Squares far from the circle are not.
    expect(ids).not.toContain(tileId(lat + 1, lng));
    // A tiny circle touches one square (or a few at a corner), never the whole neighbourhood.
    expect(tilesForCircle(lat, lng, 0.5).length).toBeLessThanOrEqual(4);
    // Bigger circle, more squares.
    expect(tilesForCircle(lat, lng, 25).length).toBeGreaterThan(ids.length);
  });
  it('works near the poles without dividing by zero', () => {
    expect(() => tilesForCircle(89.99, 10, 5)).not.toThrow();
  });
});
