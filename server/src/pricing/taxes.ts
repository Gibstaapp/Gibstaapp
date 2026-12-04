import type { TaxBreakdown, TaxState, WeedCityId } from '@gib/shared';

/**
 * California cannabis retail taxes, San Diego County.
 *
 * How CA stacks them (CDTFA, cdtfa.ca.gov/industry/cannabis/retailers.htm):
 *   local  = localRate * price                    (city cannabis business tax, when passed to the customer)
 *   base   = price + local + deliveryFee
 *   excise = 15% * base                            (15% from 2025-10-01 through 2029-06-30, per AB 564)
 *   sales  = salesRate * (base + excise)           (excise is part of gross receipts for sales tax)
 *
 * Rates below were checked Nov 2026 against news coverage + CDTFA. Local rates change often:
 * edit this table when a city changes its rate. `verified: false` = best guess, confirm before trusting.
 */
export const CA_EXCISE_RATE = 0.15;

export interface CityTax {
  salesRate: number;
  localCannabisRate: number;
  verified: boolean;
  note?: string;
}

export const CITY_TAXES: Record<string, CityTax> = {
  'san diego':      { salesRate: 0.0775, localCannabisRate: 0.10, verified: true, note: 'City raised retail cannabis tax 8% -> 10% on 2025-05-01' },
  'chula vista':    { salesRate: 0.0875, localCannabisRate: 0.07, verified: true },
  'vista':          { salesRate: 0.0875, localCannabisRate: 0.07, verified: true },
  'encinitas':      { salesRate: 0.0825, localCannabisRate: 0.07, verified: false },
  'oceanside':      { salesRate: 0.0825, localCannabisRate: 0.05, verified: true },
  'lemon grove':    { salesRate: 0.0875, localCannabisRate: 0.05, verified: true },
  'la mesa':        { salesRate: 0.0875, localCannabisRate: 0.05, verified: false, note: 'Council moved to raise 4% -> 5% (Jul 2026); confirm adoption' },
  'national city':  { salesRate: 0.0875, localCannabisRate: 0.05, verified: false },
  'el cajon':       { salesRate: 0.0825, localCannabisRate: 0.05, verified: false },
  'imperial beach': { salesRate: 0.0875, localCannabisRate: 0.05, verified: false },

  // ---- Los Angeles and San Francisco (weed-only cities, added Dec 2026) ----
  // Customer-paid taxes there are the 15% state excise tax plus sales tax. The city's own cannabis tax is a gross
  // receipts tax on the BUSINESS (it is not imposed on the buyer), so it is not added here: whatever a shop passes
  // on is already in its shelf price. localCannabisRate stays 0 on purpose; do not copy San Diego's pass-through rates.
  // Sales tax (state + county + district), CDTFA city and county rates, effective Oct 1 2026, unchanged in the
  // Jan 1 2027 table (CDTFA-95 rev. 40): https://www.cdtfa.ca.gov/taxes-and-fees/rates.aspx and
  // https://www.cdtfa.ca.gov/taxes-and-fees/TaxRatesbyCountyandCity.pdf
  //   Los Angeles 10.250%, San Francisco 8.625%.
  // Excise 15% (Oct 1 2025 - Jun 30 2029), base includes charges the shop passes on, excludes sales tax:
  //   https://www.cdtfa.ca.gov/industry/cannabis/retailers.htm
  // LA cannabis business tax (not on the buyer; $100 per $1,000 gross receipts adult-use retail):
  //   https://finance.lacity.gov/cannabis-tax-rate-table and the Office of Finance Cannabis Tax Compliance Guide
  // SF cannabis business tax (gross receipts tax on businesses, first $1M exempt, start date shown on the page as 2036):
  //   https://sftreasurer.org/business/taxes-fees/cannabis-business-tax-cb
  'los angeles':    { salesRate: 0.1025, localCannabisRate: 0, verified: true, note: 'City cannabis tax is on the business, not the buyer; shops that add it to the bill are not itemized here' },
  'san francisco':  { salesRate: 0.08625, localCannabisRate: 0, verified: true, note: 'City cannabis tax is a business gross receipts tax, not a per-sale tax on the buyer' },

  // ---- Mammoth Lakes (weed-only city, added Dec 2026) ----
  // Sales tax: Town of Mammoth Lakes 7.75% (state + county + district), CDTFA-95 rev. 40, operative Jan 1 2027:
  // https://www.cdtfa.ca.gov/taxes-and-fees/TaxRatesbyCountyandCity.pdf (Mono County alone is 7.25%).
  // Excise 15%: https://www.cdtfa.ca.gov/industry/cannabis/retailers.htm
  // The Town's cannabis tax (Measure C, June 2018, up to 8% of retail gross receipts) is a business license tax on the
  // BUSINESS, not on the buyer, so like Los Angeles it is not itemized (localCannabisRate 0):
  // https://www.monocounty.ca.gov/sites/default/files/fileattachments/elections/page/29102/toml_impartial_analysis_by_town_attorney.pdf
  // Mono County's Measure D applies only to the unincorporated area, not the Town.
  // Bishop (Inyo County), the nearest other storefronts: sales tax 8.75% (6% state + 0.25% county + 1% city + 1.5% districts),
  // CDTFA city rate table effective Jul 1 2026 (https://cdtfa.ca.gov/taxes-and-fees/rates.aspx). Recheck on Jan 1 2027
  // (CDTFA L-1048 announces new district rates). City Ordinance 572 (Chapter 5.32 Commercial Cannabis Activity, Jun 2021:
  // https://cms9files1.revize.com/bishopca/Document%20Center/Department/Planning/Cannabis/Ordinance%20572.pdf) puts no tax on
  // the buyer: the dispensary "shall pay all sales, use, business and other applicable taxes". No Bishop cannabis tax was found.
  'mammoth lakes':  { salesRate: 0.0775, localCannabisRate: 0, verified: true, note: 'Town cannabis tax (Measure C) is on the business, not the buyer; not itemized here' },
  'bishop':         { salesRate: 0.0875, localCannabisRate: 0, verified: true, note: 'Sales tax 8.75% (CDTFA); the city\'s cannabis rules (Ordinance 572) put no tax on the buyer' },
};

/**
 * Neighborhood names sources report as the city, for places inside the City of Los Angeles (same city, same rates).
 * Only names that are neighborhoods of the City of Los Angeles itself; separate cities (Beverly Hills, Culver City,
 * West Hollywood, Santa Monica, Long Beach, Burbank...) are NOT here, so they stay without a verified rate.
 */
export const TAX_CITY_ALIASES: Record<string, string> = Object.fromEntries([
  'hollywood', 'north hollywood', 'van nuys', 'sherman oaks', 'studio city', 'encino', 'tarzana', 'woodland hills', 'west hills',
  'canoga park', 'winnetka', 'reseda', 'northridge', 'chatsworth', 'granada hills', 'porter ranch', 'sylmar', 'pacoima', 'arleta',
  'sun valley', 'panorama city', 'north hills', 'mission hills', 'lake view terrace', 'sunland', 'tujunga', 'valley village',
  'venice', 'westchester', 'playa del rey', 'playa vista', 'mar vista', 'palms', 'west los angeles', 'westwood', 'brentwood',
  'pacific palisades', 'wilmington', 'san pedro', 'harbor city', 'eagle rock', 'highland park', 'atwater village', 'silver lake',
  'echo park', 'los feliz', 'boyle heights', 'watts',
].map((n) => [n, 'los angeles']));

const taxKey = (city: string) => {
  const k = city.trim().toLowerCase();
  return TAX_CITY_ALIASES[k] ?? k;
};

/** True when this city has a rate row checked against an official source (Los Angeles and San Francisco must, never the San Diego fallback). */
export const hasVerifiedCityTax = (city: string) => CITY_TAXES[taxKey(city)]?.verified === true;

// Unincorporated county / unknown city fallback.
export const DEFAULT_CITY_TAX: CityTax = { salesRate: 0.0775, localCannabisRate: 0.05, verified: false };

export function cityTax(city: string): CityTax {
  return CITY_TAXES[taxKey(city)] ?? DEFAULT_CITY_TAX;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Washington adult-use cannabis (Seattle area), checked Dec 2026 against official pages:
 *  - 37% cannabis excise tax on each retail sale, collected from the buyer by the retailer and paid to the Liquor and
 *    Cannabis Board: RCW 69.50.535 https://app.leg.wa.gov/RCW/default.aspx?cite=69.50.535 and DOR
 *    https://dor.wa.gov/taxes-rates/taxes-due-cannabis/cannabis-retailers
 *  - Retail sales tax ALSO applies on top ("separate and in addition to general state and local sales and use taxes",
 *    RCW 69.50.535; DOR cannabis retailers page above), but the excise is NOT part of the selling price that sales tax
 *    is figured on (same DOR page: "not included in the total selling price for purposes of the B&O tax and retail sales tax").
 *  - The excise "must be reflected in the price list or quoted shelf price" in the store and in advertising that lists
 *    prices (RCW 69.50.535). So a Washington shelf price already contains the 37%, and only sales tax is added at the
 *    register: sales = rate * (shelf / 1.37). The receipt itemizes the two taxes separately.
 *  - Sales tax = 6.5% state + local rate by the shop's address. Combined rates, DOR "Local Sales & Use Tax Rates",
 *    effective Oct 1 - Dec 31 2026 (Q4 2026): https://dor.wa.gov/sites/default/files/2026-08/Q426_LSU-flyer-by-county.pdf
 *    Rate lookup by address: https://webgis.dor.wa.gov/taxratelookup/SalesTax.aspx . DOR posts the Q1 2027 table in
 *    late December: recheck then and edit WA_SALES_RATES.
 *  - Not applied: the medical-endorsement excise exemption (recognition-card patients only, RCW 69.50.535).
 * Only cities whose Q4 2026 row is one single combined rate (no separate "Non-RTA" part of the city) are listed.
 * A shop may advertise "tax included" prices (sales tax too), though its receipt still itemizes the sales tax:
 * https://dor.wa.gov/node/37942 . So a source flag saying everything is included is honored (no tax added).
 * Not verified: how many Washington shops really do that; the source flag is all we have.
 */
export const WA_EXCISE_RATE = 0.37;
export const WA_STATE_SALES_RATE = 0.065;
/** Combined sales tax (state 6.5% + local), by city; DOR Q4 2026 flyer, location codes in the comments. */
export const WA_SALES_RATES: Record<string, number> = {
  'seattle': 0.1055,           // 1726 local .0405
  'shoreline': 0.105,          // 1737 local .0400
  'burien': 0.104,             // 1734
  'tukwila': 0.104,            // 1729
  'seatac': 0.104,             // 1733
  'lake forest park': 0.104,   // 1717
  'kenmore': 0.103,            // 1738 local .0380
};
export const waSalesRate = (city: string): number | undefined => WA_SALES_RATES[city.trim().toLowerCase()];

/** True when this shop's city has a checked rate for the weed city it stands in (Los Angeles, San Francisco, Seattle must, never the San Diego fallback). */
export function cityTaxVerified(region: WeedCityId | 'europe' | null, city: string): boolean {
  if (region === 'seattle') return waSalesRate(city) !== undefined;
  if (region === 'la' || region === 'sf' || region === 'mammoth') return hasVerifiedCityTax(city);
  return true;
}

/**
 * New York adult-use cannabis, checked Nov 2026:
 *  - 9% state tax on the price charged to the retail customer (N.Y. Tax Law § 493),
 *  - 4% local excise tax on the product's price (cannabis.ny.gov/localities; NYC allows dispensaries),
 *  - no regular sales tax on adult-use cannabis (Tax Law § 1115(a)(3-b)).
 * Shown as excise (state 9%) + local (4%), sales 0.
 */
export const NY_STATE_RATE = 0.09;
export const NY_LOCAL_RATE = 0.04;

/**
 * Taxes on a single purchase.
 * @param price        price after discounts
 * @param deliveryFee  delivery fee for this order (part of the taxable base in CA)
 * @param taxIncluded  true when the listed price already includes taxes
 */
export function computeTax(price: number, city: string, deliveryFee = 0, taxIncluded: boolean | null = null, state: TaxState = 'CA'): TaxBreakdown {
  if (taxIncluded) {
    return { local: 0, excise: 0, sales: 0, total: 0, estimated: false, included: true };
  }
  if (state === 'WA') {
    // The shelf price already holds the 37% excise; sales tax is figured on the price without it.
    const sales = (waSalesRate(city) ?? 0) * (price / (1 + WA_EXCISE_RATE));
    return { local: 0, excise: 0, sales: round2(sales), total: round2(sales), estimated: true, included: false };
  }
  if (state === 'NY') {
    const excise = NY_STATE_RATE * price, local = NY_LOCAL_RATE * price;
    return { local: round2(local), excise: round2(excise), sales: 0, total: round2(local + excise), estimated: true, included: false };
  }
  const t = cityTax(city);
  const local = t.localCannabisRate * price;
  const base = price + local + deliveryFee;
  const excise = CA_EXCISE_RATE * base;
  const sales = t.salesRate * (base + excise);
  return {
    local: round2(local),
    excise: round2(excise),
    sales: round2(sales),
    total: round2(local + excise + sales),
    estimated: true,
    included: false,
  };
}
