/**
 * Opening hours a bar publishes about itself, as machine-readable markup (schema.org), turned into the
 * OpenStreetMap `opening_hours` text the app already understands. Browser-safe and Worker-safe (no node: imports).
 *
 * Only structured data is read: JSON-LD (`openingHoursSpecification`, `openingHours`) and `itemprop="openingHours"`.
 * Free text such as "Open daily 11-2" is not guessed at: no hours is better than wrong hours.
 */

const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const;
const DAY_WORDS: Record<string, number> = {
  mo: 0, mon: 0, monday: 0, tu: 1, tue: 1, tues: 1, tuesday: 1, we: 2, wed: 2, wednesday: 2,
  th: 3, thu: 3, thur: 3, thurs: 3, thursday: 3, fr: 4, fri: 4, friday: 4, sa: 5, sat: 5, saturday: 5, su: 6, sun: 6, sunday: 6,
};

/** "Monday", "https://schema.org/Monday", "Mo" -> 0..6 */
function dayIndex(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const w = raw.trim().replace(/^https?:\/\/schema\.org\//i, '').toLowerCase();
  return w in DAY_WORDS ? DAY_WORDS[w] : null;
}

/** "11:00", "11:00:00", "9:30", "24:00" -> "HH:MM" */
function clock(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(raw.trim());
  if (!m) return null;
  const h = +m[1], mi = +m[2];
  if (mi > 59 || h > 24 || (h === 24 && mi !== 0)) return null;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

type Spans = string[][]; // per day, "HH:MM-HH:MM" spans

function add(spans: Spans, day: number, open: string, close: string) {
  // "11:00-11:00" says nothing; "00:00-00:00" is how Squarespace and others print a CLOSED day (read as all day it made The Dandy
  // and 5 Star look open on their closed days). A place that is really open 24 hours writes 00:00-23:59 or 00:00-24:00.
  if (open === close) return;
  const span = `${open}-${close === '00:00' && open !== '00:00' ? '24:00' : close}`;
  if (!spans[day].includes(span)) spans[day].push(span);
}

/** schema.org `openingHours` text like "Mo-Fr 11:00-02:00" or "Sa,Su 10:00-24:00" */
function fromHoursText(spans: Spans, text: string): boolean {
  let any = false;
  // Entries are separated by ";" or "|", or by a comma right after a time ("Mo 17:00-00:00, Tu 17:00-00:00"); "Sa,Su 10:00-24:00" stays whole.
  for (const part of text.split(/[;|]|(?<=\d)\s*,\s*(?=[A-Za-z]{2,9}\b)/)) {
    const m = /^\s*([A-Za-z]{2,9}(?:\s*[-,]\s*[A-Za-z]{2,9})*)\s+(\d{1,2}:\d{2}(?::\d{2})?)\s*-\s*(\d{1,2}:\d{2}(?::\d{2})?)\s*$/.exec(part);
    if (!m) continue;
    const open = clock(m[2]), close = clock(m[3]);
    if (!open || !close) continue;
    for (const piece of m[1].split(',')) {
      const [a, b] = piece.split('-').map((x) => dayIndex(x));
      if (a == null) continue;
      const last = piece.includes('-') ? b : a;
      if (last == null) continue;
      for (let d = a; ; d = (d + 1) % 7) { add(spans, d, open, close); any = true; if (d === last) break; }
    }
  }
  return any;
}

function fromSpec(spans: Spans, spec: any): boolean {
  if (!spec || typeof spec !== 'object') return false;
  const open = clock(spec.opens), close = clock(spec.closes);
  if (!open || !close) return false;
  const raw: unknown[] = Array.isArray(spec.dayOfWeek) ? spec.dayOfWeek : [spec.dayOfWeek];
  const days = raw.map(dayIndex).filter((d): d is number => d != null);
  for (const d of days) add(spans, d, open, close);
  return days.length > 0;
}

/** Every object in a JSON-LD document (arrays and @graph included). */
function* walk(node: unknown, depth = 0): Generator<any> {
  if (depth > 6 || !node || typeof node !== 'object') return;
  if (Array.isArray(node)) { for (const n of node) yield* walk(n, depth + 1); return; }
  yield node;
  for (const v of Object.values(node)) if (v && typeof v === 'object') yield* walk(v, depth + 1);
}

const VENUE_TYPE = /(?:Restaurant|BarOrPub|Bar|Brewery|Winery|Distillery|NightClub|FoodEstablishment|LiquorStore|LocalBusiness|Store|CafeOrCoffeeShop)\b/i;

/** The hours the page's own markup gives, as opening_hours text ("Mo 11:00-02:00; Tu 11:00-02:00..."), or null. */
export function extractSiteHours(html: string): string | null {
  const spans: Spans = Array.from({ length: 7 }, () => []);
  let found = false;

  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let doc: unknown;
    try { doc = JSON.parse(m[1].trim()); } catch { continue; }
    for (const o of walk(doc)) {
      const types = [].concat(o['@type'] ?? []).join(' ');
      if (types && !VENUE_TYPE.test(types)) continue;
      if (o.openingHoursSpecification) {
        for (const s of [].concat(o.openingHoursSpecification)) if (fromSpec(spans, s)) found = true;
      }
      if (o.openingHours) {
        for (const t of [].concat(o.openingHours)) if (typeof t === 'string' && fromHoursText(spans, t)) found = true;
      }
    }
    if (found) break; // the first venue block that has hours is the place itself
  }

  if (!found) {
    for (const m of html.matchAll(/<[^>]+itemprop=["']openingHours["'][^>]*>/gi)) {
      const v = /(?:content|datetime)=["']([^"']+)["']/i.exec(m[0])?.[1];
      if (v && fromHoursText(spans, v)) found = true;
    }
  }
  if (!found) return null;
  const text = spans.map((s, d) => (s.length ? `${DAYS[d]} ${s.sort().join(',')}` : '')).filter(Boolean).join('; ');
  return text || null;
}
