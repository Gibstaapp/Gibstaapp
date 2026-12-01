/// <reference types="vite/client" />
import type { BeerPrice, HappyHour } from '@gib/shared';
import { PLACES_MORE_EVENT } from './placesApi.ts';

/**
 * Prices for places nobody has read yet (any new city), read on demand by the Worker (worker/src/prices.ts, GET /prices):
 * the Worker opens each place's own website, finds the beer prices and happy hours, and keeps them for everybody. The
 * phone asks for the squares around you, nearest places first, and keeps asking while results trickle in, so prices
 * appear within seconds for the nearest places and fill in behind. Switched on by VITE_REPORTS_URL (the Worker's
 * address); unset = nothing here does anything.
 *
 * Nothing here can break the app: if the Worker is slow or down there are simply no extra prices, and the list shows
 * the places as before. A run only announces itself (PLACES_MORE_EVENT, which makes the Beer page search again) when
 * something genuinely new arrived or the run finished: announcing the same thing again would start another search that
 * asks again that announces again, forever.
 */
const BASE = ((import.meta.env.VITE_REPORTS_URL as string | undefined) ?? '').trim().replace(/\/+$/, '');
export const pricingEnabled = BASE !== '';

/** Squares per request (the Worker's limit): the ones nearest you. */
export const MAX_TILES = 12;
const REQUEST_MS = 40_000;
const MAX_ROUNDS = 40;
/** A run that brings nothing new this many times in a row stops (a stuck or slow Worker is not waited on forever). */
const MAX_IDLE_ROUNDS = 3;
/** Loops asking side by side. The Worker gives each one different places (a lease per place), so they add up: a city is priced
 * in a third of the time. Each loop starts a moment after the last, so the first requests are not three identical ones. */
export const PARALLEL = 5;
/** A finished run for the same squares is not repeated for this long. */
const RECENT_MS = 5 * 60_000;

export interface SiteResult { prices: BeerPrice[]; happyHours: HappyHour[]; status: string; needsBrowser?: boolean; fetchedAt: number; /** hours the place's own site publishes (opening_hours text) */ openingHours?: string }
export interface PricingState {
  /** Places with a website that are being priced. */
  total: number;
  /** Places with a result (priced or checked: a site with no prices counts as checked). */
  checked: number;
  /** Still asking the Worker. */
  running: boolean;
}

export interface PricesDeps {
  base: string;
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  sleep(ms: number): Promise<void>;
  now(): number;
  /** Tell the page something changed (it searches again). */
  emit(): void;
}

export function makePrices(deps: PricesDeps) {
  const results = new Map<string, SiteResult>();
  const running = new Map<string, Promise<void>>();
  const finished = new Map<string, number>();
  let state: PricingState = { total: 0, checked: 0, running: false };

  const valid = (r: unknown): r is SiteResult => !!r && typeof r === 'object' && Array.isArray((r as SiteResult).prices) && Array.isArray((r as SiteResult).happyHours);

  /** One request. null = the Worker did not answer properly. */
  async function ask(tiles: string[], near: { lat: number; lng: number }) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), REQUEST_MS);
    try {
      // no-store: the loops ask with the identical address, and the browser's own cache would queue identical requests one
      // behind another and answer the later ones with the first one's (stale) reply, so asking side by side would add nothing.
      const res = await deps.fetch(`${deps.base}/prices?tiles=${encodeURIComponent(tiles.join(','))}&near=${near.lat.toFixed(4)},${near.lng.toFixed(4)}`, { signal: ctl.signal, cache: 'no-store' });
      if (!res.ok) return null;
      const body = await res.json() as { venues?: Record<string, unknown>; pending?: unknown; total?: unknown; checked?: unknown };
      let added = 0;
      for (const [id, r] of Object.entries(body.venues ?? {})) {
        if (!valid(r) || results.has(id)) continue;
        results.set(id, { prices: r.prices, happyHours: r.happyHours, status: String(r.status ?? ''), needsBrowser: !!r.needsBrowser, fetchedAt: typeof r.fetchedAt === 'number' ? r.fetchedAt : deps.now(), openingHours: typeof r.openingHours === 'string' && r.openingHours.length < 600 ? r.openingHours : undefined });
        added++;
      }
      const pending = Array.isArray(body.pending) ? body.pending.length : 0;
      return { added, pending, total: Number(body.total) || 0, checked: Number(body.checked) || 0 };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** One loop: ask, keep what comes back, ask again while the Worker is still filling places and making progress. */
  async function loop(tiles: string[], near: { lat: number; lng: number }, stop: { done: boolean }) {
    let idle = 0;
    for (let round = 0; round < MAX_ROUNDS && !stop.done; round++) {
      const r = await ask(tiles, near);
      if (!r) { idle++; } else {
        state = { total: Math.max(r.total, results.size), checked: Math.max(r.checked, results.size), running: true };
        if (r.added) { idle = 0; deps.emit(); } else idle++;
        if (r.pending === 0) { stop.done = true; return; } // everything has a result: the other loops need not ask again
      }
      if (idle >= MAX_IDLE_ROUNDS) return;
      await deps.sleep(r?.added ? 400 : 3000);
    }
  }

  async function run(tiles: string[], near: { lat: number; lng: number }) {
    state = { ...state, running: true };
    const stop = { done: false };
    await Promise.all(Array.from({ length: PARALLEL }, (_, i) => deps.sleep(i * 300).then(() => loop(tiles, near, stop))));
    // Finished: the page needs one more look so a "looking up prices..." message can go away. (Safe: a finished run for the
    // same squares is not started again for a while, so this look cannot start another run.)
    state = { ...state, running: false };
    deps.emit();
  }

  /**
   * Start pricing the places in these squares (nearest `near` first). Does nothing when the same squares are being
   * priced right now or were priced a moment ago. Returns at once; results arrive through PLACES_MORE_EVENT.
   */
  function start(tileIds: string[], near: { lat: number; lng: number }): void {
    const tiles = [...new Set(tileIds)].slice(0, MAX_TILES);
    if (!tiles.length) return;
    const key = [...tiles].sort().join(',');
    if (running.has(key)) return;
    const done = finished.get(key);
    if (done !== undefined && deps.now() - done < RECENT_MS) return;
    const p = run(tiles, near).catch(() => { state = { ...state, running: false }; }).finally(() => { running.delete(key); finished.set(key, deps.now()); });
    running.set(key, p);
  }

  /** Everything read so far, as prices and happy hours to hand to the ranking. */
  function snapshot(): { prices: BeerPrice[]; happyHours: HappyHour[]; hours: Record<string, string>; state: PricingState } {
    const all = [...results.values()];
    const hours: Record<string, string> = {};
    for (const [id, r] of results) if (r.openingHours) hours[id] = r.openingHours;
    return { prices: all.flatMap((r) => r.prices), happyHours: all.flatMap((r) => r.happyHours), hours, state };
  }

  /** Resolves when nothing is running (tests and tools). */
  const idle = async () => { while (running.size) await Promise.all([...running.values()]); };

  return { start, snapshot, idle };
}

/**
 * Tell the page to search again, at most once per EMIT_EVERY_MS. Each search ranks every place and redraws the list, and
 * results arrive in bursts from several loops: searching after every one would keep the phone busy redrawing instead of
 * receiving the next results (measured: it made the whole lookup several times slower). The last announcement is never lost:
 * it is only delayed.
 */
export const EMIT_EVERY_MS = 1500;
let emitTimer: ReturnType<typeof setTimeout> | undefined;
function emitSoon() {
  if (typeof window === 'undefined' || emitTimer) return;
  emitTimer = setTimeout(() => { emitTimer = undefined; window.dispatchEvent(new Event(PLACES_MORE_EVENT)); }, EMIT_EVERY_MS);
}

const real = makePrices({
  base: BASE,
  fetch: (url, init) => fetch(url, init),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  now: () => Date.now(),
  emit: emitSoon,
});

/** Start pricing the places around `near` (see makePrices.start). */
export const startPricing = (tileIds: string[], near: { lat: number; lng: number }) => { if (pricingEnabled) real.start(tileIds, near); };
/** What has been read so far, and whether the lookup is still going. */
export const pricingSnapshot = real.snapshot;
