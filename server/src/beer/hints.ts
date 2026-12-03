import type { BeerVenue } from '@gib/shared';
import { haversineMiles } from '../pricing/engine.ts';

/**
 * Website hints: most places on OpenStreetMap have no website, but Overture Maps (open data, permissive licenses)
 * often knows one. `scripts/overture-websites/` matches the two and writes `server/website-hints.json`; this file
 * holds the rules, so they can be tested and so a bad match can be spotted and removed by hand.
 * Browser-safe on purpose (no node: imports): the web app imports modules next to this one.
 */

export interface WebsiteHint {
  /** The OpenStreetMap place ("osm:node/123"). */
  id: string;
  url: string;
  /** Overture's name for the place and its record id, so the match can be checked by hand. */
  name: string;
  overtureId: string;
  confidence?: number;
  metres: number;
}
export interface HintsFile {
  release: string;
  generatedAt: string;
  license: string;
  hints: WebsiteHint[];
  /** OpenStreetMap places that must never get a hinted website (a wrong match somebody caught). Kept when the file is regenerated. */
  blocked?: string[];
}

/** Overture place, reduced to what matching needs. */
export interface OvertureRow {
  id: string;
  name: string;
  category?: string;
  websites?: string[] | null;
  status?: string | null;
  confidence?: number | null;
  lat: number;
  lng: number;
}

/** Words that say what kind of place it is, not which one. */
const GENERIC = new Set(['the', 'bar', 'grill', 'grille', 'pub', 'restaurant', 'tavern', 'cafe', 'lounge', 'brewing', 'brewery', 'company', 'co', 'inc', 'llc', 'tasting', 'room', 'taproom', 'and', 'of']);
const MILES_TO_METRES = 1609.344;

const words = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(Boolean);
/** "Pete's Place" and "Petes Place" are the same place; "The Reunion" and "The Reunion Pub" too. */
export const nameKey = (s: string) => words(s).filter((w) => !GENERIC.has(w)).join('');

/** Pages that list a place rather than being its own site: social, delivery, ticketing, directories, ordering. */
export const UNUSABLE_SITE = /facebook|instagram|yelp|google|tripadvisor|doordash|ubereats|grubhub|toasttab|opentable|untappd|linktr\.ee|linktree|tiktok|twitter|x\.com|youtube|mapquest|foursquare|eventbrite|restaurantji|menupix|allmenus|seamless|postmates|chownow|beermenus|squareup\.com\/appointments|yahoo|seatgeek|ticketmaster|bandsintown|groupon|yellowpages|manta\.com|nextdoor|wanderlog|restaurantguru|zomato|cylex|hotfrog|bbb\.org|chamberofcommerce|alignable|patch\.com|wikipedia|wikidata|apple\.com|bing\.com|waze|citysearch|superpages|resy\.com|sevenrooms|evvnt|allevents|meetup\.com|linkedin|pinterest|reddit|cityguide|bizapedia|dnb\.com|opencorporates|nymag|myspace|thrillist|eventseeker|restoguides|shotgun\.live|brownbook|restaurant\.com|(?:^|\.)g\.co\b|bit\.ly|tinyurl|goo\.gl|gofund|city-data|nydailynews|signonsandiego|timeout\.com|eater\.com|edrink|thefork|bookatable|tablein|exploretock|tock\.com|booking\.com|livereznetwork|site90|eventbrite|ticketweb|stubhub|vividseats|songkick|jambase|openmic/i;

/** The place's own website out of Overture's list, without tracking parameters, or null. */
export function usableSite(websites: string[] | null | undefined): string | null {
  for (const w of websites ?? []) {
    try {
      const u = new URL(w);
      if (!/^https?:$/.test(u.protocol) || UNUSABLE_SITE.test(u.hostname + u.pathname)) continue;
      u.search = ''; u.hash = '';
      return u.href.replace(/\/$/, '');
    } catch { /* not a web address */ }
  }
  return null;
}
const hostOf = (u: string) => new URL(u).hostname.replace(/^www\./, '');
const letters = (s: string) => words(s).join('');

/** Does the website's address share a stretch of 4+ letters with the place's name? ("redwingbar.com" for "Redwing Bar & Grill") */
export function hostMatchesName(url: string, name: string): boolean {
  const host = letters(hostOf(url)), n = letters(name);
  if (n.length < 4) return host.includes(n);
  for (let i = 0; i + 4 <= n.length; i++) if (host.includes(n.slice(i, i + 4))) return true;
  return false;
}
/** A site whose address has nothing to do with the name is believable at its front door ("taogroup.com", the hotel's own site) but not as a deep link ("nymag.com/listings/bar/toad-hall"): that's a directory page. */
const shallow = (url: string) => new URL(url).pathname.split('/').filter(Boolean).length < 2;

export interface MatchStats { targets: number; noName: number; noCandidate: number; closed: number; noSite: number; ambiguous: number; matched: number }

/**
 * Match places that have no website to an Overture place that has one. Conservative: a wrong match would put another
 * bar's prices on this one, so a place needs the same name (ignoring "the", "bar", "grill"...) within `maxMetres`, an
 * Overture record that is not marked closed, and exactly one website among the candidates (the same site on several
 * records, or a chain's shared site, counts as one answer). Anything doubtful is skipped.
 */
export function matchWebsites(targets: Pick<BeerVenue, 'id' | 'name' | 'lat' | 'lng'>[], rows: OvertureRow[], maxMetres = 150): { hints: WebsiteHint[]; stats: MatchStats } {
  const byKey = new Map<string, OvertureRow[]>();
  for (const r of rows) {
    const k = nameKey(r.name);
    if (k.length >= 3) (byKey.get(k) ?? byKey.set(k, []).get(k)!).push(r);
  }
  const stats: MatchStats = { targets: targets.length, noName: 0, noCandidate: 0, closed: 0, noSite: 0, ambiguous: 0, matched: 0 };
  const hints: WebsiteHint[] = [];
  const metres = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => haversineMiles(a.lat, a.lng, b.lat, b.lng) * MILES_TO_METRES;
  for (const v of targets) {
    const key = nameKey(v.name);
    if (key.length < 3) { stats.noName++; continue; }
    const near = (byKey.get(key) ?? []).filter((r) => metres(v, r) <= maxMetres);
    if (!near.length) { stats.noCandidate++; continue; }
    const alive = near.filter((r) => r.status !== 'permanently_closed');
    if (!alive.length) { stats.closed++; continue; }
    const withSite = alive.map((r) => ({ r, site: usableSite(r.websites) })).filter((x): x is { r: OvertureRow; site: string } => !!x.site && (hostMatchesName(x.site, v.name) || shallow(x.site)));
    if (!withSite.length) { stats.noSite++; continue; }
    if (new Set(withSite.map((x) => hostOf(x.site))).size > 1) { stats.ambiguous++; continue; }
    const best = withSite.sort((a, b) => (b.r.confidence ?? 0) - (a.r.confidence ?? 0))[0];
    stats.matched++;
    hints.push({ id: v.id, url: best.site, name: best.r.name, overtureId: best.r.id, ...(best.r.confidence != null ? { confidence: Math.round(best.r.confidence * 100) / 100 } : {}), metres: Math.round(metres(v, best.r)) });
  }
  return { hints, stats };
}

/**
 * Give places that have no website of their own the hinted one. A website OpenStreetMap has always wins. A place that
 * was given a hinted website earlier but whose hint has since been removed loses it again (so deleting a bad line from
 * the hints file takes effect). Returns only the places that changed.
 */
export function applyWebsiteHints(venues: BeerVenue[], hints: WebsiteHint[]): BeerVenue[] {
  const byId = new Map(hints.map((h) => [h.id, h]));
  const changed: BeerVenue[] = [];
  for (const v of venues) {
    const h = byId.get(v.id);
    if (v.websiteSource === 'overture') {
      if (!h) { const { website: _w, websiteSource: _s, ...rest } = v; changed.push(rest); }
      else if (v.website !== h.url) changed.push({ ...v, website: h.url });
    } else if (!v.website && h) {
      changed.push({ ...v, website: h.url, websiteSource: 'overture' });
    }
  }
  return changed;
}

/**
 * The site's own domain carries the place's whole distinctive name ("drinkkove.com" for Kove Brewing, "quadalehouse.com" for
 * Quad Ale House, "dstreetgrill.com" for D Street Bar and Grill). That is as good as the page naming it: a JavaScript-built front
 * page often shows no text at all. Not a loose match: all of the name (generic words like bar/grill/brewery dropped) must be in the
 * domain, and a four-letter name must start or end it. "badboysliquor.com" is not "California Keg and Liquor".
 */
export function domainIsName(url: string, name: string): boolean {
  const key = nameKey(name).replace(/[^a-z0-9]/g, '');
  let host: string;
  try { host = new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return false; }
  const labels = host.split('.');
  const dom = labels.length > 2 && labels[labels.length - 2].length <= 3 ? labels[labels.length - 3] : labels[labels.length - 2] ?? host; // "x.co.uk"
  const flat = dom.replace(/[^a-z0-9]/g, '');
  if (key.length < 4 || flat.length < 4) return false;
  if (flat === key) return true;
  if (key.length >= 5) return flat.includes(key);
  return flat.startsWith(key) || flat.endsWith(key);
}

/**
 * Any trace of the place on its site: one distinctive word of its name (4+ letters, "woollys" ~ "woolys") on the page or in the
 * domain. Deleting a place needs this to be false; reading its prices needs the stricter `looksLikeVenue`. A branch name carries
 * location words ("Societe Brewing Old Town", "Little Miss Brewing Eastlake") that the page never repeats, so the half-the-words
 * rule alone wrongly dropped real, open bars (found by diffing the published San Diego data, Dec 2).
 */
/** A page with less visible text than this tells us nothing about who the place is. */
const THIN_PAGE_CHARS = 300;
export function anyTraceOfVenue(name: string, pageText: string, website?: string): boolean {
  const squash = (s: string) => s.replace(/(.)\1+/g, '$1');
  const tokens = words(name).filter((w) => !GENERIC.has(w) && w.length >= 4);
  // Can't judge, so never delete (owner rule: a place stays unless better data replaces it): a name of only generic or short words
  // ("SD TapRoom", "The Pub") has nothing to look for, and a page with almost no text (a JavaScript shell, a redirect stub) shows nothing either way.
  if (!tokens.length) return true;
  if (pageText.trim().length < THIN_PAGE_CHARS) return true;
  const hay = words(pageText.slice(0, 30_000)).join(' ');
  let host = '';
  try { host = website ? new URL(website).hostname.toLowerCase().replace(/^www\./, '').replace(/[^a-z0-9]/g, '') : ''; } catch { /* no host */ }
  // the domain's own name starts the place's name ("lostabbey.com" for "Lostabbeychurch")
  const dom = host.replace(/(?:com|net|org|co|us|biz)$/, '');
  if (dom.length >= 6 && nameKey(name).startsWith(dom)) return true;
  const flatHay = squash(hay.replace(/ /g, ''));
  return tokens.some((t) => flatHay.includes(squash(t)) || (host && squash(host).includes(squash(t))));
}

/**
 * A hinted site must be about this place: its page has to mention the place's name (at least half of the name's
 * distinctive words). A wrong match then fails here instead of putting another place's prices on this one.
 */
export function looksLikeVenue(name: string, pageText: string, website?: string): boolean {
  if (website && domainIsName(website, name)) return true;
  const tokens = words(name).filter((w) => !GENERIC.has(w) && w.length >= 3);
  if (!tokens.length) return false;
  const hay = words(pageText.slice(0, 30_000)).join(' ');
  const flat = hay.replace(/ /g, '');
  if (flat.includes(nameKey(name))) return true;
  const hits = tokens.filter((t) => hay.includes(t)).length;
  return hits >= Math.max(1, Math.ceil(tokens.length / 2));
}
