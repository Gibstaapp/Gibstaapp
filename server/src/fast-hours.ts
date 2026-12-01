/**
 * A fast reader for the plain opening hours most places have ("Mo-Fr 11:00-23:00; Sa,Su 10:00-02:00"), so the big
 * `opening_hours` library (about 1.2 MB, 1-2 ms to read each distinct string) is only used for the unusual ones.
 *
 * It understands ONLY: day lists and ranges (Mo, Mo-Fr, Fr-Mo, Sa,Su), one or more HH:MM-HH:MM spans (an end before the start
 * runs past midnight, 24:00 is allowed), "off", and rules separated by ";". Anything else (holidays, months, weeks, sunrise,
 * "+", quotes, "||", rules separated by commas, odd spellings) returns null and goes to the library.
 *
 * How rules combine (the way the library reads them): a later rule replaces what an earlier one said about the days it names.
 * A span that runs past midnight is two pieces: the part inside its own day, replaced when a later rule names that day, and the
 * part inside the next day, replaced only when a later rule names THAT day.
 *
 * Every answer is checked against the library by server/test/fast-hours.test.ts (real strings from the live data and edge cases).
 * Browser-safe: no imports.
 */
const DAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const DAY_RE = '(?:Mo|Tu|We|Th|Fr|Sa|Su)';
const TIME_RE = '(?:[01]\\d|2[0-3]|24):[0-5]\\d';
const SPAN_RE = `${TIME_RE}-${TIME_RE}`;
const RULE = new RegExp(`^(?:(${DAY_RE}(?:-${DAY_RE})?(?:,${DAY_RE}(?:-${DAY_RE})?)*)\\s+)?(${SPAN_RE}(?:,${SPAN_RE})*|off|closed)$`);

export interface Week {
  /** Per weekday (0 = Sunday): [start, end) minutes after midnight, inside that day only (end up to 1440). */
  own: [number, number][][];
  /** Per weekday: pieces of last night's spans that run into it: [minutes after midnight when it ends, number of the rule that made it]. */
  spill: [number, number][][];
  /** Per weekday: the last rule that names it. A spill into a day that a LATER rule names is dropped. */
  last: number[];
}

const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

function daysOf(list: string | undefined): number[] | null {
  if (!list) return [0, 1, 2, 3, 4, 5, 6];
  const out = new Set<number>();
  for (const part of list.split(',')) {
    const [a, b] = part.split('-');
    const from = DAYS.indexOf(a), to = b ? DAYS.indexOf(b) : from;
    if (from < 0 || to < 0) return null;
    for (let d = from; ; d = (d + 1) % 7) { out.add(d); if (d === to) break; }
  }
  return [...out];
}

/**
 * False when the clock changes (daylight saving) within a day before to nine days after `now`. Around a change the library counts the
 * short or long day its own way (an hour off for spans ending at midnight), so those few days it answers, not this reader.
 */
export function steadyClock(now: Date): boolean {
  return new Date(now.getTime() - 864e5).getTimezoneOffset() === new Date(now.getTime() + 9 * 864e5).getTimezoneOffset();
}

const cache = new Map<string, Week | null>();

/** The week a plain string describes, or null when the string is not a plain one (use the library). */
export function parseWeek(value: string): Week | null {
  if (cache.has(value)) return cache.get(value)!;
  const week = build(value);
  if (cache.size > 20_000) cache.clear();
  cache.set(value, week);
  return week;
}

function build(value: string): Week | null {
  const text = value.trim();
  if (!text || text === '24/7') return null;
  const own: [number, number][][] = [[], [], [], [], [], [], []];
  const spill: [number, number][][] = [[], [], [], [], [], [], []];
  const last = [-1, -1, -1, -1, -1, -1, -1];
  let n = 0;
  for (const raw of text.split(';')) {
    const rule = raw.trim();
    if (!rule) continue;
    const m = RULE.exec(rule);
    if (!m) return null;
    if (!m[1] && (m[2] === 'off' || m[2] === 'closed')) return null; // a bare "closed": the library decides
    const which = daysOf(m[1]);
    if (!which) return null;
    const spans: [number, number][] = [];
    if (m[2] !== 'off' && m[2] !== 'closed') {
      for (const s of m[2].split(',')) {
        const from = minutesOf(s.slice(0, 5)), to = minutesOf(s.slice(6));
        if (from === to) return null; // "12:00-12:00": the library decides what that means
        spans.push([from, to > from ? to : to + 1440]);
      }
    }
    for (const d of which) {
      own[d] = spans.map(([a, b]) => [a, Math.min(b, 1440)] as [number, number]); // replaces the earlier rules' hours for this day
      last[d] = n;
      for (const [, b] of spans) if (b > 1440) spill[(d + 1) % 7].push([b - 1440, n]); // the part that runs into tomorrow
    }
    n++;
  }
  return { own, spill, last };
}

/** Open at this weekday (0 = Sunday) and minute? */
export function isOpenAt(week: Week, dow: number, minute: number): boolean {
  for (const [a, b] of week.own[dow]) if (minute >= a && minute < b) return true;
  for (const [end, r] of week.spill[dow]) if (minute < end && week.last[dow] <= r) return true;
  return false;
}

/**
 * Open now, and when that next changes (null = it never changes in the next 8 days: always open or always closed).
 * `now` is read on its own local clock (the place's wall clock, see wallClockIn). Moments are built from calendar fields,
 * so a daylight-saving change in between is handled the way the clock on the wall handles it.
 */
export function stateAndNext(week: Week, now: Date): { isOpen: boolean; next: Date | null } {
  const isOpen = isOpenAt(week, now.getDay(), now.getHours() * 60 + now.getMinutes());
  // The only moments the answer can change are midnight and the start and end of a piece: look at each over the next 8 days, soonest first.
  const candidates: number[] = [];
  for (let i = 0; i <= 8; i++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    const dow = day.getDay();
    const at = (minutes: number) => candidates.push(new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutes).getTime());
    at(0);
    for (const [a, b] of week.own[dow]) { at(a); at(b); }
    for (const [end] of week.spill[dow]) at(end);
  }
  candidates.sort((x, y) => x - y);
  const end = now.getTime() + 8 * 24 * 3600_000;
  const t0 = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes()).getTime();
  for (const c of candidates) {
    if (c <= t0 || c > end) continue;
    const d = new Date(c);
    if (isOpenAt(week, d.getDay(), d.getHours() * 60 + d.getMinutes()) !== isOpen) return { isOpen, next: d };
  }
  return { isOpen, next: null };
}
