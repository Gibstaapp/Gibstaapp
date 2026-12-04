import { readFileSync } from 'node:fs';
import { htmlToText } from './src/beer/extract.ts';
import { pageHours, extractTextHours } from './src/beer/text-hours.ts';
import { siteLinks } from './src/beer/site-links.ts';
const S = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const d = JSON.parse(readFileSync(S + 'beer-live.json', 'utf8'));
const UA = 'Mozilla/5.0 (compatible; GibstaappBot/1.0; +https://gibstaapp.github.io/Gibstaapp/)';
const get = async (u: string) => { try { const r = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(8000) }); return r.ok ? (await r.text()).slice(0, 600000) : null; } catch { return null; } };
for (const name of ['Whistle Stop', 'Clubhouse at Torrey', 'Crafted Selections', 'Hills Wine', 'San Diego Wine & Beer', 'BoBar Liquor II', 'Victory Liquors', 'Bine & Vine']) {
  const v = d.venues.find((x: any) => x.name.includes(name) && x.website);
  if (!v) { console.log('no venue', name); continue; }
  const home = await get(v.website);
  if (!home) continue;
  const pages: [string, string][] = [[v.website, home]];
  for (const u of siteLinks(home, v.website, 80, 2).filter((u) => v.kind === 'store' ? /contact|location|hours|visit|find-?us|about|store-?info/i.test(u) : true).slice(0, v.kind === 'store' ? 2 : 9)) { const h = await get(u); if (h) pages.push([u, h]); }
  for (const [u, h] of pages) {
    const r = pageHours(h, v);
    if (!r) continue;
    const flat = htmlToText(h).replace(/\s+/g, ' ');
    const i = flat.search(/(?:hours|open)[^.]{0,60}?\d{1,2}(?::\d{2})?\s*(?:am|pm)/i);
    console.log('\n##', v.name, '(' + v.kind + ')', '| OSM:', v.openingHours ?? 'none', '\n   page:', u.slice(0, 80), '\n   got :', r.slice(0, 90), '\n   text:', flat.slice(Math.max(0, i - 50), i + 330));
    break;
  }
}
