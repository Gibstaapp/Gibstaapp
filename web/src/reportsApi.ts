import type { BeerPrice, HoursReport, WeekHours } from '@gib/shared';
import { isCurrency } from '../../shared/beer.ts';

/**
 * Shared price reports for the website (the Cloudflare Worker in /worker). Everything here is switched on by the
 * VITE_REPORTS_URL the site is built with. Unset (the default) = nothing in this file does anything, and reports
 * stay on the phone exactly as before.
 *
 * Nothing here can break the app: a slow or broken service just means "no shared reports right now".
 */
const BASE = ((import.meta.env.VITE_REPORTS_URL as string | undefined) ?? '').trim().replace(/\/+$/, '');
export const reportsEnabled = BASE !== '';
/** The service's address, for the other files that talk to it (check-ins). */
export const reportsBase = BASE;

/**
 * Every currency the app offers is shared: the deployed Worker (Dec 3 2026) validates against the same list and keeps
 * the currency with the report. (An older Worker saved any other one as dollars; it is gone.)
 */
export const canShare = (currency: string | undefined) => !currency || isCurrency(currency);

/** Reports made on this phone (same key staticApi has always used). */
export const LOCAL_REPORTS_KEY = 'gib.beerReports';
const DEVICE_KEY = 'gib.deviceId';
const TOKENS_KEY = 'gib.reportTokens';   // report id -> the key that lets this phone remove it from the shared list
const PENDING_KEY = 'gib.reportsPending'; // reports the service didn't take yet (offline, busy): tried again on a later visit

const read = <T>(key: string, fallback: T): T => { try { const v = localStorage.getItem(key); return v ? JSON.parse(v) as T : fallback; } catch { return fallback; } };
const write = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage full or blocked: carry on */ } };

/** Random, made once per phone: lets the service limit one phone without knowing who it is. */
export function deviceId(): string {
  const have = read<string>(DEVICE_KEY, '');
  if (/^[A-Za-z0-9-]{16,64}$/.test(have)) return have;
  const id = crypto.randomUUID();
  write(DEVICE_KEY, id);
  return id;
}

/** fetch with a time limit (older phones have no AbortSignal.timeout). */
export async function timedFetch(url: string, init: RequestInit = {}, ms = 8000): Promise<Response> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...init, signal: ctl.signal }); } finally { clearTimeout(timer); }
}

/** Is this report from this phone (so it may show a "remove" button)? */
export function isMyReport(id: string): boolean {
  return read<BeerPrice[]>(LOCAL_REPORTS_KEY, []).some((p) => p.id === id) || id in read<Record<string, string>>(TOKENS_KEY, {});
}

interface Body { id: string; venueId: string; lat: number; lng: number; item: string; price: number; currency?: string; size?: string; kind: string; days?: number[]; start?: string; end?: string; category?: string; note?: string }
const bodyOf = (p: BeerPrice, lat: number, lng: number): Body => ({
  id: p.id, venueId: p.venueId, lat, lng, item: p.item, price: p.price, currency: p.currency, size: p.size, kind: p.kind, days: p.days, start: p.start, end: p.end, note: p.snippet,
  ...(p.category === 'cocktail' || p.category === 'wine' ? { category: p.category } : {}),
});

export type ShareResult = { status: 'sent' } | { status: 'rejected'; message: string } | { status: 'later' };

/** Send one report. 'rejected' = the service said no for good (say why); 'later' = try again on a later visit. */
async function send(b: Body): Promise<ShareResult> {
  try {
    const res = await timedFetch(`${BASE}/reports`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Device-Id': deviceId() }, body: JSON.stringify(b) });
    if (res.ok) {
      const out = await res.json().catch(() => ({})) as { token?: string };
      if (out.token) write(TOKENS_KEY, { ...read<Record<string, string>>(TOKENS_KEY, {}), [b.id]: out.token });
      return { status: 'sent' };
    }
    // Busy, or the service is having a bad moment: keep the report and try later. Anything else is a firm no.
    if (res.status === 429 || res.status >= 500) return { status: 'later' };
    const out = await res.json().catch(() => ({})) as { error?: string };
    return { status: 'rejected', message: out.error || 'That report was not accepted.' };
  } catch {
    return { status: 'later' };
  }
}

const MAX_PENDING = 20;

/** Share a report made on this phone. On 'later' it is remembered and sent on a later visit (the id makes a resend harmless). */
export async function shareReport(p: BeerPrice, lat: number, lng: number): Promise<ShareResult> {
  const r = await send(bodyOf(p, lat, lng));
  if (r.status === 'later') write(PENDING_KEY, [...read<Body[]>(PENDING_KEY, []).filter((b) => b.id !== p.id), bodyOf(p, lat, lng)].slice(-MAX_PENDING));
  return r;
}

let flushed = false;
/** Once per page load: send reports that didn't go through earlier. */
async function flushPending(): Promise<void> {
  if (flushed) return;
  flushed = true;
  const pending = read<Body[]>(PENDING_KEY, []);
  if (!pending.length) return;
  const keep: Body[] = [];
  for (const b of pending) if ((await send(b)).status === 'later') keep.push(b);
  write(PENDING_KEY, keep);
}

// ---- reading what others reported ----
const FRESH_MS = 60_000;
const seen = new Map<string, { at: number; reports: BeerPrice[] }>();
const loading = new Map<string, Promise<void>>();

function load(key: string, tiles: string[]): Promise<void> {
  if (!loading.has(key)) {
    loading.set(key, (async () => {
      try {
        const res = await timedFetch(`${BASE}/reports?tiles=${tiles.map(encodeURIComponent).join(',')}`);
        if (!res.ok) return;
        const out = await res.json() as { reports?: BeerPrice[] };
        if (Array.isArray(out.reports)) seen.set(key, { at: Date.now(), reports: out.reports.filter((p) => p && p.source === 'user' && typeof p.id === 'string') });
      } catch { /* no shared reports right now */ }
    })().finally(() => loading.delete(key)));
  }
  return loading.get(key)!;
}

/**
 * Reports from other people in these map squares (at most 25, as sent by the service). Kept for a minute; if the service is slow
 * the search is not held up: whatever was seen last is used, and the answer lands in time for the next search.
 */
export async function fetchNearbyReports(tiles: string[], maxWaitMs = 3000): Promise<BeerPrice[]> {
  if (!reportsEnabled || !tiles.length) return [];
  void flushPending();
  const list = [...new Set(tiles)].sort().slice(0, 25);
  const key = list.join(',');
  const have = seen.get(key);
  if (!have || Date.now() - have.at > FRESH_MS) {
    const job = load(key, list);
    // Nothing seen yet: wait a little. Something old: show it now, refresh behind it.
    if (!have) await Promise.race([job, new Promise((r) => setTimeout(r, maxWaitMs))]);
  }
  return seen.get(key)?.reports ?? [];
}

/** Take this phone's report off the shared list (it is also removed from the phone by the caller). Never throws. */
export async function removeSharedReport(id: string): Promise<void> {
  if (!reportsEnabled) return;
  // Right away (before any network): it must not reappear in the very next search.
  for (const [k, v] of seen) seen.set(k, { at: 0, reports: v.reports.filter((p) => p.id !== id) });
  write(PENDING_KEY, read<Body[]>(PENDING_KEY, []).filter((b) => b.id !== id));
  const tokens = read<Record<string, string>>(TOKENS_KEY, {});
  const token = tokens[id];
  if (!token) return;
  try {
    const res = await timedFetch(`${BASE}/reports/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
    if (res.ok || res.status === 404) { delete tokens[id]; write(TOKENS_KEY, tokens); }
  } catch { /* offline: the token stays, so removing it again later still works */ }
}

// ---- opening-hours reports (the same service, /hours-reports; shared/hours-report.ts builds the hours) ----
// Only the weekly form travels: the service builds the text itself. A report that cannot be sent is kept and resent on a later visit.
export const LOCAL_HOURS_KEY = 'gib.hoursReports';                // reports made on this phone (HoursReport[])
const HOURS_TOKENS_KEY = 'gib.hoursTokens';                        // report id -> delete key
const HOURS_PENDING_KEY = 'gib.hoursPending';                      // bodies the service didn't take yet
export interface HoursBody { id: string; venueId: string; lat: number; lng: number; week: WeekHours }

export const isMyHoursReport = (id: string): boolean => read<HoursReport[]>(LOCAL_HOURS_KEY, []).some((r) => r.id === id);

async function sendHours(b: HoursBody): Promise<ShareResult> {
  try {
    const res = await timedFetch(`${BASE}/hours-reports`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Device-Id': deviceId() }, body: JSON.stringify(b) });
    if (res.ok) {
      const out = await res.json().catch(() => ({})) as { token?: string };
      if (out.token) write(HOURS_TOKENS_KEY, { ...read<Record<string, string>>(HOURS_TOKENS_KEY, {}), [b.id]: out.token });
      return { status: 'sent' };
    }
    if (res.status === 429 || res.status >= 500) return { status: 'later' };
    const out = await res.json().catch(() => ({})) as { error?: string };
    return { status: 'rejected', message: out.error || 'That report was not accepted.' };
  } catch {
    return { status: 'later' };
  }
}

/** Share an hours report made on this phone; on 'later' it is remembered and sent on a later visit (the id makes a resend harmless). */
export async function shareHoursReport(b: HoursBody): Promise<ShareResult> {
  const r = await sendHours(b);
  if (r.status === 'later') write(HOURS_PENDING_KEY, [...read<HoursBody[]>(HOURS_PENDING_KEY, []).filter((x) => x.id !== b.id), b].slice(-MAX_PENDING));
  return r;
}

let hoursFlushed = false;
async function flushPendingHours(): Promise<void> {
  if (hoursFlushed) return;
  hoursFlushed = true;
  const pending = read<HoursBody[]>(HOURS_PENDING_KEY, []);
  if (!pending.length) return;
  const keep: HoursBody[] = [];
  for (const b of pending) {
    const r = await sendHours(b);
    if (r.status === 'later') keep.push(b);
    // a firm "no" on a resend means it can never be taken: drop it from this phone too, so it is not shown as if shared
    else if (r.status === 'rejected') write(LOCAL_HOURS_KEY, read<HoursReport[]>(LOCAL_HOURS_KEY, []).filter((x) => x.id !== b.id));
  }
  write(HOURS_PENDING_KEY, keep);
}

const seenHours = new Map<string, { at: number; reports: HoursReport[] }>();
const loadingHours = new Map<string, Promise<void>>();

/** Hours reported by other people in these map squares (newest first, as the service sends them). Same waiting rules as fetchNearbyReports. */
export async function fetchNearbyHoursReports(tiles: string[], maxWaitMs = 3000): Promise<HoursReport[]> {
  if (!reportsEnabled || !tiles.length) return [];
  void flushPendingHours();
  const list = [...new Set(tiles)].sort().slice(0, 25);
  const key = list.join(',');
  const have = seenHours.get(key);
  if (!have || Date.now() - have.at > FRESH_MS) {
    if (!loadingHours.has(key)) {
      loadingHours.set(key, (async () => {
        try {
          const res = await timedFetch(`${BASE}/hours-reports?tiles=${list.map(encodeURIComponent).join(',')}`);
          if (!res.ok) return;
          const out = await res.json() as { reports?: HoursReport[] };
          if (Array.isArray(out.reports)) seenHours.set(key, { at: Date.now(), reports: out.reports.filter((r) => r && typeof r.id === 'string' && typeof r.venueId === 'string' && typeof r.hours === 'string') });
        } catch { /* no shared hours right now */ }
      })().finally(() => loadingHours.delete(key)));
    }
    if (!have) await Promise.race([loadingHours.get(key), new Promise((r) => setTimeout(r, maxWaitMs))]);
  }
  return seenHours.get(key)?.reports ?? [];
}

/** Take this phone's hours report off the shared list. Never throws. */
export async function removeSharedHoursReport(id: string): Promise<void> {
  if (!reportsEnabled) return;
  for (const [k, v] of seenHours) seenHours.set(k, { at: 0, reports: v.reports.filter((r) => r.id !== id) });
  write(HOURS_PENDING_KEY, read<HoursBody[]>(HOURS_PENDING_KEY, []).filter((b) => b.id !== id));
  const tokens = read<Record<string, string>>(HOURS_TOKENS_KEY, {});
  const token = tokens[id];
  if (!token) return;
  try {
    const res = await timedFetch(`${BASE}/hours-reports/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
    if (res.ok || res.status === 404) { delete tokens[id]; write(HOURS_TOKENS_KEY, tokens); }
  } catch { /* offline: the token stays */ }
}
