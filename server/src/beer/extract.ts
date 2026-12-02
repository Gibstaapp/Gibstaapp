/**
 * Pull happy-hour windows and beer prices out of plain website text.
 * Bars write these a hundred different ways, so this is deliberately forgiving and
 * only keeps things it's fairly sure about. Everything found is shown with the original
 * snippet so people can judge it themselves.
 */

import { isNotBeer, trimSoftDrink, isDish } from './not-beer.ts';

export interface FoundWindow { days: number[]; start: string; end: string; text: string }
export interface FoundPrice { item: string; price: number; size?: string; happyHour: boolean; text: string }
/** A food price or deal. withBeer = comes with a beer ("Da Beef + craft beer $14"); addOn = "+$2" on top of something. */
export interface FoundFood { item: string; price: number; happyHour: boolean; text: string; withBeer?: boolean; addOn?: boolean }

const DAY_NAMES: [RegExp, number][] = [
  [/^sun/i, 0], [/^mon/i, 1], [/^tue/i, 2], [/^wed/i, 3], [/^thu/i, 4], [/^fri/i, 5], [/^sat/i, 6],
];
// Short and full names, singular or plural ("Wed", "Wednesday", "Saturdays", "Thurs."). The full words matter:
// "wed" + "day" never spells Wednesday, so a "Happy Hour Wednesday" used to come out as every day.
const DAY = String.raw`(?:sun(?:day)?|mon(?:day)?|tue(?:sday|s)?|wed(?:nesday)?|thu(?:rsday|rs|r)?|fri(?:day)?|sat(?:urday)?)(?:s|\.)?`;

function dayIndex(word: string): number | null {
  for (const [re, i] of DAY_NAMES) if (re.test(word.trim())) return i;
  return null;
}

/** "Mon-Fri", "Monday through Thursday", "weekdays", "daily", "Tue & Thu" -> [days] */
export function parseDays(text: string): number[] | null {
  const t = text.toLowerCase();
  if (/\b(daily|every ?day|7 days|seven days|all week)\b/.test(t)) return [0, 1, 2, 3, 4, 5, 6];
  const range = new RegExp(String.raw`\b(${DAY})\s*(?:-|–|—|thru|through|to|until)\s*(${DAY})`, 'i').exec(t);
  if (range) {
    const a = dayIndex(range[1]), b = dayIndex(range[2]);
    if (a != null && b != null) {
      const out: number[] = [];
      for (let d = a; ; d = (d + 1) % 7) { out.push(d); if (d === b || out.length > 7) break; }
      // "Tuesdays – Thursdays plus Sundays", "Mon-Thu & Sat": a day added after the range.
      const rest = t.slice((range.index ?? 0) + range[0].length);
      const more = /^\s*(?:,|plus|and|&)\s*(?:and\s*)?/.exec(rest);
      if (more) { const mm = new RegExp(String.raw`^(${DAY})\b`, 'i').exec(rest.slice(more[0].length)); const d = mm ? dayIndex(mm[1]) : null; if (d != null && !out.includes(d)) { out.push(d); return out.sort(); } }
      return out;
    }
  }
  // One- and two-letter day names in a range: "M to Th", "M-Th", "F-Sa".
  const ABBR: Record<string, number> = { su: 0, m: 1, tu: 2, w: 3, th: 4, f: 5, sa: 6 };
  const short = /(?<![a-z])(su|m|tu|w|th|f|sa)\s*(?:-|–|—|to|thru|through)\s*(su|m|tu|w|th|f|sa)(?![a-z])/.exec(t);
  if (short) {
    const out: number[] = [];
    for (let d = ABBR[short[1]]; ; d = (d + 1) % 7) { out.push(d); if (d === ABBR[short[2]] || out.length > 7) break; }
    return out;
  }
  if (/(?<![a-z])m\s*[-–]\s*f(?![a-z])/.test(t)) return [1, 2, 3, 4, 5]; // "3PM-6PM M-F"
  if (/\bweekdays?\b/.test(t)) return [1, 2, 3, 4, 5];
  if (/\bweekends?\b/.test(t)) return [0, 6];
  const singles = [...t.matchAll(new RegExp(String.raw`\b(${DAY})\b`, 'gi'))].map((m) => dayIndex(m[1])).filter((d): d is number => d != null);
  return singles.length ? [...new Set(singles)].sort() : null;
}

const pad = (n: number) => String(n).padStart(2, '0');

function to24(h: number, m: number, ap: string | undefined, fallbackAp?: string): string | null {
  if (h > 24 || m > 59) return null;
  const mer = (ap ?? fallbackAp ?? '').toLowerCase().replace(/\./g, '');
  if (mer.startsWith('p') && h < 12) h += 12;
  if (mer.startsWith('a') && h === 12) h = 0;
  if (!mer && h >= 1 && h <= 9) h += 12; // "3-6" at a bar means afternoon
  return `${pad(h % 24)}:${pad(m)}`;
}

/** "3-6pm", "3:00 PM – 6:00 PM", "4pm to close", "2 - 5" -> {start, end} */
export function parseTimeRange(text: string): { start: string; end: string } | null {
  const r = timeRangeAt(text);
  return r ? { start: r.start, end: r.end } : null;
}

/** parseTimeRange, plus where in the text the range ends (so days can be read from before it only). */
function timeRangeAt(text: string): { start: string; end: string; endsAt: number; from: number } | null {
  // "4p-6p" and "10p-12a": a single letter counts as am/pm (when no letter follows it).
  const re = /(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?|[ap](?![a-z]))?\s*(?:-|–|—|to|until|til|'til|till)\s*(?:(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?|[ap](?![a-z]))?|(close|closing))/i;
  const m = re.exec(text);
  if (!m) return null;
  const endAp = m[6];
  const start = to24(+m[1], +(m[2] ?? 0), m[3], m[3] ? undefined : endAp);
  const end = m[7] ? '02:00' : to24(+m[4], +(m[5] ?? 0), endAp, undefined);
  if (!start || !end || start === end) return null;
  // Over 10 hours is opening hours, not a happy hour ("6:00 - 11:00" dinner, "3PM-12AM"), unless the end is spelled
  // out as late night ("4 p.m. - 4 a.m.", "2PM-Close").
  const mins = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3);
  if ((mins(end) - mins(start) + 1440) % 1440 > 600 && !m[7] && !/^a/i.test(endAp ?? '')) return null;
  // Sanity: happy hours start between 10am and 11pm (or late-night reverse happy hours)
  const sh = +start.slice(0, 2);
  if (sh < 10 && sh > 2) return null;
  return { start, end, endsAt: m.index + m[0].length, from: m.index };
}

/**
 * A menu section headed only by days and a time ("Monday through Friday | 4-6PM  Drinks  Lager $7  Food  Burger $8")
 * is a happy hour even though it never says so. Returns each such block with its window and the text it covers.
 * Opening hours ("Mon-Fri 11am-10pm") are not blocks: a happy hour is 5 hours or less and starts in the afternoon or evening.
 */
export interface TimedBlock { from: number; to: number; days: number[]; start: string; end: string; text: string }
export function findTimedBlocks(text: string): TimedBlock[] {
  const AP = String.raw`(?:a\.?m\.?|p\.?m\.?)`;
  const heading = new RegExp(
    String.raw`(?:\b(${DAY})\s*(?:-|–|—|thru|through|to)\s*(${DAY})|\b(?:daily|weekdays?|every ?day))\s*[|:,\-–—·]?\s*(\d{1,2}(?::\d{2})?\s*${AP}?\s*(?:-|–|—|to)\s*\d{1,2}(?::\d{2})?\s*${AP})`, 'gi');
  const found = [...text.matchAll(heading)];
  const out: TimedBlock[] = [];
  for (const [i, m] of found.entries()) {
    const at = m.index ?? 0;
    if (/\b(?:open|hours?|kitchen|dinner|brunch|lunch|breakfast|delivery|takeout)\W{0,12}$/i.test(text.slice(Math.max(0, at - 30), at))) continue;
    const t = timeRangeAt(m[3]);
    const days = parseDays(m[0].replace(m[3], ' '));
    if (!t || !days) continue;
    const mins = (x: string) => +x.slice(0, 2) * 60 + +x.slice(3);
    const len = (mins(t.end) - mins(t.start) + 1440) % 1440;
    if (len > 300 || mins(t.start) < 14 * 60) continue;
    const end = Math.min(text.length, at + m[0].length + 900, found[i + 1]?.index ?? Infinity);
    const body = text.slice(at + m[0].length, end);
    if (!/\$\s?\d/.test(body.slice(0, 500)) || !/\b(?:drinks?|beers?|drafts?|lagers?|pints?|ipas?|wells?)\b/i.test(body.slice(0, 500))) continue;
    out.push({ from: at, to: end, days, start: t.start, end: t.end, text: text.slice(at, at + 280) });
  }
  return out;
}

const BEER_WORD = String.raw`(?:drafts?|draughts?|pints?|beers?|brews?|taps?|domestics?|crafts?|tall ?boys?|lagers?|ipas?|pilsners?|ales?|porters?|stouts?|bottles?|cans?|mich(?:elob)?(?: ultra)?|coors(?: light)?|bud(?: light)?|modelo|pacifico|tecate|corona|stella|blue moon|pbr|miller(?: lite| high life)?|house beers?)`;
// Not beer, or not a single beer: wine/soda/food/etc. near the price.
const NOT_BEER_CONTEXT = /\b(wine|glass|soda|juice|coke|sprite|lemonade|iced tea|coffee|kombucha|root beer|ginger beer|ginger ale|ice cream|float|soaked|battered|fried|cheese|sauce|bratwurst|upgrade|cocktails?|highballs?|spritz|champagne|mimosas?|all you can|spaghetti|pinot|cabernet|chardonnay|sauvignon|merlot|ros[eé]|prosecco|seltzers?|aperol|campari|vodka|mezcal|bitters|white claw|topo chico|high noon|truly|twisted tea|ciders?|angry orchard|kombucha|sake|soju|nutrl|cutwater)\b/i;
const SKIP_WORD = /pitcher|bucket|tower|growler|keg|flight|off\b|wings?|tacos?|food|wine|wells?|cocktail|margarita|mimosa|champagne|shot|sliders?|fries|burger|pizza|appetizer/i;

/** Soft drinks: a list of these in front of "Cans $1.50" means the cans are soda. */
const SODA_CONTEXT = /\b(coke|diet coke|sprite|pepsi|fountain drinks?|sodas?|lemonade|iced tea|dr\.? pepper|mountain dew|fanta|root beer)\b/i;
/** "Cans", "Bottles", "Six Pack Cans To Go": names no beer at all. */
const GENERIC_CAN = /^(?:(?:six|\d+)[- ]?(?:pack|pk) )?(?:cans?|bottles?)(?: to[- ]go)?$/i;

/** What comes right before the first price of a price-first list: a time, a heading, "only", a day... */
const PRICE_FIRST_LEAD = /(?:\d\s*(?:a\.?m\.?|p\.?m\.?)\s*[\])]?|\bonly|\bhours?!?|\bdaily|\bweekdays?|\bm\s*-\s*f|[a-z]days?|\bclose|\bnight!?|\ball day|\bspecials?|\bdeals?|\bfeaturing|[:!\]|–-])\s*$/i;

/** An item's name right before a price ("Coors Light Draft $5", "Apps $10"). */
const NAME_LEAD = /(?:\b[A-Z][\w'’.&/-]*|\b(?:beers?|drafts?|lagers?|ipas?|pilsners?|light|ultra|wines?|apps|cocktails?|liquor|spritz|margaritas?|martinis?))\s*[:\-–]?\s*$/;

/** "$5 drafts", "$4 domestic pints", "Pints $6", "Coors Light - $3.50" */
export function parsePrices(text: string, happyHour: boolean): FoundPrice[] {
  const out: FoundPrice[] = [];
  const before = new RegExp(String.raw`\$\s?(\d{1,2}(?:\.\d{2})?)\s+((?:[a-z]+ ){0,2}${BEER_WORD})\b`, 'gi');
  const after = new RegExp(String.raw`\b(${BEER_WORD}\b(?: (?!and\b|or\b|with\b|plus\b|&)[a-z]+){0,2})\s*(?:[:\-–]|for|are|just|only)?\s*\$\s?(\d{1,2}(?:\.\d{2})?)`, 'gi');
  let blockPriceFirst = false; // set below, once the block's style is known
  const push = (price: number, item: string, at: number, endIn: number) => {
    const sure = endIn === -2; // price-first list: the price is this item's
    const end = endIn === -2 ? -1 : endIn;
    // '$7 wells' after a beer word: the price belongs to the next thing
    if (end >= 0 && SKIP_WORD.test(text.slice(end, end + 14))) return;
    const ctx = text.slice(Math.max(0, at - 25), at + item.length + 30);
    // Nearby words that say "not beer": up to 12 chars past the price, or for "$5 drafts" style up to the next price.
    const itemEnd = end >= 0 ? end : text.indexOf(item, at) + item.length;
    const ctxEnd = end >= 0 ? end + 12 : itemEnd + (/\$/.exec(text.slice(itemEnd, itemEnd + 12))?.index ?? 12);
    if (SKIP_WORD.test(item) || NOT_BEER_CONTEXT.test(text.slice(Math.max(0, at - 30), ctxEnd)) || /\$\s?\d+(?:\.\d{2})?\s*off/i.test(ctx.slice(20, 45))) return;
    // "Draft Beer $2 off", "Specials $2 off select pints", "$2 OFF Well Drinks": the amount is a discount, not what a beer costs.
    const near = text.slice(Math.max(0, at - 6), at + item.length + 30);
    const offRe = new RegExp(String.raw`\$\s?${price.toString().replace('.', String.raw`\.`)}(?:\.0+)?\s*(?:off|discount)\b`, 'i');
    if (offRe.test(near)) return;
    if (price < 1.5 || price > 15) return;
    const lead = text.slice(Math.max(0, at - 24), at);
    // Text right after the price (name-then-price) or right after the name ("$5 drafts"-style).
    const after0 = end >= 0 ? end : text.indexOf(item, at) + item.length;
    const tail = text.slice(after0, after0 + 30);
    // "Da Beef $12 Craft beer $14": food, then the same food with a craft beer. $14 is not the price of a beer.
    if (end >= 0 && /^(?:local |house )?(?:craft )?(?:beers?|drafts?|pints?)$/i.test(item.trim())) {
      const pre = /\$\s?(\d{1,2}(?:\.\d{2})?)\s*(?:w\/?|with)?\s*$/i.exec(text.slice(Math.max(0, at - 14), at));
      if (pre && +pre[1] < price) return;
    }
    // "$5 Boot Brew – any draft $7 & under": $7 is the limit, not a price.
    if (end >= 0 && /^\s*(?:&|and|or)\s*(?:under|less|below)\b/i.test(tail)) return;
    // "$8 can of Modelo and a shot of tequila", "$10 beer, shot & 6 wings": a combo, not the price of a beer.
    // (After a name-then-price match only the words between name and price count: the next line may be a shot.)
    if (/^[^$]{0,22}\bshots?\b/i.test(end >= 0 ? text.slice(at + item.length, end) : tail) || /\bshot\b[^$]{0,12}$/i.test(lead)) return;
    // "Burger served with fries & a pint of house lager $15": the beer comes with the food.
    if (/(?:&|\band\b|\bwith\b|\bw\/)\s*(?:an?\s+)?(?:pint|glass|can|bottle|draft)s?\s+of\s+(?:[\w'’]+\s+){0,2}$/i.test(text.slice(Math.max(0, at - 40), at))) return;
    // Non-alcoholic beer isn't a beer deal ("Athletic Free Wave Hazy IPA", "N/A Heineken 0.0").
    // (Only this item's own words: back to the previous price, so a "NON-ALCOHOLIC" heading doesn't hide the beers under it.)
    const own = text.slice(Math.max(0, at - 45), at).split(/\$\s?\d/).pop() + item;
    if (/\b(?:athletic|non[- ]?alc\w*|alcohol[- ]free|n\/a|na beer|0\.0)\b/i.test(own)) return;
    // "... Drive Pilsner $9 0.0% ABV", "Less than 0.05% ABV"
    if (end >= 0 && /^\s*(?:less than\s+)?0\.\d+\s*%|^\s*(?:non[- ]?alc|alcohol[- ]free)/i.test(tail)) return;
    // "$10 Coors Light $7": on a name-then-price menu the $10 belongs to the item before. When the two prices disagree,
    // the one after the name wins (that match is read separately).
    // ("$4 miller high life $8 Wine" is price-first all the way: the $8 is the wine's, so the $4 stands.)
    // In a price-first block, "Bottled Beers $6" right after "$5" is the start of the next item, not its price;
    // a name with no price just before it ("HAPPY HOUR Miller Lite / Coors Light Draft $5") is still name-then-price.
    if (end >= 0 && blockPriceFirst && /\$\s?\d/.test(text.slice(Math.max(0, at - 45), at))) return;
    // "Coors Light Draft $5 Harpoon Draft, Kona Draft $7": a price right after a name, with no other price just
    // before that name, is that name's price (whatever the rest of the block looks like).
    if (end < 0) {
      const leadIn = text.slice(Math.max(0, at - 45), at);
      if (!/\$\s?\d/.test(leadIn) && !PRICE_FIRST_LEAD.test(leadIn) && NAME_LEAD.test(leadIn)) return;
    }
    if (end < 0 && !sure) {
      const next = /^\s*[:\-–]?\s*\$\s?(\d{1,2}(?:\.\d{2})?)/.exec(tail);
      if (next && +next[1] !== price && !SKIP_WORD.test(text.slice(after0 + next[0].length, after0 + next[0].length + 14))) return;
    }
    // "+$2 ..." is an add-on, "2 Tacos + Mexican Lager $14" is a combo: neither is the price of a beer.
    // ("BEER + SELTZER + NON-ALCOHOLIC Coors Light $8" is a heading, not an add-on: all-caps words are fine.)
    const plus = /\+\s*((?:[\p{L}-]+ ){0,2})$/u.exec(lead);
    if (plus && !(plus[1].trim() && plus[1] === plus[1].toUpperCase())) return;
    // "Nachos & a Beer $14", "Pizza and a Pint $17": a food combo, not the price of a beer.
    if (/(?:&|\band\b|\bw\/|\bwith\b)\s*(?:an?\s+)?$/i.test(lead) || /(?:&|\band\b|\bwith\b)\s*(?:an?\s+)?$/i.test(text.slice(Math.max(0, at - 10), at))) return;
    // A price inside a happy-hour block ("Happy Hour Monday-Friday 3PM-5PM | Drinks Drafts $5.00") is the happy-hour
    // price, read with its times by extractHappyHour: never the everyday price.
    if (!happyHour && /happy\s*hour/i.test(text.slice(Math.max(0, at - 250), at))) return;
    // "$6 until 6pm": a timed special we can't place, so don't show it as the everyday price.
    if (!happyHour && end >= 0 && /^\s*(?:until|till?|before)\s+\d/i.test(text.slice(end, end + 16))) return;
    let clean = item.trim().replace(/\s+/g, ' ');
    // Brand words just before the beer word belong to its name: "Fiddlehead IPA $11", "Threes Vliet Pilsner $8".
    // Only Capitalized words (not "and enjoy our IPA"), and never menu headings ("Draft Beer", "Bottles").
    if (end >= 0) {
      const words = text.slice(Math.max(0, at - 40), at).trimEnd().split(/\s+/);
      const brand: string[] = [];
      while (brand.length < 3 && words.length) {
        const w = words.pop()!;
        if (w === '-' || w === '–') continue; // "Stone - Delicious IPA": the dash only separates brewery and beer
        // Not brand words: headings, "TO ANY", "ABV", and state/country codes from the line before ("Coney Island, NY").
        if (!/^[A-Z][\w'’.&-]*$/.test(w) || /^[A-Z]{2}$/.test(w) || /^(beers?|drafts?|draughts?|bottles?|cans?|on|tap|menu|happy|hour|wines?|cocktails?|and|the|our|all|select|to|any|add|per|of|for|abv|ibu|ask|bartender|server|drinks?|beverages?|BEERS?|DRAFTS?)$/i.test(w)) break;
        brand.unshift(w);
      }
      if (brand.length) clean = `${brand.join(' ')} ${clean}`;
    }
    // "[4pm - 8pm] $5 Bottled Beers $6 Drafts" read as a menu: a plain "Bottled Beers" with a different price right
    // before it, itself after a time or heading, is a price-first list: the $6 after it is the next item's.
    // ("Apps $10 Draft Beer $5" is name-first: there the $10 follows a name, and the $5 stands.)
    if (end >= 0 && /^(?:bottled |canned |draft |domestic |craft |house )?(?:beers?|drafts?|bottles?|cans?|pints?)$/i.test(clean)) {
      const pre = /\$\s?(\d{1,2}(?:\.\d{2})?)\s+(?:[A-Za-z]+\s+){0,2}$/.exec(text.slice(Math.max(0, at - 30), at));
      if (pre && +pre[1] !== price && PRICE_FIRST_LEAD.test(text.slice(Math.max(0, at - 30 - 30 + (pre.index ?? 0)), Math.max(0, at - 30) + (pre.index ?? 0)))) return;
    }
    // A plural menu heading in front of the beer isn't part of its name: "Bottles Pacifico $8" -> "Pacifico".
    clean = clean.replace(/^(?:bottles|cans|beers)\s+(?=\S)/i, '');
    // On a regular menu a lone "Beer(s)" / "Draft" / "IPA" names nothing you could order.
    if (!happyHour && /^(beers?|drafts?|draughts?|ipas?|lagers?|ales?|pilsners?|stouts?|taps?|on tap)$/i.test(clean)) return;
    // "Coke, Diet Coke, Sprite ... Fountain Drinks $2.95 Cans To Go $1.50": cans on a soda list are soda.
    if (GENERIC_CAN.test(item.trim()) && SODA_CONTEXT.test(text.slice(Math.max(0, at - 140), at))) return;
    // Soft drinks, water, wine, cocktails: "Water Bottle $2" reads like a beer's name and price, but isn't one.
    clean = trimSoftDrink(clean);
    // A heading glued to the name ("SPECIALS-- Rainer Tall Boys"): the name is what follows the dashes.
    clean = clean.replace(/^[A-Za-z ]{3,30}--\s*/, '');
    if (isNotBeer(clean, text.slice(Math.max(0, at - 80), at + item.length + 10))) return;
    // A bare "Can" or "Bottles" says nothing, and "Beer Mondays" is the name of the special, not the beer.
    if (/^(cans?|bottles?)$/i.test(clean) || /\b(mon|tues|wednes|thurs|fri|satur|sun)days?$/i.test(clean)) return;
    if (out.some((o) => o.price === price && o.item.toLowerCase() === clean.toLowerCase())) return;
    const size = /pint/i.test(clean) ? 'pint' : /tall ?boy/i.test(clean) ? '24oz' : /\b(can|bottle)s?\b/i.test(clean) ? '12oz' : undefined;
    out.push({ item: cap(clean), price, size, happyHour, text: squish(text.slice(Math.max(0, at - 60), at + 80)) });
  };
  // '$5 drafts' style only in happy-hour text; on menus the price follows the name ('Modelo $7').
  // Happy-hour text comes in two styles, told apart by what's right before its first price:
  //   price-first  "Monday - Friday [4pm - 8pm] $5 Bottled Beers $6 Drafts $8 Pinot"  (a time or heading)
  //   name-first   "4pm – 7pm Wines $8 Draught Beers $7 Bottles/Cans $6"               (an item's name)
  // In a price-first list each price goes with the words after it, so the name-then-price reading is skipped there.
  const first = /\$\s?\d/.exec(text);
  const lead0 = first ? text.slice(Math.max(0, first.index - 30), first.index) : '';
  const priceFirst = happyHour && !!first && PRICE_FIRST_LEAD.test(lead0);
  // Name-first when the first price follows a name ("Coors Light Draft $5 Harpoon Draft, Kona Draft $7": the $5 isn't Harpoon's).
  const nameFirst = happyHour && !priceFirst && NAME_LEAD.test(lead0);
  // Some sites print every price twice, before and after the name ("$ 10 Well Liquor $ 10 DRAFT $ 7 Founders Lager $ 7"):
  // there both readings agree for real items, and a price that differs on the two sides isn't trusted.
  const doubled = [...text.matchAll(/\$\s?(\d{1,2}(?:\.\d{2})?)\s+[^$]{2,60}?\s*\$\s?\1(?![\d.])/g)].length >= 2;
  if (happyHour && !nameFirst) for (const m of text.matchAll(before)) push(+m[1], m[2], m.index ?? 0, priceFirst && !doubled ? -2 : -1);
  blockPriceFirst = priceFirst && !doubled;
  for (const m of text.matchAll(after)) push(+m[2], m[1], m.index ?? 0, (m.index ?? 0) + m[0].length);
  return out;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const squish = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The time a place opens, from its opening_hours text ("Mo-Fr 11:00-01:00" -> "11:00"), preferring a weekday. */
export function openingTimeOf(openingHours?: string): string | undefined {
  if (!openingHours) return undefined;
  const m = /(?:Mo|Tu|We|Th|Fr)[^;]*?(\d{1,2}):(\d{2})\s*-/.exec(openingHours) ?? /(\d{1,2}):(\d{2})\s*-/.exec(openingHours);
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : undefined;
}

/** "MON-FRI | OPEN-6PM": the place's own opening time stands in for the word "open". Without one, such a window is not read at all. */
function withOpenTime(text: string, openTime?: string): string {
  if (!openTime) return text;
  const [h, m] = openTime.split(':').map(Number);
  const spelled = `${h % 12 || 12}:${String(m).padStart(2, '0')}${h >= 12 ? 'pm' : 'am'}`;
  // Only when the window ends by 9 PM ("open-6pm", "open until 5"): "happy hour daily, open until 2am" is the opening hours, not a happy hour.
  return text.replace(/\b(?:when we open|open(?:s|ing)?)(?=\s*(?:-|–|—|to|until|til|till)\s*[1-9](?::\d{2})?\s*(?:p\.?m\.?|p(?![a-z])))/gi, spelled);
}

/** Text between the words "happy hour" and its time. A "!" right after the words, with only days and connectors after it, is dropped ("HAPPY HOUR! Tuesdays – Thursdays plus Sundays, 5-8:45PM"). */
function gapOf(gap: string): string {
  const plain = gap.replace(new RegExp(String.raw`\b${DAY}\b`, 'gi'), ' ').replace(/(?:plus|and|to|thru|through|&|[,.:|•–—!?-])/gi, ' ');
  return /\S/.test(plain) ? gap : gap.replace(/[!?]/g, '');
}

/** Find happy-hour windows (and the beer prices near them) in a page's text. `openTime` ("11:00") reads "open-6pm". */
export function extractHappyHour(pageText: string, opts: { openTime?: string } = {}): { windows: FoundWindow[]; prices: FoundPrice[]; food: FoundFood[] } {
  const text = squish(pageText); // the stored snippet stays the site's own words
  const windows: FoundWindow[] = [];
  const prices: FoundPrice[] = [];
  const food: FoundFood[] = [];
  const re = /happy\s*hour|reverse\s*happy|social\s*hour|half\s*off\s*drafts/gi;
  for (const m of text.matchAll(re)) {
    const at = m.index ?? 0;
    const chunk = text.slice(Math.max(0, at - 120), at + 320);
    // Only look right after the words 'happy hour' so nearby events don't leak in, and stop where the site moves on to
    // its opening hours or another menu ("Happy Hour  Events  Hours of Operation Monday 3:00 pm – 12:00 am").
    let after = withOpenTime(text.slice(at, at + 160), opts.openTime); // only the part read for times has "open" spelled out
    const stop = /\b(?:hours of operation|opening hours|(?<!happy\s?)hours\b|kitchen|dinner|brunch|lunch menu|location|address)/i.exec(after.slice(m[0].length + 2));
    if (stop) after = after.slice(0, m[0].length + 2 + stop.index);
    // "Wednesday December 2nd  HAPPY HOUR ... 12:00 PM - 10:00 PM": an entry in an events calendar for one date, not a weekly window.
    if (new RegExp(String.raw`\b${DAY}\W+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?\W{0,6}$`, 'i').test(text.slice(Math.max(0, at - 40), at))) continue;
    // "01 Dec Happy Hour 3:30pm-5pm": one dated event, not a weekly window. "corporate happy hours", "host a party or happy hour": party-booking copy.
    if (/\b\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\W{0,4}$/i.test(text.slice(Math.max(0, at - 24), at))) continue;
    if (/\b(?:corporate|private|host\w*|book\w*|parties|party|celebrat\w*)\b[^.!?]{0,50}$/i.test(text.slice(Math.max(0, at - 60), at))) continue;
    let tr = timeRangeAt(after);
    // "Happy Hour Sunday-Thursday! Live DJ Fridays and Saturdays 9pm-2am": a sentence or an event sits between the words and the time,
    // so the time belongs to the event, not to the happy hour (U31 showed a 9 PM - 2 AM happy hour). No time is better than a wrong one.
    if (tr && /[!?]|\.\s|\b(?:live|dj|djs|music|trivia|karaoke|bingo|bands?|events?|comedy|open mic|doors)\b/i.test(gapOf(after.slice(m[0].length, tr.from)))) tr = null;
    const time = tr ? { start: tr.start, end: tr.end } : null;
    // Days: up to the end of the time range first ("Happy Hour Mon-Fri 3-6pm"), then just before the words ("Monday Happy Hour |
    // 4-6PM": the next heading's day, "Tuesday", comes after the time and is not this window's), then after the time ("3-6pm Mon-Fri").
    const beforeTime = tr ? after.slice(0, tr.endsAt) : after;
    // Days after the time count only while no new "TUESDAY: 8pm Bingo" heading has started: that day is the next entry's, not this window's.
    const afterTime = tr ? after.slice(tr.endsAt).split(/happy\s*hour/i)[0].split(new RegExp(String.raw`\b${DAY}\s*:`, 'i'))[0].slice(0, 40) : '';
    // The days just before the words belong to this window only when they head it ("Monday Happy Hour | 4-6PM"). After a time or "Closed"
    // they close an opening-hours table ("5pm - close  Sunday to Wednesday | Closed  Happy Hour 5-7pm"): those are other days, not these.
    const pre = text.slice(Math.max(0, at - 40), at);
    // Only what follows the last time range in it ("HAPPY HOUR: Monday-Friday 2-6 MONDAY: " heads this window with Monday, not Monday-Friday).
    const lastRange = [...pre.matchAll(/\d(?:\s*[ap]\.?m\.?)?\s*[-–]\s*\d{1,2}(?::\d{2})?(?:\s*[ap]\.?m\.?)?/gi)].pop();
    const preAfterTime = lastRange ? pre.slice((lastRange.index ?? 0) + lastRange[0].length) : pre;
    const preDays = /\d\s*(?:a\.?m\.?|p\.?m\.?)\s*[•|·]|\bclosed?\b|(?<!happy\s)\bhours?\b/i.test(pre) ? null : parseDays(preAfterTime);
    // A heading with days just above sets them for what follows ("FRIDAY & SATURDAY NIGHTLY LINE-UP  Doors Open at 7pm  Dive Bar Happy Hour 7pm - 9pm").
    const headingAt = new RegExp(String.raw`((?:${DAY}\W+){1,3})(?:nightly\s+|night\s+)?(?:line-?up|schedule|nights?|events?)\b`, 'i').exec(text.slice(Math.max(0, at - 110), at));
    const headDays = headingAt ? parseDays(headingAt[1]) : null;
    const days = parseDays(beforeTime) ?? preDays ?? (tr ? parseDays(afterTime) : null) ?? headDays ?? []; // [] = days not listed
    // "OFFER VALID from 11 am - 5 pm, 8/10 - 8/16/26": a dated promotion, not a weekly window.
    if (tr && /\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\s*(?:-|–|—|to|thru|through)\s*\d{1,2}\/\d{1,2}/i.test(after)) continue;
    if (time && !windows.some((w) => w.start === time.start && w.end === time.end && w.days.join() === days.join())) {
      windows.push({ ...time, days, text: squish(chunk) });
    }
    // "HAPPY HOUR MONDAY-TUESDAY 4-6 P.M. WEDNESDAY-FRIDAY 2-6 P.M.": more "DAYS time" pairs right after the first one are windows of the same
    // happy hour (each must start at once: a price, a dish or a sentence in between ends the list).
    // Only after a plausible first window (6 hours or less): a long one ("Sunday-Thursday 4pm-1am  Friday-Saturday 4pm-2am") is opening hours.
    const firstHours = tr ? ((+tr.end.slice(0, 2) * 60 + +tr.end.slice(3)) - (+tr.start.slice(0, 2) * 60 + +tr.start.slice(3)) + 1440) % 1440 / 60 : 99;
    if (tr && days.length && firstHours <= 6) {
      let rest = after.slice(tr.endsAt);
      for (let k = 0; k < 3; k++) {
        const nx = new RegExp(String.raw`^[\s,;.&|•·-]*((?:${DAY}[\s,&/-]*(?:(?:to|thru|through|and)\s+)?){1,4})(?:from\s+)?`, 'i').exec(rest);
        // "every day open to 5pm and from 8pm until close": a second time with no day of its own keeps the first one's days.
        const same = nx ? null : /^\s*(?:,|;|and|&)\s+(?:again\s+)?(?:from\s+)?/i.exec(rest);
        if (!nx && !same) break;
        const lead = (nx ?? same)![0].length;
        const r2 = timeRangeAt(rest.slice(lead));
        if (!r2 || r2.from > 1) break;
        const d2 = nx ? parseDays(nx[1]) : days;
        if (d2?.length && !windows.some((w) => w.start === r2.start && w.end === r2.end && w.days.join() === d2.join())) {
          windows.push({ start: r2.start, end: r2.end, days: d2, text: squish(chunk) });
        }
        rest = rest.slice(lead + r2.endsAt);
      }
    }
    // Prices after a heading that says they are not special ("ALL DAY - EVERYDAY  PBR $5.50 ...", "Regular prices") are not happy-hour prices
    // (Hamms $5.50 showed as a happy-hour price at every hour).
    const block = text.slice(at, at + 400);
    const notSpecial = /\ball\s*day\s*[,&–—-]*\s*every\s?day\b|\bevery\s?day\s+(?:prices?|menu|low)\b|\b(?:regular|everyday|normal)\s+(?:prices?|menu)\b|\bdaily\s+prices?\b|\byear[- ]round\b/i.exec(block.slice(m[0].length + 10));
    const hhBlock = notSpecial ? block.slice(0, m[0].length + 10 + notSpecial.index) : block;
    for (const p of parsePrices(hhBlock, true)) {
      if (!prices.some((x) => x.price === p.price && x.item === p.item)) prices.push(p);
    }
    // Food only up to the next time range: "... Food Specials  Mussel Up Monday 5PM-9PM | $1.25 Oysters" is another special.
    let foodChunk = text.slice(at, at + 400);
    const ranges = [...foodChunk.matchAll(/\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?\s*[-–]\s*\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)/gi)];
    if (ranges.length > 1) foodChunk = foodChunk.slice(0, Math.max(0, (ranges[1].index ?? 0) - 30));
    for (const f of parseFoodPrices(foodChunk, true)) {
      if (!food.some((x) => x.price === f.price && x.item.toLowerCase() === f.item.toLowerCase())) food.push(f);
    }
  }
  // "Monday Happy Hour 4-6PM", "Tuesday Happy Hour 4-6PM"...: one window for the days that share a time.
  const merged: FoundWindow[] = [];
  for (const w of windows) {
    const same = merged.find((x) => x.start === w.start && x.end === w.end && x.days.length && w.days.length);
    if (same) same.days = [...new Set([...same.days, ...w.days])].sort();
    else merged.push({ ...w });
  }
  // "Wednesday Hump Day Happy Hour ... Happy Hour 4-7": the repeat without days is the same window.
  const sure = merged.filter((w) => w.days.length || !merged.some((x) => x.days.length && x.start === w.start && x.end === w.end));
  merged.length = 0; merged.push(...sure);
  return { windows: merged.slice(0, 4), prices: prices.slice(0, 8), food: food.slice(0, 8) };
}

/** HTML -> visible text (good enough: no scripts/styles, tags to spaces, entities decoded). */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr|td|section)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&amp;/g, '&').replace(/&#36;|&dollar;/g, '$').replace(/&ndash;|&#8211;/g, '–').replace(/&mdash;|&#8212;/g, '—')
    .replace(/&#39;|&apos;|&rsquo;|&#8217;/g, "'").replace(/&quot;|&ldquo;|&rdquo;/g, '"')
    // Any other numeric character code ("Cali&#x27; Creamin&#x27;", "Caf&#233;").
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d{1,7});/g, (_, d) => String.fromCodePoint(+d))
    .replace(/[ \t]+/g, ' ');
}

// ---------- Euro menus (Athens): "Mythos 500ml 4,50€", "€5 draft", "Μπύρα βαρέλι 0,5L 5 €" ----------

// Beer words in English and Greek, plus brands you see on Athens menus. Matched as whole words in any alphabet.
const EU_BEER = String.raw`(?:drafts?|draughts?|pints?|beers?|lagers?|pils(?:ner)?|ipas?|ales?|stouts?|weiss(?:bier)?|wheat|bottles?|cans?|on tap|`
  + String.raw`μπ[υύ]ρ(?:α|ες|ας)|μπ[ιί]ρ(?:α|ες|ας)|βαρ[εέ]λ(?:ι|ια|ιού)|φιάλη|κουτάκι|`
  + String.raw`mythos|μ[υύ]θος|fix|φιξ|alfa|[αά]λφα|vergina|βεργ[ιί]να|kaiser|amstel|heineken|nymfi|ν[υύ]μφη|septem|zeos|volkan|mamos|μ[αά]μος|`
  + String.raw`kozel|pilsner urquell|stella(?: artois)?|corona|erdinger|paulaner|guinness|fischer|krombacher|leffe|hoegaarden|carlsberg|tuborg|peroni|estrella|kirin|`
  + String.raw`noctua|marea|siris|chios|corfu|koryfo|κορυφ[ωώ]|craft)`;
// Not beer, or not one beer, near the price.
const EU_NOT_BEER = /(wine|κρασ[ιί]|κτ[ηή]μα|ktima|estate|domaine|οιν[οό]|ασ[υύ]ρτικο|assyrtiko|μαλαγουζι|malagouzia|ξιν[οό]μαυρο|xinomavro|αγιωργ[ιί]τικο|agiorgitiko|μοσχοφ[ιί]λερο|moschofilero|ροδ[ιί]της|roditis|σαββατιαν|savatiano|βηλαν|vidiano|λημν|muscat|μοσχ[αά]το|sauvignon|chardonnay|merlot|cabernet|syrah|pinot|riesling|ros[eé]\b|ροζ[εέ]|prosecco|champagne|σαμπ[αά]νια|cocktails?|κοκτ[εέ]ιλ|spirits?|ποτ[οό]\b|σφην|shot|coffee|καφ[εέ]|freddo|espresso|cappuccino|tea\b|τσ[αά]ι|juice|χυμ[οό]ς|soda|αναψυκτικ|water|νερ[οό]|food|burger|pizza|π[ιί]τσα|σαλ[αά]τα|salad|souvlaki|σουβλ|fries|πατ[αά]τες|pitcher|καν[αά]τα|bucket|κουβ[αά]|tower|πύργος|ginger beer|root beer|tonic|τζιν|gin\b|vodka|β[οό]ντκα|rum|ρούμι|whisk|ουίσκι|tequila|mezcal|aperol|spritz|mojito|margarita|sangria)/iu;
const NUM = String.raw`(\d{1,2}(?:[.,]\d{1,2})?)`;
const EURO_AFTER = String.raw`${NUM}\s?(?:€|eur(?:o|os|ώ)?\b|ευρ[ωώ])`;   // 4,50€ / 5 EUR / 5 ευρώ
const EURO_BEFORE = String.raw`€\s?${NUM}`;                                  // €5
const SIZE = String.raw`(?:\d{2,4}\s?ml|\d{1,2}\s?cl|[01][.,]\d{1,2}\s?(?:l|lt|λτ)\b|pint|μεγ[αά]λη|μικρ[ηή])`;
const ABV = String.raw`(?:[\s–\-|]*\d{1,2}(?:[.,]\d)?\s?%\s?(?:vol|abv)?[\s–\-|]*)?`;

const euNum = (s: string) => parseFloat(s.replace(',', '.'));
function euSize(s: string): string | undefined {
  const m = /(\d{2,4})\s?ml/i.exec(s) ?? null;
  if (m) return `${m[1]}ml`;
  const cl = /(\d{1,2})\s?cl/i.exec(s);
  if (cl) return `${+cl[1] * 10}ml`;
  const l = /([01][.,]\d{1,2})\s?(?:l|lt|λτ)\b/i.exec(s);
  if (l) return `${Math.round(euNum(l[1]) * 1000)}ml`;
  if (/pint/i.test(s)) return 'pint';
  return undefined;
}

/** Euro beer prices in menu or happy-hour text (Greek or English). Strict: unclear lines are skipped, not guessed. */
export function parseEuroPrices(text: string, happyHour: boolean): FoundPrice[] {
  const out: FoundPrice[] = [];
  const W = String.raw`[\p{L}\d][\p{L}\d'’&.\-]*`;
  // "Mythos 500ml 4,50€", "Μπύρα βαρέλι 0,5L – 5 €", "Kaiser 500ml\n5.2% vol –\n4.00€"
  const after = new RegExp(String.raw`(?<![\p{L}])((?:${W} ){0,3}${EU_BEER}(?![\p{L}])(?: (?!and |και |with |με )${W}){0,3}?)\s*(${SIZE})?${ABV}\s*(?:[:\-–|·]\s*)?(?:${EURO_AFTER}|${EURO_BEFORE})(?!\s?\/\s?(?:\d|€))`, 'giu');
  // "€5 draft beers", "5€ μπύρα βαρέλι" (happy-hour style)
  const before = new RegExp(String.raw`(?:${EURO_BEFORE}|${EURO_AFTER})\s+((?:${W} ){0,2}${EU_BEER}(?![\p{L}])(?: (?!and\b|και\b|with\b|με\b|or\b|ή\b)${W}){0,1})`, 'giu');
  const push = (raw: string, item: string, sizeText: string, at: number, len: number) => {
    const price = euNum(raw);
    if (!(price >= 1.5 && price <= 15)) return;
    const ctx = text.slice(Math.max(0, at - 20), at + len + 20);
    if (EU_NOT_BEER.test(item) || EU_NOT_BEER.test(text.slice(at, at + len)) || isNotBeer(item.trim())) return;
    if (/\d\s?(?:€|eur)\s?\/\s?\d|\d\s?\/\s?\d+\s?(?:€|eur)/i.test(ctx)) return;    // "4€ / 5€": which size is which? skip
    if (/\b(off|έκπτωση|discount|\+)\s*$/i.test(text.slice(Math.max(0, at - 12), at))) return;
    // An item name never spans sentences ("…aromas and flavors. Ale 330ml €7.50" -> "Ale").
    const clean = (item.trim().replace(/\s+/g, ' ').split(/[.;!?]\s+/).pop() ?? '').replace(/[\s:\-–|·]+$/, '');
    // Under a spirits/wine/cocktail heading ("whiskey ... Jameson IPA Edition 10€"), it isn't beer.
    const before = text.slice(Math.max(0, at - 160), at);
    const lastSpirit = before.search(/(whisk(?:e)?y|ουίσκι|gin|τζιν|vodka|β[οό]ντκα|rum|ρούμι|tequila|mezcal|wines?|κρασ|cocktails?|κοκτ[εέ]ιλ|spirits)(?![\p{L}])(?![\s\S]*(?:beers?|μπ[υύ]ρ|draft|βαρ[εέ]λ))/iu);
    if (lastSpirit >= 0) return;
    // One style word alone ("Ale", "IPA") on a menu is usually a description's word next to someone else's price.
    if (!happyHour && /^(?:ales?|ipas?|lagers?|stouts?|porters?|pils(?:ner)?|weiss|wheat|sours?|μπ[υύ]ρα)$/iu.test(clean.replace(/\s*\d{2,4}\s?ml$/i, ''))) return;
    // "440ml Can" alone names no beer.
    if (/^(?:\d{2,4}\s?ml\s*)?(?:cans?|bottles?|κουτ[αά]κι|φι[αά]λη)$/iu.test(clean)) return;
    if (!clean || /^(cans?|bottles?|beers?|μπ[υύ]ρ(?:α|ες))$/iu.test(clean) && !happyHour) return; // bare "Beer 5€" on a menu says too little
    const size = euSize(sizeText || item);
    if (out.some((o) => o.price === price && o.item.toLowerCase() === clean.toLowerCase() && o.size === size)) return;
    out.push({ item: cap(clean), price, size, happyHour, text: squish(text.slice(Math.max(0, at - 40), at + len + 40)) });
  };
  for (const m of text.matchAll(after)) push(m[3] ?? m[4], m[1], m[2] ?? '', m.index ?? 0, m[0].length);
  if (happyHour) for (const m of text.matchAll(before)) push(m[1] ?? m[2], m[3], '', m.index ?? 0, m[0].length);
  return out;
}

/** Happy-hour windows plus euro prices near them. */
export function extractEuroHappyHour(pageText: string): { windows: FoundWindow[]; prices: FoundPrice[] } {
  const { windows } = extractHappyHour(pageText);
  const text = squish(pageText);
  const prices: FoundPrice[] = [];
  for (const m of text.matchAll(/happy\s*hour|χ[αά]πι\s*[αά]ουερ/giu)) {
    const at = m.index ?? 0;
    for (const p of parseEuroPrices(text.slice(at, at + 400), true)) if (!prices.some((x) => x.price === p.price && x.item === p.item)) prices.push(p);
  }
  return { windows, prices: prices.slice(0, 8) };
}


// ---------------- food, and menus laid out in sections ----------------

const FOOD_WORD = String.raw`(?:(?:cheese)?burgers?|hot ?dogs?|dogs?|brats?|bratwursts?|sausages?|tacos?|wings?|pizzas?|slices?|nachos|fries|tots|sliders?|sandwich(?:es)?|subs?|gyros?|quesadillas?|burritos?|pretzels?|tenders|nuggets|wraps?|flatbreads?|appetizers?|apps|bites|salads?|soups?|pastas?|ribs|platters?|entr[eé]es?|plates?|bowls?|chili|steaks?|chicken|fish (?:and|&) chips|poke|ramen|dumplings?|empanadas?|calamari|mozzarella sticks|mac (?:and|&) cheese|grilled cheese|hummus|quesabirria|birria|elote|oysters?|clams?|mussels?|shrimp|ceviche|crudo|meatballs?)`;
const FOOD_RE = new RegExp(String.raw`\b${FOOD_WORD}\b`, 'i');
const BEER_RE = new RegExp(String.raw`\b${BEER_WORD}\b`, 'i');
/** Under a beer heading but not a beer. */
const NOT_BEER_ITEM = /\b(?:pepsi|coke|cola|sprite|7 ?up|dr\.? pepper|mountain dew|fanta|water|tea|chai|iced|hot|coffee|juice|soda|lemonade|milk|sake|nama|nigori|junmai|soju|wine|to go|six[- ]?pack|6[- ]?pack|growler|crowler|keg|merch|t-?shirt|glass(?:ware)?|refills?)\b/i;
/** Things on a menu that are neither beer nor food deals. */
const NOT_FOOD = /\b(?:soda|sodas|soft drinks?|iced tea|tea|coffee|espresso|latte|juice|lemonade|water|pellegrino|wine|ros[eé]|brut|champagne|prosecco|bubbly|cava|sparkling|magnum|btl|bottle service|cocktails?|margaritas?|mimosas?|martinis?|mules?|spritz|sangria|shots?|whiskey|whisky|bourbon|vodka|tequila|mezcal|gin|rum|liquor|spirits|titos|seltzers?|kombucha|drinks?|gift cards?|catering|party tray|delivery fee|tip|tax|guests?|people|persons?|parking|tickets?|admission|trivia|karaoke|bingo|happy hour|dining for|plates, silverware|silverware)\b/i;
/** Dates and weekdays ("Thursday November 26th $2"): a calendar line, not a dish (unless it names one: "Taco Tuesday"). */
const DATE_WORD = /\b(?:mon|tues|wednes|thurs|fri|satur|sun)days?\b|\b(?:january|february|march|april|may|june|july|august|september|october|november|december)\b|\b\d{1,2}(?:st|nd|rd|th)\b/i;
/** "2 Tacos + Mexican Lager", "Burger & a beer": food that comes with a beer (not "Beer Battered Fish", "Beer cheese"). */
const comesWithBeer = (name: string) => BEER_RE.test(name.replace(/\bbeer[- ]?(?:battered|braised|cheese|brat|bread|mustard|can chicken)\b/gi, ''));
/** "Breakfast in America", "The Big Shoulders", "Da Beef": a dish's name, not a description ("Creamy tomato curry with spices"). */
const looksLikeTitle = (name: string) => {
  const words = name.split(' ').filter((w) => !/^(?:a|an|and|&|of|the|in|on|with|w\/|de|del|la|el|or|to)$/i.test(w));
  return words.length > 0 && words.length <= 5 && words.filter((w) => /^[A-Z0-9ÀÁÉÍÓÚÑ'"“(]/.test(w)).length >= Math.ceil(words.length * 0.6);
};
/** A food name, not a description of one ("Mixed cheese, bacon, green onions") or a discount ("Off Flatbreads"). */
const goodFoodName = (name: string) => !/,|•|\.{2,}|~~|§/.test(name) && !/^(?:off|and|or|with|w\/|plus|add|extra|substitute|sub|up to)\b/i.test(name)
  && name.split(' ').length <= 7 && (!DATE_WORD.test(name) || FOOD_RE.test(name.replace(DATE_WORD, '')));
const BEER_HEAD = /\b(?:beers?|brews|drafts?|draughts?|on tap|taps|bottles? (?:&|and) cans|cans (?:&|and) bottles|ipas|lagers|ales)\b/i;
const FOOD_HEAD = new RegExp(String.raw`\b(?:${FOOD_WORD}|food|kitchen|eats|mains|sides|starters|small plates|shareables|snacks|lunch|dinner|brunch|breakfast|combos?|specials|beef (?:&|and) sausage|soup (?:&|and) salad)\b`, 'i');
const OTHER_HEAD = /\b(?:soft drinks|non[- ]?alcoholic|beverages|drinks|sodas?|coffee|tea|wines?|cocktails?|spirits|whiske?ys?|liquor|desserts?|sweets|contact|hours|about|location|events|catering|gift cards?)\b/i;
/** A name ending in a beer style: "Left Hand Milk Stout" is beer, whatever other words it has. */
const BEER_STYLE_END = /\b(?:ale|ipa|lager|pilsner|pils|stout|porter)\s*$/i;
/** Sold to take home or not a drink at all: never a beer price, whatever style it names. */
const PACK_ITEM = /\b(?:to go|six[- ]?pack|6[- ]?pack|growler|crowler|keg|merch|t-?shirt|glass(?:ware)?|refills?)\b/i;
const NA_RE = /\b(?:athletic|non[- ]?alc\w*|alcohol[- ]free|n\/a|na beer|0\.0)\b/i;
const PRICE_LINE = /^(add\s+|\+\s*)?\$\s?(\d{1,3}(?:\.\d{2})?)\b\s*(.*)$/i;
const INLINE = /^(.{2,70}?)\s*[.\-–:…·]*\s*(\+)?\$\s?(\d{1,3}(?:\.\d{2})?)\b\s*(.*)$/;

/** A line with only the details of the item above it: ABV, size, or "Style | Place". */
const DETAIL_LINE = /^(?:[\d.]+\s*%(?:\s*abv)?|\d+(?:\.\d+)?\s*(?:oz|ml|cl|l)|[^|$]{1,40}\|[^|$]{1,40})$/i;
/** Sizes, not dishes ("Cup 5.25 / Bowl 9.00"). */
const SIZE_NAME = /^(?:cup|bowl|bread bowl|small|medium|large|half|full|regular|side|single|double|slice|whole|pint|glass|bottle|can|pitcher)$/i;
const cleanName = (s: string) => s.replace(/\s+[-–]\s+/g, ' ').replace(/\s+/g, ' ').replace(/[\s:,.\-–·]+$/, '').trim();

/**
 * Menus laid out in sections, one item per line with the price on the same line or the next:
 *   Local Craft Beer            Burgers                       Burger Combo Deal
 *   Stone - Delicious IPA       The Big Shoulders             Add $2
 *   $5                          $10 w Craft beer/soda         Choose your Local Craft beer includes Hand Cut fries
 * Under a beer heading every item is a beer (even "AleSmith - Lil Devil"); under a food heading every item is food.
 * Prices next to a "Craft beer" price ("$12 Craft beer $14") give the same food with a beer.
 */
export function parseMenuSections(text: string): { beer: FoundPrice[]; food: FoundFood[] } {
  const lines = text.split(/\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const beer: FoundPrice[] = [], food: FoundFood[] = [];
  let section: 'beer' | 'food' | 'other' | null = null;
  let hhSection = false;
  let nameOnOwnLine = false;
  const add = (rawName: string, price: number, rest: string, addOn: boolean, desc: string, snippet: string) => {
    let name = cleanName(rawName);
    if (!name || name.split(' ').length > 9 || /[.!?]$/.test(rawName.trim()) && name.split(' ').length > 5) return;
    // "Pizza Port Cruisin' Pale Ale" (a brewery called Pizza Port): a name ending in a beer style is a beer.
    const endsInStyle = /\b(?:ale|ipa|lager|pilsner|pils|stout|porter|hefeweizen|saison|sour|kölsch|kolsch|amber|bock)s?$/i.test(name);
    const isBeerName = BEER_RE.test(name) && (!FOOD_RE.test(name) || endsInStyle);
    if (DETAIL_LINE.test(name)) return;
    // The first dish under a beer heading means the beer list is over, even with no new heading.
    if (section === 'beer' && isDish(name)) section = 'food';
    // A beer's name ("Pizza Port Cruisin' Pale Ale") is a beer wherever it's listed; food under food headings.
    const kind = section === 'beer' && (!FOOD_RE.test(name) || endsInStyle) ? 'beer' : isBeerName && section !== 'other' ? 'beer' : section === 'food' || FOOD_RE.test(name) ? 'food' : null;
    if (!kind) return;
    if (kind === 'beer') {
      // Under a beer heading, things that aren't beer still turn up (sodas, water, sake, tea, to-go six-packs).
      name = trimSoftDrink(name);
      if (isNotBeer(name, snippet) || NOT_BEER_ITEM.test(name) && (PACK_ITEM.test(name) || !BEER_STYLE_END.test(name)) || (!BEER_RE.test(name) && name.split(' ').length > 6)) return;
      if (/^(pints?|bottles?|cans?|drafts?)$/i.test(name) && !hhSection) return;
      if (NA_RE.test(`${name} ${rest}`) || NOT_BEER_CONTEXT.test(name) || NOT_FOOD.test(name) || price < 1.5 || price > 15 || addOn) return;
      if (/^(beers?|drafts?|draughts?|ipas?|lagers?|ales?|pilsners?|stouts?|cans?|bottles?)$/i.test(name) && !hhSection) return;
      if (!beer.some((b) => b.price === price && b.item.toLowerCase() === name.toLowerCase())) {
        const size = /pint/i.test(name) ? 'pint' : /tall ?boy/i.test(name) ? '24oz' : /\b(can|bottle)s?\b/i.test(name) ? '12oz' : undefined;
        beer.push({ item: cap(name), price, size, happyHour: hhSection, text: snippet });
      }
      return;
    }
    if (NOT_FOOD.test(name) || SIZE_NAME.test(name) || price < 1 || price > 40 || !goodFoodName(name) || /^\s*off\b/i.test(rest)) return;
    // On a line of its own ("Ribeye  $28") only something that names a food counts; under a food heading,
    // a name with its price on the next line ("Breakfast in America" / "$12 Craft beer $14") counts too.
    if (!FOOD_RE.test(name) && !(section === 'food' && nameOnOwnLine && looksLikeTitle(name))) return;
    // "MARQUEE FIREMAN ROCKY MONEY HORSE" (a list of cocktail names read off a PDF) names no dish.
    if (!FOOD_RE.test(name) && name === name.toUpperCase() && name.split(' ').length >= 4) return;
    const withBeerDeal = addOn && BEER_RE.test(desc);
    // Add-ons ("Add bacon $2") are only worth showing when they add a beer ("Burger combo: add $2 for a craft beer + fries").
    if (addOn && !withBeerDeal) return;
    if (!food.some((f) => f.price === price && f.item.toLowerCase() === name.toLowerCase())) {
      food.push({ item: cap(name), price, happyHour: hhSection, text: snippet, ...(addOn ? { addOn: true } : {}), ...(withBeerDeal || comesWithBeer(name) ? { withBeer: true } : {}) });
    }
    // "$12 Craft beer $14": the same food with a craft beer.
    const combo = /\b((?:local |house )?(?:craft )?(?:beer|draft|pint))\s*\$\s?(\d{1,3}(?:\.\d{2})?)/i.exec(rest);
    if (combo && +combo[2] > price) food.push({ item: `${cap(name)} + ${combo[1].toLowerCase()}`, price: +combo[2], happyHour: hhSection, text: snippet, withBeer: true });
    else if (/^w\/?\s+(?:a\s+)?(?:local\s+)?(?:craft\s+)?(?:beer|draft|pint)/i.test(rest)) food[food.length - 1].withBeer = true;
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const next = lines[i + 1] ?? '';
    const pl = PRICE_LINE.exec(next);
    if (!l.includes('$') && l.length <= 70 && pl) {
      nameOnOwnLine = true;
      // "Pliny the Elder / Double IPA | Santa Rosa, CA / 8% / $9": the name is above the ABV, size and style lines.
      let name = l;
      for (let k = i; k > Math.max(0, i - 3) && DETAIL_LINE.test(lines[k]); k--) name = lines[k - 1] ?? name;
      if (DETAIL_LINE.test(name) || name.includes('$')) { i++; continue; }
      add(name, +pl[2], pl[3] ?? '', !!pl[1], lines[i + 2] ?? '', `${name} ${next} ${lines[i + 2] ?? ''}`.slice(0, 200));
      i++;
      continue;
    }
    const m = INLINE.exec(l);
    if (m && !/^\$/.test(l)) { nameOnOwnLine = false; add(m[1], +m[3], m[4] ?? '', !!m[2] || /^add\b/i.test(m[1]), next, `${l} ${next}`.slice(0, 200)); continue; }
    if (!l.includes('$') && l.length <= 40 && l.split(' ').length <= 6 && !/[.!?]$/.test(l)) {
      hhSection = /happy\s*hour/i.test(l);
      section = BEER_HEAD.test(l) && !/root beer|non[- ]?alc/i.test(l) ? 'beer' : OTHER_HEAD.test(l) ? 'other' : FOOD_HEAD.test(l) ? 'food' : hhSection ? section : section;
    }
  }
  return { beer, food };
}

export interface FoundDrink { item: string; price: number; category: 'cocktail' | 'wine'; happyHour: boolean; text: string }
const COCKTAIL_HEAD = /\b(?:cocktails?|signature (?:drinks|cocktails)|mixed drinks|craft cocktails|margaritas?|martinis?|spirit[- ]forward)\b/i;
const WINE_HEAD = /\b(?:wines?|by the glass|sparkling|bubbles|rosé|rose|reds|whites)\b/i;
/** A section heading that happens to carry a price ("SPECIALTY COCKTAILS $18", "BUBBLES $13"): not an item. */
const DRINK_HEADING = /^(?:(?:specialty|signature|house|craft|seasonal|classic)\s+)?(?:cocktails?|wines?|bubbles|bubbly|reds?|whites?|ros[eé]|sparkling|by the glass|mixed drinks)$/i;
/** Words that make an item a wine (a wine section also lists shots, beer and sodas, which are not wine). */
const WINE_ITEM = /\b(?:reds?|whites?|ros[eé]|sparkling|prosecco|cava|champagne|brut|chardonnay|pinot|cabernet|merlot|sauvignon|riesling|malbec|syrah|shiraz|zinfandel|moscato|grigio|gris|chianti|sangiovese|tempranillo|rioja|bordeaux|burgundy|blend|bubbles|vermentino|albari[nñ]o|gew[uü]rztraminer|nebbiolo|barbera|grenache|viognier|chenin|montepulciano|lambrusco|cr[eé]mant|spumante|house (?:red|white))\b|\b(?:19|20)\d\d\b/i;

/**
 * Cocktail and wine prices from menus laid out in sections ("COCKTAILS" / "Old Fashioned  $14", or the name on one line and the
 * price on the next). Only under a cocktail or wine heading, so a price is never guessed from a sentence. Beer is read elsewhere.
 */
export function parseOtherDrinks(text: string): FoundDrink[] {
  const lines = text.split(/\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const out: FoundDrink[] = [];
  let section: 'cocktail' | 'wine' | 'other' | null = null;
  let hh = false;
  const add = (rawName: string, price: number, snippet: string, own: string) => {
    if (section !== 'cocktail' && section !== 'wine') return;
    const name = cleanName(rawName);
    const words = name.split(' ').length;
    if (!name || words > 8 || name.length > 60 || DETAIL_LINE.test(name) || /[.!?]$/.test(rawName.trim())) return;
    if ((name.match(/\p{L}/gu) ?? []).length < 3 || DRINK_HEADING.test(name) || /\bmock/i.test(name)) return;
    if ((name.match(/,/g) ?? []).length >= 2) return;           // "Merlot, Chardonnay, Cab, and Pinot $5" lists wines, it is not one
    if (section === 'wine' && !WINE_ITEM.test(name)) return;   // shots, beer and soda listed near the wine are not wine
    if (section === 'cocktail' && WINE_ITEM.test(name) && !COCKTAIL_HEAD.test(name) && !/\bsangria\b/i.test(name)) return;
    if (/^(?:glass|bottle|half|pour|pitcher|carafe|add|extra|choice|your choice|any|all)\b/i.test(name)) return;
    if (BEER_RE.test(name) && !COCKTAIL_HEAD.test(name)) return;       // a beer listed in a cocktail section is read as a beer elsewhere
    if (FOOD_RE.test(name) && !COCKTAIL_HEAD.test(name)) return;
    if (NA_RE.test(own) || /\b(?:mocktail|virgin|zero[- ]proof|non[- ]?alc\w*)\b/i.test(own)) return; // non-alcoholic (this item's own text, not its neighbour's)
    if (price < 4 || price > (section === 'wine' ? 40 : 45)) return;
    if (out.some((o) => o.category === section && o.item.toLowerCase() === name.toLowerCase() && o.price === price)) return;
    out.push({ item: cap(name), price, category: section, happyHour: hh, text: snippet });
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], next = lines[i + 1] ?? '';
    const pl = PRICE_LINE.exec(next);
    if (!l.includes('$') && l.length <= 70 && pl && !pl[1]) { add(l, +pl[2], `${l} ${next} ${lines[i + 2] ?? ''}`.slice(0, 200), `${l} ${next}`); i++; continue; }
    const m = INLINE.exec(l);
    if (m && !/^\$/.test(l) && !m[2]) { add(m[1], +m[3], `${l} ${next}`.slice(0, 200), l); continue; }
    if (!l.includes('$') && l.length <= 40 && l.split(' ').length <= 6 && !/[.!?]$/.test(l)) {
      hh = /happy\s*hour/i.test(l);
      section = COCKTAIL_HEAD.test(l) && !/non[- ]?alc|mocktail|zero/i.test(l) ? 'cocktail' : WINE_HEAD.test(l) && !BEER_HEAD.test(l) ? 'wine' : hh ? section : 'other';
    }
  }
  return out.slice(0, 24);
}

/**
 * Drink books that print prices without "$" (Raised by Wolves):
 *   THE BEERS
 *   Fall Brewing "Plenty for All"
 *   Pilsner – 4.8% ABV
 *   Finest pilsner malt, Noble hops ... herbal hop finish. 8
 * Only under a beer heading, only entries that give an ABV, and only when at least two are found.
 */
export function parseBareBeerPrices(text: string): FoundPrice[] {
  const out: FoundPrice[] = [];
  let inBeer = false;
  let entry: string[] = [];
  for (const line of text.split(/\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean)) {
    if (line.length <= 40 && !/\d|%/.test(line) && line === line.toUpperCase()) {
      if (/\b(?:BEERS?|DRAFTS?|ON TAP)\b/.test(line)) { inBeer = true; entry = []; continue; }
      if (/\b(?:WINES?|COCKTAILS?|SPIRITS?|LIQUORS?|FOOD|NON[- ]?ALC\w*|SOFT DRINKS?)\b/.test(line)) { inBeer = false; continue; }
    }
    if (!inBeer) continue;
    if (/^===|^page \d/i.test(line)) continue;
    entry.push(line);
    const end = /(?:^|[.!)%]|ABV)\s+(\d{1,2})$|^(\d{1,2})$/i.exec(line);
    if (!end) { if (entry.length > 8) entry.shift(); continue; }
    const price = +(end[1] ?? end[2]);
    const abv = entry.findIndex((l) => /\d(?:\.\d)?\s?%\s?(?:ABV)?/i.test(l));
    if (abv > 0 && price >= 3 && price <= 15) {
      const name = cleanName(entry[0]);
      const style = cleanName(entry[abv].replace(/[-–|•]?\s*\d{1,2}(?:\.\d)?\s?%.*$/, ''));
      const item = style && abv > 0 && entry[abv] !== entry[0] ? `${name} (${style})` : name;
      if (name && !isNotBeer(item) && !/\b(?:cider|perry|mead|seltzer|wine)\b/i.test(`${name} ${style}`)) {
        out.push({ item, price, happyHour: false, text: squish(entry.join(' ')).slice(0, 200) });
      }
    }
    entry = [];
  }
  return out.length >= 2 ? out : [];
}

/**
 * Food prices in running text, mostly happy-hour and specials blurbs: "$1 wings", "$5 street tacos",
 * "Smash Burger $9". Never "$2 off burgers" (a discount, not a price).
 */
export function parseFoodPrices(text: string, happyHour: boolean): FoundFood[] {
  const out: FoundFood[] = [];
  const t = squish(text);
  const push = (price: number, rawItem: string, at: number, end: number) => {
    const item = cleanName(rawItem);
    if (!item || price < 0.5 || price > 30 || NOT_FOOD.test(item) || !goodFoodName(item)) return;
    if (/^\s*off\b/i.test(t.slice(end, end + 6)) || /\boff\s*$/i.test(t.slice(Math.max(0, at - 6), at))) return;
    if (/^(apps|appetizers?|bites|food|plates?|entr[eé]es?)$/i.test(item) && !happyHour) return;
    if (out.some((o) => o.price === price && o.item.toLowerCase() === item.toLowerCase())) return;
    out.push({ item: cap(item), price, happyHour, text: t.slice(Math.max(0, at - 50), end + 60), ...(comesWithBeer(item) ? { withBeer: true } : {}) });
  };
  const before = new RegExp(String.raw`\$\s?(\d{1,2}(?:\.\d{2})?)\s+((?:[a-z]+ ){0,3}?${FOOD_WORD})\b(?!\s*off)`, 'gi');
  const after = new RegExp(String.raw`\b((?:[A-Z][\w'’&-]* ){0,3}${FOOD_WORD}(?: [a-z]+){0,2}?)\s*[:\-–]?\s*\$\s?(\d{1,2}(?:\.\d{2})?)`, 'gi');
  if (happyHour) for (const m of t.matchAll(before)) push(+m[1], m[2], m.index ?? 0, (m.index ?? 0) + m[0].length);
  for (const m of t.matchAll(after)) {
    // In a price-first list the price after a name is the next item's ("$5 tacos $6 nachos").
    if (happyHour && /\$\s?\d/.test(t.slice(Math.max(0, (m.index ?? 0) - 8), m.index ?? 0))) continue;
    push(+m[2], m[1], m.index ?? 0, (m.index ?? 0) + m[0].length);
  }
  return out;
}

/** A one-time event ("Thanksgiving Eve special", "Wednesday, November 25") is not an everyday deal. */
const ONE_OFF = /\b(?:thanksgiving|christmas|new year'?s?|halloween|super ?bowl|memorial day|labor day|(?:fourth|4th) of july|valentine'?s?|st\.? patrick'?s?|cinco de mayo|easter|mother'?s day|father'?s day|black friday|nye)\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.? \d{1,2}\b/i;

export interface FoundSpecial extends FoundPrice { days: number[]; start?: string; end?: string }

/**
 * Standing weekly specials written price-first outside a "happy hour" block: "$7 draft beer ... Sunday-Thursday from
 * 10 pm till closing", "$4 drafts all day Monday". Only accepted with a schedule in the same sentence (a day, "daily",
 * "all day", or a time range), never one-time events, and only prices the happy-hour reader already trusts.
 */
export function extractSpecials(pageText: string): FoundSpecial[] {
  const out: FoundSpecial[] = [];
  // A line that starts with a day ("Wednesday - Endless summer house party") heads the lines under it, up to
  // HEADING_REACH lines further down: the weekly line-up pages of bars ("Wednesday ... $4 drafts | $6 well drinks").
  let headingDays: number[] | null = null;
  let sinceHeading = 0;
  for (const rawLine of pageText.split('\n')) {
    const line = squish(rawLine);
    if (!line) continue;
    if (DAY_HEADING.test(line) && line.length <= 90) { headingDays = parseDays(line); sinceHeading = 0; } else if (++sinceHeading > HEADING_REACH) headingDays = null;
    // Sentences / bullet items within the line: split on "!" / "|" / ". ".
    for (const part of line.split(/\s*[|!]\s*|\.\s+(?=[A-Z$])/)) {
      const seg = part.trim();
      if (seg.length < 8 || seg.length > 260 || !/\$\s?\d/.test(seg) || ONE_OFF.test(seg)) continue;
      if (/happy\s*hour|social\s*hour/i.test(seg)) continue; // read by extractHappyHour, with its times
      const cue = /\b(?:all day|all night|every ?day|daily|all week|every (?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/i.test(seg);
      const days = parseDays(seg) ?? headingDays;
      const time = parseTimeRange(seg);
      if (!cue && !days && !time) continue;
      for (const p of parsePrices(seg, true)) {
        if (out.some((o) => o.price === p.price && o.item === p.item && o.days.join() === (days ?? []).join())) continue;
        out.push({ ...p, happyHour: false, days: days ?? [0, 1, 2, 3, 4, 5, 6], ...(time ?? {}) });
      }
    }
  }
  return out.slice(0, 8);
}

/** A line that begins with a day name: "Wednesday - Endless summer house party", "Mon-Fri: ...", "TUESDAY". */
const DAY_HEADING = /^\W*(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?s?\b/i;
/** How many lines under a day heading still belong to that day. */
const HEADING_REACH = 4;
