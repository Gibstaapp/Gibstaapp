import { readFileSync } from 'node:fs';
import { htmlToText } from './src/beer/extract.ts';
import { pageHours } from './src/beer/text-hours.ts';
import { siteLinks } from './src/beer/site-links.ts';
const S = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const d = JSON.parse(readFileSync(S + 'beer-live.json', 'utf8'));
const UA = 'Mozilla/5.0 (compatible; GibstaappBot/1.0; +https://gibstaapp.github.io/Gibstaapp/)';
const get = async (u: string) => { try { const r = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(8000) }); return r.ok ? (await r.text()).slice(0, 600000) : null; } catch { return null; } };
for (const name of ["Kennedy's Karne", 'Crafted Selections']) {
  const v = d.venues.find((x: any) => x.name.includes(name) && x.website);
  console.log('\n##', v.name, '| address:', v.address, '|', v.city, '| site:', v.website);
  const front = await get(v.website);
  const shop: [string, string][] = [[v.website, front!]];
  const more = siteLinks(front!, v.website, 80, 2).filter((u) => /contact|location|hours|visit|find-?us|about|store-?info/i.test(u)).slice(0, 2);
  for (const u of more) { const h = await get(u); if (h) shop.push([u, h]); }
  for (const [u, h] of shop) {
    const withAddr = pageHours(h, v), noAddr = pageHours(h);
    const flat = htmlToText(h).replace(/\s+/g, ' ');
    const addrs = [...flat.matchAll(/\b\d{2,5}\s+(?:[NSEW]\.?\s+)?[A-Z0-9][A-Za-z0-9]+(?:\s+[A-Z][a-z]+)?\s+(?:St|Street|Ave|Avenue|Blvd|Boulevard|Rd|Road|Dr|Drive|Way|Ln|Lane|Hwy|Pkwy|Parkway)\b/g)].map((m) => m[0]);
    console.log(' page', u.slice(0, 70), '| withAddress:', withAddr?.slice(0, 40) ?? null, '| noAddress:', noAddr?.slice(0, 40) ?? null, '| street addresses on page:', [...new Set(addrs)].slice(0, 4));
  }
}
