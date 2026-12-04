// Miss-reason funnel: for each focus area, why does a place have no hours / no prices?
//   node scripts/audit/funnel.mjs [mammoth|sandiego|seattle|la|nyc ...] [--sample 120]
// Reads stored results from D1 (wrangler, read-only) and each place's website from the Worker's /places. Fetches a small sample of
// "answered but empty" homepages to say what is in them. Nothing is written anywhere.
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pageHours, extractTextHours } from '../../server/src/beer/text-hours.ts';
import { extractSiteHours } from '../../server/src/beer/site-hours.ts';
import { htmlToText } from '../../server/src/beer/extract.ts';

const here = dirname(fileURLToPath(import.meta.url));
const worker = resolve(here, '../../worker');
const U = 'https://gibstaapp-reports.gibstaapp.workers.dev';
const AREAS = {
  mammoth: [37.55, 37.75, -119.1, -118.85], sandiego: [32.55, 33.2, -117.4, -116.9], seattle: [47.45, 47.75, -122.45, -122.2],
  la: [33.9, 34.2, -118.6, -118.15], nyc: [40.6, 40.9, -74.05, -73.85],
};
const args = process.argv.slice(2);
const si = args.indexOf('--sample'); const SAMPLE = si >= 0 ? +args[si + 1] : 120;
const want = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--sample');
const names = want.length ? want : Object.keys(AREAS);

const tilesOf = ([la0, la1, ln0, ln1]) => { const t = []; for (let a = Math.floor(la0 * 10); a <= Math.floor(la1 * 10); a++) for (let b = Math.floor(ln0 * 10); b <= Math.floor(ln1 * 10); b++) t.push(`${a}_${b}`); return t; };
const d1 = (sql) => { const out = execFileSync('npx', ['--yes', 'wrangler@4.170.0', 'd1', 'execute', 'gibstaapp-reports', '--remote', '--json', '--command', '"' + sql + '"'], { cwd: worker, shell: true, maxBuffer: 1 << 28 }).toString(); return JSON.parse(out.slice(out.indexOf('[')))[0].results; };

const DIRECTORY = /(^|\.)(hub\.biz|cortera\.com|moneygram\.com|yelp\.com|facebook\.com|instagram\.com|tripadvisor\.[a-z.]+|yellowpages\.com|mapquest\.com|foursquare\.com|doordash\.com|ubereats\.com|grubhub\.com|opentable\.com|google\.[a-z.]+|linktr\.ee|business\.site|square\.site|godaddysites\.com|wixsite\.com|weebly\.com|wordpress\.com|blogspot\.com|eventbrite\.com|untappd\.com|tigers\.com)$/i;
const BAD_PATH = /\/(careers?|jobs|about-us|contact|gift-cards?|franchis\w*|press|news|blog|privacy|terms)(\/|$)/i;
const SOCIAL = /facebook\.com|instagram\.com|linktr\.ee|yelp\.com/i;
const text = (h) => h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

async function classify(v: any): Promise<string> {
  const url = v.website;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(12000), headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124 Safari/537.36' } });
    if (!res.ok) return 'http-' + (res.status === 403 || res.status === 429 ? 'refused' : res.status);
    const h = await res.text(); const t = text(h);
    if (pageHours(h, v)) return 'PARSER-FINDS-HOURS-NOW (read is stale or a deeper page)';
    if (extractSiteHours(h) ?? extractTextHours(htmlToText(h))) return 'hours-parsed-but-a-guard-refused (address / plausibility)';
    if (/"openingHours(Specification)?"|itemprop=["']openingHours/i.test(h)) return 'structured-markup-present-unread';
    if (t.length < 400) return 'js-shell-or-empty';
    if (/\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\b[^.]{0,40}\d{1,2}(:\d{2})?\s?(am|pm)/i.test(t)) return 'days+times-in-text-unparsed';
    if (/\d{1,2}(:\d{2})?\s?(am|pm)\s?(-|–|to)\s?\d{1,2}(:\d{2})?\s?(am|pm)/i.test(t)) return 'times-without-days';
    if (/\bhours\b/i.test(t)) return 'says-hours-no-times';
    return 'no-hours-on-homepage';
  } catch (e: any) { return 'fetch-' + (e.cause?.code || e.name); }
}

const bump = (o, k, by = 1) => { o[k] = (o[k] || 0) + by; };
for (const name of names) {
  const tiles = tilesOf(AREAS[name]);
  // places (and their websites) straight from D1 (never ask /places: that would make the Worker fetch cold squares)
  const venues = new Map<string, any>();
  for (let i = 0; i < tiles.length; i += 40) {
    const list = tiles.slice(i, i + 40).map((t) => `'${t}'`).join(",");
    for (const r of d1(`SELECT tile, json FROM places WHERE tile IN (${list})`)) for (const v of JSON.parse(r.json)) venues.set(v.id, { ...v, tile: r.tile });
  }
  console.error(name, venues.size, "places loaded");
  const reads = new Map();
  for (let i = 0; i < tiles.length; i += 40) {
    const list = tiles.slice(i, i + 40).map((t) => `'${t}'`).join(',');
    for (const r of d1(`SELECT venue_id, status, needs_browser nb, json_extract(json,'$.h') h, json_extract(json,'$.openingHours') IS NOT NULL hrs, json_array_length(json_extract(json,'$.prices')) np, json_array_length(json_extract(json,'$.happyHours')) nh FROM site_reads WHERE tile IN (${list})`)) reads.set(r.venue_id, r);
  }
  const f = {}; const emptyOk = [];
  for (const v of venues.values()) {
    const r = reads.get(v.id);
    let host = ''; try { host = new URL(v.website).hostname.replace(/^www\./, ''); } catch { /* no site */ }
    const path = (() => { try { return new URL(v.website).pathname; } catch { return ''; } })();
    let b;
    if (!v.website) b = 'no-website';
    else if (DIRECTORY.test(host)) b = SOCIAL.test(host) ? 'social-page-as-website' : 'directory/aggregator-link';
    else if (BAD_PATH.test(path)) b = 'wrong-page-path (careers/contact..)';
    else if (!r) b = 'never-read';
    else if (r.status !== 'ok') b = 'read-' + r.status;
    else if (r.nb) b = 'waiting-for-browser';
    else if (r.hrs || r.np || r.nh) b = (r.hrs ? 'has-hours' : 'no-hours') + (r.np || r.nh ? '+data' : '');
    else { b = 'answered-but-empty'; emptyOk.push(v); }
    bump(f, b);
  }
  console.log(`\n=== ${name}: ${venues.size} places (${tiles.length} squares), ${reads.size} read ===`);
  for (const [k, n] of Object.entries(f).sort((a, b) => b[1] - a[1])) console.log(String(n).padStart(6), k);
  // What is inside the answered-but-empty sample?
  const sample = emptyOk.sort(() => Math.random() - 0.5).slice(0, SAMPLE); const c = {}; const ex = {};
  let i = 0; await Promise.all(Array.from({ length: 8 }, async () => { while (i < sample.length) { const v = sample[i++]; const k = await classify(v); bump(c, k); (ex[k] ||= []).length < 3 && ex[k].push(`${v.name} ${v.website}`); } }));
  if (sample.length) { console.log(`  of ${emptyOk.length} answered-but-empty, a sample of ${sample.length} homepages now holds:`); for (const [k, n] of Object.entries(c).sort((a, b) => b[1] - a[1])) console.log('  ', String(n).padStart(4), k, '  e.g.', (ex[k] || []).slice(0, 2).join(' | ')); }
}
