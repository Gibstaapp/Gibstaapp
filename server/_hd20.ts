import { readFileSync } from 'node:fs';
import { htmlToText } from './src/beer/extract.ts';
import { pageHours, addressOnPage } from './src/beer/text-hours.ts';
import { siteLinks } from './src/beer/site-links.ts';
const SP = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const B = JSON.parse(readFileSync(SP + 'beer-after3.json', 'utf8'));
const get = async (u: string) => { try { const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GibstaappBot/1.0)' }, signal: AbortSignal.timeout(10000) }); return r.ok ? await r.text() : null; } catch { return null; } };
for (const [n, a] of [['Duck Foot', '8920 Kenamar'], ['Duck Foot', '978 N Coast'], ['North Park Beer', '3801 Ingraham'], ['North Park Beer', '3038 University']]) {
  const v = B.venues.find((x: any) => x.name.includes(n) && (x.address || '').startsWith(a));
  const front = await get(v.website); const pages: [string, string][] = [[v.website, front!]];
  for (const u of siteLinks(front!, v.website, 80, 2).slice(0, 8)) { const h = await get(u); if (h) pages.push([u, h]); }
  for (const [u, h] of pages) { const got = pageHours(h, v); if (got) { console.log(n, a, '|', u.slice(0, 55), '| addrOnPage', addressOnPage(htmlToText(h), v.address), '|', got.slice(0, 40)); break; } }
}
