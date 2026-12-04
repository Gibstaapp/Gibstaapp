import { readFileSync } from 'node:fs';
import { htmlToText } from './src/beer/extract.ts';
import { pageHours, addressOnPage } from './src/beer/text-hours.ts';
import { looksLikeVenue } from './src/beer/hints.ts';
import { siteLinks } from './src/beer/site-links.ts';
const B = JSON.parse(readFileSync('C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/beer-after7.json', 'utf8'));
const v = B.venues.find((x: any) => x.name === 'Local Tide');
console.log(v.name, v.address, v.website, '| mapHours', v.mapHours, '| shown', v.openingHours.slice(0, 40));
const get = async (u: string) => { try { const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GibstaappBot/1.0)' } }); return r.ok ? await r.text() : ''; } catch { return ''; } };
const f = await get(v.website); const pages = [[v.website, f]]; for (const u of siteLinks(f, v.website, 80, 2).slice(0, 8)) pages.push([u, await get(u)]);
for (const [u, h] of pages) { if (!h || !pageHours(h, v)) continue; const t = htmlToText(h); console.log(u.slice(0, 60), '| names place', looksLikeVenue(v.name, t, v.website), '| own address', addressOnPage(t, v.address), '|', /local tide/i.test(t), /aslan/i.test(t)); }
