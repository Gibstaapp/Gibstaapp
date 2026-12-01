import type { BeerPrice, BeerVenue, HappyHour } from '@gib/shared';
import { extractEuroHappyHour, extractHappyHour, extractSpecials, htmlToText, parseDays, parseBareBeerPrices, parseEuroPrices, parseMenuSections, parsePrices, type FoundFood } from './extract.ts';
import { MAX_PDF_BYTES, OcrSession, flipbookLinks, flipbookPdf, pdfLinks, pdfToText } from './pdf.ts';
import { looksLikeVenue } from './hints.ts';

/**
 * Crawl of bar / brewery / restaurant websites: the homepage plus every page of the site's own menu bar
 * (up to MAX_PAGES, happy hour / specials / menu pages first). Plain HTTP; sites that build their pages with
 * JavaScript (GoDaddy, Wix...) and come back nearly empty are opened in a real browser instead, within a budget.
 */
const MAX_PAGES = 10;
/** Deep mode (BEER_DEEP=1, a hand-run full sweep): every page reachable on the site, within these limits. */
const DEEP = { pages: 60, depth: 6, pdfs: 15, ocrPages: 600, renderPages: 3000, siteMs: 150_000 };
export const deepCrawl = () => process.env.BEER_DEEP === '1';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';
const LINK_HINT = /happy|special|deal|drink|beer|tap|menu|bar|κατ[αά]λογ|μεν[οού]|ποτ[αά]|μπ[υύ]ρ|τιμοκατ[αά]λογ/iu;
// untappd: we don't read it automatically (terms of use); its prices only come in by hand via beer-seed.json.
const SKIP_HOST = /facebook|instagram|yelp|google|tripadvisor|doordash|ubereats|grubhub|toasttab\.com\/order|opentable|untappd/i;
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

/** Addresses that turned automated visitors away (bot checks, rate limits). We don't work around those. */
const refused = new Set<string>();
async function get(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(12_000) });
    const type = res.headers.get('content-type') ?? '';
    if (res.status === 403 || res.status === 429) refused.add(url);
    if (!res.ok || !type.includes('html')) return null;
    const text = await res.text();
    return text.length > 3_000_000 ? text.slice(0, 3_000_000) : text;
  } catch {
    return null;
  }
}

/** A PDF file, or null if it isn't one / is too big / fails twice (slow sites get one retry). */
async function getPdf(url: string, attempt = 1): Promise<Uint8Array | null> {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/pdf' }, redirect: 'follow', signal: AbortSignal.timeout(45_000) });
    if (!res.ok || Number(res.headers.get('content-length') ?? 0) > MAX_PDF_BYTES) return null;
    const buf = new Uint8Array(await res.arrayBuffer());
    return buf.length <= MAX_PDF_BYTES && String.fromCharCode(...buf.slice(0, 5)) === '%PDF-' ? buf : null;
  } catch {
    return attempt < 2 ? getPdf(url, attempt + 1) : null;
  }
}

/** Pages that never hold prices. */
const SKIP_PAGE = /privacy|terms|cookie|career|jobs|employ|login|sign-?in|account|cart|checkout|gift|wp-(?:admin|json|content)|\/feed|\/tag\/|\/category\/|\/author\/|\/blog\/.|\/news\/.|press|reserv|booking|\/book\b|donat|accessib|sitemap|\/shop\/|\/product\/|careers/i;

/** decodeURIComponent that never throws on a broken "%" code ("/menu%E0%A4%A"). */
const safeDecode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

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
 * Opens JavaScript-built sites in a real browser (Playwright), scrolls so lazy sections load, and returns the page's
 * text and links. One browser for the whole crawl; `budget` pages at most. Never throws: no browser = no rendering.
 */
class Renderer {
  private ctx: Promise<{ ctx: any; close: () => Promise<void> } | null> | null = null;
  private active = 0;
  constructor(public budget: number) {}
  private open() {
    return (this.ctx ??= (async () => {
      try {
        const { chromium } = await import('playwright');
        const browser = await chromium.launch({ headless: true });
        const ctx = await browser.newContext({ userAgent: UA, viewport: { width: 1280, height: 900 }, locale: 'en-US' });
        return { ctx, close: async () => { await browser.close().catch(() => {}); } };
      } catch { return null; }
    })());
  }
  async render(url: string): Promise<{ html: string; text: string } | null> {
    if (this.budget <= 0) return null;
    this.budget--;
    const r = await this.open();
    if (!r) return null;
    while (this.active >= 3) await new Promise((res) => setTimeout(res, 200));
    this.active++;
    const page = await r.ctx.newPage();
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
      // Lazy sections (menus in galleries, "load more") only appear when scrolled into view.
      await page.evaluate(async () => {
        for (let y = 0; y < document.body.scrollHeight; y += 700) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 150)); }
      }).catch(() => {});
      await page.waitForTimeout(800);
      const [html, text] = await Promise.all([page.content(), page.evaluate(() => document.body.innerText)]);
      return { html, text };
    } catch { return null; } finally {
      this.active--;
      await page.close().catch(() => {});
    }
  }
  async close() { const r = await this.ctx; await r?.close(); }
}

export interface CrawlResult { prices: BeerPrice[]; happyHours: HappyHour[]; sitesTried: number; sitesWithInfo: number; /** venues whose website loaded, or that we don't read (their old website prices should go) */ readIds: string[]; /** places whose own homepage says they've closed for good */ closedIds: string[] }

/** A homepage saying the place has closed for good. */
export const CLOSED_FOR_GOOD = /\b(?:permanently closed|closed permanently|(?:we|we've|we have|has|have) (?:officially |now )?closed (?:our|its|the) doors|closed for good|(?:is|are) now (?:permanently )?closed for business|thank you for (?:\d+|many|all the) (?:amazing |wonderful |great )?years)\b/i;

/**
 * currency 'USD' (San Diego): "$5 drafts" style, English.
 * currency 'EUR' (Athens): "Mythos 500ml 4,50€" style, Greek or English; every price is stored in euros.
 */
export interface CrawlOptions {
  /** Read PDF menus linked from the site (text inside the PDF). Default on. */
  pdfs?: boolean;
  /** OCR budget for PDFs that are only pictures (pages per run; 0 = no OCR). Default 30. */
  ocrPages?: number;
  /** Pages of JavaScript-built sites to open in a real browser per run (0 = never). Default 40. */
  renderPages?: number;
  /** Follow every link on the site (not only the menu bar), with far higher limits. Default: BEER_DEEP=1. */
  deep?: boolean;
}

export async function crawlVenueSites(venues: BeerVenue[], log: (m: string) => void = () => {}, concurrency = 8, currency: 'USD' | 'EUR' = 'USD', opts: CrawlOptions = {}): Promise<CrawlResult> {
  const eur = currency === 'EUR';
  const readPdfs = opts.pdfs ?? true;
  const deep = opts.deep ?? deepCrawl();
  const ocrBudget = opts.ocrPages ?? (deep ? DEEP.ocrPages : 30);
  const ocr = readPdfs && ocrBudget > 0 ? new OcrSession(eur ? 'eng+ell' : 'eng', ocrBudget) : null;
  const renderer = new Renderer(opts.renderPages ?? (deep ? DEEP.renderPages : 40));
  let pdfsRead = 0, pdfsOcr = 0, rendered = 0, pagesRead = 0, foodFound = 0, failedSites = 0, unreachable = 0, done = 0, wrongSite = 0;
  const hhOf = eur ? extractEuroHappyHour : extractHappyHour;
  const menuPrices = (text: string) => (eur ? parseEuroPrices(text, false) : parsePrices(text, false));
  const tag = eur ? { currency: 'EUR' as const } : {};
  const targets = venues.filter((v) => v.website && v.kind !== 'store' && !SKIP_HOST.test(v.website));
  const prices: BeerPrice[] = [];
  const happyHours: HappyHour[] = [];
  let withInfo = 0;
  // Sites we skip on purpose count as read (nothing found), so stale prices from them are cleared.
  const readIds: string[] = venues.filter((v) => v.website && !targets.includes(v)).map((v) => v.id);
  const closedIds: string[] = [];
  const now = new Date().toISOString();
  let i = 0;

  async function worker() {
    while (i < targets.length) {
      const v = targets[i++];
      // A long run says how far it is (and how many sites don't answer, so an overloaded network shows).
      if (++done % 100 === 0) log(`${done} of ${targets.length} websites started, ${unreachable} didn't answer`);
      // One odd site (broken address, strange page) is skipped; it never stops the whole crawl.
      try {
      let home = await get(v.website!);
      // Sites built in the browser by JavaScript (GoDaddy, Wix...): open the homepage in a real browser.
      let renderedHome: { html: string; text: string } | null = null;
      // (A site that doesn't answer at all isn't opened in the browser: it's down, and would only cost time.)
      if (home && builtByScript(home, htmlToText(home))) renderedHome = await renderer.render(v.website!);
      if (renderedHome) { rendered++; home = renderedHome.html; }
      if (!home) { unreachable++; continue; }
      // Closed for good, says their own homepage: the place goes.
      if (CLOSED_FOR_GOOD.test((renderedHome?.text ?? htmlToText(home)).slice(0, 4000))) { closedIds.push(v.id); continue; }
      // A website we only know from a match with Overture Maps must be about this place: its page names it.
      // (Otherwise another place's prices would end up here. Skipped like a site that didn't load: nothing is wiped.)
      if (v.websiteSource === 'overture' && !looksLikeVenue(v.name, renderedHome?.text ?? htmlToText(home))) { wrongSite++; continue; }
      const pages: [string, string, string?][] = [[v.website!, home, renderedHome?.text]];
      // Every tab of the site's menu bar.
      // Fetched side by side; on a JavaScript-built site at most 3 tabs are opened in the browser.
      let renderTabs = deep ? DEEP.pages : 3;
      const readPage = async (url: string): Promise<[string, string, string?] | null> => {
        let html = await get(url);
        let text: string | undefined;
        if (renderedHome && renderTabs > 0 && (!html || builtByScript(html, htmlToText(html)))) {
          renderTabs--;
          const r = await renderer.render(url);
          if (r) { rendered++; html = r.html; text = r.text; }
        }
        return html ? [url, html, text] : null;
      };
      const maxPages = deep ? DEEP.pages : MAX_PAGES;
      const links = (h: string, base: string) => siteLinks(h, base, maxPages - 1, deep ? DEEP.depth : 3);
      const asked = new Set([v.website!]);
      let queue = links(home, v.website!);
      const stopAt = Date.now() + DEEP.siteMs;
      // Normally one round (the menu bar). Deep: also the links found on those pages, until nothing new is left.
      while (queue.length && asked.size < maxPages && Date.now() < stopAt) {
        const batch = queue.splice(0, deep ? Math.min(4, maxPages - asked.size) : maxPages - asked.size);
        for (const u of batch) asked.add(u);
        for (const t of await Promise.all(batch.map(readPage))) {
          if (!t) continue;
          pages.push(t);
          if (deep) for (const u of links(t[1], t[0])) if (!asked.has(u) && !queue.includes(u)) queue.push(u);
        }
        if (!deep) break;
      }
      // The menu behind the table's QR code is often on a tap-list service the bar links to: read it like another tab.
      for (const url of [...new Set(pages.flatMap(([u, h]) => menuHostLinks(h, u)))].slice(0, 2)) {
        const html = await get(url);
        if (html) pages.push([url, html]);
      }
      pagesRead += pages.length;
      // Web pages, plus PDF menus linked from them (text, or OCR when the PDF is only pictures).
      const docs: { url: string; text: string; menu: boolean; menuDate?: string }[] = pages.map(([url, html, renderedText]) => {
        const text = renderedText ?? htmlToText(html);
        return { url, text, menu: /menu|drink|beer|tap|κατ[αά]λογ|μεν[οού]|ποτ[αά]|μπ[υύ]ρ/iu.test(safeDecode(url)) || /\bon tap\b|draft list|beer list|craft beer|κατάλογος|μπύρες|βαρέλι/iu.test(text) };
      });
      // A menu PDF that fails to download today: keep this place's previous prices rather than wiping them.
      let pdfFailed = false;
      if (readPdfs) {
        // PDF menus linked from the pages, and the PDFs behind any flipbook menus they link or embed.
        const menus: { url: string; shown: string }[] = [...new Set(pages.flatMap(([u, h]) => pdfLinks(h, u)))].map((u) => ({ url: u, shown: u }));
        for (const book of [...new Set(pages.flatMap(([, h]) => flipbookLinks(h)))].slice(0, 3)) {
          const html = await get(book);
          const pdf = html && flipbookPdf(html);
          if (pdf) menus.unshift({ url: pdf, shown: book });
        }
        for (const { url, shown } of menus.slice(0, deep ? DEEP.pdfs : 3)) {
          const buf = await getPdf(url);
          if (!buf) { pdfFailed = true; continue; }
          const t = await pdfToText(buf, ocr).catch(() => null);
          if (!t?.text.trim()) continue;
          pdfsRead++;
          if (t.ocr) pdfsOcr++;
          docs.push({ url: shown, text: t.text, menu: true, menuDate: t.menuDate });
        }
      }
      if (!pdfFailed) readIds.push(v.id);
      let found = false;
      const seen = new Set<string>();
      let foodHere = 0;
      // Food prices and deals from the same pages (at most 15 per place).
      const addFood = (f: FoundFood, url: string, dated: { menuDate?: string }, w?: { days: number[]; start: string; end: string }) => {
        if (foodHere >= 15) return;
        const id = `web:${v.id}:food:${f.item}:${f.price}`;
        const lc = f.item.toLowerCase();
        // "Beach Club Monday Burger Mondays $8" and "Burger Mondays $8" are the same deal.
        if (prices.some((x) => x.id === id || (x.venueId === v.id && x.category === 'food' && x.price === f.price && (x.item.toLowerCase().endsWith(lc) || lc.endsWith(x.item.toLowerCase()))))) return;
        // A day in the name ("Taco Tuesday", "Wing Wednesday") is that day's special, not part of a happy hour.
        const dayDeal = /\b(?:mon|tues|wednes|thurs|fri|satur|sun)days?\b/i.test(f.item) ? parseDays(f.item) : null;
        prices.push({
          id, venueId: v.id, item: f.item, price: f.price, category: 'food', kind: dayDeal ? 'special' : f.happyHour ? 'happy_hour' : 'regular',
          ...(f.withBeer ? { withBeer: true } : {}), ...(f.addOn ? { addOn: true } : {}),
          ...(dayDeal ? { days: dayDeal } : f.happyHour && w ? { days: w.days, start: w.start, end: w.end } : {}),
          source: 'website', sourceUrl: url, snippet: f.text.slice(0, 200), reportedAt: now, ...dated,
        });
        foodHere++; foodFound++;
        found = true;
      };
      for (const { url, text, menu, menuDate } of docs) {
        const dated = menuDate ? { menuDate } : {};
        const { windows, prices: hhPrices } = hhOf(text);
        for (const w of windows) {
          const key = `${w.days.join()}|${w.start}|${w.end}`;
          if (seen.has(key)) continue;
          seen.add(key);
          happyHours.push({ venueId: v.id, days: w.days, start: w.start, end: w.end, text: w.text.slice(0, 280), source: 'website', sourceUrl: url });
          found = true;
        }
        const window = windows[0];
        // Standing weekly specials written price-first outside a happy-hour block ("$7 draft beer Sunday-Thursday after 10 pm").
        if (!eur) {
          for (const sp of extractSpecials(text)) {
            const id = `web:${v.id}:sp:${sp.item}:${sp.price}:${sp.days.join('')}`;
            if (prices.some((x) => x.id === id)) continue;
            prices.push({ id, venueId: v.id, item: sp.item, price: sp.price, size: sp.size, kind: 'special', days: sp.days, start: sp.start, end: sp.end, source: 'website', sourceUrl: url, snippet: sp.text.slice(0, 200), reportedAt: now, ...dated });
            found = true;
          }
        }
        for (const p of hhPrices) {
          const id = `web:${v.id}:hh:${p.item}:${p.price}`;
          if (prices.some((x) => x.id === id)) continue;
          prices.push({
            id, venueId: v.id, item: p.item, price: p.price, ...tag, size: p.size, kind: 'happy_hour',
            days: window?.days, start: window?.start, end: window?.end,
            source: 'website', sourceUrl: url, snippet: p.text.slice(0, 200), reportedAt: now, ...dated,
          });
          found = true;
        }
        // Food from the happy-hour text ("$1 wings 4-6pm").
        for (const f of (eur ? [] : (hhOf(text) as { food?: FoundFood[] }).food ?? [])) addFood(f, url, dated, window);
        // Menus laid out in sections: beers under a beer heading, food under food headings ("Burgers", "Hot Dogs").
        if (!eur) {
          const sec = parseMenuSections(text);
          for (const p of [...sec.beer, ...(menu ? parseBareBeerPrices(text) : [])]) {
            const id = `web:${v.id}:${p.happyHour ? 'hh' : 'reg'}:${p.item}:${p.price}`;
            if (prices.some((x) => x.id === id || (x.venueId === v.id && x.category !== 'food' && x.price === p.price && x.item.toLowerCase() === p.item.toLowerCase()))) continue;
            prices.push({ id, venueId: v.id, item: p.item, price: p.price, size: p.size, kind: p.happyHour ? 'happy_hour' : 'regular', ...(p.happyHour && window ? { days: window.days, start: window.start, end: window.end } : {}), source: 'website', sourceUrl: url, snippet: p.text.slice(0, 200), reportedAt: now, ...dated });
            found = true;
          }
          for (const f of sec.food) addFood(f, url, dated, f.happyHour ? window : undefined);
        }
        // Regular beer prices on drink menus (only on pages that look like menus, to avoid noise).
        if (menu) {
          for (const p of menuPrices(text).slice(0, deep ? 80 : 10)) {
            const id = `web:${v.id}:reg:${p.item}:${p.price}`;
            const lc = p.item.toLowerCase();
            if (prices.some((x) => x.id === id || (x.venueId === v.id && x.category !== 'food' && x.price === p.price && (x.item.toLowerCase().endsWith(lc) || lc.endsWith(x.item.toLowerCase()))))) continue;
            prices.push({ id, venueId: v.id, item: p.item, price: p.price, ...tag, size: p.size, kind: 'regular', source: 'website', sourceUrl: url, snippet: p.text.slice(0, 200), reportedAt: now, ...dated });
            found = true;
          }
        }
      }
      if (found) withInfo++;
      } catch (e) {
        failedSites++;
        if (failedSites <= 5) log(`skipped ${v.website}: ${(e as Error).message?.slice(0, 120)}`);
      }
    }
  }
  try {
    await Promise.all(Array.from({ length: concurrency }, worker));
  } finally {
    await ocr?.close();
    await renderer.close();
  }
  const beerCount = prices.filter((p) => p.category !== 'food').length;
  log(`checked ${targets.length} websites (${pagesRead} pages, ${rendered} opened in a browser, ${pdfsRead} PDF menus, ${pdfsOcr} read with OCR), found info on ${withInfo}: ${happyHours.length} happy hours, ${beerCount} beer prices, ${foodFound} food prices${failedSites ? `, ${failedSites} sites skipped after an error` : ''}, ${unreachable} didn't answer`);
  const turnedAway = targets.filter((v) => refused.has(v.website!));
  if (turnedAway.length) log(`${turnedAway.length} websites refuse automated visits (their menus need entering by hand), e.g. ${turnedAway.slice(0, 8).map((v) => v.name).join(', ')}`);
  if (closedIds.length) log(`${closedIds.length} places say on their website that they've closed for good`);
  if (wrongSite) log(`${wrongSite} matched websites skipped: the page doesn't mention the place's name`);
  return { prices, happyHours, sitesTried: targets.length, sitesWithInfo: withInfo, readIds, closedIds };
}
