import { readFileSync } from 'node:fs';
const B = JSON.parse(readFileSync('C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/beer-after8.json', 'utf8'));
const vs = B.venues.filter((x: any) => /restaurants\.applebees\.com/.test(x.website || '') && x.openingHours).slice(0, 4);
for (const v of vs) {
  const r = await fetch(v.website, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GibstaappBot/1.0)' } }); const h = r.ok ? await r.text() : '';
  const ld = [...h.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  let found = '';
  for (const s of ld) { try { const j = JSON.parse(s); const o = (Array.isArray(j) ? j : j['@graph'] ?? [j]).find((x: any) => x?.address || x?.openingHoursSpecification || x?.openingHours); if (o) found = JSON.stringify({ street: o.address?.streetAddress, oh: !!(o.openingHoursSpecification || o.openingHours) }); } catch { /* skip */ } }
  console.log(v.address, '|', r.status, '| ld blocks', ld.length, '|', found.slice(0, 120));
}
