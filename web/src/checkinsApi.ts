import type { BeerVenueKind } from '@gib/shared';
import { deviceId, reportsBase, reportsEnabled, timedFetch } from './reportsApi.ts';
import { OFFENSIVE_NICK_MESSAGE, isOffensiveNick } from '../../shared/nickname.ts';

/**
 * Shared check-ins (the Cloudflare Worker's /people and /checkins): a nickname, "first person here", who goes most.
 * Beer places only; weed check-ins never leave the phone. Switched on by the same VITE_REPORTS_URL as shared reports.
 * Nothing here can break the app: a slow or broken service just means no community line.
 * A nickname and the places you check in at are public: the app says so when asking for the name.
 */
export const checkinsEnabled = reportsEnabled;
const NICK_KEY = 'gib.nick';
const DECLINED_KEY = 'gib.nickDeclined';
const FIRSTS_KEY = 'gib.firsts';
const CODE_KEY = 'gib.nickCode';

const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };

export const getNick = (): string => get(NICK_KEY) ?? '';
/** Said "keep it private" when asked: check-ins stay on this phone until a name is picked in Badges. */
export const nickDeclined = (): boolean => get(DECLINED_KEY) === '1';
export const declineNick = () => put(DECLINED_KEY, '1');
/** Shown on the Badges page: with the nickname it brings the name (and its history) back after this phone's data is cleared. */
export const getNickCode = (): string => get(CODE_KEY) ?? '';

/** Pick or change the nickname (with `code`: take back a name from before this phone was cleared). Returns the saved name, or why not. */
export async function claimNick(nick: string, code?: string): Promise<{ ok: true; nick: string } | { ok: false; message: string }> {
  if (!checkinsEnabled) return { ok: false, message: 'Sharing is not switched on here' };
  if (!code && isOffensiveNick(nick)) return { ok: false, message: OFFENSIVE_NICK_MESSAGE }; // the service checks again
  try {
    const res = await timedFetch(`${reportsBase}/people`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Device-Id': deviceId() }, body: JSON.stringify({ nick, ...(code ? { code } : {}) }) });
    const body = await res.json().catch(() => ({})) as { nick?: string; code?: string; error?: string };
    if (res.ok && body.nick) { put(NICK_KEY, body.nick); if (body.code) put(CODE_KEY, body.code); try { localStorage.removeItem(DECLINED_KEY); } catch { /* ignore */ } return { ok: true, nick: body.nick }; }
    return { ok: false, message: body.error ?? 'Could not save that name. Try again.' };
  } catch { return { ok: false, message: 'No connection right now. Try again.' }; }
}

export interface CheckinResult { added: boolean; first: boolean; visits: number; nick: string }
interface Pending { place: { id: string; name: string; kind: BeerVenueKind; lat: number; lng: number }; here: { lat: number; lng: number }; day: string }
const PENDING_KEY = 'gib.checkinsPending';
const loadPending = (): Pending[] => { try { return JSON.parse(get(PENDING_KEY) ?? '[]') as Pending[]; } catch { return []; } };
const savePending = (p: Pending[]) => put(PENDING_KEY, JSON.stringify(p.slice(-20)));

/** One try. 'later' = offline or the service is busy (kept and resent); 'no' = refused for good or nothing to send. */
async function sendOne(p: Pending): Promise<{ r: CheckinResult } | 'later' | 'no'> {
  try {
    const res = await timedFetch(`${reportsBase}/checkins`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Device-Id': deviceId() },
      body: JSON.stringify({ venueId: p.place.id, name: p.place.name, kind: p.place.kind, day: p.day, lat: p.here.lat, lng: p.here.lng, vlat: p.place.lat, vlng: p.place.lng }),
    });
    if (res.ok) return { r: await res.json() as CheckinResult };
    return res.status >= 500 || res.status === 429 ? 'later' : 'no';
  } catch { return 'later'; }
}

/** Tell everyone about this check-in. null = not shared right now (no name, offline, refused): the phone keeps the visit either way, and an offline one is resent on a later visit. */
export async function shareCheckIn(place: Pending['place'], here: Pending['here'], day: string): Promise<CheckinResult | null> {
  if (!checkinsEnabled || !getNick()) return null;
  const item: Pending = { place, here, day };
  const out = await sendOne(item);
  if (out === 'later') { savePending([...loadPending().filter((x) => !(x.place.id === place.id && x.day === day)), item]); return null; }
  return out === 'no' ? null : out.r;
}

/** Resend check-ins that could not be sent (a phone that was offline at the bar). Only ones from the last day or so: the service checks the day. */
let flushing = false;
export async function flushPendingCheckins(): Promise<void> {
  if (!checkinsEnabled || !getNick() || flushing) return;
  const all = loadPending();
  if (!all.length) return;
  flushing = true;
  try {
    const keep: Pending[] = [];
    for (const p of all) {
      const out = await sendOne(p);
      if (out === 'later') keep.push(p);
      else if (out !== 'no' && out.r.added && out.r.first) saveFirst({ id: p.place.id, name: p.place.name, day: p.day });
    }
    savePending(keep);
  } finally { flushing = false; }
}
if (typeof window !== 'undefined' && checkinsEnabled) {
  setTimeout(() => { void flushPendingCheckins(); }, 4000);
  window.addEventListener('online', () => { void flushPendingCheckins(); });
}

export interface PlaceCommunity { first: { nick: string; day: string } | null; top: { nick: string; visits: number }[]; total: number }
export async function fetchPlaceCommunity(venueId: string): Promise<PlaceCommunity | null> {
  if (!checkinsEnabled) return null;
  try {
    const res = await timedFetch(`${reportsBase}/checkins/place?venue=${encodeURIComponent(venueId)}`, {}, 6000);
    return res.ok ? await res.json() as PlaceCommunity : null;
  } catch { return null; }
}

export interface PersonSummary { nick: string; places: number; visits: number; since: string | null; top: { id: string; name: string; visits: number }[] }
export async function fetchPerson(nick: string): Promise<PersonSummary | null> {
  if (!checkinsEnabled) return null;
  try {
    const res = await timedFetch(`${reportsBase}/checkins/person?nick=${encodeURIComponent(nick)}`, {}, 6000);
    return res.ok ? await res.json() as PersonSummary : null;
  } catch { return null; }
}

/** Places where this phone's owner was the first person to check in (for the Badges page). */
export interface FirstHere { id: string; name: string; day: string }
export function loadFirsts(): FirstHere[] { try { return JSON.parse(get(FIRSTS_KEY) ?? '[]') as FirstHere[]; } catch { return []; } }
export function saveFirst(f: FirstHere): void {
  const all = loadFirsts();
  if (all.some((x) => x.id === f.id)) return;
  put(FIRSTS_KEY, JSON.stringify([...all, f]));
}
