import { htmlToText } from './src/beer/extract.ts';
const f = async (u: string) => { const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GibstaappBot/1.0)' } }); return r.ok ? htmlToText(await r.text()).replace(/\s+/g, ' ') : 'HTTP ' + r.status; };
for (const u of ['http://northparkbeerco.com', 'http://northparkbeerco.com/hours', 'http://northparkbeerco.com/locations']) { const t = await f(u); const i = t.search(/hours/i); console.log(u, '|', t.length, '|', i >= 0 ? t.slice(Math.max(0, i - 120), i + 420) : t.slice(0, 200)); }
