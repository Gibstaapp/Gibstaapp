import type { BeerVenue, BeerVenueKind } from '@gib/shared';
import { nameKey, usableSite, type OvertureRow } from './hints.ts';

/**
 * Places that Overture Maps lists and OpenStreetMap does not (open data, permissive licenses, saved in our own data).
 * Overture can be stale, so a place is only added when it passes `gatePlace`, and it is removed again the moment OpenStreetMap
 * lists it too (OpenStreetMap wins every tie) or its own website says it closed (the daily crawl does that for every place).
 * Browser-safe, no node: imports.
 */
export interface OverturePlaceRow extends OvertureRow {
  /** How many source datasets list it (more = more independent evidence it exists). */
  nsources?: number | null;
  address?: string | null;
}

/** What each Overture category is to us. Anything not listed (barbecue restaurants, smoothie "bars", salad bars...) is not a place for beer. */
const KIND: Record<string, BeerVenueKind> = {
  bar: 'bar', pub: 'bar', irish_pub: 'bar', sports_bar: 'bar', dive_bar: 'bar', cocktail_bar: 'bar', beer_bar: 'bar', wine_bar: 'bar',
  gastropub: 'bar', tavern: 'bar', lounge: 'bar', tapas_bar: 'bar', beer_garden: 'bar', gay_bar: 'bar', karaoke_bar: 'bar', piano_bar: 'bar',
  hookah_bar: 'bar', tiki_bar: 'bar', speakeasy: 'bar', whiskey_bar: 'bar', jazz_and_blues: 'bar', comedy_club: 'bar', nightclub: 'bar', brewery: 'brewery',
  brewpub: 'brewery', taproom: 'brewery',
  liquor_store: 'store', beer_wine_spirits_store: 'store', beer_store: 'store',
  bar_and_grill_restaurant: 'restaurant',
  // Not listed on purpose: wineries, distilleries and wine shops (no beer), pizza and other restaurant chains (they would add
  // hundreds of places per city that never show a beer price), smoothie and salad "bars".
};
export const kindOfCategory = (category: string | null | undefined): BeerVenueKind | null => (category ? KIND[category] ?? null : null);

/** The sources' permissive-license check, the status, the confidence and the evidence a place must have to be shown. */
export const MIN_CONFIDENCE = 0.8;
export const MIN_SOURCES_WITHOUT_SITE = 3;
export interface Gated { id: string; name: string; kind: BeerVenueKind; lat: number; lng: number; website?: string; address?: string }
export function gatePlace(r: OverturePlaceRow): Gated | null {
  const kind = kindOfCategory(r.category);
  if (!kind || !r.name || r.status !== 'open') return null;
  if (!(Number(r.confidence) >= MIN_CONFIDENCE)) return null;
  const website = usableSite(r.websites);
  // Evidence it exists: its own website (the crawl then checks that the page names the place and that it hasn't closed), or
  // three independent datasets listing it. A place with neither is not shown, however confident Overture is.
  if (!website && !(Number(r.nsources) >= MIN_SOURCES_WITHOUT_SITE)) return null;
  return { id: `overture:${r.id}`, name: r.name.trim(), kind, lat: r.lat, lng: r.lng, ...(website ? { website } : {}), ...(r.address ? { address: r.address } : {}) };
}

const metres = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const R = 6371000, r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

/** A place OpenStreetMap (or a hand-entered seed) already has: the same name key within 150 m. */
export function hasTwin(p: { name: string; lat: number; lng: number }, others: { name: string; lat: number; lng: number }[], maxMetres = 150): boolean {
  const k = nameKey(p.name);
  return !!k && others.some((o) => nameKey(o.name) === k && metres(o, p) <= maxMetres);
}

/** A list that mixes sources (daily tiles + places the Worker loaded): an Overture place OpenStreetMap lists too is shown once, as the OpenStreetMap one. */
export function withoutOvertureTwins<T extends { name: string; lat: number; lng: number; source: string }>(venues: T[]): T[] {
  const base = venues.filter((v) => v.source !== 'overture');
  return venues.length === base.length ? venues : venues.filter((v) => v.source !== 'overture' || !hasTwin(v, base));
}

/**
 * Which Overture places to add and which already-added ones to drop, given the venues now in the data.
 * `existing` includes the Overture places added earlier (source 'overture'); everything else is OpenStreetMap or hand-entered.
 */
export function mergeOverture(existing: BeerVenue[], places: Gated[]): { add: BeerVenue[]; remove: string[] } {
  const base = existing.filter((v) => v.source !== 'overture');
  const wanted = new Map<string, Gated>();
  for (const p of places) if (!hasTwin(p, base)) wanted.set(p.id, p);
  const add = [...wanted.values()].map((p): BeerVenue => ({
    id: p.id, name: p.name, kind: p.kind, lat: p.lat, lng: p.lng, source: 'overture',
    ...(p.address ? { address: p.address } : {}),
    ...(p.website ? { website: p.website, websiteSource: 'overture' as const } : {}),
  }));
  const remove = existing.filter((v) => v.source === 'overture' && !wanted.has(v.id)).map((v) => v.id);
  return { add, remove };
}
