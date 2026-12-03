import type { BeerVenueKind } from '@gib/shared';
import { deviceId, reportsBase, reportsEnabled, timedFetch } from './reportsApi.ts';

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

const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };

export const getNick = (): string => get(NICK_KEY) ?? '';
/** Said "keep it private" when asked: check-ins stay on this phone until a name is picked in Badges. */
export const nickDeclined = (): boolean => get(DECLINED_KEY) === '1';
export const declineNick = () => put(DECLINED_KEY, '1');

/** Pick or change the nickname. Returns the saved name, or why not. */
export async function claimNick(nick: string): Promise<{ ok: true; nick: string } | { ok: false; message: string }> {
  if (!checkinsEnabled) return { ok: false, message: 'Sharing is not switched on here' };
  try {
    const res = await timedFetch(`${reportsBase}/people`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Device-Id': deviceId() }, body: JSON.stringify({ nick }) });
    const body = await res.json().catch(() => ({})) as { nick?: string; error?: string };
    if (res.ok && body.nick) { put(NICK_KEY, body.nick); try { localStorage.removeItem(DECLINED_KEY); } catch { /* ignore */ } return { ok: true, nick: body.nick }; }
    return { ok: false, message: body.error ?? 'Could not save that name. Try again.' };
  } catch { return { ok: false, message: 'No connection right now. Try again.' }; }
}

export interface CheckinResult { added: boolean; first: boolean; visits: number; nick: string }
/** Tell everyone about this check-in. null = not shared (no name, offline, refused): the phone keeps it either way. */
export async function shareCheckIn(place: { id: string; name: string; kind: BeerVenueKind; lat: number; lng: number }, here: { lat: number; lng: number }, day: string): Promise<CheckinResult | null> {
  if (!checkinsEnabled || !getNick()) return null;
  try {
    const res = await timedFetch(`${reportsBase}/checkins`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Device-Id': deviceId() },
      body: JSON.stringify({ venueId: place.id, name: place.name, kind: place.kind, day, lat: here.lat, lng: here.lng, vlat: place.lat, vlng: place.lng }),
    });
    if (!res.ok) return null;
    return await res.json() as CheckinResult;
  } catch { return null; }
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
