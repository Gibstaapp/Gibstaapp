import { readFileSync } from 'node:fs';
import { htmlToText } from './src/beer/extract.ts';
import { pageHours, addressOnPage, addressKey } from './src/beer/text-hours.ts';
import { siteLinks } from './src/beer/site-links.ts';
const SP = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const B = JSON.parse(readFileSync(SP + 'beer-after5.json', 'utf8'));
const page = (u: string) => { try { const y = new URL(u); return y.hostname.replace(/^www\./, '') + y.pathname.replace(/\/+$/, ''); } catch { return ''; } };
const g = new Map<string, any[]>();
for (const x of B.venues) { if (!x.openingHours || !x.website || x.hoursFrom !== 'site') continue; const k = page(x.website) + '|' + x.openingHours; g.set(k, [...(g.get(k) ?? []), x]); }
const get = async (u: string) => { try { const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GibstaappBot/1.0)' }, signal: AbortSignal.timeout(10000) }); return r.ok ? await r.text() : ''; } catch { return ''; } };
for (const v of g.values()) {
  if (new Set(v.filter((x) => x.address).map((x) => addressKey(x.address))).size < 2) continue;
  console.log('GROUP', v.map((x) => x.name.slice(0, 18) + ' @' + x.address).join(' ; '));
  for (const x of v) {
    const f = await get(x.website); const pages = [f]; for (const u of siteLinks(f, x.website, 80, 2).slice(0, 6)) pages.push(await get(u));
    const hp = pages.find((h) => h && pageHours(h, x)); const t = hp ? htmlToText(hp) : '';
    const own = !!t && addressOnPage(t, x.address); const sis = v.filter((s) => s !== x && addressKey(s.address) !== addressKey(x.address) && !!t && addressOnPage(t, s.address)).length;
    console.log('   ', x.name.slice(0, 22).padEnd(22), 'hours page found', !!hp, '| own addr on page', own, '| sister addrs on page', sis);
  }
}
