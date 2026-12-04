/**
 * Opening hours a bar writes on its own page as plain text ("Hours  Sun-Thurs: 12PM-10PM  Fri-Sat: 12PM-12AM"), turned into
 * the OpenStreetMap `opening_hours` text the app already understands. Browser-safe and Worker-safe (no node: imports).
 *
 * Wrong hours are worse than none (a place shown open that is shut), so this is strict. It accepts a block only when:
 *  - it starts at a heading word (Hours, Opening hours, Open daily, We're open...),
 *  - it stops at the first happy-hour / kitchen / brunch / delivery word (those are other hours),
 *  - every entry is "days + a clear time range" (a second range right after it is a split shift: "7-10am 4-10pm"), with no day given two different times,
 *  - every time written in the block belongs to an entry (a time with no day, as in "Open Today 7am-10am", makes the block unsafe),
 *  - it covers at least 5 days, or 3 days plus the rest named as Closed.
 * Anything else gives null and the place keeps "hours unknown".
 */
import { htmlToText } from './extract.ts';
import { extractSiteHours } from './site-hours.ts';

const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const;
const DAY_RE = String.raw`(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)`;
const DAY_INDEX = (w: string): number => ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].indexOf(w.slice(0, 3).toLowerCase());
const SEP = String.raw`\s*(?:-|–|—|to|through|thru)\s*`;
const TIME_RE = String.raw`\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)?`;
// A day or a range of days ("Mon", "Mon-Fri", "Fri & Sat", "Sat, Sun") or "daily", then an optional colon/dash, then times or "closed".
const DAYS_RE = String.raw`(?:(?:every\s*day|daily|7\s*days(?:\s*a\s*week)?)|${DAY_RE}(?:${SEP}${DAY_RE})?(?:\s*(?:&|and|,|/)\s*${DAY_RE}(?:${SEP}${DAY_RE})?)*)`;
const CONTINUE = new RegExp(String.raw`^\s*(?:,|&|and|/)?\s*(${TIME_RE})${SEP}(${TIME_RE})`, 'i');
const ANY_TIME = /\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)/i;
const ENTRY = new RegExp(String.raw`(${DAYS_RE})\.?\s*[:,\-–—·|]?\s*(?:(closed)|(${TIME_RE})${SEP}(${TIME_RE}|close|late))`, 'gi');
const HEADING = /\b(?:opening\s+hours|hours?\s+of\s+operations?|business\s+hours|store\s+hours|hours|we(?:'|’)?re\s+open|open\s+daily|open\s+every\s*day|open\s+(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*)\b/i;
// Other kinds of hours: where one starts, the block ends (it is not the place's opening hours).
const OTHER = /\b(?:happy\s*hour|kitchen|brunch|breakfast|lunch|dinner|delivery|take-?out|pick-?up|reservations?|tasting|food\s+service|bar\s+(?:closes|service)|late\s+night|events?|live\s+music|trivia|karaoke)\b/i;

function to24(raw: string, meridiemFallback?: 'am' | 'pm'): { h: number; m: number } | null {
  const mm = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?$/i.exec(raw.trim());
  if (!mm) return null;
  let h = +mm[1]; const m = mm[2] ? +mm[2] : 0;
  const mer = (mm[3] ?? meridiemFallback)?.toLowerCase().replace(/\./g, '');
  if (m > 59 || h > 24) return null;
  if (mer) { if (h < 1 || h > 12) return null; if (mer === 'pm' && h < 12) h += 12; if (mer === 'am' && h === 12) h = 0; }
  else if (h > 23 && !(h === 24 && m === 0)) return null;
  return { h, m };
}
const hhmm = (t: { h: number; m: number }) => `${String(t.h).padStart(2, '0')}:${String(t.m).padStart(2, '0')}`;

/** "5pm" / "5 pm" / "11:30 AM" -> { h, m }; open without am/pm borrows from the closing time ("5-10pm" is 17:00, "11-10pm" is 11:00). */
function range(openRaw: string, closeRaw: string): string | null {
  if (/^(?:close|late)$/i.test(closeRaw)) return null; // "until close" / "late" has no time to show
  const hasMer = (s: string) => /(?:am|pm|a\.m\.|p\.m\.)/i.test(s);
  const closeMer = /(am|a\.m\.)/i.test(closeRaw) ? 'am' : /(pm|p\.m\.)/i.test(closeRaw) ? 'pm' : undefined;
  if (!hasMer(openRaw) && !closeMer) return null; // "11-10" alone is not clear enough
  let openMer: 'am' | 'pm' | undefined;
  if (!hasMer(openRaw) && closeMer) {
    const o = parseInt(openRaw, 10), c = parseInt(closeRaw, 10);
    if (closeMer === 'pm') openMer = (o === 12 && c !== 12) || (o < c && c !== 12) ? 'pm' : 'am'; // 5-10pm, 12-9pm are evening; 11-10pm and 11-12pm start in the morning
    else openMer = o > c ? 'pm' : 'am'; // 10-2am is the evening: 22:00-02:00; 12-2am is noon-2am
  }
  const o = to24(openRaw, openMer), c = to24(closeRaw);
  if (!o || !c) return null;
  if (o.h === c.h && o.m === c.m) return null;
  const close = c.h === 0 && c.m === 0 ? '24:00' : hhmm(c);
  return `${hhmm(o)}-${close}`;
}

function daysOf(spec: string): number[] | null {
  const s = spec.toLowerCase();
  if (/every\s*day|daily|7\s*days/.test(s)) return [0, 1, 2, 3, 4, 5, 6];
  const out = new Set<number>();
  for (const part of s.split(/\s*(?:&|and|,|\/)\s*/)) {
    const ends = [...part.matchAll(new RegExp(DAY_RE, 'g'))].map((x) => DAY_INDEX(x[0]));
    if (!ends.length) return null;
    if (ends.length === 1) out.add(ends[0]);
    else if (ends.length === 2) {
      let d = ends[0]; // wraps: "Fri-Mon"
      for (let i = 0; i < 8; i++) { out.add(d); if (d === ends[1]) break; d = (d + 1) % 7; }
    } else return null;
  }
  return out.size ? [...out] : null;
}

/** Two or more named places each with their own hours ("Ocean Beach Hours ... Encinitas Hours ..."): which one is this place? */
const PLACE_HOURS = /\b(?!(?:Business|Store|Opening|Our|Regular|Bar|Normal|Open|Taproom|Tasting|Hours|Today|Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)\b)([A-Z][A-Za-z']+(?: [A-Z][A-Za-z']+)?) Hours\b/g;
const DAY_WORD = new RegExp(String.raw`\b${DAY_RE}[a-z]*\b`, 'gi');

/**
 * Hours laid out as columns: a row of day names, then a row of times ("SUN MON TUE-THUR FRI SAT 9:00 AM – 11:00 PM 11:30 AM – 11:00 PM
 * 11:30 AM – 12:00 AM 11:30 AM – 1:00 AM 9:00 AM – 1:00 AM"). Read only when the number of day names equals the number of time ranges,
 * every day is covered exactly once and all seven days are accounted for; anything else is not sure enough and gives null.
 */
const DAY_TOKEN = String.raw`${DAY_RE}(?:${SEP}${DAY_RE})?`;
const COLUMN_LAYOUT = new RegExp(String.raw`((?:${DAY_TOKEN}\s+){2,7})((?:${TIME_RE}${SEP}${TIME_RE}\s*){2,7})`, 'gi');
function columnHours(flat: string): string | null {
  for (const m of flat.matchAll(COLUMN_LAYOUT)) {
    const back = flat.slice(Math.max(0, m.index! - 90), m.index!);
    if (OTHER.test(back)) continue; // a happy-hour / kitchen / delivery table
    const tokens = m[1].trim().split(/\s+/);
    const ranges = [...m[2].matchAll(new RegExp(String.raw`(${TIME_RE})${SEP}(${TIME_RE})`, 'gi'))];
    if (!tokens.length || tokens.length !== ranges.length) continue;
    const per: (string | null)[] = Array(7).fill(null);
    let bad = false;
    tokens.forEach((tok, i) => {
      const days = daysOf(tok), val = range(ranges[i][1], ranges[i][2]);
      if (!days || !val) { bad = true; return; }
      for (const d of days) { if (per[d]) bad = true; per[d] = val; }
    });
    if (bad || per.some((x) => x == null)) continue;
    return per.map((v, d) => `${DAYS[d]} ${v}`).join('; ');
  }
  return null;
}

/** opening_hours text for the hours block written in this page text, or null when there is no block we are sure of. */
export function extractTextHours(text: string, strict7 = false): string | null {
  const flat = text.replace(/&amp;/g, '&').replace(/&nbsp;|&ndash;|&mdash;/g, (m) => (m === '&nbsp;' ? ' ' : '–')).replace(/\s+/g, ' ')
    .replace(/\bnoon\b/gi, '12:00 pm').replace(/\bmidnight\b/gi, '12:00 am'); // "Noon - 4am", "11:30 a.m. - midnight"
  // Menu and button words are not places ("Toggle Navigation Hours and Location", "Visit Us Hours"): they used to make a one-place page look like a chain.
  const NAV_WORD = /(?:navigation|us|menu|menus|contact|info|page|location|locations|visit|home|about|now|today|here|our|the)$/i;
  // A real "Interbay Hours Monday 2pm..." has a day or a time right after the label; a menu label ("Game Day Hours & Location",
  // "Order Online Hours See today's hours") does not.
  const TIMED = new RegExp(String.raw`^.{0,80}?(?:\b${DAY_RE}\b|\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.))`, 'i');
  if (new Set([...flat.matchAll(PLACE_HOURS)].filter((m) => !NAV_WORD.test(m[1]) && TIMED.test(flat.slice(m.index! + m[0].length, m.index! + m[0].length + 90))).map((m) => m[1].toLowerCase())).size >= 2) return null;
  // A chain's own page says it outright ("Hours vary by location. Check your restaurant's page."): these hours are not this place's.
  if (/\bhours\s+(?:may\s+|can\s+|will\s+)?(?:vary|differ)\b|\bcheck\s+(?:your|the)\s+(?:local\s+)?(?:restaurant|location|store)\b[^.]{0,20}\bhours\b/i.test(flat)) return null;
  for (const h of flat.matchAll(new RegExp(HEADING, 'gi'))) {
    // "Kitchen hours", "Delivery hours", "Office hours": a heading for some other kind of hours, not the place's opening hours.
    if (/(?:kitchen|food|delivery|take-?out|pick-?up|brunch|breakfast|lunch|dinner|office|reservations?|tasting|happy|events?|music)\s*$/i.test(flat.slice(Math.max(0, h.index! - 20), h.index!))) continue;
    let block = flat.slice(h.index! + h[0].length, h.index! + h[0].length + 520);
    block = block.replace(/\([^)]*\)/g, ' '); // "(Kitchen closes at 9pm)" is not the bar's closing time
    const stop = OTHER.exec(block);
    if (stop) block = block.slice(0, stop.index);
    // "Closed Mondays" / "Closed on Sunday" is a closed entry too
    // (not after a day name: "Monday Closed Tuesday Closed" is two entries, not "Closed Tuesday")
    block = block.replace(new RegExp(String.raw`(?<!\b${DAY_RE}\s*[:·|\-–—]?\s+)closed\s+(?:on\s+)?(${DAY_RE})s?\b(?!\s*[:\-–—\d])`, 'gi'), '$1: closed');
    // a heading that itself says "Open Mon-Fri 4pm - 2am" keeps its own words
    const inline = /^open|^we(?:'|’)?re\s+open/i.test(h[0]);
    if (inline || /^(?:daily|every\s*day|mon|tue|wed|thu|fri|sat|sun)/i.test(h[0])) block = h[0].replace(/^(?:we(?:'|’)?re\s+)?open\s*/i, '') + ' ' + block;
    // Sites that print today's day as "Today" ("Open Today 7:00 AM-10:00 AM  Thursday 7:00 AM-10:00 AM ... Tuesday Closed"): when exactly one
    // "Today" entry and six other days are written, Today can only be the seventh day, whatever the date. Any other layout stays unsafe.
    const today = [...block.matchAll(/\b(open|closed)\s+today\b/gi)];
    if (today.length === 1) {
      const named = new Set([...block.matchAll(DAY_WORD)].map((w) => DAY_INDEX(w[0])));
      if (named.size === 6) {
        const missing = [0, 1, 2, 3, 4, 5, 6].find((d) => !named.has(d))!;
        block = block.replace(/\b(open|closed)\s+today\b/i, (_x, w: string) => `${['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][missing]}${/^c/i.test(w) ? ': closed' : ''}`);
      }
    }
    const per: (string | 'closed' | null)[] = Array(7).fill(null);
    let bad = false, any = false, end = 0, from = 0, conflict = false;
    for (const m of block.matchAll(ENTRY)) {
      if (m.index! < end) continue; // inside a split shift already read
      // a time between entries that no entry owns ("Open Today 7am-10am Thursday ...") cannot be placed on a day
      if (ANY_TIME.test(block.slice(from, m.index!))) { bad = true; break; }
      const days = daysOf(m[1]);
      if (!days) { bad = true; break; }
      let val = m[2] ? 'closed' : range(m[3], m[4]);
      if (!val) { bad = true; break; }
      let stop = m.index! + m[0].length;
      // a split shift: more ranges straight after ("7:00 AM-10:00 AM 4:00 PM-10:00 PM")
      while (val !== 'closed') {
        const more = CONTINUE.exec(block.slice(stop));
        if (!more) break;
        const r2 = range(more[1], more[2]);
        if (!r2) { bad = true; break; }
        val += ',' + r2; stop += more[0].length;
      }
      if (bad) break;
      for (const d of days) { if (per[d] && per[d] !== val) { bad = true; conflict = true; } per[d] = val; }
      any = true; end = stop; from = stop;
    }
    // The same day given two different times in one block: this page lists more than one set of hours (one per location). Never
    // fall through to the next "Hours" heading, which would be another location's ("Hours Mon-Sun 9-7" under Yuma, AZ).
    if (conflict) return null;
    if (bad || !any) continue;
    // a day named inside the block that no entry understood ("Saturday 1pm* - 2am") makes the whole block unsafe
    if ([...block.slice(0, end).matchAll(DAY_WORD)].some((w) => per[DAY_INDEX(w[0])] == null)) continue;
    const open = per.filter((x) => x && x !== 'closed').length, closed = per.filter((x) => x === 'closed').length;
    const enough = strict7 ? open + closed === 7 && open >= 1 : inline ? open + closed === 7 && open >= 1 : open >= 5 || (open >= 3 && open + closed === 7);
    if (!enough) continue;
    const parts: string[] = [];
    for (let d = 0; d < 7; d++) if (per[d] && per[d] !== 'closed') parts.push(`${DAYS[d]} ${per[d]}`);
    return parts.join('; ');
  }
  // No "Hours" heading ("SUN - THURS 5 PM TO 12 AM • FRI & SAT 5 PM TO 2 AM" in a footer): accepted only when all seven days are
  // written with clear times, and no happy-hour / kitchen / delivery word sits right before it.
  // A page with several street addresses is a multi-location site: without a heading we cannot tell whose hours they are.
  const addresses = new Set([...flat.matchAll(/\b\d{2,5}\s+(?:[NSEW]\.?\s+)?[A-Z0-9][A-Za-z0-9]+(?:\s+[A-Z][a-z]+)?\s+(?:St|Street|Ave|Avenue|Blvd|Boulevard|Rd|Road|Dr|Drive|Way|Ln|Lane|Hwy|Pkwy)\b/g)].map((m) => m[0].toLowerCase()));
  if (!strict7 && addresses.size < 3) {
    let tries = 0, last = -1000;
    for (const m of flat.matchAll(ENTRY)) {
      if (m.index! < last + 400 || tries++ >= 25) continue;
      // A happy-hour / kitchen / delivery word within 90 characters before this entry makes it that kind of hours ("Happy Hour! $1 off
      // EVERYDAY 4 PM-7 PM" is not the bar's opening hours), unless a time range sits between the word and the entry: that range was
      // the happy hour's own, and what follows is a new block ("HAPPY HOUR TUESDAY - FRIDAY 3PM - 5PM  MONDAY: CLOSED  TUESDAY-...").
      const back = flat.slice(Math.max(0, m.index! - 90), m.index!);
      const lastOther = [...back.matchAll(new RegExp(OTHER.source, 'gi'))].pop();
      if (lastOther && !ANY_TIME.test(back.slice(lastOther.index! + lastOther[0].length))) continue;
      last = m.index!;
      const r = extractTextHours('Hours ' + flat.slice(m.index!, m.index! + 420), true);
      if (r) return r;
    }
    return columnHours(flat); // day names in one row, the times in the next
  }
  return null;
}

const STREET_SUFFIX = String.raw`(?:St|Street|Ave|Avenue|Blvd|Boulevard|Rd|Road|Dr|Drive|Way|Wy|Ln|Lane|Hwy|Highway|Pkwy|Parkway|Pl|Place|Ct|Court|Cir|Circle|Ter|Terrace|Trl|Trail)`;
// "1239 Adams Ave", "380 E 16th St", "615 West El Norte Parkway": number, up to four name words, a street suffix.
const STREET_ADDRESS = new RegExp(String.raw`\b(\d{2,6})\s+((?!(?:am|pm|a\.m|p\.m)\b)(?:\d+(?:st|nd|rd|th)|[A-Za-z][A-Za-z0-9.'’]*)(?:\s+[A-Za-z0-9][A-Za-z0-9.'’]*){0,3}?)\s+${STREET_SUFFIX}\b`, 'gi');
const DIRECTION = new Set(['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw', 'north', 'south', 'east', 'west', 'northeast', 'northwest', 'southeast', 'southwest']);
const SUFFIX_WORD = new RegExp(String.raw`^${STREET_SUFFIX}$`, 'i');
const ORDINAL: Record<string, string> = { first: '1st', second: '2nd', third: '3rd', fourth: '4th', fifth: '5th', sixth: '6th', seventh: '7th', eighth: '8th', ninth: '9th', tenth: '10th' };
/** The street's own name words ("1108 Northwest 52nd Street" and "1108 NW 52nd St" -> 52nd; "Third" = "3rd"), without directions and suffixes. */
const streetWords = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map((w) => ORDINAL[w] ?? w).filter((w) => !DIRECTION.has(w) && !SUFFIX_WORD.test(w));

/**
 * True when this page's hours cannot be this place's: the page prints street addresses and none of them is the place's own
 * (a chain's site showing El Centro and Yuma for the Escondido store; a shop's footer naming another branch). A place with no street
 * number can't be matched, so a page listing two or more different addresses is ambiguous for it. A page that prints no address at all
 * is not judged. Wrong hours replace the map's hours (applySiteHours), so this is checked for every source of hours.
 */
export function addressConflict(text: string, address?: string): boolean {
  const flat = text.replace(/\s+/g, ' ');
  const found = [...flat.matchAll(STREET_ADDRESS)];
  if (!found.length) return false;
  const mine = address && /^\s*(\d{1,6})\s+(.+)/.exec(address);
  const word = mine ? streetWords(mine[2]).find((w) => w.length >= 3) : undefined;
  // (the same address spelled twice, "30th St" and "30th Street", is one address)
  if (!mine || !word) return new Set(found.map((m) => `${m[1]} ${streetWords(m[2]).join(' ')}`)).size >= 2;
  // The place's street has to be on the page. The house number may differ when the page names that street only once (a stored
  // "12 RH Dana Pl" for a page saying "1277 R.H. Dana Place"); a page with several addresses on that street must have ours.
  const onStreet = found.filter((m) => streetWords(m[2]).includes(word));
  if (!onStreet.length) return true;
  return !(onStreet.some((m) => m[1] === mine[1]) || new Set(onStreet.map((m) => m[1])).size === 1);
}

/**
 * Hours that can be real. A site's hours replace the map's, so values a template or a typo could have made are refused:
 *  - a day open 22 hours or more ("00:00-23:59" every day is the placeholder some site builders print), or an overnight day that
 *    closes between 5 and 11 AM ("Fr 13:00-08:00" is a typo). A bar that opens at 6 AM and closes at 2 AM is real (Silver Fox).
 *  - fewer than 4 days written (the other days would show as closed: "Mo-We 11:00-23:00" for a place open all week).
 * Found in the first published San Diego refresh (Keg N Bottle, Yard House, Fathom Bistro).
 */
export function plausibleHours(hours: string): boolean {
  if (new Set(hours.match(/\b(?:Mo|Tu|We|Th|Fr|Sa|Su)\b/g) ?? []).size < 4) return false;
  for (const m of hours.matchAll(/(\d\d):(\d\d)-(\d\d):(\d\d)/g)) {
    const from = +m[1] * 60 + +m[2];
    let to = +m[3] * 60 + +m[4];
    const overnight = to <= from;
    if (overnight) to += 1440;
    if (to - from >= 22 * 60) return false;
    if (overnight && to - 1440 >= 5 * 60 && to - 1440 <= 11 * 60) return false;
    // closing at "12:00" after a morning start: sites write 12 for 12 AM, so it may be midnight (Tradewinds "Fr 08:00-12:00")
    if (m[3] === '12' && m[4] === '00' && from < 12 * 60) return false;
  }
  return true;
}

/** An address reduced to house number + street name words, so "4112 Napier St" and "4112 Napier Street", "University Wy NE" and "University Way" are one. */
export function addressKey(address?: string): string {
  const street = (address ?? '').split(',')[0]; // "4112 Napier Street, San Diego" -> the street part only
  const m = /^\s*(\d{1,6})\s+(.+)/.exec(street);
  return m ? `${m[1]} ${streetWords(m[2]).join(' ')}` : street.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Positive evidence the page is about this place: it prints the place's own street number and street name. Used for sites that
 * serve several of our places (Duck Foot, North Park Beer Co), where one hours block on a page with no address cannot be told apart
 * from a sister location's.
 */
export function addressOnPage(text: string, address?: string): boolean {
  const mine = address && /^\s*(\d{1,6})\s+(.+)/.exec(address);
  const word = mine ? streetWords(mine[2]).find((w) => w.length >= 3) : undefined;
  if (!mine || !word) return false;
  return [...text.replace(/\s+/g, ' ').matchAll(STREET_ADDRESS)].some((m) => m[1] === mine[1] && streetWords(m[2]).includes(word));
}

/** The hours a page publishes: structured markup first, then a clearly written hours block. Nothing when the page is about another address. */
export function pageHours(html: string, venue?: { address?: string }): string | null {
  const text = htmlToText(html);
  const got = extractSiteHours(html) ?? extractTextHours(text) ?? (venue?.address ? hoursNextToAddress(text, venue.address) : null);
  if (got && !plausibleHours(got)) return null;
  if (got && venue && addressConflict(text, venue.address)) return null;
  return got;
}

/**
 * A site with several locations ("Interbay ... 1421 Elliott Ave W ... Monday 2pm-9pm ...  Phinney ... 7011 Greenwood Ave N ... Monday 4pm-9pm ...")
 * is ambiguous on its own, but the block right after this place's own street address is its hours. Needs all seven days (strict) and
 * stops at the next street address.
 */
export function hoursNextToAddress(text: string, address: string): string | null {
  const a = /^\s*(\d{1,6})\s+(?:[NSEW]\.?\s+)?([A-Za-z0-9']{3,})/.exec(address);
  if (!a) return null;
  const flat = text.replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  const hit = new RegExp(String.raw`\b${a[1]}\s+(?:[NSEW]\.?\s+)?${a[2]}`, 'i').exec(flat);
  if (!hit) return null;
  let rest = flat.slice(hit.index + hit[0].length, hit.index + hit[0].length + 700);
  const next = /\b\d{2,5}\s+(?:[NSEW]\.?\s+)?[A-Z0-9][A-Za-z0-9]+\s+(?:St|Street|Ave|Avenue|Blvd|Boulevard|Rd|Road|Way|Dr|Drive|Pl|Place|Ln|Lane|Hwy)\b/.exec(rest);
  if (next) rest = rest.slice(0, next.index);
  return extractTextHours(`Hours ${rest}`, true);
}

/** The distinct street addresses (number + street words) a page prints. */
export function pageAddressKeys(text: string): Set<string> {
  return new Set([...text.replace(/\s+/g, ' ').matchAll(STREET_ADDRESS)].map((m) => `${m[1]} ${streetWords(m[2]).join(' ')}`));
}

/**
 * The published list's own check, run at export so it covers every stored copy, not only the places read in this crawl: places whose
 * hours came from a site (`hoursFrom: 'site'`), that share one page and the very same hours with another place at a different
 * address, keep those hours only when the crawl recorded page evidence (`hoursAddrOk`: the page prints their own address and no other).
 * The rest lose the hours (the map's own come back at the next map read). Returns the places to publish and how many lost hours.
 */
export function withoutUnprovenSharedHours<T extends { id: string; website?: string; address?: string; openingHours?: string; hoursFrom?: 'site'; hoursAddrOk?: boolean; mapHours?: string; source?: string }>(venues: T[]): { venues: T[]; dropped: number } {
  // By host, not page: Duck Foot's two locations list their own page (/leucadia) and the home page, and every page prints both addresses.
  // A location page that prints only its own address carries proof (hoursAddrOk) and stays.
  const page = (u?: string) => { try { return u ? new URL(u).hostname.replace(/^www\./, '') : ''; } catch { return ''; } };
  const groups = new Map<string, T[]>();
  for (const v of venues) {
    // (an Overture-only place's hours can only be the site's: Overture supplies none)
    if ((v.hoursFrom !== 'site' && v.source !== 'overture') || !v.openingHours || !page(v.website)) continue;
    const k = `${page(v.website)}|${v.openingHours}`;
    groups.set(k, [...(groups.get(k) ?? []), v]);
  }
  const drop = new Set<string>();
  for (const g of groups.values()) {
    if (new Set(g.filter((v) => v.address).map((v) => addressKey(v.address))).size < 2) continue;
    for (const v of g) if (!v.hoursAddrOk) drop.add(v.id);
  }
  return { venues: venues.map((v) => { if (!drop.has(v.id)) return v; const { openingHours: _h, hoursFrom: _f, hoursAddrOk: _a, mapHours, ...rest } = v; return (mapHours ? { ...rest, openingHours: mapHours } : rest) as T; }), dropped: drop.size };
}

/**
 * Structured data proof: the page's JSON-LD names a street address that is this place's own, in the same record as its opening hours
 * (Applebee's location pages: their text also lists nearby restaurants, but the markup says whose hours these are).
 */
export function structuredAddressProves(html: string, address?: string): boolean {
  if (!address) return false;
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data: unknown;
    try { data = JSON.parse(m[1]); } catch { continue; }
    const stack: unknown[] = [data];
    while (stack.length) {
      const o = stack.pop();
      if (Array.isArray(o)) { stack.push(...o); continue; }
      if (!o || typeof o !== 'object') continue;
      const r = o as Record<string, unknown>;
      const street = (r.address as { streetAddress?: unknown } | undefined)?.streetAddress;
      if (typeof street === 'string' && (r.openingHours || r.openingHoursSpecification) && addressOnPage(street, address)) return true;
      stack.push(...Object.values(r));
    }
  }
  return false;
}
