import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { allDots, rememberDots } from '../mapMemory.ts';
import { MapContainer, TileLayer, CircleMarker, Popup, Rectangle, useMap, useMapEvents } from 'react-leaflet';
import { fmtDistance, type RankedVenue } from '@gib/shared';
import { tileBounds } from '../../../shared/tiles.ts';
import { listAllSeenTiles, SEEN_EVENT, STALE_MS } from '../areaCache.ts';
import { PLACES_MORE_EVENT } from '../placesApi.ts';
import { haversine } from '../geo.ts';
import { OpenBadge, openText } from './Place.tsx';
import { money, venueOpen } from '../beerFormat.ts';
import { useRegion } from '../region.ts';

/** The beer map. Its own file so the map library (the biggest part of the page) is only downloaded when someone opens the Map view. */
/** Tells the page where the map's centre is after every pan or zoom. */
function MapWatcher({ onMove, onZoom }: { onMove: (c: { lat: number; lng: number }) => void; onZoom: (z: number) => void }) {
  const map = useMapEvents({ moveend: () => { const c = map.getCenter(); onMove({ lat: c.lat, lng: c.lng }); onZoom(map.getZoom()); } });
  return null;
}

/** Moves the map to a place picked in the list. */
function FlyTo({ to }: { to: { lat: number; lng: number; n: number } | null }) {
  const map = useMap();
  const done = useRef(0);
  if (to && done.current !== to.n) { done.current = to.n; map.flyTo([to.lat, to.lng], Math.max(map.getZoom(), 15), { duration: 0.6 }); }
  return null;
}

/** Every place the map has ever shown, as small dots on one canvas layer (cheap even with thousands). Places in the current list are drawn bigger on top. */
function RememberedDots({ hide }: { hide: Set<string> }) {
  const map = useMap();
  useEffect(() => {
    const canvas = L.canvas({ padding: 0.3 });
    const layer = L.layerGroup();
    for (const d of allDots()) {
      if (hide.has(d.id)) continue;
      L.circleMarker([d.lat, d.lng], { renderer: canvas, radius: 4, weight: 0, fillColor: d.p ? '#f59e0b' : '#71717a', fillOpacity: 0.55 }).bindTooltip(d.n).addTo(layer);
    }
    layer.addTo(map);
    return () => { layer.remove(); };
  }, [map, hide]);
  return null;
}

type Detent = 'peek' | 'half' | 'full';
const NEXT_UP: Record<Detent, Detent> = { peek: 'half', half: 'full', full: 'full' };
const NEXT_DOWN: Record<Detent, Detent> = { peek: 'peek', half: 'peek', full: 'half' };
const SHEET_H: Record<Detent, string> = { peek: 'h-[4.25rem]', half: 'h-[45%]', full: 'h-[88%]' };

export default function BeerMap({ list, fix, searchedAt, picked, busy, onPick, onSearchHere, onBack }: {
  list: RankedVenue[]; fix: { lat: number; lng: number }; searchedAt: { lat: number; lng: number }; picked: boolean; busy: boolean;
  onPick: (r: RankedVenue) => void; onSearchHere: (c: { lat: number; lng: number }) => void; onBack: () => void;
}) {
  const { units } = useRegion();
  // Where the map is looking now: "Search here" always shows, and searches the middle of the map as it is now.
  const [center, setCenter] = useState<{ lat: number; lng: number } | null>(null);
  // Zoomed out, the big result markers pile into one blob: they shrink with the zoom (full size from street level).
  const [zoom, setZoom] = useState(13);
  const scale = Math.max(0.4, Math.min(1, (zoom - 5) / 8));
  const here = center ?? searchedAt;
  const moved = haversine(here.lat, here.lng, searchedAt.lat, searchedAt.lng) > 0.5;
  // Map squares saved on this phone (areas you have searched), shown as faint boxes so zooming out shows where you have already looked.
  // Green = saved within a week; amber = older (still used at once, refreshed in the background).
  const [saved, setSaved] = useState<{ id: string; ageMs: number; places: number }[]>([]);
  // Read when the map opens, after a search from here (new squares get saved), and when more places arrive: never on a filter change
  // (that would re-read every saved square's places each time).
  const searched = `${searchedAt.lat.toFixed(2)},${searchedAt.lng.toFixed(2)}`;
  useEffect(() => {
    let live = true;
    const read = () => { listAllSeenTiles().then((t) => { if (live) setSaved(t); }); };
    read();
    window.addEventListener(PLACES_MORE_EVENT, read);
    window.addEventListener(SEEN_EVENT, read);
    return () => { live = false; window.removeEventListener(PLACES_MORE_EVENT, read); window.removeEventListener(SEEN_EVENT, read); };
  }, [searched]);
  const [detent, setDetent] = useState<Detent>('peek');
  const [flyTo, setFlyTo] = useState<{ lat: number; lng: number; n: number } | null>(null);
  const drag = useRef<number | null>(null);
  // The map fills what is left between its top and the bottom bar (measured, since the notes above it come and go).
  const box = useRef<HTMLDivElement>(null);
  const [h, setH] = useState<number | null>(null);
  useEffect(() => {
    const fit = () => {
      const el = box.current; if (!el) return;
      const nav = document.querySelector('nav');
      const top = el.getBoundingClientRect().top + window.scrollY;
      setH(Math.max(320, Math.round((window.visualViewport?.height ?? window.innerHeight) - (nav?.getBoundingClientRect().height ?? 68) - top)));
    };
    window.scrollTo(0, 0); fit();
    window.addEventListener('resize', fit); window.visualViewport?.addEventListener('resize', fit);
    const t = setInterval(fit, 1500); // notes above the map appear and go
    return () => { window.removeEventListener('resize', fit); window.visualViewport?.removeEventListener('resize', fit); clearInterval(t); };
  }, []);
  // Remember what the list shows; the dots of earlier searches stay on the map underneath.
  useEffect(() => { rememberDots(list.map((r) => ({ id: r.venue.id, lat: r.venue.lat, lng: r.venue.lng, name: r.venue.name, priced: !!r.best }))); }, [list]);
  const shown = useMemo(() => new Set(list.map((r) => r.venue.id)), [list]);
  const prices = list.filter((r) => r.best).map((r) => r.best!.price);
  const min = Math.min(...prices), max = Math.max(...prices);
  const color = (r: RankedVenue) => {
    if (!r.best) return '#71717a';
    const t = max === min ? 0 : (r.best.price - min) / (max - min);
    return `hsl(${45 - t * 40} 95% ${55 - t * 10}%)`;
  };
  const priced = prices.length;
  // Drag the handle up or down to change height; a tap steps up (and back down from the top).
  const end = (y: number) => {
    const from = drag.current; drag.current = null;
    if (from === null) return;
    const dy = y - from;
    if (Math.abs(dy) < 12) setDetent(detent === 'full' ? 'peek' : NEXT_UP[detent]);
    else setDetent(dy < 0 ? NEXT_UP[detent] : NEXT_DOWN[detent]);
  };
  return (
    <div ref={box} style={h ? { height: h } : { height: '60vh' }} className="relative isolate overflow-hidden border-t border-zinc-800">
      <button disabled={busy} className={`absolute top-2 left-1/2 z-[1000] -translate-x-1/2 h-8 rounded-full px-3 text-xs font-semibold shadow-md ${moved ? 'bg-amber-400 text-black' : 'bg-zinc-900/90 text-zinc-100 border border-zinc-600'}`} onClick={() => onSearchHere(here)}>
        {busy ? 'Searching…' : '🔍 Search here'}
      </button>
      {picked && <button className="absolute top-2 left-2 z-[1000] h-8 rounded-full border border-zinc-700 bg-zinc-900/90 px-3 text-xs text-zinc-200" onClick={onBack}>📍 My location</button>}
      <MapContainer center={[searchedAt.lat, searchedAt.lng]} zoom={13} zoomControl={false} attributionControl={false} minZoom={5} className="h-full w-full">
        <MapWatcher onMove={setCenter} onZoom={setZoom} />
        <FlyTo to={flyTo} />
        <TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
        {saved.map((t) => {
          const b = tileBounds(t.id), fresh = t.ageMs < STALE_MS, c = fresh ? '#22c55e' : '#f59e0b';
          return <Rectangle key={t.id} bounds={[[b.south, b.west], [b.north, b.east]]} interactive={false} pathOptions={{ color: c, weight: 1, opacity: 0.5, fillColor: c, fillOpacity: 0.07 }} />;
        })}
        <RememberedDots hide={shown} />
        <CircleMarker center={[fix.lat, fix.lng]} radius={7} pathOptions={{ color: '#fff', fillColor: '#3b82f6', fillOpacity: 1 }}><Popup>You</Popup></CircleMarker>
        {list.map((r) => (
          <CircleMarker key={r.venue.id} center={[r.venue.lat, r.venue.lng]} radius={Math.max(3, (r.best ? 10 : 6) * scale)}
            pathOptions={{ color: '#000', weight: 1, fillColor: color(r), fillOpacity: r.isOpen === false ? 0.35 : 0.95 }}>
            <Popup>
              <div className="text-sm">
                <strong>{r.venue.name}</strong><br />
                {r.best ? <>{money(r.best.price, r.best.currency)} {r.best.item} ({r.best.label})</> : 'No price yet'}<br />
                {openText(venueOpen(r))}<br />
                <button className="underline" onClick={() => onPick(r)}>Details</button>
              </div>
            </Popup>
          </CircleMarker>
        ))}
      </MapContainer>

      {/* The list, as a sheet over the bottom of the map: peek, half, full. */}
      <section aria-label="Places" className={`absolute inset-x-0 bottom-0 z-[1000] flex flex-col rounded-t-2xl border-t border-zinc-700 bg-zinc-950/95 shadow-[0_-8px_24px_rgba(0,0,0,0.5)] transition-[height] duration-200 ${SHEET_H[detent]}`}>
        <div role="button" tabIndex={0} aria-label="Resize the list" className="touch-none shrink-0 cursor-grab px-4 pt-2 pb-2 select-none"
          onPointerDown={(e) => { drag.current = e.clientY; (e.target as Element).setPointerCapture?.(e.pointerId); }}
          onPointerUp={(e) => end(e.clientY)} onPointerCancel={() => { drag.current = null; }}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setDetent(detent === 'full' ? 'peek' : NEXT_UP[detent]); }}>
          <div className="mx-auto mb-2 h-1.5 w-10 rounded-full bg-zinc-600" />
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="font-semibold text-zinc-100">{list.length} places <span className="font-normal text-zinc-400">· {priced} with a price</span></span>
            <span className="text-[10px] text-zinc-500">{saved.length ? `${saved.length} saved squares · ` : ''}© OpenStreetMap contributors</span>
          </div>
        </div>
        {detent !== 'peek' && (
          <ul className="min-h-0 flex-1 divide-y divide-zinc-800 overflow-y-auto overscroll-contain pb-3">
            {list.map((r) => (
              <li key={r.venue.id}>
                <button className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-zinc-900" onClick={() => { setFlyTo({ lat: r.venue.lat, lng: r.venue.lng, n: Date.now() }); setDetent('peek'); onPick(r); }}>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-zinc-100">{r.venue.name}</span>
                    <span className="block truncate text-xs text-zinc-400">{fmtDistance(r.distanceMiles, units)} · <OpenBadge s={venueOpen(r)} /></span>
                  </span>
                  <span className="shrink-0 text-right">
                    {r.best ? <span className="font-bold text-amber-400">{money(r.best.price, r.best.currency)}</span> : <span className="text-xs text-zinc-500">No price yet</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
