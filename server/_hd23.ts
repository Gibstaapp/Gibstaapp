import { readFileSync, writeFileSync } from 'node:fs';
import { htmlToText } from './src/beer/extract.ts';
import { pageHours } from './src/beer/text-hours.ts';
import { siteLinks } from './src/beer/site-links.ts';
import { looksLikeVenue, anyTraceOfVenue } from './src/beer/hints.ts';
const SP = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const B = JSON.parse(readFileSync(SP + 'beer-after4.json', 'utf8'));
const inSD = (x: any) => x.lat > 32.5 && x.lat < 33.3 && x.lng > -117.45 && x.lng < -116.8;
const pool = B.venues.filter(inSD).filter((x: any) => x.website && !x.openingHours);
let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const sample = [...pool].sort(() => rnd() - 0.5).slice(0, 60);
const get = async (u: string) => { try { const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GibstaappBot/1.0)' }, signal: AbortSignal.timeout(10000) }); return { s: r.status, t: r.ok ? (await r.text()).slice(0, 500000) : '' }; } catch { return { s: 0, t: '' }; } };
const tally: Record<string, number> = {}; const rows: string[] = [];
const HOURTEXT = /\b(?:hours|open(?:ing)?|mon(?:day)?|sun(?:day)?)\b[^.]{0,60}\d{1,2}(?::\d\d)?\s*(?:am|pm)/i;
for (const v of sample) {
  const f = await get(v.website); let c: string;
  if (f.s === 403 || f.s === 429) c = 'refused';
  else if (!f.t) c = f.s === 0 ? 'unreachable' : 'http-' + f.s;
  else {
    const txt = htmlToText(f.t);
    if (v.websiteSource === 'overture' && !looksLikeVenue(v.name, txt, v.website)) c = 'wrong-site';
    else {
      const pages = [f.t]; for (const u of siteLinks(f.t, v.website, 80, 2).slice(0, 6)) { const g = await get(u); if (g.t) pages.push(g.t); }
      const got = pages.map((h) => pageHours(h, v)).find(Boolean);
      const all = pages.map((h) => htmlToText(h)).join(' ');
      c = got ? 'PARSES-NOW' : txt.length < 400 ? 'js-or-empty' : HOURTEXT.test(all) ? 'has-hour-text-unparsed' : 'no-hours-on-site';
    }
  }
  tally[c] = (tally[c] || 0) + 1; rows.push(`${c.padEnd(24)} ${v.name.slice(0, 28).padEnd(28)} ${v.website.slice(0, 50)}`);
}
console.log(pool.length, 'places with website, no hours (SD). Sample 60:', tally);
console.log(rows.filter((r) => /unparsed|PARSES/.test(r)).join('\n'));
writeFileSync(SP + 'sample60.txt', rows.join('\n'));
