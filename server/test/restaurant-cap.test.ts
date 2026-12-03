import { describe, expect, it } from 'vitest';
import { restaurantsPastCap } from '../src/beer/refresh.ts';

const SD = { lat: 32.7157, lng: -117.1611 }, SEA = { lat: 47.6062, lng: -122.3321 };
const at = (c: { lat: number; lng: number }, id: string, d: number) => ({ id, lat: c.lat + d, lng: c.lng });

describe('the restaurant read cap is counted in each area (Dec 3: San Diego was 2,146 past the cap, measured from Seattle)', () => {
  it('cuts each area at its own cap, farthest first', () => {
    const rest = [...Array.from({ length: 5 }, (_, i) => at(SD, 'sd' + i, i * 0.01)), ...Array.from({ length: 5 }, (_, i) => at(SEA, 'sea' + i, i * 0.01))];
    const past = restaurantsPastCap(rest, [SEA, SD], 3);
    expect([...past].sort()).toEqual(['sd3', 'sd4', 'sea3', 'sea4']);
  });
  it('a single area behaves as before', () => {
    const rest = Array.from({ length: 4 }, (_, i) => at(SD, 'a' + i, i * 0.01));
    expect([...restaurantsPastCap(rest, [SD], 2)].sort()).toEqual(['a2', 'a3']);
  });
  it('nothing is cut under the cap, and no areas is not an error', () => {
    expect(restaurantsPastCap([at(SD, 'x', 0)], [SD], 2500).size).toBe(0);
    expect(restaurantsPastCap([at(SD, 'x', 0)], [], 2500).size).toBe(0);
  });
});
