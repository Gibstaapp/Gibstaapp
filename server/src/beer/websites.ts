import { isBeerPrice, type BeerPrice, type BeerVenue, type HappyHour } from '@gib/shared';
import { htmlToText } from './extract.ts';
import { looksLikeMenu, readDocs } from './site-docs.ts';
import { MAX_PDF_BYTES, OcrSession, flipbookLinks, flipbookPdf, pdfLinks, pdfToText } from './pdf.ts';
import { looksLikeVenue } from './hints.ts';
import { addressKey, addressOnPage, pageAddressKeys, pageHours, structuredAddressProves } from './text-hours.ts';
/**
 * Of a site's pages that give hours, the one that is about THIS place: it prints the place's own address and no other (a branch's own
 * page on a multi-location site), else the first that gives hours. North Park Beer Co's home page names three locations; its location
 * tabs each name one.
 */
export function pickHoursPage<T extends [string, string, ...unknown[]]>(pages: T[], v: { address?: string }): T | undefined {
  const withHours = pages.filter(([, h]) => pageHours(h, v));
  const own = withHours.find(([, h]) => { const t = htmlToText(h); return addressOnPage(t, v.address) && pageAddressKeys(t).size <= 1; });
  return own ?? withHours[0];
}

/**
 * Places that share one website address (the same page, not just the same host: /locations/wa/redmond is its own page) and got the
 * very same hours from it are showing one block that may be a sister branch's (North Park Beer Co's three). The hours stay for a place
 * only when its page prints its own street address and none of its sisters'. A place with no address on file is "unknown", not
 * "different": two listings of one business (Varlamos / BARlamos) are not a chain, and a group needs two known addresses.
 * Removes the refused hours from `hours` in place (and notes them in `rejected`); returns how many went.
 * `pageText` is the text of the page each place's hours came from.
 */
export function dropSharedHours(venues: { id: string; website?: string; address?: string }[], hours: Record<string, string>, pageText: Map<string, string>, rejected: Record<string, string> = {}, proven: Set<string> = new Set()): number {
  const page = (u?: string) => { try { if (!u) return ''; const x = new URL(u); return x.hostname.replace(/^www\./, '') + x.pathname.replace(/\/+$/, ''); } catch { return ''; } };
  const groups = new Map<string, { id: string; address?: string }[]>();
  for (const v of venues) {
    if (!hours[v.id] || !page(v.website)) continue;
    const key = `${page(v.website)}|${hours[v.id]}`;
    groups.set(key, [...(groups.get(key) ?? []), v]);
  }
  let dropped = 0;
  for (const group of groups.values()) {
    const known = group.filter((v) => v.address);
    if (new Set(known.map((v) => addressKey(v.address))).size < 2) continue;
    for (const v of group) {
      if (proven.has(v.id)) continue; // structured data names this place's own address beside its hours
      const text = pageText.get(v.id) ?? '';
      const own = !!v.address && addressOnPage(text, v.address);
      const sister = known.some((s) => s.id !== v.id && addressKey(s.address) !== addressKey(v.address) && addressOnPage(text, s.address));
      if (own && !sister) continue;
      rejected[v.id] = hours[v.id]; delete hours[v.id]; dropped++;
    }
  }
  return dropped;
}
import { CLOSED_FOR_GOOD, MAX_PAGES, SKIP_HOST, builtByScript, menuHostLinks, siteLinks } from './site-links.ts';
// These live in site-links.ts (browser-safe); re-exported so existing imports of them from here keep working.
export { CLOSED_FOR_GOOD, builtByScript, menuHostLinks, siteLinks };
import { otherCityPage } from './other-city.ts';
import { regionAt } from '@gib/shared';

/**
 * Crawl of bar / brewery / restaurant websites: the homepage plus every page of the site's own menu bar
 * (up to MAX_PAGES, happy hour / specials / menu pages first). Plain HTTP; sites that build their pages with
 * JavaScript (GoDaddy, Wix...) and come back nearly empty are opened in a real browser instead, within a budget.
 */
/** Deep mode (BEER_DEEP=1, a hand-run full sweep): every page reachable on the site, within these limits. */
const DEEP = { pages: 60, depth: 6, pdfs: 15, ocrPages: 600, renderPages: 3000, siteMs: 150_000 };
export const deepCrawl = () => process.env.BEER_DEEP === '1';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';
// untappd: we don't read it automatically (terms of use); its prices only come in by hand via beer-seed.json.

/** Addresses that turned automated visitors away (bot checks, rate limits). We don't work around those. */
const refused = new Set<string>();
// Pages that failed in a way that may pass (timeout, network error, 403/429, 5xx). A 404 is a dead link, not a failed read.
const flaky = new Set<string>();
async function get(url: string): Promise<string | null> {
  flaky.delete(url); // judged afresh on every try
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(12_000) });
    const type = res.headers.get('content-type') ?? '';
    if (res.status === 403 || res.status === 429) refused.add(url);
    if (res.status === 403 || res.status === 429 || res.status >= 500) flaky.add(url);
    if (!res.ok || !type.includes('html')) return null;
    const text = await res.text();
    return text.length > 3_000_000 ? text.slice(0, 3_000_000) : text;
  } catch {
    flaky.add(url);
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

export interface CrawlResult { prices: BeerPrice[]; happyHours: HappyHour[]; sitesTried: number; sitesWithInfo: number; /** venues whose website loaded, or that we don't read (their old website prices should go) */ readIds: string[]; /** places whose own homepage says they've closed for good */ closedIds: string[]; /** opening hours each place's own site publishes (opening_hours text), by venue id */ hours: Record<string, string>; /** hours the site showed but that were refused (one block shared by several places), by venue id */ rejectedHours?: Record<string, string>; /** places whose hours page prints their own address and no other, by venue id */ addrOk?: Record<string, boolean> }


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
  // Liquor stores are read only for their opening hours (a light read below), never for prices.
  const targets = venues.filter((v) => v.website && !SKIP_HOST.test(v.website));
  const prices: BeerPrice[] = [];
  const happyHours: HappyHour[] = [];
  const hours: Record<string, string> = {};
  let withInfo = 0;
  // Sites we skip on purpose count as read (nothing found), so stale prices from them are cleared.
  const readIds: string[] = venues.filter((v) => v.website && !targets.includes(v)).map((v) => v.id);
  const closedIds: string[] = [];
  const ldProof = new Set<string>(); // the hours page's structured data names this place's own address beside its hours
  const hoursText = new Map<string, string>(); // the text of the page each place's hours came from
  const closedNotes: string[] = []; // names + the sentence that said so, for the log: a wrong "closed" deletes a live place
  const rejectedHours: Record<string, string> = {}; // site hours found and refused (shared by several places): any copy stored earlier must go
  const now = new Date().toISOString();
  let i = 0;

  async function worker() {
    while (i < targets.length) {
      const v = targets[i++];
      // A long run says how far it is (and how many sites don't answer, so an overloaded network shows).
      if (++done % 100 === 0) log(`${done} of ${targets.length} websites started, ${unreachable} didn't answer`);
      // One odd site (broken address, strange page) is skipped; it never stops the whole crawl.
      try {
      if (v.kind === 'store') {
        // A liquor store's site is a shop, not a menu: only its opening hours are read (homepage plus the contact / location / hours
        // pages it links). It counts as read either way, as before, so old website prices from it still go.
        readIds.push(v.id);
        const front = await get(v.website!);
        if (!front) { unreachable++; continue; }
        if (v.websiteSource === 'overture' && !looksLikeVenue(v.name, htmlToText(front), v.website)) { wrongSite++; continue; }
        const shop: [string, string][] = [[v.website!, front]];
        const more = siteLinks(front, v.website!, 80, 2).filter((u) => /contact|location|hours|visit|find-?us|about|store-?info/i.test(u) && !otherCityPage(u, regionAt(v).id, v.website, v)).slice(0, 2);
        for (const u of more) { const h = await get(u); if (h) shop.push([u, h]); }
        const storePage = pickHoursPage(shop, v);
        const storeHours = storePage ? pageHours(storePage[1], v) : null;
        if (storeHours) { hours[v.id] = storeHours; hoursText.set(v.id, htmlToText(storePage![1]).slice(0, 200_000)); if (structuredAddressProves(storePage![1], v.address)) ldProof.add(v.id); }
        continue;
      }
      let home = await get(v.website!);
      // Sites built in the browser by JavaScript (GoDaddy, Wix...): open the homepage in a real browser.
      let renderedHome: { html: string; text: string } | null = null;
      // (A site that doesn't answer at all isn't opened in the browser: it's down, and would only cost time.)
      if (home && builtByScript(home, htmlToText(home))) renderedHome = await renderer.render(v.website!);
      if (renderedHome) { rendered++; home = renderedHome.html; }
      if (!home) { unreachable++; continue; }
      // Closed for good, says their own homepage: the place goes.
      { const homeText = (renderedHome?.text ?? htmlToText(home)).slice(0, 4000); if (CLOSED_FOR_GOOD.test(homeText)) { closedIds.push(v.id); closedNotes.push(`${v.name} (${v.id}): ${homeText.replace(/s+/g, ' ').match(/.{0,50}(?:permanently closed|closed permanently|closed (?:our|its|the) doors|closed for good|now (?:permanently )?closed).{0,40}/i)?.[0] ?? '?'}`); continue; } }
      // A website we only know from a match with Overture Maps must be about this place: its page names it.
      // (Otherwise another place's prices would end up here. Skipped like a site that didn't load: nothing is wiped.)
      if (v.websiteSource === 'overture' && !looksLikeVenue(v.name, renderedHome?.text ?? htmlToText(home), v.website)) {
        wrongSite++;
        // Never deleted for this (owner rule, Dec 2: a place stays unless better data replaces it). A site that doesn't name the place
        // is weak evidence: bars inside hotels, universities and food halls list the parent's website (Level 9 Rooftop Bar, Bleu Bar,
        // The Apollo Room), and 19 real-looking San Diego places vanished in one run when this deleted them. Only its prices are skipped.
        continue;
      }
      const pages: [string, string, string?][] = [[v.website!, home, renderedHome?.text]];
      // Every tab of the site's menu bar.
      // Fetched side by side; on a JavaScript-built site at most 3 tabs are opened in the browser.
      let renderTabs = deep ? DEEP.pages : 3;
      let tabsFailed = 0; // menu-bar pages that did not load (timeout, refusal): the read is partial
      const readPage = async (url: string): Promise<[string, string, string?] | null> => {
        let html = await get(url);
        let text: string | undefined;
        if (renderedHome && renderTabs > 0 && (!html || builtByScript(html, htmlToText(html)))) {
          renderTabs--;
          const r = await renderer.render(url);
          if (r) { rendered++; html = r.html; text = r.text; }
        }
        if (!html && flaky.has(url)) tabsFailed++;
        return html ? [url, html, text] : null;
      };
      const maxPages = deep ? DEEP.pages : MAX_PAGES;
      // A chain's pages for its other cities aren't read at all, so they don't use up this place's page limit.
      const links = (h: string, base: string) => siteLinks(h, base, Infinity, deep ? DEEP.depth : 3).filter((u) => !otherCityPage(u, regionAt(v).id, v.website, v)).slice(0, maxPages - 1);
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
        return { url, text, menu: looksLikeMenu(url, text) };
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
      // A page of the menu bar (often the happy-hour tab) or a PDF that did not load today: this read is partial, so the place's previous
      // prices are kept (what was read now still replaces the same rows) instead of being wiped.
      if (!pdfFailed && !tabsFailed) readIds.push(v.id);
      // Pages -> prices and happy hours: one shared step (site-docs.ts), also used by the Worker that prices new areas.
      const read = readDocs(v, docs, { eur, deep, now });
      const hoursPage = pickHoursPage(pages, v);
      const siteHours = hoursPage ? pageHours(hoursPage[1], v) : null;
      if (siteHours) { hours[v.id] = siteHours; hoursText.set(v.id, htmlToText(hoursPage![1]).slice(0, 200_000)); if (structuredAddressProves(hoursPage![1], v.address)) ldProof.add(v.id); }
      prices.push(...read.prices);
      happyHours.push(...read.happyHours);
      foodFound += read.foodFound;
      if (read.found) withInfo++;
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
  const sharedDropped = dropSharedHours(targets, hours, hoursText, rejectedHours, ldProof);
  log(`${ldProof.size} places' hours proven by structured data (their page's markup names their own address); ${Object.keys(hours).length} places got hours this run`);
  if (sharedDropped) log(`${sharedDropped} site hours dropped: one site serves several places with the same hours and its page doesn't print this place's address`);
  // Proof kept with the hours: the page they came from prints this place's own address and no other (see withoutUnprovenSharedHours).
  const addrOk: Record<string, boolean> = {};
  for (const v of targets) { const t = hoursText.get(v.id); if (hours[v.id] && ((t && addressOnPage(t, v.address) && pageAddressKeys(t).size <= 1) || ldProof.has(v.id))) addrOk[v.id] = true; }
  const beerCount = prices.filter(isBeerPrice).length;
  log(`checked ${targets.length} websites (${pagesRead} pages, ${rendered} opened in a browser, ${pdfsRead} PDF menus, ${pdfsOcr} read with OCR), found info on ${withInfo}: ${happyHours.length} happy hours, ${beerCount} beer prices, ${foodFound} food prices${failedSites ? `, ${failedSites} sites skipped after an error` : ''}, ${unreachable} didn't answer`);
  const turnedAway = targets.filter((v) => refused.has(v.website!));
  if (turnedAway.length) log(`${turnedAway.length} websites refuse automated visits (their menus need entering by hand), e.g. ${turnedAway.slice(0, 8).map((v) => v.name).join(', ')}`);
  if (closedIds.length) log(`${closedIds.length} places say on their website that they've closed for good: ${closedNotes.slice(0, 12).join(' | ')}`);
  if (wrongSite) log(`${wrongSite} matched websites skipped: the page doesn't mention the place's name`);
  return { prices, happyHours, sitesTried: targets.length, sitesWithInfo: withInfo, readIds, closedIds, hours, rejectedHours, addrOk };
}
