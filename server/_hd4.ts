import { htmlToText } from './src/beer/extract.ts';
import { extractTextHours } from './src/beer/text-hours.ts';
const UA = 'Mozilla/5.0 (compatible; GibstaappBot/1.0; +https://gibstaapp.github.io/Gibstaapp/)';
const urls: Record<string, string> = {
  Canyon: 'http://www.cynclub.com/',
  Majorette: 'https://www.barmajorette.com/',
  CommonTheory: 'http://commontheorysd.com/',
  BeachShack: 'https://hoteldel.com/restaurant-coronado/beach-shack',
  Eastbound: 'https://eastboundbarandgrill.com/',
  CorkStem: 'http://www.corkandstemsd.com/pages/contact-us',
};
for (const [n, u] of Object.entries(urls)) {
  const r = await fetch(u, { headers: { 'User-Agent': UA } }).catch(() => null);
  if (!r) { console.log(n, 'fetch failed'); continue; }
  const text = htmlToText((await r.text()).slice(0, 600000));
  const flat = text.replace(/\s+/g, ' ');
  const i = flat.search(/(?:hours|open)[^.]{0,70}?\d{1,2}(?::\d{2})?\s*(?:am|pm)/i);
  console.log('\n##', n, '| result:', extractTextHours(text));
  console.log(flat.slice(Math.max(0, i - 40), i + 480));
}
