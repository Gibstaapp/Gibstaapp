import { useEffect, useMemo, useState } from 'react';
import type { PricedItem, UserProfile } from '@gib/shared';
import Compass, { type CompassTarget } from '../compass/Compass.tsx';
import { useLocation } from '../compass/sensors.ts';
import { ACCENT, OpenBadge } from './Place.tsx';

const $ = (n: number) => `$${n.toFixed(2)}`;

/** Compass pointing at the store with the best deal in the current list, one store at a time. */
export default function WeedCompass({ items, profile, startStoreId }: { items: PricedItem[]; profile: UserProfile; startStoreId?: string }) {
  const home = useMemo(() => ({ lat: profile.lat, lng: profile.lng }), [profile.lat, profile.lng]);
  const { fix, error, retry } = useLocation(home);
  // Best item per store, in ranked order. Delivery-only stores have no place to walk to.
  const stops = useMemo(() => {
    const seen = new Set<string>();
    return items.filter((i) => i.store.pickup && i.store.lat && i.store.lng && !seen.has(i.store.id) && (seen.add(i.store.id), true));
  }, [items]);
  // Remembered by store, so the arrow stays on it when moving re-sorts the list.
  const [chosen, setChosen] = useState(startStoreId);
  const idx = Math.max(0, stops.findIndex((s) => s.store.id === chosen));
  const it = stops[idx];
  // Settle on the first store shown, so a re-sort doesn't swap it either.
  useEffect(() => { if (it && it.store.id !== chosen) setChosen(it.store.id); }, [it, chosen]);
  if (!it) return <p className="p-6 text-zinc-400 text-sm">No stores with a location in this list.</p>;
  const target: CompassTarget = {
    id: it.store.id,
    name: it.store.name,
    lat: it.store.lat,
    lng: it.store.lng,
    headline: (
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className={`text-2xl font-bold ${ACCENT.weed.text}`}>{$(it.perUnit)}<span className="text-sm font-normal">{it.unitLabel}</span></span>
        <span className="text-sm text-zinc-300">{it.product.name}</span>
      </div>
    ),
    detail: (<>
      <div><OpenBadge s={it.open ?? { isOpen: null }} />{it.store.address ? ` · ${it.store.address}` : ''}</div>
      <div>{$(it.otd)} out the door{it.deal ? ` · ${it.deal.title}` : ''}</div>
    </>),
  };
  return (
    <Compass fix={fix} target={target} side="weed" locationError={error} onRetryLocation={retry}
      position={`${idx + 1} of ${stops.length}`}
      onPrev={idx > 0 ? () => setChosen(stops[idx - 1].store.id) : undefined}
      onNext={idx < stops.length - 1 ? () => setChosen(stops[idx + 1].store.id) : undefined} />
  );
}
