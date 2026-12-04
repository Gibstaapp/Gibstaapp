import { htmlToText } from './src/beer/extract.ts';
import { extractTextHours } from './src/beer/text-hours.ts';
for (const u of ['https://mrbsmeadery.com/', 'https://thelastdropseattle.com/', 'https://oldstove.com/', 'https://rubyscafe.com/']) {
  try {
    const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GibstaappBot/1.0)' }, signal: AbortSignal.timeout(15000) });
    const t = htmlToText(await r.text());
    const i = t.search(/hours|open daily|mon(day)?\b/i);
    console.log(u, r.status, 'len', t.length, 'parsed:', extractTextHours(t), '| near:', i >= 0 ? t.slice(Math.max(0, i - 40), i + 200).replace(/\s+/g, ' ') : 'no hours word');
  } catch (e) { console.log(u, 'ERR', (e as Error).message); }
}
