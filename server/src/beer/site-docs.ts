import { isBeerPrice, type BeerPrice, type HappyHour } from '@gib/shared';
import { extractEuroHappyHour, extractHappyHour, openingTimeOf, extractSpecials, findTimedBlocks, parseBareBeerPrices, parseDays, parseEuroPrices, parseFoodPrices, parseMenuSections, parseOtherDrinks, parsePrices, type FoundFood } from './extract.ts';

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

/** Words that say "this is a beer": a style, a beer word, or a brand people order by name. Strong: also counts when a neighbouring item has it. */
const STRONG_SIGNAL = /\b(?:ipas?|dipa|neipa|lagers?|pilsn(?:er|ers)|pils|pale|ales?|stouts?|porters?|ambers?|hefe(?:weizen)?|weizen|wheat|k[oö]lsch|saison|gose|sours?|bocks?|m[aä]rzen|dunkel|helles|tripel|dubbel|blonde|session|drafts?|draughts?|tall ?boys?|on tap|beers?|brewing|brewery|coors|bud(?:weiser)?|miller|corona|modelo|pacifico|heineken|stella|guin+ess?|pbr|pabst|rainier|rainer|hamm'?s|olympia|tecate|dos equis|asahi|sapporo|kirin|peroni|michelob|busch|natty|natural light|labatt|blue moon|sam adams|samuel adams|sierra nevada|lagunitas|fat tire)\b/i;
/** Weak: also on wine and spirits menus (bottles, ABV, pints), so only in the item's own name or right after its price. */
const WEAK_SIGNAL = /\b(?:bottles?|cans?|pints?|growlers?|abv)\b|\d(?:[.,]\d)?\s?%/i;

/**
 * Does an item the menu-section reader found look like a beer? That reader takes everything under a beer heading, and on
 * a page that mixes food, cocktails and wine it runs on past the end of the section ("Dickel Rye $16", "Whites $8",
 * "Onion Rings $9"), so what it finds needs positive evidence: a beer word in the name, or in the words right after the
 * price ("... $8.00 WA, Lager, 4.1%"), or a strong beer word next to it ("Georgetown Mannys $7 Georgetown Bodhizafa IPA $7").
 */
export function hasBeerSignal(item: string, snippet: string): boolean {
  if (STRONG_SIGNAL.test(item) || WEAK_SIGNAL.test(item)) return true;
  if (STRONG_SIGNAL.test(snippet)) return true;
  const at = snippet.toLowerCase().indexOf(item.toLowerCase());
  if (at < 0) return false;
  const after = snippet.slice(at + item.length).replace(/^[^$]*\$\s?\d+(?:[.,]\d+)?/, '').split('$')[0].slice(0, 90);
  return WEAK_SIGNAL.test(after);
}

/** decodeURIComponent that never throws on a broken "%" code ("/menu%E0%A4%A"). */
const safeDecode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

/** Is this page a menu? Its address ("/drink-menu", "/beer") or its text ("on tap", "draft list") says so. */
export const looksLikeMenu = (url: string, text: string): boolean =>
  /menu|drink|beer|tap|κατ[αά]λογ|μεν[οού]|ποτ[αά]|μπ[υύ]ρ/iu.test(safeDecode(url)) || /\bon tap\b|draft list|beer list|craft beer|κατάλογος|μπύρες|βαρέλι/iu.test(text);

export function readDocs(v: { id: string; openingHours?: string }, docs: SiteDoc[], opts: { eur: boolean; deep: boolean; now: string }): DocsResult {
  const { eur, deep, now } = opts;
  const openTime = openingTimeOf(v.openingHours);
  const hhOf = eur ? extractEuroHappyHour : (t: string) => extractHappyHour(t, { openTime });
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
  for (const { url, text: fullText, menu, menuDate } of docs) {
    const dated = menuDate ? { menuDate } : {};
    // A section headed only by days and a time ("Monday through Friday | 4-6PM  Drinks  Lager $7") is a happy hour: its prices
    // belong to that window, and must not be read again below as regular prices.
    const blocks = eur ? [] : findTimedBlocks(fullText);
    let text = fullText;
    for (const b of [...blocks].reverse()) text = `${text.slice(0, b.from)} ${text.slice(b.to)}`;
    for (const b of blocks) {
      const key = `${b.days.join()}|${b.start}|${b.end}`;
      if (!seen.has(key)) {
        seen.add(key);
        happyHours.push({ venueId: v.id, days: b.days, start: b.start, end: b.end, text: b.text.slice(0, 280), source: 'website', sourceUrl: url });
      }
      const body = fullText.slice(b.from, b.to);
      for (const p of parsePrices(body, true)) {
        const id = `web:${v.id}:hh:${p.item}:${p.price}`;
        if (prices.some((x) => x.id === id)) continue;
        prices.push({ id, venueId: v.id, item: p.item, price: p.price, size: p.size, kind: 'happy_hour', days: b.days, start: b.start, end: b.end, source: 'website', sourceUrl: url, snippet: p.text.slice(0, 200), reportedAt: now, ...dated });
      }
      for (const f of parseFoodPrices(body, true)) addFood(f, url, dated, b);
      found = true;
    }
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
      // (The section reader's finds need a beer signal; the bare reader already insists on an ABV.)
      for (const p of [...sec.beer.filter((b) => hasBeerSignal(b.item, b.text)), ...(menu ? parseBareBeerPrices(text) : [])]) {
        const id = `web:${v.id}:${p.happyHour ? 'hh' : 'reg'}:${p.item}:${p.price}`;
        if (prices.some((x) => x.id === id || (x.venueId === v.id && isBeerPrice(x) && x.price === p.price && x.item.toLowerCase() === p.item.toLowerCase()))) continue;
        prices.push({ id, venueId: v.id, item: p.item, price: p.price, size: p.size, kind: p.happyHour ? 'happy_hour' : 'regular', ...(p.happyHour && window ? { days: window.days, start: window.start, end: window.end } : {}), source: 'website', sourceUrl: url, snippet: p.text.slice(0, 200), reportedAt: now, ...dated });
        found = true;
      }
      for (const f of sec.food) addFood(f, url, dated, f.happyHour ? window : undefined);
      // Cocktails and wine from their own menu sections (for the drink filter; they never count as beer prices).
      for (const d of parseOtherDrinks(text)) {
        const id = `web:${v.id}:${d.happyHour ? 'hh' : 'reg'}:${d.category}:${d.item}:${d.price}`;
        if (prices.some((x) => x.id === id)) continue;
        prices.push({ id, venueId: v.id, item: d.item, price: d.price, category: d.category, kind: d.happyHour ? 'happy_hour' : 'regular', ...(d.happyHour && window ? { days: window.days, start: window.start, end: window.end } : {}), source: 'website', sourceUrl: url, snippet: d.text.slice(0, 200), reportedAt: now, ...dated });
        found = true;
      }
    }
    // Regular beer prices on drink menus (only on pages that look like menus, to avoid noise).
    if (menu) {
      for (const p of menuPrices(text).slice(0, deep ? 80 : 10)) {
        const id = `web:${v.id}:reg:${p.item}:${p.price}`;
        const lc = p.item.toLowerCase();
        if (prices.some((x) => x.id === id || (x.venueId === v.id && isBeerPrice(x) && x.price === p.price && (x.item.toLowerCase().endsWith(lc) || lc.endsWith(x.item.toLowerCase()))))) continue;
        prices.push({ id, venueId: v.id, item: p.item, price: p.price, ...tag, size: p.size, kind: 'regular', source: 'website', sourceUrl: url, snippet: p.text.slice(0, 200), reportedAt: now, ...dated });
        found = true;
      }
    }
  }
  return { prices, happyHours, found, foodFound };
}
