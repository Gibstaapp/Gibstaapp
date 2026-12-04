import { readFileSync } from 'node:fs';
import { htmlToText } from './src/beer/extract.ts';
import { plausibleHours, addressConflict, extractTextHours } from './src/beer/text-hours.ts';
import { extractSiteHours } from './src/beer/site-hours.ts';
import { siteLinks } from './src/beer/site-links.ts';
const SP = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const A = JSON.parse(readFileSync(SP + 'beer-live.json', 'utf8')), B = JSON.parse(readFileSync(SP + 'beer-after4.json', 'utf8'));
const get = async (u: string) => { try { const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GibstaappBot/1.0)' }, signal: AbortSignal.timeout(10000) }); return r.ok ? await r.text() : null; } catch { return null; } };
const nb = new Map(B.venues.map((x: any) => [x.id, x]));
for (const n of ['Chan Seattle', 'Finn Mac', 'Fletcher Bay', "BJ's Restaurant & Brew"]) {
  const v = A.venues.find((x: any) => x.name.includes(n) && x.openingHours && nb.get(x.id) && !(nb.get(x.id) as any).openingHours);
  if (!v) { console.log(n, 'not found'); continue; }
  const front = await get(v.website); if (!front) { console.log(n, 'unreachable now'); continue; }
  const pages: [string, string][] = [[v.website, front]];
  for (const u of siteLinks(front, v.website, 80, 2).slice(0, 8)) { const h = await get(u); if (h) pages.push([u, h]); }
  let said = false;
  for (const [u, h] of pages) {
    const t = htmlToText(h);
    const raw = extractSiteHours(h) ?? extractTextHours(t);
    if (raw) { console.log(n.padEnd(14), 'raw', raw.slice(0, 50), '| plausible', plausibleHours(raw), '| addrConflict', addressConflict(t, v.address), '| venue addr', v.address, '|', u.slice(0, 45)); said = true; break; }
  }
  if (!said) console.log(n, 'no page gives hours now; stored was:', v.openingHours.slice(0, 40));
}
