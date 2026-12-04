import { htmlToText } from './src/beer/extract.ts';
import { extractTextHours } from './src/beer/text-hours.ts';
const UA = 'Mozilla/5.0 (compatible; GibstaappBot/1.0; +https://gibstaapp.github.io/Gibstaapp/)';
const r = await fetch('http://www.cynclub.com/', { headers: { 'User-Agent': UA } });
const text = htmlToText((await r.text()).slice(0, 600000));
const flat = text.replace(/&amp;/g, '&').replace(/\s+/g, ' ');
console.log('length', flat.length);
const PLACE_HOURS = /\b(?!(?:Business|Store|Opening|Our|Regular|Bar|Normal|Open|Taproom|Tasting|Hours|Today|Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)\b)([A-Z][A-Za-z']+(?: [A-Z][A-Za-z']+)?) Hours\b/g;
console.log('PLACE_HOURS', [...flat.matchAll(PLACE_HOURS)].map((m) => m[1]));
console.log('vary', /\bhours\s+(?:may\s+|can\s+|will\s+)?(?:vary|differ)\b/i.test(flat));
const i = flat.search(/opening hours/i);
console.log('before:', JSON.stringify(flat.slice(Math.max(0, i - 60), i + 30)));
console.log('headings', [...flat.matchAll(/\bhours\b/gi)].map((m) => flat.slice(Math.max(0, m.index! - 25), m.index! + 12)));
// try the block itself cut from the heading on
console.log('from heading:', extractTextHours(flat.slice(i)));
console.log('whole:', extractTextHours(flat));
