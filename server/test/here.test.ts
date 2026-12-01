import { describe, expect, it } from 'vitest';
import { locationStep, nearestAreaCode, type HereState } from '../../shared/here.ts';

const SD = { lat: 32.8566, lng: -117.2091 }, NYC = { lat: 40.73, lng: -73.99 }, ATHENS = { lat: 37.98, lng: 23.73 };
const none: HereState = { at: null, anchor: null };

describe('following you', () => {
  it('ignores jitter, notices a walk, renews on a new place', () => {
    const a = locationStep(none, SD);
    expect(a.step).toBe('moved');
    expect(locationStep(a.state, { lat: SD.lat + 0.001, lng: SD.lng }).step).toBe('same');
    const walk = locationStep(a.state, { lat: SD.lat + 0.02, lng: SD.lng });
    expect(walk.step).toBe('moved');
    expect(walk.state.anchor).toEqual(SD);
    expect(locationStep(walk.state, { lat: SD.lat + 0.1, lng: SD.lng }).step).toBe('new-place');
    expect(locationStep(a.state, NYC).step).toBe('new-place');
  });
  it('adds up many small moves into a new place', () => {
    let s = locationStep(none, SD).state, steps: string[] = [];
    for (let i = 1; i <= 10; i++) { const r = locationStep(s, { lat: SD.lat + i * 0.01, lng: SD.lng }); s = r.state; steps.push(r.step); }
    expect(steps).toContain('new-place');
  });
  it('picks the nearest area code, or none far from all of them', () => {
    expect(nearestAreaCode(SD)).toMatch(/^92/);
    expect(nearestAreaCode(NYC)).toMatch(/^1/);
    expect(nearestAreaCode(ATHENS)).toMatch(/^\d{3} \d{2}$/);
    expect(nearestAreaCode({ lat: 51.5, lng: -0.12 })).toBeNull();
  });
});
