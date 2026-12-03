/**
 * Which pages of a bar's website to read, and which websites not to. Pure and browser-safe (no node: imports, no network),
 * so the Worker that prices new areas on demand can use it without pulling in the PDF and browser tooling of websites.ts.
 */

/** Pages read per site by the normal crawl: the homepage plus the best MAX_PAGES - 1 links of its menu bar. */
export const MAX_PAGES = 10;
const LINK_HINT = /happy|special|deal|drink|beer|tap|menu|bar|κατ[αά]λογ|μεν[οού]|ποτ[αά]|μπ[υύ]ρ|τιμοκατ[αά]λογ/iu;
// untappd: we don't read it automatically (terms of use); its prices only come in by hand via beer-seed.json.
export const SKIP_HOST = /facebook|instagram|yelp|google|tripadvisor|doordash|ubereats|grubhub|toasttab\.com\/order|opentable|untappd/i;
/**
 * Menu pages a bar's own site links to on a host that publishes them openly (a tap list service). Followed like one of the
 * site's own tabs, because it is the bar's own menu (often the one behind the QR code on the table).
 * Not followed: Toast ordering (it blocks automated readers, and we don't work around that), delivery marketplaces
 * (DoorDash, Uber Eats, Grubhub: marked-up prices), Untappd (terms of use), social pages.
 */
const OPEN_MENU_HOST = /^(?:www\.)?(?:taphunter\.com|digitalpour\.com)$/i;

/** Links on a page to an openly published menu on a tap-list host (see OPEN_MENU_HOST), at most `max`. */
export function menuHostLinks(html: string, base: string, max = 2): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/<(?:a|iframe)\b[^>]*(?:href|src)=["']([^"']+)["']/gi)) {
    try {
      const u = new URL(m[1].replace(/&amp;/g, '&'), base);
      if (/^https?:$/.test(u.protocol) && OPEN_MENU_HOST.test(u.hostname) && u.pathname.length > 1) { u.hash = ''; out.add(u.href); }
    } catch { /* a malformed link */ }
    if (out.size >= max) break;
  }
  return [...out];
}

/** Pages that never hold prices. */
const SKIP_PAGE = /privacy|terms|cookie|career|jobs|employ|login|sign-?in|account|cart|checkout|gift|wp-(?:admin|json|content)|\/feed|\/tag\/|\/category\/|\/author\/|\/blog\/.|\/news\/.|press|reserv|booking|\/book\b|donat|accessib|sitemap|\/shop\/|\/product\/|careers/i;

/** decodeURIComponent that never throws on a broken "%" code ("/menu%E0%A4%A"). */
export const safeDecode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

/** Every page of the site's own menu bar, best first: happy hour, specials / deals, menus, then the rest ("every tab"). */
export function siteLinks(html: string, base: string, max = MAX_PAGES - 1, depth = 3): string[] {
  const out: { url: string; score: number }[] = [];
  let baseUrl: URL;
  try { baseUrl = new URL(base); } catch { return []; } // a malformed website address on the map
  const host = baseUrl.host.replace(/^www\./, '');
  for (const m of html.matchAll(/<a\b[^>]*href=["']([^"'#][^"']*)["'][^>]*>([\s\S]{0,200}?)<\/a>/gi)) {
    const label = m[2].replace(/<[^>]+>/g, ' ');
    const href = m[1];
    if (/^(?:tel|mailto|javascript|sms):/i.test(href) || /\.(pdf|jpe?g|png|gif|webp|svg|zip|ics|mp4|mov)(?:\?|$)/i.test(href)) continue;
    let url: URL;
    try { url = new URL(href, base); } catch { continue; }
    url.hash = '';
    if (url.host.replace(/^www\./, '') !== host || url.pathname === baseUrl.pathname && url.search === baseUrl.search) continue;
    if (SKIP_PAGE.test(url.pathname) || url.pathname.split('/').filter(Boolean).length > depth) continue;
    const both = `${safeDecode(url.pathname)} ${label}`;
    const score = /happy/i.test(both) ? 5 : /special|deal|promo|daily|weekly/i.test(both) ? 4 : LINK_HINT.test(both) || /food|eat|lunch|dinner|brunch|kitchen/i.test(both) ? 3 : 1;
    if (!out.some((o) => o.url === url.href)) out.push({ url: url.href, score });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, max).map((o) => o.url);
}

/** A page that came back nearly empty although the HTML is big: it's built by JavaScript in the browser. */
export const builtByScript = (html: string, text: string) => text.replace(/\s+/g, ' ').length < 400 && html.length > 20_000;

/**
 * A homepage saying THIS place has closed for good. Strict, because a wrong "closed" deletes a live bar (and OpenStreetMap puts it back
 * and the next crawl deletes it again): a "thank you for 10 amazing years" banner, "closed for good behavior" and a chain's notice about
 * ANOTHER of its locations ("Our Pacific Beach location is permanently closed") are not this place closing.
 */
const CLOSED_PHRASE = /\b(?:permanently closed|closed permanently|(?:we|we've|we have|has|have) (?:officially |now )?closed (?:our|its|the) doors|closed for good(?! (?:behaviou?r|measure|reason|luck))|(?:is|are) now (?:permanently )?closed for business)\b/gi;
// "Our <Name> location/restaurant/store ... is permanently closed": a notice about another branch of a chain.
const OTHER_BRANCH = /\bour\s+(?!doors\b|location\b|restaurant\b|bar\b|store\b|taproom\b|shop\b)[\w'’.&-]+(?:\s+[\w'’.&-]+){0,3}\s+(?:location|restaurant|store|taproom|bar|shop|branch)\b/i;
// A customer review or a quote about ANOTHER business ("view by Yelp Jake S.: Crazy how Le Souk closed permanently"): not this place closing.
const REVIEW_CONTEXT = /\b(?:yelp|tripadvisor|google reviews?|reviews?|reviewed|testimonials?)\b|\bhow\s+[\w'’.&-]+(?:\s+[\w'’.&-]+){0,5}\s+(?:has\s+|have\s+)?(?:closed|shut)|["“”]/i;
export function closedForGood(text: string): boolean {
  return closedForGoodPhrase(text) !== null;
}
/** The sentence that made `closedForGood` say yes (for the log), or null. */
export function closedForGoodPhrase(text: string): string | null {
  for (const m of text.matchAll(CLOSED_PHRASE)) {
    const around = text.slice(Math.max(0, m.index! - 90), m.index! + m[0].length + 30);
    if (OTHER_BRANCH.test(around) || REVIEW_CONTEXT.test(around)) continue;
    return text.slice(Math.max(0, m.index! - 50), m.index! + m[0].length + 40).replace(/[ \t\r\n]+/g, ' ').trim();
  }
  return null;
}
/** Shaped like the old regex (callers use .test) so every call site stays as it was. */
export const CLOSED_FOR_GOOD = { test: (text: string) => closedForGood(text) };
