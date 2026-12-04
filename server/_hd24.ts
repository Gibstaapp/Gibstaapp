import { htmlToText } from './src/beer/extract.ts';
import { siteLinks } from './src/beer/site-links.ts';
const get = async (u: string) => { try { const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GibstaappBot/1.0)' }, signal: AbortSignal.timeout(10000) }); return r.ok ? (await r.text()).slice(0, 500000) : ''; } catch { return ''; } };
const HOURTEXT = /\b(?:hours|open(?:ing)?|mon(?:day)?|sun(?:day)?)\b[^.]{0,60}\d{1,2}(?::\d\d)?\s*(?:am|pm)/i;
for (const u of ['http://www.karlstrauss.com', 'https://www.thegartenbaypark.com', 'http://tavern.belchingbeaver.com', 'http://www.birdrockfinewine.com', 'http://carlsbadbrewsupply.com']) {
  const f = await get(u); const pages = [f]; for (const l of siteLinks(f, u, 80, 2).slice(0, 6)) pages.push(await get(l));
  for (const h of pages) { const t = htmlToText(h).replace(/\s+/g, ' '); const m = HOURTEXT.exec(t); if (m) { console.log(u.slice(0, 40).padEnd(40), '|', t.slice(Math.max(0, m.index - 40), m.index + 170)); break; } }
}
