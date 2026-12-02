import { useState } from 'react';
import { MapContainer, TileLayer, CircleMarker, Popup, useMapEvents } from 'react-leaflet';
import type { RankedVenue } from '@gib/shared';
import { haversine } from '../geo.ts';
import { openText } from './Place.tsx';
import { money, venueOpen } from '../beerFormat.ts';

/** The beer map. Its own file so the map library (the biggest part of the page) is only downloaded when someone opens the Map view. */
/** Tells the page where the map's centre is after every pan or zoom. */
function MapWatcher({ onMove }: { onMove: (c: { lat: number; lng: number }) => void }) {
  const map = useMapEvents({ moveend: () => { const c = map.getCenter(); onMove({ lat: c.lat, lng: c.lng }); } });
  return null;
}

export default function BeerMap({ list, fix, searchedAt, picked, busy, onPick, onSearchHere, onBack }: {
  list: RankedVenue[]; fix: { lat: number; lng: number }; searchedAt: { lat: number; lng: number }; picked: boolean; busy: boolean;
  onPick: (r: RankedVenue) => void; onSearchHere: (c: { lat: number; lng: number }) => void; onBack: () => void;
}) {
  // Where the map is looking now; the button shows once it has moved away from the spot the places were searched around.
  const [center, setCenter] = useState<{ lat: number; lng: number } | null>(null);
  const moved = !!center && haversine(center.lat, center.lng, searchedAt.lat, searchedAt.lng) > 0.5;
  const prices = list.filter((r) => r.best).map((r) => r.best!.price);
  const min = Math.min(...prices), max = Math.max(...prices);
  const color = (r: RankedVenue) => {
    if (!r.best) return '#71717a';
    const t = max === min ? 0 : (r.best.price - min) / (max - min);
    return `hsl(${45 - t * 40} 95% ${55 - t * 10}%)`;
  };
  return (
    <div className="relative isolate h-[calc(100vh-14rem)] m-3 rounded-2xl overflow-hidden border border-zinc-800">
      {moved && !busy && center && (
        <button className="absolute top-3 left-1/2 z-[1000] -translate-x-1/2 rounded-full bg-amber-400 px-4 py-2 text-sm font-semibold text-black shadow-lg" onClick={() => onSearchHere(center)}>
          🔍 Search this area
        </button>
      )}
      {busy && <div className="absolute top-3 left-1/2 z-[1000] -translate-x-1/2 rounded-full bg-zinc-900/90 px-4 py-2 text-sm text-zinc-200 shadow-lg">Searching…</div>}
      {picked && <button className="absolute bottom-3 left-3 z-[1000] rounded-full border border-zinc-700 bg-zinc-900/90 px-3 py-1.5 text-xs text-zinc-200" onClick={onBack}>📍 Back to my location</button>}
      <MapContainer center={[searchedAt.lat, searchedAt.lng]} zoom={13} className="h-full w-full">
        <MapWatcher onMove={setCenter} />
        <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
        <CircleMarker center={[fix.lat, fix.lng]} radius={7} pathOptions={{ color: '#fff', fillColor: '#3b82f6', fillOpacity: 1 }}><Popup>You</Popup></CircleMarker>
        {list.map((r) => (
          <CircleMarker key={r.venue.id} center={[r.venue.lat, r.venue.lng]} radius={r.best ? 10 : 6}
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
    </div>
  );
}
