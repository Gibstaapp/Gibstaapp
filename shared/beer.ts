// ---- Beer side of the app (ported from the BeerFinder prototype) ----

/** 'restaurant' = a restaurant or grill: shown only when its own website lists beer prices or a happy hour. */
export type BeerVenueKind = 'bar' | 'brewery' | 'store' | 'restaurant';

export interface BeerVenue {
  id: string;               // "osm:node/123" or "custom:<slug>"
  name: string;
  kind: BeerVenueKind;
  lat: number;
  lng: number;
  address?: string;
  city?: string;
  website?: string;
  /** Where `website` came from. Missing = OpenStreetMap's own tag. 'overture' = found by matching the place to Overture Maps (server/website-hints.json). */
  websiteSource?: 'overture';
  phone?: string;
  openingHours?: string;    // OpenStreetMap opening_hours syntax, e.g. "Mo-Fr 11:00-02:00; Sa,Su 10:00-02:00"
  /** 'site' = `openingHours` was read from the place's own website (the crawl set it); missing = the map's own. Only 'site' hours may be cleared by the crawl. */
  hoursFrom?: 'site';
  /** The crawl saw the hours page print this place's own address and no other: proof the hours are this branch's (see withoutUnprovenSharedHours). */
  hoursAddrOk?: boolean;
  /** The map's own hours, kept while the website's hours are shown instead, so they can come back if the site's are later refused. */
  mapHours?: string;
  /**
   * Set on the phone only (never in the data files): `openingHours` is a visitor's report (shared/hours-report.ts), used because the
   * map and the place's website gave none. The value is the report's id, so its author can remove it.
   */
  hoursReportId?: string;
  /** 'overture' = listed by Overture Maps and not by OpenStreetMap (server/overture-places.json, gated in server/src/beer/overture.ts). */
  source: 'osm' | 'seed' | 'user' | 'overture';
}

export type BeerPriceKind = 'regular' | 'happy_hour' | 'special';
export type BeerPriceSource = 'website' | 'seed' | 'user' | 'team';

/**
 * Money a price can be in. `max` = a beer report must be below this (typo and spam guard). `perDollar` = a rough
 * weight used only to put prices on one scale when sorting; nothing converted is ever shown.
 */
export const CURRENCIES = {
  USD: { symbol: '$', max: 100, perDollar: 1 },
  EUR: { symbol: '€', max: 100, perDollar: 1 },
  GBP: { symbol: '£', max: 100, perDollar: 1 },
  CHF: { symbol: 'CHF ', max: 100, perDollar: 1 },
  CAD: { symbol: 'C$', max: 150, perDollar: 1.4 },
  AUD: { symbol: 'A$', max: 150, perDollar: 1.5 },
  CNY: { symbol: 'CN¥', max: 700, perDollar: 7 },
  MXN: { symbol: 'MX$', max: 2000, perDollar: 18 },
  THB: { symbol: '฿', max: 3500, perDollar: 35 },
  JPY: { symbol: '¥', max: 15_000, perDollar: 150 },
  KRW: { symbol: '₩', max: 150_000, perDollar: 1400 },
} as const;
export type Currency = keyof typeof CURRENCIES;
export const isCurrency = (c: unknown): c is Currency => typeof c === 'string' && Object.hasOwn(CURRENCIES, c);

/** Why a reported name and price can't be saved, in words for the person; null = fine. */
export function reportProblem(item: string | undefined, price: number, currency: unknown): string | null {
  const c = currency ?? 'USD';
  if (!isCurrency(c)) return 'Choose a currency';
  if (!item?.trim()) return 'Need a name for the drink';
  const { symbol, max } = CURRENCIES[c];
  return price > 0 && price < max ? null : `Enter a price above 0 and under ${symbol}${max.toLocaleString('en-US')}`;
}

/** One known price for a beer at a venue. */
/** The drinks a search can be about. Beer is the default and always was. */
export type DrinkCategory = 'beer' | 'cocktail' | 'wine';
export const DRINKS: readonly (readonly [DrinkCategory, string])[] = [['beer', 'Beer'], ['cocktail', 'Cocktails'], ['wine', 'Wine']];
/** A beer price (category missing or 'beer'). Food, cocktails and wine are not. */
export const isBeerPrice = (p: { category?: string }): boolean => !p.category || p.category === 'beer';
/** The drink a price is about, or null for food. */
export const drinkOf = (p: { category?: string }): DrinkCategory | null => (p.category === 'food' ? null : (p.category as DrinkCategory | undefined) ?? 'beer');

export interface BeerPrice {
  id: string;
  venueId: string;
  item: string;             // "Draft pints", "Modelo 24oz can", "Pliny the Elder"
  price: number;            // in `currency`
  currency?: Currency;      // missing = USD (San Diego data)
  size?: string;            // "pint", "16oz", "6-pack"
  kind: BeerPriceKind;
  /** When this price applies. Missing = any time the venue is open. */
  days?: number[];          // 0 = Sunday … 6 = Saturday
  start?: string;           // "15:00"
  end?: string;             // "18:00" (may be < start for past-midnight)
  source: BeerPriceSource;
  sourceUrl?: string;
  snippet?: string;         // the text we found, shown as fine print
  menuDate?: string;        // when the menu itself is dated ("2024-05"), so people can judge how fresh it is
  reportedAt: string;       // ISO
  /**
   * What the price is for. Missing = beer. 'food' = a food price or deal from the same menu (burger $10, $1 wings);
   * 'cocktail' and 'wine' = those drinks. Only 'beer' ever counts as a beer price: always test with `isBeerPrice`, never `!== 'food'`.
   */
  category?: DrinkCategory | 'food';
  /** Food that comes with a beer ("Da Beef + craft beer $14"). */
  withBeer?: boolean;
  /** An add-on price, shown as "+$2" ("Burger combo: add a craft beer + fries"). */
  addOn?: boolean;
}

/** Happy hour window as found on a venue's website (may not list prices). */
export interface HappyHour {
  venueId: string;
  days: number[];
  start: string;
  end: string;
  text: string;
  source: BeerPriceSource;
  sourceUrl?: string;
}

export type BeerSort = 'best' | 'cheapest' | 'closest';

export interface RankedVenue {
  venue: BeerVenue;
  distanceMiles: number;
  bearing: number;          // degrees from north, clockwise
  isOpen: boolean | null;   // null = hours unknown
  hoursLabel?: string;      // "Open until 2 AM", "Opens 11 AM"
  closingSoon?: boolean;    // open, but closes within the hour
  /** Cheapest price that applies right now (happy hour/game day included). */
  best: (BeerPrice & { label: string }) | null;
  happyHourNow: boolean;
  happyHours: HappyHour[];
  prices: BeerPrice[];      // every beer price we know, cheapest first
  /** Food deals and prices from the same menus: happy-hour food and combos first, then cheapest. */
  food: BeerPrice[];
  score: number;
}

export interface BeerQuery {
  lat: number;
  lng: number;
  kind?: BeerVenueKind | 'all';
  openNow?: boolean;
  pricedOnly?: boolean;
  /** Only places we know a beer price for (any price, not only one that applies right now, which is pricedOnly). */
  withPrices?: boolean;
  /** Which drink to rank by (default beer). Cocktail and wine places are ranked by price per drink. */
  drink?: DrinkCategory;
  sort?: BeerSort;
  maxMiles?: number;
  limit?: number;
  /** Where the person actually is, when the search is centred somewhere else (the map's "search this area"): distances and the compass point from here. */
  from?: { lat: number; lng: number };
}

export interface BeerReport {
  venueId: string;
  item: string;
  price: number;
  currency?: Currency;
  size?: string;
  kind: BeerPriceKind;
  days?: number[];
  start?: string;
  end?: string;
  note?: string;
  /** Missing = a beer. A cocktail or a glass of wine is ranked on its own (never mixed into beer prices). */
  category?: 'cocktail' | 'wine';
}
/** The only categories a report may carry; anything else is read as a beer. */
export const reportCategory = (c: unknown): 'cocktail' | 'wine' | undefined => (c === 'cocktail' || c === 'wine' ? c : undefined);
