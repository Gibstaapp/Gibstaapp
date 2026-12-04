import { htmlToText } from './src/beer/extract.ts';
import { looksLikeVenue, domainIsName } from './src/beer/hints.ts';
const UA = 'Mozilla/5.0 (compatible; GibstaappBot/1.0)';
const cases: [string, string][] = [['Societe Brewing Old Town','https://www.societebrewing.com'],['Bolt Brewery & Beer Garden','https://www.boltbrewery.com'],['Eppig Brewing La Jolla Bierhaus','https://www.eppigbrewing.com'],["Wild Wooly's Saloon",'http://www.wildwoollys.com'],['Lostabbeychurch','http://lostabbey.com'],['The Still by Cutwater Spirits','http://www.cutwaterspirits.com'],['Level 9 Rooftop Bar','http://www.hotelinsd.com/gaslamp-restaurants'],["Nason's Beer Hall",'https://www.pendry.com'],['Boardwalk Beer Garden','http://zoo.sandiegozoo.org'],['Little Miss Brewing Eastlake','http://www.littlemissbrewing.com']];
for (const [n, u] of cases) {
  let txt = '', st = '';
  try { const r = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12000) }); st = String(r.status); txt = htmlToText(await r.text()); } catch (e: any) { st = 'ERR'; }
  console.log(n.padEnd(34), st, 'chars', String(txt.length).padStart(6), 'domain', domainIsName(u, n), 'looks', looksLikeVenue(n, txt, u));
}
