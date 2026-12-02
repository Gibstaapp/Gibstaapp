import { useEffect, useState } from 'react';
import { REGIONS, WEED_CITIES, WEED_CITY_ORDER } from '@gib/shared';
import { getHere, reportPosition } from '../here.ts';

const SAVED = 'gib.manualPlace';
const ASKED = 'gib.locAsked'; // this visit only: "Not now" is not asked again until the next visit

/** The places someone can pick by hand: every weed city, plus Athens. */
const PLACES: { name: string; lat: number; lng: number }[] = [
  ...WEED_CITY_ORDER.map((id) => ({ name: WEED_CITIES[id].name, lat: WEED_CITIES[id].center.lat, lng: WEED_CITIES[id].center.lng })),
  { name: REGIONS.europe.city, lat: REGIONS.europe.center.lat, lng: REGIONS.europe.center.lng },
];

const use = (p: { lat: number; lng: number }) => reportPosition({ latitude: p.lat, longitude: p.lng, accuracy: 0 });

/** A place picked by hand earlier stands in until a real position arrives (which replaces it). Called once on start. */
export function restoreManualPlace(): void {
  if (getHere()) return;
  try { const p = JSON.parse(localStorage.getItem(SAVED) || 'null'); if (p && typeof p.lat === 'number') use(p); } catch { /* ignore */ }
}

/**
 * Shown when, a few seconds in, the app still has no position: it works best with location on, so offer to try again, or to pick a
 * place by hand. Without either, the app falls back to the saved area (San Diego), which is wrong for anyone anywhere else.
 */
export default function LocationPrompt({ here }: { here: unknown }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [picking, setPicking] = useState(false);

  useEffect(() => {
    if (here) { setOpen(false); return; }
    if (sessionStorage.getItem(ASKED)) return;
    const t = setTimeout(() => setOpen(true), 10_000);
    return () => clearTimeout(t);
  }, [here]);

  if (!open || here) return null;
  const close = () => { sessionStorage.setItem(ASKED, '1'); setOpen(false); };
  const retry = () => {
    setNote('Looking…');
    if (!navigator.geolocation || !window.isSecureContext) { setNote("This browser can't share a location. Pick a place instead."); setPicking(true); return; }
    navigator.geolocation.getCurrentPosition((p) => reportPosition(p.coords), () => { setNote('Still no location. Turn it on for this site in your browser or phone settings, or pick a place.'); setPicking(true); }, { timeout: 15_000, maximumAge: 60_000 });
  };
  const pick = (p: { name: string; lat: number; lng: number }) => { localStorage.setItem(SAVED, JSON.stringify(p)); use(p); close(); };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 grid place-items-center p-6" role="dialog" aria-label="Location is off">
      <div className="max-w-sm w-full rounded-2xl bg-zinc-900 border border-zinc-700 p-5 space-y-3">
        <h2 className="text-lg font-bold">📍 Gibstaapp works best with location on</h2>
        <p className="text-sm text-zinc-300">Without it we can only show the area saved in Settings, which may not be where you are.</p>
        {note && <p className="text-xs text-amber-300">{note}</p>}
        <button onClick={retry} className="w-full rounded-xl bg-amber-500 text-black font-bold py-2.5">Try location again</button>
        {!picking
          ? <button onClick={() => setPicking(true)} className="w-full rounded-xl bg-zinc-800 py-2.5">Pick a place by hand</button>
          : <div className="grid grid-cols-2 gap-2">{PLACES.map((p) => <button key={p.name} onClick={() => pick(p)} className="rounded-xl bg-zinc-800 py-2 text-sm">{p.name}</button>)}</div>}
        <button onClick={close} className="w-full text-sm text-zinc-400 py-1">Not now</button>
      </div>
    </div>
  );
}
