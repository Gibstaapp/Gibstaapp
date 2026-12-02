import { describe, expect, it } from 'vitest';
import { alcoholCutoff, alcoholOpenState } from '../src/beer/alcohol-hours.ts';

const SD = { lat: 32.7157, lng: -117.1611 };
const VEGAS = { lat: 36.17, lng: -115.14 };
const NYC = { lat: 40.73, lng: -73.99 };
const ATHENS = { lat: 37.98, lng: 23.73 };
const at = (h: number, m = 0) => new Date(2026, 11, 2, h, m); // a Wednesday; the clock on the wall

describe('open for alcohol: a "24/7" place can not sell it all night', () => {
  it('San Diego: listed 24/7 shows "Open until 2 AM" by day, "Closes 2 AM" in the last hour, no sales 2-6 AM', () => {
    expect(alcoholOpenState('24/7', at(14), SD)).toEqual({ isOpen: true, label: 'Open until 2 AM' });
    expect(alcoholOpenState('24/7', at(1, 15), SD)).toEqual({ isOpen: true, label: 'Closes 2 AM', closingSoon: true });
    expect(alcoholOpenState('24/7', at(3), SD)).toEqual({ isOpen: false, label: 'No alcohol sales until 6 AM' });
    expect(alcoholOpenState('24/7', at(6), SD)).toMatchObject({ isOpen: true });
    expect(alcoholOpenState('24/7', at(1, 59), SD).isOpen).toBe(true);
    expect(alcoholOpenState('24/7', at(2), SD).isOpen).toBe(false);
  });
  it('hours written as every day around the clock are capped the same way', () => {
    expect(alcoholOpenState('Mo-Su 00:00-24:00', at(15), SD)).toMatchObject({ isOpen: true, label: 'Open until 2 AM' });
  });
  it('hours that run past the cutoff are capped; hours that end earlier are left as listed', () => {
    expect(alcoholOpenState('Mo-Su 10:00-04:00', at(21), SD)).toEqual({ isOpen: true, label: 'Open until 2 AM' });
    expect(alcoholOpenState('Mo-Su 11:00-23:00', at(15), SD)).toEqual({ isOpen: true, label: 'Open until 11 PM' });
    expect(alcoholOpenState('Mo-Su 11:00-23:00', at(23, 30), SD)).toMatchObject({ isOpen: false });
    expect(alcoholOpenState('Mo-Su 11:00-23:00', at(10), SD)).toEqual({ isOpen: false, label: 'Opens 11 AM' });
  });
  it('closing at exactly the cutoff is not changed', () => {
    expect(alcoholOpenState('Mo-Su 11:00-02:00', at(20), SD)).toEqual({ isOpen: true, label: 'Open until 2 AM' });
  });
});

describe('where the rule is different', () => {
  it('Las Vegas and the other no-cutoff cities keep their listed hours', () => {
    expect(alcoholOpenState('24/7', at(3), VEGAS)).toEqual({ isOpen: true, label: 'Open 24/7' });
    expect(alcoholCutoff(VEGAS)).toBeNull();
  });
  it('New York sells until 4 AM: hours to 4 AM are not capped, 24/7 is', () => {
    expect(alcoholOpenState('Mo-Su 16:00-04:00', at(23), NYC)).toEqual({ isOpen: true, label: 'Open until 4 AM' });
    expect(alcoholOpenState('Mo-Su 16:00-04:00', at(3), NYC)).toMatchObject({ isOpen: true });
    expect(alcoholOpenState('24/7', at(14), NYC)).toEqual({ isOpen: true, label: 'Open until 4 AM' });
    expect(alcoholOpenState('24/7', at(5), NYC)).toEqual({ isOpen: false, label: 'No alcohol sales until 8 AM' });
  });
  it('outside the U.S. nothing is changed (no rule is known there)', () => {
    expect(alcoholOpenState('24/7', at(3), ATHENS)).toEqual({ isOpen: true, label: 'Open 24/7' });
    expect(alcoholCutoff(ATHENS)).toBeNull();
  });
  it('a place with no hours stays unknown by day; in the no-sale window it is closed for beer (see below)', () => {
    expect(alcoholOpenState(undefined, at(15), SD)).toEqual({ isOpen: null });
  });
});

describe('places with no listed hours during the no-sale window', () => {
  it('San Diego: unknown hours at 3 AM are closed for beer, with the reason; at 7 PM they stay unknown', () => {
    expect(alcoholOpenState(undefined, at(3), SD)).toEqual({ isOpen: false, label: 'No alcohol sales until 6 AM' });
    expect(alcoholOpenState(undefined, at(1, 59), SD).isOpen).toBeNull();
    expect(alcoholOpenState(undefined, at(19), SD).isOpen).toBeNull();
    expect(alcoholOpenState(undefined, at(6), SD).isOpen).toBeNull();
  });
  it('Las Vegas has no cutoff, New York stops at 4 AM, Athens has no known rule', () => {
    expect(alcoholOpenState(undefined, at(3), VEGAS).isOpen).toBeNull();
    expect(alcoholOpenState(undefined, at(3), NYC).isOpen).toBeNull();
    expect(alcoholOpenState(undefined, at(5), NYC)).toEqual({ isOpen: false, label: 'No alcohol sales until 8 AM' });
    expect(alcoholOpenState(undefined, at(3), ATHENS).isOpen).toBeNull();
  });
});
