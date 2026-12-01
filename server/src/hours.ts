import type OpeningHours from 'opening_hours';
import { parseWeek, stateAndNext, steadyClock } from './fast-hours.ts';
import type { OpenStatus } from '@gib/shared';

/**
 * Opening hours for weed stores and beer places, in OpenStreetMap opening_hours syntax
 * ("Mo-Fr 11:00-02:00; Sa,Su 10:00-02:00"). Browser-safe: the static website runs this on the phone.
 */
// opening_hours needs a location for "PH" (public holiday) rules: San Diego by default, Athens for places in Greece.
const NOMINATIM = { lat: 32.72, lon: -117.16, address: { country_code: 'us', state: 'California' } };
const NOMINATIM_GR = { lat: 37.98, lon: 23.73, address: { country_code: 'gr', state: 'Attica' } };
export const inGreece = (w?: { lat: number; lng: number }) => !!w && w.lat > 34.5 && w.lat < 42 && w.lng > 19 && w.lng < 30;
const cache = new Map<string, OpeningHours | null>();

// The opening_hours library is about 1.2 MB, so the website loads it as a separate file (see ensureHoursLibrary) and the
// small reader in fast-hours.ts answers plain hours without it. Until it has loaded, an unusual string is "unknown", never open or closed.
let OH: (new (value: string, nominatim: unknown) => OpeningHours) | null = null;
let loading: Promise<void> | null = null;
export function ensureHoursLibrary(): Promise<void> {
  return (loading ??= import('opening_hours').then((m) => { OH = ((m as { default?: unknown }).default ?? m) as typeof OH; }).catch((e) => { loading = null; throw e; }));
}
// On the server (scripts, tests) there is no page to keep light: load it before anything else runs.
if (typeof document === 'undefined') await ensureHoursLibrary();
let missed = false; // an answer was skipped because the library was not loaded yet: do not remember it

/** "Closing soon" = open, and closes within this many minutes. */
export const CLOSING_SOON_MINUTES = 60;

function parse(value: string, where?: { lat: number; lng: number }): OpeningHours | null {
  const gr = inGreece(where);
  const key = `${gr ? 'gr' : 'us'}|${value}`;
  if (cache.has(key)) return cache.get(key)!;
  if (!OH) { missed = true; return null; }
  let oh: OpeningHours | null = null;
  try { oh = new OH(value, (gr ? NOMINATIM_GR : NOMINATIM) as any); } catch { oh = null; }
  cache.set(key, oh);
  return oh;
}

// Times are read off `now`'s own clock, so callers pass a Date whose local time is the place's wall clock
// (see wallClockIn). That keeps "open?" and the label in the same time zone.
// One formatter reused for every place: building a new one per call (what toLocaleTimeString does) was most of the cost of ranking a big city.
const TIME_FMT = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });
const DAY_FMT = new Intl.DateTimeFormat('en-US', { weekday: 'short' });
const fmtTime = (d: Date) => TIME_FMT.format(d).replace(':00', '');

/** A Date whose local clock reads what the clock on the wall reads in `timeZone` right now. */
export function wallClockIn(timeZone: string, now = new Date()): Date {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(now);
    const v = (t: string) => Number(parts.find((x) => x.type === t)?.value);
    const d = new Date(v('year'), v('month') - 1, v('day'), v('hour'), v('minute'), v('second'));
    return Number.isNaN(d.getTime()) ? now : d;
  } catch {
    return now;
  }
}
/** Every weed store is in San Diego County. */
export const STORE_TIME_ZONE = 'America/Los_Angeles';

/** Open right now? Plus a short label: "Open until 10 PM", "Closes 9:55 PM" (closing soon), "Opens Sat 8 AM". */
export function openState(value: string | undefined, now = new Date(), where?: { lat: number; lng: number }): OpenStatus {
  const { minsLeft: _unused, ...status } = openStateDetail(value, now, where);
  return status;
}

/** openState plus how many minutes until the next change (null = no change in sight, e.g. 24/7). */
export function openStateDetail(value: string | undefined, now = new Date(), where?: { lat: number; lng: number }): OpenStatus & { minsLeft?: number | null } {
  if (!value) return { isOpen: null };
  // Flipping a filter or tab ranks the same places again within the same minute: the answer for (hours, time zone, minute) is kept.
  const minute = Math.floor(now.getTime() / 60_000);
  if (minute !== stateMinute) { stateCache.clear(); stateMinute = minute; }
  const key = `${inGreece(where) ? 'gr' : 'us'}|${value}`;
  const hit = stateCache.get(key);
  if (hit) return hit;
  missed = false;
  const fresh = computeOpenState(value, now, where);
  if (!missed) stateCache.set(key, fresh);
  return fresh;
}
let stateMinute = 0;
const stateCache = new Map<string, OpenStatus & { minsLeft?: number | null }>();

function computeOpenState(value: string, now: Date, where?: { lat: number; lng: number }): OpenStatus & { minsLeft?: number | null } {
  if (/^24\/7$/.test(value.trim())) return { isOpen: true, label: 'Open 24/7', minsLeft: null };
  try {
    let isOpen: boolean, next: Date | undefined;
    // Plain hours (most places) are read by the small fast reader; anything unusual by the library.
    const week = steadyClock(now) ? parseWeek(value) : null;
    if (week) {
      const r = stateAndNext(week, now);
      isOpen = r.isOpen; next = r.next ?? undefined;
    } else {
      const oh = parse(value, where);
      if (!oh) return { isOpen: null };
      isOpen = oh.getState(now);
      // Always give the search an end: without one, some hours (e.g. "Th-Fr 17:30+; Sa 17:00+ || \"by appointment\"")
      // make the library loop forever, which froze the whole beer page on phones.
      next = oh.getNextChange(now, new Date(now.getTime() + 8 * 24 * 3600_000)) as Date | undefined;
    }
    if (!next) return { isOpen, label: isOpen ? 'Open 24/7' : 'Closed', minsLeft: null };
    const minsLeft = (next.getTime() - now.getTime()) / 60_000;
    const sameDay = next.toDateString() === now.toDateString() || minsLeft < 12 * 60;
    const when = sameDay ? fmtTime(next) : `${DAY_FMT.format(next)} ${fmtTime(next)}`;
    if (!isOpen) return { isOpen, label: `Opens ${when}`, minsLeft };
    const closingSoon = minsLeft <= CLOSING_SOON_MINUTES;
    return { isOpen, label: closingSoon ? `Closes ${when}` : `Open until ${when}`, ...(closingSoon ? { closingSoon } : {}), minsLeft };
  } catch {
    return { isOpen: null };
  }
}

const OSM_DAYS: [string, string][] = [
  ['monday', 'Mo'], ['tuesday', 'Tu'], ['wednesday', 'We'], ['thursday', 'Th'], ['friday', 'Fr'], ['saturday', 'Sa'], ['sunday', 'Su'],
];

/** "6:00am" / "9:55 PM" / "12:00am" / "21:00" -> "06:00" / "21:55" / "00:00" / "21:00". */
export function to24h(t: string): string | null {
  const m = /^\s*(\d{1,2})(?::(\d{2}))?\s*(?:([ap])\.?m\.?)?\s*$/i.exec(t);
  if (!m || (!m[3] && m[2] == null)) return null; // a bare "9" could be anything
  const h = m[3] ? Number(m[1]) % 12 + (m[3].toLowerCase() === 'p' ? 12 : 0) : Number(m[1]);
  const min = Number(m[2] ?? 0);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/**
 * Weekly hours as listing sites give them ({ monday: { open: "8:00am", close: "10:00pm" }, ... })
 * -> opening_hours text. Closed or unlisted days are left out, which opening_hours reads as closed.
 * Returns undefined when nothing usable is there.
 */
export function weeklyHoursToOsm(week: Record<string, { open?: string | null; close?: string | null; is_closed?: boolean | null } | null | undefined> | null | undefined): string | undefined {
  if (!week || typeof week !== 'object') return undefined;
  const parts: string[] = [];
  let anyOpen = false;
  for (const [day, osm] of OSM_DAYS) {
    const d = week[day];
    if (!d) continue;
    // Closed days are simply left out (unlisted = closed). Writing "Su off" would also cancel
    // Saturday's hours that run past midnight into Sunday.
    if (d.is_closed) continue;
    const open = d.open ? to24h(d.open) : null, close = d.close ? to24h(d.close) : null;
    if (!open || !close) continue;
    anyOpen = true;
    // Same open and close time ("12:00am-12:00am") = open all day. Close before open = past midnight, which opening_hours handles.
    parts.push(`${osm} ${open === close ? '00:00-24:00' : `${open}-${close === '00:00' ? '24:00' : close}`}`);
  }
  if (!anyOpen) return undefined;
  const text = parts.join('; ');
  return parse(text) ? text : undefined;
}

type Week = NonNullable<Parameters<typeof weeklyHoursToOsm>[0]>;

/** Jane: [{ day: "monday", period: { from: "07:00", to: "21:00" } }, ...] */
export function janeHoursToOsm(list: unknown): string | undefined {
  if (!Array.isArray(list)) return undefined;
  const week: Week = {};
  for (const x of list) {
    const day = String(x?.day ?? '').toLowerCase();
    if (day && x?.period?.from && x?.period?.to) week[day] = { open: String(x.period.from), close: String(x.period.to) };
  }
  return weeklyHoursToOsm(week);
}

/** Dutchie: { Monday: { active: true, start: "6:00 AM", end: "9:45 PM" }, ... } */
export function dutchieHoursToOsm(byDay: unknown): string | undefined {
  if (!byDay || typeof byDay !== 'object') return undefined;
  const week: Week = {};
  for (const [day, v] of Object.entries(byDay as Record<string, { active?: boolean | null; start?: string | null; end?: string | null } | null>)) {
    if (v) week[day.toLowerCase()] = { open: v.start, close: v.end, is_closed: v.active === false };
  }
  return weeklyHoursToOsm(week);
}
