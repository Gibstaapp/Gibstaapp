import { readFileSync } from 'node:fs';
import { htmlToText } from './src/beer/extract.ts';
import { pageHours, addressOnPage } from './src/beer/text-hours.ts';
import { looksLikeVenue } from './src/beer/hints.ts';
import { siteLinks } from './src/beer/site-links.ts';
const SP = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const B = JSON.parse(readFileSync(SP + 'beer-after7.json', 'utf8'));
let seed = 5; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const pool = B.venues.filter((x: any) => x.mapHours && x.hoursFrom === 'site' && x.website && x.openingHours);
const lt = pool.filter((x: any) => x.name === 'Local Tide');
const sample = [...lt, ...pool.filter((x: any) => x.name !== 'Local Tide').sort(() => rnd() - 0.5).slice(0, 30)];
const get = async (u: string) => { try { const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GibstaappBot/1.0)' }, signal: AbortSignal.timeout(10000) }); return r.ok ? (await r.text()).slice(0, 500000) : ''; } catch { return ''; } };
let named = 0, addr = 0, neither = 0, unreach = 0; const bad: string[] = [];
for (const v of sample) {
  const f = await get(v.website); if (!f) { unreach++; continue; }
  const pages = [f]; for (const u of siteLinks(f, v.website, 80, 2).slice(0, 6)) { const h = await get(u); if (h) pages.push(h); }
  const hp = pages.find((h) => pageHours(h, v)); const t = hp ? htmlToText(hp) : htmlToText(f);
  const n = looksLikeVenue(v.name, t, v.website), a = addressOnPage(t, v.address);
  if (n || a) { if (n) named++; if (a) addr++; } else { neither++; bad.push(`${v.name} | ${v.website} | site ${v.openingHours.slice(0, 28)} | map ${v.mapHours.slice(0, 28)}`); }
}
console.log({ checked: sample.length, pagesNamePlace: named, pagesPrintAddress: addr, neither, unreachable: unreach });
for (const b of bad) console.log('NO EVIDENCE:', b);
