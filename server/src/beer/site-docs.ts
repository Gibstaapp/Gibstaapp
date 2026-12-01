import type { BeerPrice, HappyHour } from '@gib/shared';
import { extractEuroHappyHour, extractHappyHour, extractSpecials, parseBareBeerPrices, parseDays, parseEuroPrices, parseMenuSections, parsePrices, type FoundFood } from './extract.ts';

/**
 * Turn the text of a place's web pages into beer prices, food prices and happy hours. Pure and browser-safe (no node:
 * imports, no network): the daily crawl (websites.ts) and the Worker that prices new areas on demand both call it, so a
 * place gets the same prices whichever way its pages were read. Ids are `web:<venue>:...`, so the same price found by the
 * daily crawl and on demand is one price.
 */
export interface SiteDoc {
  url: string;
  text: string;
  /** The page is a menu (its address or text says so): regular beer prices are read from it. See looksLikeMenu. */
  menu: boolean;
  /** When the menu itself is dated ("2025-05"), for menus read from a PDF. */
  menuDate?: string;
}

export interface DocsResult {
  prices: BeerPrice[];
  happyHours: HappyHour[];
  /** Anything at all was found (beer prices, happy hours or food). */
  found: boolean;
  foodFound: number;
}

/** decodeURIComponent that never throws on a broken "%" code ("/menu%E0%A4%A"). */
const safeDecode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

/** Is this page a menu? Its address ("/drink-menu", "/beer") or its text ("on tap", "draft list") says so. */
export const looksLikeMenu = (url: string, text: string): boolean =>
  /menu|drink|beer|tap|κατ[αά]λογ|μεν[οού]|ποτ[αά]|μπ[υύ]ρ/iu.test(safeDecode(url)) || /\bon tap\b|draft list|beer list|craft beer|κατάλογος|μπύρες|βαρέλι/iu.test(text);

export function readDocs(v: { id: string }, docs: SiteDoc[], opts: { eur: boolean; deep: boolean; now: string }): DocsResult {
  const { eur, deep, now } = opts;
  const hhOf = eur ? extractEuroHappyHour : extractHappyHour;
  const menuPrices = (text: string) => (eur ? parseEuroPrices(text, false) : parsePrices(text, false));
  const tag = eur ? { currency: 'EUR' as const } : {};
  const prices: BeerPrice[] = [];
  const happyHours: HappyHour[] = [];
  let found = false;
  const seen = new Set<string>();
  let foodHere = 0, foodFound = 0;
  // Food prices and deals from the same pages (at most 15 per place).
  const addFood = (f: FoundFood, url: string, dated: { menuDate?: string }, w?: { days: number[]; start: string; end: string }) => {
    if (foodHere >= 15) return;
    const id = `web:${v.id}:food:${f.item}:${f.price}`;
    const lc = f.item.toLowerCase();
    // "Beach Club Monday Burger Mondays $8" and "Burger Mondays $8" are the same deal.
    if (prices.some((x) => x.id === id || (x.venueId === v.id && x.category === 'food' && x.price === f.price && (x.item.toLowerCase().endsWith(lc) || lc.endsWith(x.item.toLowerCase()))))) return;
    // A day in the name ("Taco Tuesday", "Wing Wednesday") is that day's special, not part of a happy hour.
    const dayDeal = /\b(?:mon|tues|wednes|thurs|fri|satur|sun)days?\b/i.test(f.item) ? parseDays(f.item) : null;
    prices.push({
      id, venueId: v.id, item: f.item, price: f.price, category: 'food', kind: dayDeal ? 'special' : f.happyHour ? 'happy_hour' : 'regular',
      ...(f.withBeer ? { withBeer: true } : {}), ...(f.addOn ? { addOn: true } : {}),
      ...(dayDeal ? { days: dayDeal } : f.happyHour && w ? { days: w.days, start: w.start, end: w.end } : {}),
      source: 'website', sourceUrl: url, snippet: f.text.slice(0, 200), reportedAt: now, ...dated,
    });
    foodHere++; foodFound++;
    found = true;
  };
  for (const { url, text, menu, menuDate } of docs) {
    const dated = menuDate ? { menuDate } : {};
    const { windows, prices: hhPrices } = hhOf(text);
    for (const w of windows) {
      const key = `${w.days.join()}|${w.start}|${w.end}`;
      if (seen.has(key)) continue;
      seen.add(key);
      happyHours.push({ venueId: v.id, days: w.days, start: w.start, end: w.end, text: w.text.slice(0, 280), source: 'website', sourceUrl: url });
      found = true;
    }
    const window = windows[0];
    // Standing weekly specials written price-first outside a happy-hour block ("$7 draft beer Sunday-Thursday after 10 pm").
    if (!eur) {
      for (const sp of extractSpecials(text)) {
        const id = `web:${v.id}:sp:${sp.item}:${sp.price}:${sp.days.join('')}`;
        if (prices.some((x) => x.id === id)) continue;
        prices.push({ id, venueId: v.id, item: sp.item, price: sp.price, size: sp.size, kind: 'special', days: sp.days, start: sp.start, end: sp.end, source: 'website', sourceUrl: url, snippet: sp.text.slice(0, 200), reportedAt: now, ...dated });
        found = true;
      }
    }
    for (const p of hhPrices) {
      const id = `web:${v.id}:hh:${p.item}:${p.price}`;
      if (prices.some((x) => x.id === id)) continue;
      prices.push({
        id, venueId: v.id, item: p.item, price: p.price, ...tag, size: p.size, kind: 'happy_hour',
        days: window?.days, start: window?.start, end: window?.end,
        source: 'website', sourceUrl: url, snippet: p.text.slice(0, 200), reportedAt: now, ...dated,
      });
      found = true;
    }
    // Food from the happy-hour text ("$1 wings 4-6pm").
    for (const f of (eur ? [] : (hhOf(text) as { food?: FoundFood[] }).food ?? [])) addFood(f, url, dated, window);
    // Menus laid out in sections: beers under a beer heading, food under food headings ("Burgers", "Hot Dogs").
    if (!eur) {
      const sec = parseMenuSections(text);
      for (const p of [...sec.beer, ...(menu ? parseBareBeerPrices(text) : [])]) {
        const id = `web:${v.id}:${p.happyHour ? 'hh' : 'reg'}:${p.item}:${p.price}`;
        if (prices.some((x) => x.id === id || (x.venueId === v.id && x.category !== 'food' && x.price === p.price && x.item.toLowerCase() === p.item.toLowerCase()))) continue;
        prices.push({ id, venueId: v.id, item: p.item, price: p.price, size: p.size, kind: p.happyHour ? 'happy_hour' : 'regular', ...(p.happyHour && window ? { days: window.days, start: window.start, end: window.end } : {}), source: 'website', sourceUrl: url, snippet: p.text.slice(0, 200), reportedAt: now, ...dated });
        found = true;
      }
      for (const f of sec.food) addFood(f, url, dated, f.happyHour ? window : undefined);
    }
    // Regular beer prices on drink menus (only on pages that look like menus, to avoid noise).
    if (menu) {
      for (const p of menuPrices(text).slice(0, deep ? 80 : 10)) {
        const id = `web:${v.id}:reg:${p.item}:${p.price}`;
        const lc = p.item.toLowerCase();
        if (prices.some((x) => x.id === id || (x.venueId === v.id && x.category !== 'food' && x.price === p.price && (x.item.toLowerCase().endsWith(lc) || lc.endsWith(x.item.toLowerCase()))))) continue;
        prices.push({ id, venueId: v.id, item: p.item, price: p.price, ...tag, size: p.size, kind: 'regular', source: 'website', sourceUrl: url, snippet: p.text.slice(0, 200), reportedAt: now, ...dated });
        found = true;
      }
    }
  }
  return { prices, happyHours, found, foodFound };
}
