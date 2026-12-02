import type { BeerPrice, BeerVenue, HappyHour } from '@gib/shared';
import { htmlToText } from './extract.ts';
import { looksLikeVenue } from './hints.ts';
import { pageHours } from './text-hours.ts';
import { looksLikeMenu, readDocs, type SiteDoc } from './site-docs.ts';
import { CLOSED_FOR_GOOD, MAX_PAGES, SKIP_HOST, builtByScript, menuHostLinks, siteLinks } from './site-links.ts';

/**
 * Read one place's website with nothing but `fetch`: the homepage plus the best pages of its menu bar, then the shared
 * pages -> prices step (site-docs.ts). Browser-safe and Worker-safe (no node: imports, no PDF or browser tooling), so the
 * Worker can price a place the moment somebody searches near it. Sites that need a real browser (built by JavaScript) or
 * whose menus are PDFs are reported as such, and left to the daily crawl (websites.ts), which can do both.
 *
 * It only ever fetches addresses derived from the place's own website (same host, or the open tap-list hosts of
 * site-links.ts): never an address from a phone.
 */
/**
 * Bump this whenever the page-reading rules change (parsers, filters, hours). The Worker stamps every stored read with it, and a
 * read from an older version counts as stale: it is still served at once, and re-read in the background, so a parser fix reaches
 * places that were already read instead of waiting a week for their results to expire.
 */
export const READER_VERSION = 6; // 6: "Open/Closed Today" plus six days, "Monday Closed Tuesday Closed"; 5: split-shift hours, no day-less times; 4: plain-text opening hours; 3: happy-hour sections, cocktail and wine prices

export type SiteStatus =
  | 'ok'           // read; `found` says whether it held anything
  | 'unreachable'  // didn't answer
  | 'refused'      // answered 403/429: turned automated visitors away (we don't work around that)
  | 'closed'       // its homepage says the place closed for good
  | 'wrong-site'   // a matched website whose page doesn't name the place
  | 'skipped';     // not a website we read (social page, ordering site, a private address...)

export interface SiteRead {
  status: SiteStatus;
  prices: BeerPrice[];
  happyHours: HappyHour[];
  found: boolean;
  pagesRead: number;
  /** Built by JavaScript or its menu is a PDF: the daily crawl can read more of it than this could. */
  needsBrowser: boolean;
  /** Opening hours the site's own markup gives (opening_hours text), when it gives any. */
  openingHours?: string;
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
export interface SiteOptions {
  /** Pages per site, homepage included (default MAX_PAGES, like the daily crawl). */
  maxPages?: number;
  /** One page's time limit (default 6 s). */
  pageMs?: number;
  /** Biggest page read; more is cut off (default 600 KB). */
  maxBytes?: number;
  /** Pages fetched side by side for one site (default 3). */
  concurrency?: number;
  /** Pause before the one retry of a page that said 403 / 429 / 503 (default 1.5 s, a little random). 0 in tests. */
  retryMs?: number;
  now?: string;
  eur?: boolean;
  userAgent?: string;
}

const UA = 'Mozilla/5.0 (compatible; GibstaappBot/1.0; +https://gibstaapp.github.io/Gibstaapp/) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';

/** An address we are willing to fetch: http(s), a real host name, the usual ports. No IP addresses, localhost or internal names. */
export function safeWebsite(raw: string): URL | null {
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  if (u.port && u.port !== '80' && u.port !== '443') return null;
  const h = u.hostname.toLowerCase();
  if (!h.includes('.') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.localhost') || h === 'localhost') return null;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(h) || h.includes(':') || h.startsWith('[')) return null; // IPv4 / IPv6 literals
  return u;
}

const sameHost = (a: URL, b: URL) => a.hostname.replace(/^www\./, '') === b.hostname.replace(/^www\./, '');

/** The body as text, cut off at `max` bytes (a page that big isn't a menu). */
async function readCapped(res: Response, max: number): Promise<string> {
  if (!res.body) return (await res.text()).slice(0, max);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let out = '', bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    out += decoder.decode(value, { stream: true });
    if (bytes >= max) { await reader.cancel().catch(() => {}); break; }
  }
  // The first chunk can already be far bigger than the cap: cut it, so nothing downstream ever parses more than `max`.
  return out.length > max ? out.slice(0, max) : out;
}

export async function readSite(venue: BeerVenue, fetchFn: FetchLike, opts: SiteOptions = {}): Promise<SiteRead> {
  const empty = (status: SiteStatus, extra: Partial<SiteRead> = {}): SiteRead => ({ status, prices: [], happyHours: [], found: false, pagesRead: 0, needsBrowser: false, ...extra });
  const start = venue.website ? safeWebsite(venue.website) : null;
  if (!start || SKIP_HOST.test(start.href)) return empty('skipped');
  const maxPages = opts.maxPages ?? MAX_PAGES, pageMs = opts.pageMs ?? 6000, maxBytes = opts.maxBytes ?? 600_000;
  let refused = false;

  async function get(url: string): Promise<string | null> {
    const u = safeWebsite(url);
    if (!u) return null;
    // A site that pushes back (403, 429, 503) is asked once more after a short pause: a burst of requests from one address
    // trips rate limits (measured: 7 in 10 "refused" sites answered fine when retried one at a time). If it still says no it
    // is not argued with, and a real bot check (403 behind a challenge page) is never worked around.
    for (let attempt = 0; attempt < 2; attempt++) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), pageMs);
      try {
        const res = await fetchFn(u.href, { headers: { 'User-Agent': opts.userAgent ?? UA, Accept: 'text/html' }, redirect: 'follow', signal: ctl.signal });
        if (res.status === 403 || res.status === 429 || res.status === 503) {
          if (attempt === 0) {
            await res.body?.cancel().catch(() => {});
            await new Promise((r) => setTimeout(r, (opts.retryMs ?? 1500) * (0.7 + Math.random() * 0.6)));
            continue;
          }
          if (res.status !== 503) refused = true;
          return null;
        }
        if (!res.ok || !(res.headers.get('content-type') ?? '').includes('html')) return null;
        // A redirect to somewhere unsafe (or, for the site's own pages, off the site) is not followed into.
        if (res.url) { const final = safeWebsite(res.url); if (!final) return null; }
        return await readCapped(res, maxBytes);
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    }
    return null;
  }

  const home = await get(start.href);
  if (!home) return empty(refused ? 'refused' : 'unreachable');
  const homeText = htmlToText(home);
  if (CLOSED_FOR_GOOD.test(homeText.slice(0, 4000))) return empty('closed');
  if (venue.websiteSource === 'overture' && !looksLikeVenue(venue.name, homeText, venue.website)) return empty('wrong-site');
  let needsBrowser = builtByScript(home, homeText);

  // The best pages of the menu bar, side by side, a few at a time; then a tap-list menu the bar links to, if any.
  // The address as stored (not the normalised one), so a price carries the same source address as in the daily crawl.
  const siteUrl = venue.website!;
  const pages: [string, string][] = [[siteUrl, home]];
  const links = siteLinks(home, siteUrl, maxPages - 1).filter((l) => { const u = safeWebsite(l); return !!u && sameHost(u, start); });
  const conc = Math.max(1, opts.concurrency ?? 3);
  for (let i = 0; i < links.length; i += conc) {
    const batch = links.slice(i, i + conc);
    for (const [j, html] of (await Promise.all(batch.map(get))).entries()) if (html) pages.push([batch[j], html]);
  }
  for (const url of [...new Set(pages.flatMap(([u, h]) => menuHostLinks(h, u)))].slice(0, 2)) {
    const html = await get(url);
    if (html) pages.push([url, html]);
  }
  // A menu that is a PDF can't be read here.
  if (pages.some(([, h]) => /href=["'][^"']+\.pdf(?:[?#"'])/i.test(h))) needsBrowser = true;

  const docs: SiteDoc[] = pages.map(([url, html]) => { const text = htmlToText(html); return { url, text, menu: looksLikeMenu(url, text) }; });
  const read = readDocs(venue, docs, { eur: !!opts.eur, deep: false, now: opts.now ?? new Date().toISOString() });
  const openingHours = pages.map(([, h]) => pageHours(h, venue)).find((h) => !!h) ?? undefined; // the homepage first
  return { status: 'ok', prices: read.prices, happyHours: read.happyHours, found: read.found, pagesRead: pages.length, needsBrowser, openingHours };
}
