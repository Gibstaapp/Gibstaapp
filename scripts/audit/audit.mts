import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BeerPrice, BeerVenue } from '@gib/shared';
import { readSite, type FetchLike, type SiteRead } from '../../server/src/beer/site-fetch.ts';
import { htmlToText } from '../../server/src/beer/extract.ts';
import { addressOnPage } from '../../server/src/beer/text-hours.ts';
import { dropSharedHours } from '../../server/src/beer/websites.ts';
import { ensureHoursLibrary, openState } from '../../server/src/hours.ts';

/**
 * The accuracy loop's tool. Pages are downloaded ONCE and kept, so a parser change is re-measured over the same pages in seconds
 * (no more load on anyone's website, and no moving target).
 *
 *   npx tsx scripts/audit/audit.mts capture [--n 400] [--minutes 60]   download pages for a fixed sample (reuses what is saved)
 *   npx tsx scripts/audit/audit.mts score                              re-read the saved pages with the current parsers, print metrics + changes since the last score
 *
 * Everything lives in server/data/audit/ (gitignored). Checks that do not trust the parser's own output:
 *   hours:  places with OSM hours AND a website: do the site's hours agree with OSM's? (open/closed at 21 probe times a week)
 *   prices: the saved snippet must really be in a saved page and contain the price; beer prices must be sane
 *   happy hours: end by ~9 PM, start before end, inside the opening hours, on listed days
 */
const here = dirname(fileURLToPath(import.meta.url));
const dir = resolve(here, '../../server/data/audit');
const pagesDir = resolve(dir, 'pages');
const args = process.argv.slice(2);
const flag = (n: string, d: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const cmd = args[0];
mkdirSync(pagesDir, { recursive: true });

const key = (u: string) => createHash('sha1').update(u).digest('hex');
type Saved = { url: string; status: number; type: string; body: string };
const load = (u: string): Saved | null => { const f = resolve(pagesDir, key(u) + '.json'); return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) as Saved : null; };
const isEur = (v: BeerVenue) => v.lat > 34.5 && v.lat < 42 && v.lng > 19 && v.lng < 30;

/** fetch that saves every page (capture) or only reads saved ones (score). */
function pageFetch(live: boolean, touched: Set<string>): FetchLike {
  return async (url, init) => {
    touched.add(url);
    const hit = load(url);
    if (hit) return new Response(hit.body, { status: hit.status, headers: { 'content-type': hit.type } });
    if (!live) return new Response('', { status: 404 });
    await new Promise((r) => setTimeout(r, 250 + Math.random() * 250)); // gentle
    const res = await fetch(url, init);
    const type = res.headers.get('content-type') ?? '';
    const body = /text|json|xml|html/i.test(type) ? (await res.text()).slice(0, 600_000) : '';
    writeFileSync(resolve(pagesDir, key(url) + '.json'), JSON.stringify({ url, status: res.status, type, body }));
    return new Response(body, { status: res.status, headers: { 'content-type': type } });
  };
}

async function sample(n: number): Promise<BeerVenue[]> {
  const f = resolve(dir, 'corpus.json');
  if (existsSync(f)) return JSON.parse(readFileSync(f, 'utf8'));
  const d = await (await fetch('https://gibstaapp.github.io/Gibstaapp/data/beer.json')).json() as { venues: BeerVenue[]; prices: BeerPrice[] };
  const priced = new Set(d.prices.map((p) => p.venueId));
  const web = d.venues.filter((v) => v.website && v.kind !== 'restaurant');
  let s = 7;
  const shuffled = [...web].sort(() => { s = (s * 1103515245 + 12345) & 0x7fffffff; return (s % 3) - 1; });
  const third = Math.floor(n / 3);
  const pick = [
    ...shuffled.filter((v) => v.openingHours).slice(0, third),            // ground truth for hours
    ...shuffled.filter((v) => !v.openingHours).slice(0, third),           // the hours-not-listed problem
    ...shuffled.filter((v) => priced.has(v.id)).slice(0, n - 2 * third),  // prices to verify
  ];
  const uniq = [...new Map(pick.map((v) => [v.id, v])).values()];
  writeFileSync(f, JSON.stringify(uniq));
  return uniq;
}

async function capture() {
  const venues = await sample(Number(flag('n', '400')));
  const until = Date.now() + Number(flag('minutes', '60')) * 60_000;
  const touched = new Set<string>();
  let i = 0, done = 0;
  const worker = async () => {
    for (;;) {
      const v = venues[i++];
      if (!v || Date.now() > until) return;
      await readSite(v, pageFetch(true, touched), { concurrency: 2, eur: isEur(v) }).catch(() => {});
      if (++done % 25 === 0) console.log(`captured ${done}/${venues.length}, pages saved ${readdirSync(pagesDir).length}`);
    }
  };
  await Promise.all([worker(), worker()]);
  console.log(`done: ${done} places, ${readdirSync(pagesDir).length} pages saved in ${pagesDir}`);
}

const probes: Date[] = [];
for (let day = 0; day < 7; day++) for (const h of [12, 17, 22]) probes.push(new Date(2026, 11, 7 + day, h, 0)); // Mon 7 Dec ... in the PC's (Pacific) time

async function score() {
  await ensureHoursLibrary().catch(() => {});
  const venues: BeerVenue[] = JSON.parse(readFileSync(resolve(dir, 'corpus.json'), 'utf8'));
  const m = { places: venues.length, readOk: 0, hoursFromSite: 0, hoursChecked: 0, hoursAgree: 0, priceCount: 0, priceBadSnippet: 0, priceBadRange: 0, hhCount: 0, hhBad: 0, hhNoDays: 0 };
  const rows: Record<string, { hours?: string; prices: number; hh: number }> = {};
  const problems: string[] = [];
  const sharedHours: Record<string, string> = {}, addrSeen = new Set<string>();
  for (const v of venues) {
    const touched = new Set<string>();
    const r: SiteRead = await readSite(v, pageFetch(false, touched), { concurrency: 1, eur: isEur(v), retryMs: 0 });
    if (r.status === 'ok') m.readOk++;
    rows[v.id] = { hours: r.openingHours, prices: r.prices.length, hh: r.happyHours.length };
    if (r.openingHours) {
      m.hoursFromSite++;
      if (v.openingHours) { // both strings are read by the same function at the same instants, so any time zone compares fairly
        m.hoursChecked++;
        const a = probes.map((p) => openState(r.openingHours, p, v).isOpen), b = probes.map((p) => openState(v.openingHours, p, v).isOpen);
        const same = a.filter((x, k) => x === b[k]).length / probes.length;
        if (same >= 0.85) m.hoursAgree++;
        else problems.push(`HOURS ${v.name}: site "${r.openingHours.slice(0, 70)}" vs OSM "${v.openingHours.slice(0, 70)}" (${Math.round(same * 100)}% same)`);
      }
    }
    const text = [...touched].map((u) => htmlToText(load(u)?.body ?? '').replace(/\s+/g, ' ')).join(' ').toLowerCase();
    if (r.openingHours) { sharedHours[v.id] = r.openingHours; if (addressOnPage(text, v.address)) addrSeen.add(v.id); }
    for (const p of r.prices.filter((x) => !x.category || x.category === 'beer')) {
      m.priceCount++;
      const snip = (p.snippet ?? '').replace(/\s+/g, ' ').toLowerCase().slice(0, 50);
      const digits = String(p.price).replace(/\.0+$/, '');
      if (!snip || !text.includes(snip) || !(p.snippet ?? '').includes(digits)) { m.priceBadSnippet++; problems.push(`PRICE ${v.name}: ${p.price} ${p.item}: snippet not in a saved page / lacks the price: "${(p.snippet ?? '').slice(0, 60)}"`); }
      const lo = p.currency === 'EUR' ? 1 : 1.5, hi = p.currency === 'EUR' ? 15 : 25;
      if (p.price < lo || p.price > hi) { m.priceBadRange++; problems.push(`RANGE ${v.name}: ${p.price} ${p.item}`); }
    }
    for (const h of r.happyHours) {
      m.hhCount++;
      const [sh, sm] = h.start.split(':').map(Number), [eh, em] = h.end.split(':').map(Number);
      const s = sh * 60 + sm, e = eh * 60 + em;
      if (!h.days.length) m.hhNoDays++;
      if (e <= s || e > 21 * 60 + 30 || s < 10 * 60) { m.hhBad++; problems.push(`HH ${v.name}: ${h.start}-${h.end} days ${h.days.join() || 'none'} "${h.text.slice(0, 140)}"`); }
    }
  }
  // Wrong-location check: one site serving several places with identical hours and no page printing their own address. The crawl drops
  // these (dropSharedHours); this counts what the drop catches in the corpus, so a rise shows the parsers letting chain hours through.
  const wouldDrop = dropSharedHours(venues, { ...sharedHours }, addrSeen);
  console.log('WRONG-LOCATION RISK (shared-host identical hours, own address not on the page; the crawl drops these):', wouldDrop);
  const prevF = resolve(dir, 'last-score.json');
  const prev = existsSync(prevF) ? JSON.parse(readFileSync(prevF, 'utf8')) as { rows: typeof rows; m: typeof m } : null;
  console.log('SCOPE: pages read by plain fetch only (readSite); PDF menus, JavaScript-built sites and the browser crawl are NOT covered here.');
  console.log(JSON.stringify(m));
  console.log(`hours from site ${m.hoursFromSite}/${m.places}; agree with OSM ${m.hoursAgree}/${m.hoursChecked}; prices ${m.priceCount} (bad snippet ${m.priceBadSnippet}, bad range ${m.priceBadRange}); happy hours ${m.hhCount} (suspect times ${m.hhBad}, days not stated ${m.hhNoDays})`);
  if (prev) {
    const gained: string[] = [], lost: string[] = [];
    for (const v of venues) {
      const a = prev.rows[v.id], b = rows[v.id];
      if (!a) continue;
      if (!!b.hours !== !!a.hours) (b.hours ? gained : lost).push(`${v.name} hours`);
      if (b.prices !== a.prices) (b.prices > a.prices ? gained : lost).push(`${v.name} prices ${a.prices}->${b.prices}`);
      if (b.hh !== a.hh) (b.hh > a.hh ? gained : lost).push(`${v.name} happy hours ${a.hh}->${b.hh}`);
    }
    console.log(`CHANGES since last score: gained ${gained.length}, lost ${lost.length}`);
    for (const l of lost.slice(0, 25)) console.log('  LOST  ' + l);
    for (const g of gained.slice(0, 15)) console.log('  GAINED ' + g);
  }
  console.log(`--- ${problems.length} things to look at (first 40):`);
  for (const p of problems.slice(0, 40)) console.log('  ' + p);
  writeFileSync(prevF, JSON.stringify({ m, rows }));
  writeFileSync(resolve(dir, `problems-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.txt`), problems.join('\n'));
}

(async () => {
  if (cmd === 'capture') await capture();
  else if (cmd === 'score') await score();
  else console.log('usage: audit.ts capture|score');
  process.exit(0);
})();
