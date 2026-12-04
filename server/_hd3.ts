import { readFileSync, writeFileSync } from 'node:fs';
import { readSite } from './src/beer/site-fetch.ts';
import { htmlToText } from './src/beer/extract.ts';
const S = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const d = JSON.parse(readFileSync(S + 'beer-live.json', 'utf8'));
const rows = JSON.parse(readFileSync(S + 'hd-rows.json', 'utf8')).filter((r: any) => r.status === 'ok' && !r.hours);
const byName = new Map(d.venues.map((v: any) => [v.name + '|' + v.website, v]));
const HR = /(?:hours|open|mon|tue|wed|thu|fri|sat|sun)[^.]{0,70}?\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)\s*(?:-|–|—|to|until|till|\/)\s*(?:\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)|close|late|midnight)/i;
const out: any[] = [];
let i = 0;
async function worker() {
  while (i < rows.length) {
    const r = rows[i++];
    const v: any = byName.get(r.name + '|' + r.site);
    if (!v) continue;
    const texts: [string, string][] = [];
    const res = await readSite(v, async (u, init) => { const x = await fetch(u, init); try { const c = x.clone(); const ct = c.headers.get('content-type') ?? ''; if (ct.includes('html')) texts.push([u, htmlToText((await c.text()).slice(0, 600000))]); } catch {} return x; }, { pageMs: 8000 });
    let hit: [string, string] | null = null;
    for (const [u, t] of texts) { const m = HR.exec(t); if (m) { hit = [u, t.slice(Math.max(0, m.index - 50), m.index + 260).replace(/\s+/g, ' ')]; break; } }
    out.push({ name: r.name, kind: r.kind, pages: texts.length, hours: res.openingHours ?? null, hit });
  }
}
await Promise.all(Array.from({ length: 4 }, worker));
writeFileSync(S + 'hd3.json', JSON.stringify(out, null, 1));
let withText = 0;
for (const o of out) { if (o.hit) withText++; console.log(o.hit ? '+' : 'x', o.name.slice(0, 28).padEnd(28), o.pages, o.hit ? o.hit[0].slice(0, 50) + ' :: ' + o.hit[1] : ''); }
console.log({ read: out.length, withHoursLikeText: withText });
