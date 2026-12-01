// ---- Where Gibstaapp works: regions (U.S. / Europe) and the area codes people pick as "home". ----
import { ATHENS_POSTCODES } from './athens-postcodes.ts';
import { NYC_ZIPS } from './nyc-zips.ts';
import { CURRENCIES, type Currency } from './beer.ts';

/** 'us' is San Diego (the original region; the id stays for saved data). */
export type RegionId = 'us' | 'nyc' | 'europe';

export interface Region {
  id: RegionId;
  tab: string;               // tab label in the area-code picker
  city: string;              // the city we cover there
  codeName: string;          // what locals call the code
  currency: 'USD' | 'EUR';
  units: 'mi' | 'km';
  weedLegal: boolean;        // recreational cannabis legal (so the Weed side has shops to show)
  timeZone: string;
  /** Center for the daily refresh and how far it reaches (miles). */
  center: { lat: number; lng: number; miles: number };
  /** U.S. state whose cannabis taxes apply ('CA' San Diego, 'NY' New York). */
  taxState?: 'CA' | 'NY';
  /** Which weed city's shops and rules apply here (set by `localRules`: Los Angeles and San Francisco share the 'us' base region). */
  weedCity?: WeedCityId | null;
}

/**
 * Cities with a weed side, each with its own refresh and its own website file. 'us' = San Diego, 'nyc' = New York.
 * Los Angeles and San Francisco are weed-only cities: they are NOT regions (beer, area codes, currency and units
 * stay with the base region), so they live in this table instead of `REGIONS`.
 */
export type WeedCityId = 'us' | 'nyc' | 'la' | 'sf' | 'seattle' | 'mammoth';
/** States whose cannabis taxes we compute. */
export type TaxState = 'CA' | 'NY' | 'WA';
export interface WeedCity {
  id: WeedCityId;
  name: string;
  /** Center for the daily refresh and how far it reaches (miles). */
  center: { lat: number; lng: number; miles: number };
  taxState: TaxState;
  /** ZIP handed to sources that want one (delivery ZIP). */
  defaultZip: string;
  file: string;
}

export const REGIONS: Record<RegionId, Region> = {
  us: { id: 'us', tab: '🌴 San Diego', city: 'San Diego', codeName: 'ZIP', currency: 'USD', units: 'mi', weedLegal: true, timeZone: 'America/Los_Angeles', center: { lat: 32.8566, lng: -117.2091, miles: 30 }, taxState: 'CA' },
  nyc: { id: 'nyc', tab: '🗽 New York', city: 'New York', codeName: 'ZIP', currency: 'USD', units: 'mi', weedLegal: true, timeZone: 'America/New_York', center: { lat: 40.7306, lng: -73.9352, miles: 20 }, taxState: 'NY' },
  europe: { id: 'europe', tab: '🇪🇺 Europe', city: 'Athens', codeName: 'postcode', currency: 'EUR', units: 'km', weedLegal: false, timeZone: 'Europe/Athens', center: { lat: 37.9838, lng: 23.7275, miles: 25 } },
};

export const WEED_CITIES: Record<WeedCityId, WeedCity> = {
  us: { id: 'us', name: 'San Diego', center: REGIONS.us.center, taxState: 'CA', defaultZip: '92122', file: 'weed.json' },
  nyc: { id: 'nyc', name: 'New York', center: REGIONS.nyc.center, taxState: 'NY', defaultZip: '10003', file: 'weed-nyc.json' },
  // 20 miles around downtown reaches the San Fernando Valley, Santa Monica and the Long Beach edge.
  la: { id: 'la', name: 'Los Angeles', center: { lat: 34.0537, lng: -118.2428, miles: 20 }, taxState: 'CA', defaultZip: '90012', file: 'weed-la.json' },
  sf: { id: 'sf', name: 'San Francisco', center: { lat: 37.7793, lng: -122.4193, miles: 10 }, taxState: 'CA', defaultZip: '94103', file: 'weed-sf.json' },
  // Seattle plus the King County cities next to it (Shoreline, Burien, Tukwila, SeaTac...). Washington: no Eaze, no delivery.
  // Mammoth Lakes (town shops) and Bishop (about 37 miles south, the nearest other storefronts): 45 miles around the town.
  mammoth: { id: 'mammoth', name: 'Mammoth Lakes', center: { lat: 37.6485, lng: -118.9721, miles: 45 }, taxState: 'CA', defaultZip: '93546', file: 'weed-mammoth.json' },
  seattle: { id: 'seattle', name: 'Seattle', center: { lat: 47.6062, lng: -122.3321, miles: 12 }, taxState: 'WA', defaultZip: '98101', file: 'weed-seattle.json' },
};
export const WEED_CITY_ORDER: WeedCityId[] = ['us', 'nyc', 'la', 'sf', 'seattle', 'mammoth'];

export interface HomeArea { lat: number; lng: number; area: string; city: string; region: RegionId }

/** Approximate centroids for San Diego County ZIPs (kept local so your location isn't sent to a geocoding service). */
export const SD_ZIPS: Record<string, { lat: number; lng: number; area: string }> = {
  '92101': { lat: 32.7194, lng: -117.1628, area: 'Downtown' },
  '92102': { lat: 32.7157, lng: -117.1170, area: 'Golden Hill' },
  '92103': { lat: 32.7470, lng: -117.1680, area: 'Hillcrest' },
  '92104': { lat: 32.7400, lng: -117.1290, area: 'North Park' },
  '92105': { lat: 32.7375, lng: -117.0920, area: 'City Heights' },
  '92106': { lat: 32.7270, lng: -117.2320, area: 'Point Loma' },
  '92107': { lat: 32.7420, lng: -117.2440, area: 'Ocean Beach' },
  '92108': { lat: 32.7740, lng: -117.1420, area: 'Mission Valley' },
  '92109': { lat: 32.7940, lng: -117.2400, area: 'Pacific Beach' },
  '92110': { lat: 32.7660, lng: -117.2000, area: 'Morena / Midway' },
  '92111': { lat: 32.8050, lng: -117.1690, area: 'Linda Vista / Kearny Mesa' },
  '92113': { lat: 32.6970, lng: -117.1160, area: 'Logan Heights' },
  '92114': { lat: 32.7070, lng: -117.0550, area: 'Encanto' },
  '92115': { lat: 32.7610, lng: -117.0700, area: 'College Area' },
  '92116': { lat: 32.7650, lng: -117.1230, area: 'Normal Heights' },
  '92117': { lat: 32.8250, lng: -117.2000, area: 'Clairemont' },
  '92119': { lat: 32.8030, lng: -117.0280, area: 'San Carlos' },
  '92120': { lat: 32.7950, lng: -117.0720, area: 'Del Cerro' },
  '92121': { lat: 32.8990, lng: -117.2050, area: 'Sorrento Valley' },
  '92122': { lat: 32.8566, lng: -117.2091, area: 'University City' },
  '92123': { lat: 32.8090, lng: -117.1340, area: 'Serra Mesa' },
  '92124': { lat: 32.8270, lng: -117.0870, area: 'Tierrasanta' },
  '92126': { lat: 32.9160, lng: -117.1400, area: 'Mira Mesa' },
  '92127': { lat: 33.0200, lng: -117.1200, area: 'Rancho Bernardo W' },
  '92128': { lat: 32.9960, lng: -117.0720, area: 'Rancho Bernardo' },
  '92129': { lat: 32.9650, lng: -117.1220, area: 'Rancho Penasquitos' },
  '92130': { lat: 32.9550, lng: -117.2250, area: 'Carmel Valley' },
  '92131': { lat: 32.9120, lng: -117.0870, area: 'Scripps Ranch' },
  '92037': { lat: 32.8410, lng: -117.2560, area: 'La Jolla' },
  '91910': { lat: 32.6370, lng: -117.0670, area: 'Chula Vista' },
  '91911': { lat: 32.6080, lng: -117.0490, area: 'Chula Vista S' },
  '91950': { lat: 32.6700, lng: -117.0950, area: 'National City' },
  '91941': { lat: 32.7600, lng: -117.0100, area: 'La Mesa' },
  '91945': { lat: 32.7330, lng: -117.0330, area: 'Lemon Grove' },
  '92020': { lat: 32.7950, lng: -116.9700, area: 'El Cajon' },
  '92024': { lat: 33.0500, lng: -117.2600, area: 'Encinitas' },
  '92054': { lat: 33.1950, lng: -117.3700, area: 'Oceanside' },
  '92083': { lat: 33.1950, lng: -117.2500, area: 'Vista' },
  '92025': { lat: 33.1100, lng: -117.0700, area: 'Escondido' },
};

/** Tabs in the area-code picker, in order. */
export const REGION_ORDER: RegionId[] = ['us', 'nyc', 'europe'];

/** Every area code you can pick, with its region. U.S. ZIPs are 5 digits ("92122", "10003"); Athens postcodes are "105 58". */
export const AREAS: Record<string, HomeArea> = {
  ...Object.fromEntries(Object.entries(SD_ZIPS).map(([k, v]) => [k, { ...v, city: 'San Diego', region: 'us' as const }])),
  ...Object.fromEntries(Object.entries(NYC_ZIPS).map(([k, v]) => [k, { ...v, region: 'nyc' as const }])),
  ...Object.fromEntries(Object.entries(ATHENS_POSTCODES).map(([k, v]) => [k, { ...v, region: 'europe' as const }])),
};

export const regionOf = (homeZip: string | undefined): Region => REGIONS[(homeZip && AREAS[homeZip]?.region) || 'us'];

/** Each city's daily beer refresh owns these status lines (San Diego in dollars, Athens in euros). */
export const BEER_STATUS_SOURCES: Record<RegionId, string[]> = { us: ['osm', 'bar-websites'], nyc: ['nyc-places', 'nyc-bar-websites'], europe: ['athens-places', 'athens-menus'] };

/** Each weed city has its own data file on the website, so a phone only downloads its own city. */
export const WEED_FILES = Object.fromEntries(WEED_CITY_ORDER.map((id) => [id, WEED_CITIES[id].file])) as Record<WeedCityId, string>;

/** Nothing farther than this from your home area code is ever shown (keeps San Diego and Athens apart). */
export const MAX_RESULT_MILES = 100;

/** Which region a place is in, from its location: Greece = Europe (Athens), the New York area = New York, else San Diego. */
export const regionAt = (p: { lat: number; lng: number }): Region =>
  REGIONS[p.lat > 34.5 && p.lat < 42 && p.lng > 19 && p.lng < 30 ? 'europe'
    : p.lat > 40.3 && p.lat < 41.3 && p.lng > -74.6 && p.lng < -73.2 ? 'nyc' : 'us'];

// Rough New Jersey and Connecticut borders inside the New York box, as [lat, lng] rings. Borders on land follow
// the state lines; on water they run mid-river / mid-bay (Hudson, Kill Van Kull, Arthur Kill, Raritan Bay).
const NJ_NEAR_NYC: [number, number][] = [
  [41.3, -74.6], [41.3, -74.57], [40.995, -73.907], [40.9, -73.932], [40.85, -73.952], [40.8, -73.978], [40.76, -74.005],
  [40.72, -74.018], [40.69, -74.035], [40.655, -74.075], [40.645, -74.13], [40.64, -74.19], [40.6, -74.205], [40.555, -74.215],
  [40.51, -74.255], [40.495, -74.26], [40.5, -74.1], [40.52, -74.0], [40.5, -73.9], [40.3, -73.9], [40.3, -74.6],
];
const CT_NEAR_NYC: [number, number][] = [[41.3, -73.2], [41.3, -73.52], [41.21, -73.48], [41.1, -73.728], [40.998, -73.659], [41.0, -73.2]];
function inRing(p: { lat: number; lng: number }, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [yi, xi] = ring[i], [yj, xj] = ring[j];
    if (yi > p.lat !== yj > p.lat && p.lng < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Which city's weed list a shop belongs to, or null for none. Stricter than regionAt: New York's list is New York
 * State only (its tax is New York's), so shops across the river in New Jersey or in Connecticut are left out.
 * Bars there still show on the beer side.
 */
export function weedRegionAt(p: { lat: number; lng: number }): WeedCityId | 'europe' | null {
  // Los Angeles, San Francisco and Seattle are carved out of the base 'us' region (their circles don't touch San Diego's or each other's).
  for (const id of ['la', 'sf', 'seattle', 'mammoth'] as const) if (milesFrom(p, WEED_CITIES[id].center) <= WEED_CITIES[id].center.miles) return id;
  const r = regionAt(p).id;
  if (r === 'nyc' && (inRing(p, NJ_NEAR_NYC) || inRing(p, CT_NEAR_NYC))) return null;
  return r;
}

/** State whose cannabis taxes apply to a shop here (from where the shop is, never from the viewer's city). */
const taxStateCache = new Map<string, TaxState>(); // a shop never moves; ranking asks per product
export function taxStateAt(p: { lat: number; lng: number }): TaxState {
  const key = `${p.lat},${p.lng}`;
  let r = taxStateCache.get(key);
  if (!r) {
    const c = weedRegionAt(p);
    r = (c && c !== 'europe' ? WEED_CITIES[c].taxState : regionAt(p).taxState) ?? 'CA';
    if (taxStateCache.size > 20_000) taxStateCache.clear();
    taxStateCache.set(key, r);
  }
  return r;
}

/**
 * The weed city whose list a person standing here should see: the nearest city whose refresh circle (plus a margin)
 * reaches them, or null when none does (then Weed is off). Used to pick the website file.
 */
export function weedCityNear(p: { lat: number; lng: number }): WeedCityId | null {
  if (!inUS(p)) return null;
  let best: WeedCityId | null = null, bestMiles = Infinity;
  for (const id of WEED_CITY_ORDER) {
    const c = WEED_CITIES[id].center, d = milesFrom(p, c);
    if (d <= c.miles + WEED_MARGIN_MILES && d < bestMiles) { best = id; bestMiles = d; }
  }
  return best;
}

// ---- units & money, so both regions read naturally ----
export const KM_PER_MI = 1.609344;
const toUnits = (miles: number, units: Region['units']) => (units === 'km' ? miles * KM_PER_MI : miles);

/** "4.3 mi" / "6.9 km". */
export function fmtDistance(miles: number, units: Region['units'], digits = 1): string {
  return `${toUnits(miles, units).toFixed(digits)} ${units}`;
}
/** Short distance for the compass: feet/metres up close. */
export function fmtNear(miles: number, units: Region['units']): string {
  if (units === 'km') {
    const km = miles * KM_PER_MI;
    return km < 1 ? `${Math.round(km * 1000)} m` : `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
  }
  return miles < 0.1 ? `${Math.round(miles * 5280)} ft` : `${miles < 10 ? miles.toFixed(1) : Math.round(miles)} mi`;
}
/** Distance-filter choices in the region's units, as [miles, label]. */
export function distanceChoices(units: Region['units'], mi: number[], km: number[]): [number, string][] {
  return units === 'km' ? km.map((k) => [k / KM_PER_MI, `≤ ${k} km`]) : mi.map((m) => [m, `≤ ${m} mi`]);
}
export const CURRENCY_SYMBOL = Object.fromEntries(Object.entries(CURRENCIES).map(([k, v]) => [k, v.symbol])) as Record<Currency, string>;

// ---- what applies where you are standing ----
// Rough outlines, kept here so your position is never sent to a lookup service. [lat, lng] rings.
const US_RINGS: [number, number][][] = [
  [[49, -123.3], [49, -95.15], [48.6, -93.3], [48, -89.5], [46.5, -84.5], [45.8, -83.5], [43, -82.4], [42.32, -83.04], [42.0, -83.15], [41.7, -82.5],
    [42.9, -78.9], [43.3, -79.05], [43.6, -78.7], [43.6, -76.8], [44.2, -76.35], [45, -74.7], [45, -71.5], [45.3, -71], [47.4, -69.2], [47.1, -67.8],
    [45.2, -67.2], [44.6, -66.9], [41, -69.5], [35, -75], [30, -80.5], [25, -79.9], [24.4, -81.8], [28.5, -84], [29, -89], [28.5, -96], [25.95, -97.1],
    [26.4, -99.1], [29.8, -101.4], [29, -103.2], [31.75, -106.5], [31.33, -108.2], [31.33, -111.07], [32.49, -114.8], [32.534, -117.13], [32.5, -117.4],
    [34, -121], [40.4, -124.6], [48.4, -124.8], [48.2, -123.2]],
  [[51, -179], [51, -130], [55, -130], [60, -141], [70, -141], [72, -157], [65, -169], [52, -179]], // Alaska
  [[18.5, -161], [18.5, -154], [22.5, -154], [22.5, -161]], // Hawaii
];
/** Great Britain and Northern Ireland (which also use miles). */
const UK_RINGS: [number, number][][] = [
  [[49.8, -6.5], [50.7, 1.0], [51.1, 1.5], [53, 1.9], [55.8, -1.5], [61, -0.5], [58.7, -8], [55.4, -5.4], [52, -5.6]],
  [[54.05, -6.1], [54.4, -8.2], [55.1, -7.4], [55.3, -6.1], [54.6, -5.4]],
];
// A place's position never moves, and the border test is a polygon walk: the answer is kept per position (ranking asks it several times per place).
const inUSCache = new Map<string, boolean>();
export const inUS = (p: { lat: number; lng: number }) => {
  const key = `${p.lat},${p.lng}`;
  let r = inUSCache.get(key);
  if (r === undefined) {
    r = US_RINGS.some((ring) => inRing(p, ring));
    if (inUSCache.size > 50_000) inUSCache.clear();
    inUSCache.set(key, r);
  }
  return r;
};

/** Extra miles past a weed city's refresh circle that still count as "there". */
const WEED_MARGIN_MILES = 15;
function milesFrom(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * 3958.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * The rules for the screen where you are: miles or km by country, and Weed only within reach of a city whose shops
 * we track. Anywhere else keeps the base region (for its data) with Weed switched off.
 */
export function localRules(p: { lat: number; lng: number }): Region {
  const base = regionAt(p);
  if (base.id === 'europe') return base;
  const units = inUS(p) || UK_RINGS.some((r) => inRing(p, r)) ? 'mi' : 'km';
  const weedCity = weedCityNear(p);
  return { ...base, units, weedLegal: weedCity !== null, weedCity };
}

/** The one currency prices are in at this place (U.S. dollars, euros in Greece), or null: people say which. */
export const fixedCurrencyAt = (p: { lat: number; lng: number }): Currency | null =>
  regionAt(p).id === 'europe' ? 'EUR' : inUS(p) ? 'USD' : null;
