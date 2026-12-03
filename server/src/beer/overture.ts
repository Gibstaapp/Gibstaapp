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
export function hasTwin(p: { name: string; lat: number; lng: number; kind?: string }, others: { name: string; lat: number; lng: number; kind?: string }[], maxMetres = 150): boolean {
  const k = nameKey(p.name);
  // A bar and a restaurant of the same name next door ("Tipsy Crow Bar" / "Tipsy Crow Restaurant") are two listings, not one place:
  // a restaurant never stands in for a bar, or the bar is never added and the restaurant (hidden without beer info) leaves nothing.
  const sameClass = (o: { kind?: string }) => p.kind === undefined || o.kind === undefined || (o.kind === 'restaurant') === (p.kind === 'restaurant');
  return !!k && others.some((o) => nameKey(o.name) === k && sameClass(o) && metres(o, p) <= maxMetres);
}

/**
 * The same place listed twice (a map point and its building outline, two Overture records, a bar and its restaurant entry):
 * same name key within 60 m. Keeps the copy with the most beer information (prices, happy hours), then the one with more facts
 * (website, hours, address), then the hand-entered / OpenStreetMap one over an Overture one. Returns the shorter list and which
 * id each dropped copy became, so the prices and happy hours that were attached to it can follow.
 */
export function collapseTwins<T extends { id: string; name: string; lat: number; lng: number; source: string; kind?: string; website?: string; websiteSource?: string; openingHours?: string; address?: string; phone?: string }>(
  venues: T[], infoOf: (id: string) => number, maxMetres = 60,
): { venues: T[]; moved: Map<string, string> } {
  // A bar beats a restaurant listing of the same place (the restaurant is only shown when it has beer information, the bar always is);
  // the dropped listing's website, hours, address and phone are given to the survivor so nothing known is lost.
  const rank = (v: T) => [+(v.kind !== 'restaurant'), infoOf(v.id), +!!v.website + +!!v.openingHours + +!!v.address, v.source === 'overture' ? 0 : 1];
  const better = (a: T, b: T) => { const x = rank(a), y = rank(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] > y[i]; return a.id < b.id; };
  const groups = new Map<string, T[]>();
  for (const v of venues) { const k = nameKey(v.name); if (k) (groups.get(k) ?? groups.set(k, []).get(k)!).push(v); }
  const dropped = new Map<string, string>();
  const fill = new Map<string, Partial<T>>();
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const kept: T[] = [];
    for (const v of [...g].sort((a, b) => (better(a, b) ? -1 : 1))) {
      const twin = kept.find((k) => metres(k, v) <= maxMetres);
      if (twin) {
        dropped.set(v.id, twin.id);
        const add = fill.get(twin.id) ?? fill.set(twin.id, {}).get(twin.id)!;
        for (const f of ['website', 'openingHours', 'address', 'phone'] as const) if (!twin[f] && !add[f] && v[f]) add[f] = v[f] as never;
        if (!twin.website && !add.websiteSource && add.website && v.websiteSource) add.websiteSource = v.websiteSource;
      } else kept.push(v);
    }
  }
  if (!dropped.size) return { venues, moved: dropped };
  return { venues: venues.filter((v) => !dropped.has(v.id)).map((v) => (fill.has(v.id) && Object.keys(fill.get(v.id)!).length ? { ...v, ...fill.get(v.id) } : v)), moved: dropped };
}

/** A list that mixes sources (daily tiles + places the Worker loaded): an Overture place OpenStreetMap lists too is shown once, as the OpenStreetMap one. */
export function withoutOvertureTwins<T extends { name: string; lat: number; lng: number; source: string; kind?: string }>(venues: T[]): T[] {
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
  // Overture sometimes has two records for one place: only one of them is added.
  const once = collapseTwins([...wanted.values()].map((p) => ({ ...p, source: 'overture' })), () => 0).venues;
  const add = once.map((p): BeerVenue => ({
    id: p.id, name: p.name, kind: p.kind, lat: p.lat, lng: p.lng, source: 'overture',
    ...(p.address ? { address: p.address } : {}),
    ...(p.website ? { website: p.website, websiteSource: 'overture' as const } : {}),
  }));
  const keep = new Set(once.map((p) => p.id));
  const remove = existing.filter((v) => v.source === 'overture' && !keep.has(v.id)).map((v) => v.id);
  return { add, remove };
}

/**
 * The Overture places that belong in ONE map square and that this square's OpenStreetMap list does not already have (same rules as
 * the daily data: gated, OpenStreetMap wins every tie, two Overture records for one place give one). Used when the PC stores a square
 * for the Worker, so a place with no OpenStreetMap entry (most of a small resort town) is in the square from the start.
 * A twin just across a square's edge is dropped when the list is shown (`withoutOvertureTwins`).
 */
export function overtureForSquare(inSquare: (lat: number, lng: number) => boolean, gated: Gated[], osm: BeerVenue[]): BeerVenue[] {
  return mergeOverture(osm, gated.filter((g) => inSquare(g.lat, g.lng))).add;
}

/**
 * A square that is re-read from OpenStreetMap keeps the Overture places it already had, unless OpenStreetMap lists them now
 * (the fresh answer would otherwise wipe them out at the first refresh).
 */
export function withKeptOverture(fresh: BeerVenue[], old: BeerVenue[]): BeerVenue[] {
  const kept = old.filter((v) => v.source === 'overture');
  if (!kept.length) return fresh;
  return [...fresh, ...mergeOverture(fresh, kept as unknown as Gated[]).add];
}

/**
 * Overture places are re-added on every rebuild of the data. A place already stored keeps what was learned about it since (opening
 * hours read from its own website, phone, city, address): the plain Overture record has none of those and would wipe them out.
 */
export function keepKnown(add: BeerVenue[], existing: BeerVenue[]): BeerVenue[] {
  const byId = new Map(existing.map((v) => [v.id, v]));
  return add.map((a) => {
    const old = byId.get(a.id);
    if (!old) return a;
    return {
      ...a,
      // Overture supplies no hours, so any stored hours are the site's: marked as such (and keep the proof the crawl recorded).
      ...(old.openingHours ? { openingHours: old.openingHours, hoursFrom: 'site' as const, ...(old.hoursAddrOk ? { hoursAddrOk: true } : {}) } : {}),
      ...(old.phone ? { phone: old.phone } : {}),
      ...(old.city ? { city: old.city } : {}),
      ...(old.address && !a.address ? { address: old.address } : {}),
    };
  });
}

/**
 * A place re-read from OpenStreetMap replaces the stored record. What the map does not have but we learned since (opening hours read from
 * the place's own website, a website from the Overture hints, phone, city, address) is kept; whatever the map has wins.
 */
const STRIPPED_MIN = 10, STRIPPED_SHARE = 0.1;
export function fillFromStored(fresh: BeerVenue[], stored: BeerVenue[]): BeerVenue[] {
  const byId = new Map(stored.map((v) => [v.id, v]));
  // An answer that comes back without opening hours for a large share of places whose map hours we hold is a bad answer (a mirror that strips
  // tags; run 12 on Dec 3 did this to 109 of 459 Seattle places), not 100 owners deleting their hours: those hours stay what they were.
  let hadMapHours = 0, lackNow = 0;
  for (const v of fresh) { const o = byId.get(v.id); if (o && o.source === 'osm' && v.source === 'osm' && o.openingHours && !o.hoursFrom) { hadMapHours++; if (!v.openingHours) lackNow++; } }
  const tagsStripped = lackNow >= STRIPPED_MIN && lackNow > hadMapHours * STRIPPED_SHARE;
  return fresh.map((v) => {
    const old = byId.get(v.id);
    if (!old) return v;
    const out: BeerVenue = { ...v };
    if (tagsStripped && !v.openingHours && old.openingHours && !old.hoursFrom && old.source === 'osm' && v.source === 'osm') { out.openingHours = old.openingHours; if (old.phone && !out.phone) out.phone = old.phone; if (old.city && !out.city) out.city = old.city; if (old.address && !out.address) out.address = old.address; if (!out.website && old.website) { out.website = old.website; if (old.websiteSource) out.websiteSource = old.websiteSource; } return out; }
    // Hours the fresh map record lacks can only have come from the crawl (the map would have supplied its own), so they are marked as the
    // site's; hours stored before the mark existed get it here and become judgeable. Seed and team hours stay unmarked.
    if (!out.openingHours && old.openingHours) {
      out.openingHours = old.openingHours;
      if (old.hoursFrom === 'site' || (old.source === 'osm' && out.source === 'osm')) out.hoursFrom = 'site';
      // Stored hours with no mark were the map's (or older than the mark): when the rules later refuse the site's version they fall back to these,
      // never to nothing (Dec 3: Local Tide and Mr. B's Meadery, both tagged on OpenStreetMap, ended up with no hours at all).
      if (old.hoursFrom !== 'site' && old.source === 'osm' && !old.mapHours) out.mapHours = old.openingHours;
    }
    // The map's own hours, remembered while the site's are shown, must survive a re-read of the place.
    if (old.mapHours && !out.mapHours && out.openingHours !== old.mapHours) out.mapHours = old.mapHours;
    if (!out.phone && old.phone) out.phone = old.phone;
    if (!out.city && old.city) out.city = old.city;
    if (!out.address && old.address) out.address = old.address;
    if (!out.website && old.website) { out.website = old.website; if (old.websiteSource) out.websiteSource = old.websiteSource; }
    return out;
  });
}

/**
 * When two listings of one place are shown as one (`collapseTwins`), both were read from the same website, so the survivor ends up with
 * every price and happy hour twice. Keep one of each: same place, item, price, kind, days, times, size and currency.
 */
export function dedupeSame<T extends { venueId: string }>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((r) => {
    const x = r as unknown as Record<string, unknown>;
    const k = JSON.stringify([r.venueId, String(x.item ?? '').toLowerCase(), x.price, x.kind, x.category, x.days, x.start, x.end, x.size, x.currency, x.addOn, x.withBeer]);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
