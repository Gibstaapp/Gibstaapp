/**
 * Where you are, shared by the whole website: the weed list, city rules, currency and beer all follow it.
 * Kept in memory only (never saved), and your chosen ZIP is used whenever there is no position.
 */
import { useEffect, useState } from 'react';
import { locationStep, type HereState, type Point } from '../../shared/here.ts';

const HERE_EVENT = 'gib-here';
/** Fired on `window` when you arrive somewhere new: the data layer renews its downloads. */
export const NEW_PLACE_EVENT = 'gib-new-place';
/** A position vaguer than this (a computer guessing from a far-off network node) is ignored. Metro-level fixes (an "approximate location" phone, 10 to 30 km) are kept: they pick the right city (Seattle), and ignoring them silently fell back to the saved San Diego ZIP. */
const MAX_ERROR_METERS = 30_000;

let state: HereState = { at: null, anchor: null };
export const getHere = (): Point | null => state.at;

export function reportPosition(c: { latitude: number; longitude: number; accuracy?: number }): void {
  if ((c.accuracy ?? 0) > MAX_ERROR_METERS) return;
  const r = locationStep(state, { lat: c.latitude, lng: c.longitude });
  if (r.step === 'same') return;
  state = r.state;
  window.dispatchEvent(new Event(HERE_EVENT));
  if (r.step === 'new-place') window.dispatchEvent(new Event(NEW_PLACE_EVENT));
}

/** Watches your position while `on`. null = unknown (not allowed, no fix yet): use the saved ZIP. */
export function useHere(on: boolean): Point | null {
  const [here, setHere] = useState<Point | null>(getHere);
  useEffect(() => {
    const sync = () => setHere(getHere());
    window.addEventListener(HERE_EVENT, sync);
    sync();
    return () => window.removeEventListener(HERE_EVENT, sync);
  }, []);
  useEffect(() => {
    if (!on || !navigator.geolocation || !window.isSecureContext) return;
    const id = navigator.geolocation.watchPosition((p) => reportPosition(p.coords), () => { /* the pages say so */ },
      { enableHighAccuracy: false, maximumAge: 60_000, timeout: 30_000 });
    return () => navigator.geolocation.clearWatch(id);
  }, [on]);
  return here;
}
