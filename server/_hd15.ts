import { readFileSync } from 'node:fs';
import { htmlToText } from './src/beer/extract.ts';
import { addressConflict, pageHours } from './src/beer/text-hours.ts';
import { siteLinks } from './src/beer/site-links.ts';
const S = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const d = JSON.parse(readFileSync(S + 'beer-live.json', 'utf8'));
const UA = 'Mozilla/5.0 (compatible; GibstaappBot/1.0; +https://gibstaapp.github.io/Gibstaapp/)';
const get = async (u: string) => { try { const r = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(8000) }); return r.ok ? (await r.text()).slice(0, 600000) : null; } catch { return null; } };
const A = /\b(\d{2,6})\s+(?:(?:North|South|East|West|[NSEW])\.?\s+)?[A-Za-z0-9][A-Za-z0-9.']*(?:\s+[A-Za-z0-9][A-Za-z0-9.']*){0,3}?\s+(?:St|Street|Ave|Avenue|Blvd|Boulevard|Rd|Road|Dr|Drive|Way|Ln|Lane|Hwy|Pkwy|Parkway|Pl|Place|Ct|Court)\b/gi;
for (const name of ['Stoup', 'Black Raven', "5 O'Clock Somewhere", 'Sloop Tavern', 'Trailbend', 'Groundswell', 'True North', 'Uli']) {
  const v = d.venues.find((x: any) => x.name.includes(name) && x.website);
  const front = await get(v.website);
  const pages: [string, string][] = [[v.website, front!]];
  for (const u of siteLinks(front!, v.website, 80, 2).slice(0, 9)) { const h = await get(u); if (h) pages.push([u, h]); }
  let shown = false;
  for (const [u, h] of pages) {
    const raw = pageHours(h);           // no venue: what the page says, ungated
    if (!raw) continue;
    const text = htmlToText(h).replace(/\s+/g, ' ');
    const addrs = [...new Set([...text.matchAll(A)].map((m) => m[0]))].slice(0, 5);
    console.log(`${v.name.padEnd(30)} venue addr: ${String(v.address).slice(0, 36).padEnd(36)} | gate says conflict=${addressConflict(text, v.address)} | page addrs: ${JSON.stringify(addrs)} | ${u.slice(0, 50)}`);
    shown = true; break;
  }
  if (!shown) console.log(v.name, 'no page gave hours');
}
