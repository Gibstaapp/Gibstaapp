import { readFileSync } from 'node:fs';
import { htmlToText } from './src/beer/extract.ts';
import { pageHours, addressOnPage, pageAddressKeys } from './src/beer/text-hours.ts';
import { siteLinks } from './src/beer/site-links.ts';
const B = JSON.parse(readFileSync('C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/beer-after8.json', 'utf8'));
const get = async (u: string) => { try { const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GibstaappBot/1.0)' } }); return r.ok ? await r.text() : ''; } catch { return ''; } };
for (const v of B.venues.filter((x: any) => x.name === 'Duck Foot Brewing' && x.openingHours)) {
  console.log('\n', v.address, '| website', v.website, '| source', v.source, '| flag', v.hoursFrom, v.hoursAddrOk);
  const f = await get(v.website); const pages: [string, string][] = [[v.website, f]]; for (const u of siteLinks(f, v.website, 80, 2).slice(0, 8)) pages.push([u, await get(u)]);
  for (const [u, h] of pages) { if (!h || !pageHours(h, v)) continue; const t = htmlToText(h); console.log('   hours page', u.slice(0, 60), '| own addr', addressOnPage(t, v.address), '| addresses on page', [...pageAddressKeys(t)].join(' ; ').slice(0, 90)); }
}
