import { isBeerPrice, type BeerPrice, type BeerQuery, type BeerVenue, type HappyHour, type RankedVenue } from '@gib/shared';
import { isNotBeer, keepEvidenced, HAPPY_HOUR_TEXT } from './not-beer.ts';
import { withStatedSize } from './size.ts';
import { otherCityPage } from './other-city.ts';
import { haversineMiles } from '../pricing/engine.ts';
import { bearingDegrees, windowActive } from './hours.ts';
import { alcoholOpenState } from './alcohol-hours.ts';
import { inGreece, wallClockIn } from '../hours.ts';
import { regionAt, CURRENCIES, fixedCurrencyAt, isCurrency } from '@gib/shared';

/** Fluid ounces for a size label, so a $3 can and a $6 pint can be compared fairly. */
export function ouncesOf(size?: string): number {
  if (!size) return 16;
  const s = size.toLowerCase();
  const pack = /(\d+)\s*-?\s*(?:pack|pk)/.exec(s);
  const oz = /(\d+(?:\.\d+)?)\s*oz/.exec(s);
  // Metric sizes (Europe): 500ml, 33cl, 0.5l / 0,5 L.
  const ml = /(\d+(?:[.,]\d+)?)\s*ml\b/.exec(s), cl = /(\d+(?:[.,]\d+)?)\s*cl\b/.exec(s), l = /(\d*[.,]?\d+)\s*l(?:itre|iter)?\b/.exec(s);
  const metric = ml ? +ml[1].replace(',', '.') : cl ? +cl[1].replace(',', '.') * 10 : l ? +l[1].replace(',', '.') * 1000 : 0;
  if (metric > 0) return Math.round((metric / 29.5735) * 100) / 100 * (pack ? +pack[1] : 1);
  if (pack) return +pack[1] * (oz ? +oz[1] : 12);
  if (oz) return +oz[1];
  if (/pint/.test(s)) return 16;
  if (/tall ?boy|24/.test(s)) return 24;
  if (/can|bottle/.test(s)) return 12;
  if (/pitcher/.test(s)) return 60;
  return 16;
}

/** What ranking works out about one price (its stated size, and whether it is not a beer) does not change between calls: kept per price object. */
const derived = new WeakMap<BeerPrice, { sized: BeerPrice; notBeer: boolean }>();
function derive(p: BeerPrice) {
  let d = derived.get(p);
  if (!d) { d = { sized: withStatedSize(p), notBeer: p.source === 'website' && isNotBeer(p.item, p.snippet, p.kind === 'regular' && !p.size ? p.price : undefined) }; derived.set(p, d); }
  return d;
}

/**
 * Happy-hour prices that were filed as all-day regular prices. A place with a happy-hour window can print its happy-hour drinks
 * ("Drinks  Calidad Mexican Lager $7") on another page; read without the window they look like an everyday price, and then the
 * same beer is listed twice at two regular prices. With a happy-hour window known, a regular price is dropped when:
 *  - its own text carries happy-hour wording (specials, "not valid on holidays"...), or
 *  - the same beer (one name starts with the other) is also listed regular at a higher price: the lower one is the deal, and
 *    a missing price is better than showing a deal as the everyday price.
 */
const GENERIC = new Set(['lager', 'ale', 'ipa', 'pils', 'pilsner', 'draft', 'draught', 'beer', 'mexican', 'american', 'imported', 'import', 'bottle', 'can', 'on', 'tap']);
/** One name is the other plus only generic words: "calidad" and "calidad mexican lager" are one beer, "heineken" and "heineken 00" are not. */
function sameBeer(a: string, b: string): boolean {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length < 4 || !long.startsWith(short + ' ')) return false;
  return long.slice(short.length + 1).split(' ').every((w) => GENERIC.has(w));
}
export function withoutShadowed(ps: BeerPrice[], hasHappyHour: boolean): BeerPrice[] {
  if (!hasHappyHour) return ps;
  const key = (p: BeerPrice) => p.item.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  const allDay = ps.filter((p) => p.source === 'website' && p.kind === 'regular' && !p.start && !p.days?.length);
  return ps.filter((p) => {
    if (!allDay.includes(p)) return true;
    if (p.snippet && HAPPY_HOUR_TEXT.test(p.snippet)) return false;
    const k = key(p);
    return !allDay.some((o) => o !== p && (o.size ?? '') === (p.size ?? '') && o.price > p.price && sameBeer(k, key(o)));
  });
}

/** Price scaled to a 16 oz pint. */
export const perPint = (p: Pick<BeerPrice, 'price' | 'size'>) => (p.price * 16) / ouncesOf(p.size);

/** Per pint on one rough scale, so ¥600 doesn't sort as if it were 600 dollars. For ordering only. */
const comparable = (p: Pick<BeerPrice, 'price' | 'size' | 'currency'>) => perPint(p) / CURRENCIES[p.currency ?? 'USD'].perDollar;

/** The same price for the same size at one place, found twice (hand-checked and read off their PDF): keep the most trusted. */
const TRUST: Record<BeerPrice['source'], number> = { team: 0, seed: 1, user: 2, website: 3 };
export function dedupePrices(ps: BeerPrice[]): BeerPrice[] {
  const best = new Map<string, BeerPrice>();
  for (const p of ps) {
    const key = `${p.price}|${p.currency ?? ''}|${p.size ?? ''}|${p.kind}|${p.start ?? ''}`;
    const cur = best.get(key);
    if (!cur || TRUST[p.source] < TRUST[cur.source]) best.set(key, p);
  }
  return [...best.values()];
}

export function priceAppliesNow(p: BeerPrice, now: Date): boolean {
  // A happy hour whose hours are not known cannot be claimed to be on right now (it would show as "happy hour" at every hour).
  if (p.kind === 'happy_hour' && (!p.start || !p.end)) return false;
  if (p.kind === 'regular' && !p.start) return p.days?.length ? windowActive(p, now) : true;
  return windowActive(p, now);
}

const LABEL: Record<BeerPrice['kind'], string> = { regular: 'Regular price', happy_hour: 'Happy hour', special: 'Daily special' };

/** A place's food deals: what applies now and happy-hour / beer-combo deals first, then cheapest; at most 12. */
export function foodList(ps: BeerPrice[], now: Date): BeerPrice[] {
  const seen = new Set<string>();
  const rank = (p: BeerPrice) => (priceAppliesNow(p, now) ? 0 : 4) + (p.kind !== 'regular' ? 0 : 2) + (p.withBeer || p.addOn ? 0 : 1);
  return ps
    .filter((p) => { const k = `${p.item.toLowerCase()}|${p.price}`; return !seen.has(k) && !!seen.add(k); })
    .sort((a, b) => rank(a) - rank(b) || a.price - b.price)
    .slice(0, 12);
}

export function rankVenues(
  q: BeerQuery,
  venues: BeerVenue[],
  prices: BeerPrice[],
  happyHours: HappyHour[],
  now = new Date(),
  /** The real moment (`now` may be shifted to the phone's time zone). Places in Greece are judged on Athens time. */
  instant = now,
): RankedVenue[] {
  const athensNow = wallClockIn('Europe/Athens', instant);
  const byVenue = new Map<string, BeerPrice[]>();
  for (const p of prices) (byVenue.get(p.venueId) ?? byVenue.set(p.venueId, []).get(p.venueId)!).push(p);
  const hhByVenue = new Map<string, HappyHour[]>();
  for (const h of happyHours) (hhByVenue.get(h.venueId) ?? hhByVenue.set(h.venueId, []).get(h.venueId)!).push(h);

  const out: RankedVenue[] = [];
  for (const v of venues) {
    if (q.kind && q.kind !== 'all' && v.kind !== q.kind) continue;
    // "Near" is measured from the search centre; the distance shown and the compass bearing are from where the person is.
    if (q.maxMiles && haversineMiles(q.lat, q.lng, v.lat, v.lng) > q.maxMiles) continue;
    const origin = q.from ?? q;
    const distanceMiles = haversineMiles(origin.lat, origin.lng, v.lat, v.lng);
    const localNow = inGreece(v) ? athensNow : now;
    const { isOpen, label: hoursLabel, closingSoon } = alcoholOpenState(v.openingHours, localNow, v);
    if (q.openNow && isOpen === false) continue;

    // Prices must be in the place's own currency (Athens = euros): a '$' read off a Greek website is dropped.
    const currency = regionAt(v).currency;
    // Nothing read off another city's location page counts here.
    const home = regionAt(v).id;
    // Where there is no one local currency, people's own reports count in whichever they chose.
    const open = !fixedCurrencyAt(v);
    const mine = (byVenue.get(v.id) ?? []).filter((p) => ((p.currency ?? 'USD') === currency || (open && p.source === 'user' && isCurrency(p.currency ?? 'USD'))) && !(p.source === 'website' && otherCityPage(p.sourceUrl, home, v.website, v)));
    // Food never counts as a beer price.
    // Website prices saved before a not-beer rule existed are dropped here too (people's own reports stay).
    const drink = q.drink ?? 'beer'; // cocktails and wine are ranked on their own; beer never includes them
    const hhHere = hhByVenue.get(v.id)?.length ?? 0;
    const vp = dedupePrices(withoutShadowed((drink === 'beer'
      ? mine.filter((p) => isBeerPrice(p) && !derive(p).notBeer).filter(v.kind === 'restaurant' ? ((ok) => (p: BeerPrice) => ok.has(p))(keepEvidenced(mine.filter((p) => isBeerPrice(p) && !derive(p).notBeer))) : () => true)
      : mine.filter((p) => p.category === drink)), hhHere > 0).map((p) => derive(p).sized)).sort((a, b) => comparable(a) - comparable(b));
    const hh = (hhByVenue.get(v.id) ?? []).filter((h) => !(h.source === 'website' && otherCityPage(h.sourceUrl, home, v.website, v)));
    // Restaurants are only beer places when their own menu shows beer prices or a happy hour.
    if (v.kind === 'restaurant' && !vp.length && !hh.length) continue;
    // "With prices": a place needs an actual beer price (a happy-hour time with no price would still say "No price yet").
    if (q.withPrices && !vp.length) continue;
    const food = foodList(mine.filter((p) => p.category === 'food'), localNow);
    const applicable = vp.filter((p) => priceAppliesNow(p, localNow));
    const best = applicable[0] ? { ...applicable[0], label: LABEL[applicable[0].kind] } : null;
    if (q.pricedOnly && !best) continue;
    out.push({
      venue: v,
      distanceMiles: Math.round(distanceMiles * 100) / 100,
      bearing: Math.round(bearingDegrees(origin.lat, origin.lng, v.lat, v.lng) * 10) / 10,
      isOpen,
      hoursLabel,
      ...(closingSoon ? { closingSoon } : {}),
      best,
      happyHourNow: hh.some((h) => windowActive(h, localNow)) || applicable.some((p) => p.kind === 'happy_hour'),
      happyHours: hh,
      prices: vp,
      food,
      score: 0,
    });
  }

  // Score (lower is better). Unknown price = typical price + a penalty, so priced places win ties.
  const known = out.filter((r) => r.best).map((r) => comparable(r.best!)).sort((a, b) => a - b);
  const typical = known.length ? known[Math.floor(known.length / 2)] : 7;
  const sort = q.sort ?? 'best';
  for (const r of out) {
    const price = r.best ? comparable(r.best) : typical + 2;
    // Tiers, so the result cap never cuts a place that has prices in favour of one that has none (with "Open now" off, a closed place
    // with prices used to rank below 200 open places with none and fell off the list): open + priced, closed + priced, open + no
    // price, closed + no price. A "closest" search stays by distance.
    const noPricePenalty = sort !== 'closest' && !r.prices.length ? 2000 : 0;
    const closedPenalty = (r.isOpen === false ? 1000 : 0) + noPricePenalty;
    // "Open now": places we know are open come first; places with no hours listed (most of OpenStreetMap) after them.
    const unknownPenalty = q.openNow && r.isOpen === null ? 100 : 0;
    r.score = closedPenalty + unknownPenalty +(sort === 'closest' ? r.distanceMiles : sort === 'cheapest' ? price + r.distanceMiles * 0.01 + (r.best ? 0 : r.prices.length ? 500 : 0) : price * 0.5 + r.distanceMiles * 0.5 + (r.happyHourNow ? -0.5 : 0));
  }
  out.sort((a, b) => a.score - b.score);
  return out.slice(0, q.limit ?? 150);
}
