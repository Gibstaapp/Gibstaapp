import { describe, expect, it } from 'vitest';
import { isNotBeer } from '../src/beer/not-beer.ts';
import { parsePrices } from '../src/beer/extract.ts';
import { hasBeerSignal } from '../src/beer/site-docs.ts';

/**
 * Found by reading 25 random prices the on-demand reader produced for Seattle (Dec 2026): about a third were not beer.
 * Each case is the item and the text it was read from, exactly as it came off a real menu.
 */
const NOT_BEER: [string, string][] = [
  ['Sober Carpenter Red Ale NA', 'Sierra Nevada Hazy IPA NA $6 Sober Carpenter Red Ale NA $8 2 Towns Pineapple Cider NA $6 Zentopia CBD Seltzer '],
  ['IPA NA', 'Best Day Kolsch NA $4 Best Day Galaxy Ripple WC IPA NA $6 Sierra Nevada Hazy IPA NA $6 Sober Carpenter Red Ale'],
  ['The Harvest Sour', 'The Harvest Sour $14.00 Ketel One Vodka, cranberry, fresh lime sour, fee foam and topped with cinnamon dust'],
  ['After School Special', 'After School Special $7.00 Chilled espresso, Madagascar vanilla, cream, sparkling water'],
  ['CUEVA NUEVA VERMUT', 'CUEVA NUEVA VERMUT $12 on the rocks with an olive and orange'],
  ['4.5% ALC', '4.5% ALC $ 7.50 $ 7.50'],
  ['House White', 'House White $13.00 rotating selection'],
  ['Coors light & clamato', 'Coors light & clamato $ 7 COCKTAILS'],
  ['Channel Marker Pear', 'Channel Marker Pear $8.00 WA, Pear Cider, 6.5%'],
  // Second batch of 25: bar menus that mix beer, spirits and wine.
  ['Jameson Cold Brew', 'Jameson Black Barrel $13.00 Jameson Cold Brew $8.00 Jameson IPA Cask $10.00'],
  ['Whites', 'Columbia Crest Merlot $ 11 / $ 32 Whites $ 8 / $ 26 Canyon Road Chardonnay $ 8 / $ 26'],
  ['Classic Flight', 'Classic Flight $15: Golden Pilsner, Sky Hazy Pale Ale, Lush IPA, Summer Pale Ale, Extra Lush Triple'],
  ['8oz POUR', '8oz POUR - $12 COCKTAILS'],
];
const BEER: [string, string][] = [
  ['Black Raven Pilsner', 'Black Raven Pilsner $10 Crisp, Light Citrus, Hops'],
  ['Rainer Tall Boy', 'Rainer Tall Boy $ 5 $ 7'],
  ['HH Michelob Ultra', 'HH Michelob Ultra $6.00/Draft Smooth, cold, and ultra easy to drink'],
  ['Bodhizafa', 'Bodhizafa $ 7 $ 4'],
  ['Pinkus Organic', 'Pinkus Organic $10 German Pilsner, 5%, 16.9oz.'],
  ['Negra Modelo', 'Negra Modelo $8.00 Bizarre Dark Table Top'],
  ['Bale Breaker Five Star Dive', 'Bale Breaker Five Star Dive $8.00 WA, Lager, 4.1%'],
  ['Reuben\'s IPA', 'Reuben\'s IPA $5.50 $7.50'],
  ['Corona', 'Corona $5 Dos Equis Lager $5'],
  ['Rainier', 'Rainier $5 DOMESTIC BOTTLE'],
  ['Silver City Hefeweizen', 'Silver City Hefeweizen $10 Unfiltered Bavarian Style'],
  ['Michelob Ultra', 'Michelob Ultra $10 Low Carb, Light Lager'],
  ['Hazy IPA', 'Hazy IPA $8 Citra, Mosaic, oat cream, 6.8%'],
  ['Draft Beers', 'HAPPY HOUR DAILY 4:00PM - 6:00PM Wells $5 Draft Beers $5 Rainer or PBR Tallboy $4 House Wine $6 Slushies $'],
];

describe('things that read as a beer price but are not', () => {
  it.each(NOT_BEER)('%s is not beer', (item, snippet) => {
    expect(isNotBeer(item, snippet)).toBe(true);
  });
  it.each(BEER)('%s is beer', (item, snippet) => {
    expect(isNotBeer(item, snippet)).toBe(false);
  });
  it('"NA" only counts as a capital-letter mark, not inside ordinary words', () => {
    expect(isNotBeer('Banana Wheat', 'Banana Wheat $7')).toBe(false);
    expect(isNotBeer('Nacho Lager', 'Nacho Lager $6')).toBe(false);
  });
});

describe('the menu-section reader needs a beer signal (it runs past the end of a beer section on mixed menus)', () => {
  it('rejects spirits, wine, sake and cocktails it finds under a beer heading', () => {
    expect(hasBeerSignal('Dickel Rye', 'Fort Lawton $16.00 Dickel Rye $9.00 Espolon Blanco')).toBe(false);
    expect(hasBeerSignal('No-groni', 'No-groni $15.00 giffard apertif, wilderton citrus, pathfinder')).toBe(false);
    expect(hasBeerSignal('Whites', 'Whites $ 8 / $ 26 Canyon Road Chardonnay $ 8 / $ 26')).toBe(false);
    expect(hasBeerSignal('Fruit forward and balanced', 'fruit forward and balanced $14 4oz | $27 8oz | $75 bottle white lotus')).toBe(false);
  });
  it('accepts a beer by its name, its style, a brand, or the description after its price', () => {
    expect(hasBeerSignal('Mannys Pale', 'Mannys Pale $9.00 Pale Ale – 5.4% ABV | Georgetown Brewing (Seattle, WA)')).toBe(true);
    expect(hasBeerSignal('Negra Modelo', 'Negra Modelo $8.00 Bizarre Dark Table Top')).toBe(true);
    expect(hasBeerSignal('Pinkus Organic', 'Pinkus Organic $10 German Pilsner, 5%, 16.9oz.')).toBe(true);
    expect(hasBeerSignal('Bale Breaker Five Star Dive', 'Bale Breaker Five Star Dive $8.00 WA, Lager, 4.1%')).toBe(true);
    expect(hasBeerSignal('Black Raven Pilsner', 'Black Raven Pilsner $10 Crisp, Light Citrus, Hops')).toBe(true);
    expect(hasBeerSignal('Rainer', 'Rainer $5 DOMESTIC BOTTLE')).toBe(true);
  });
  it('accepts a beer that sits next to other beers, and a misspelt brand', () => {
    expect(hasBeerSignal('Georgetown Mannys', 'Georgetown Mannys $7/$20 Georgetown Bodhizafa IPA $7/$20')).toBe(true);
    expect(hasBeerSignal('Guiness', 'Guiness $6 High Noon Seltzer $7')).toBe(true);
  });
  it('rejects food the section reader ran into (real Redwing Bar menu)', () => {
    expect(hasBeerSignal('Onion Rings', 'Onion Rings $9.00 BURGERS')).toBe(false);
    expect(hasBeerSignal('Que Rico Nacho', 'Que Rico Nacho $15.00 house chips made to order, spicy queso, shredded lettuce, black bean')).toBe(false);
    expect(hasBeerSignal('SMALL BASKET CASE', 'SMALL BASKET CASE $5.00 fries / tots / onion rings your choice of sauce')).toBe(false);
  });
  it('a wine bottle or an ABV on a sake list is not enough on its own', () => {
    expect(hasBeerSignal('Fruit forward and balanced', 'thousand cranes Junmai, ABV 14.5% fruit forward and balanced $14 4oz | $27 8oz | $75 bottle white lotus')).toBe(false);
  });
});

describe('a heading glued to a name', () => {
  it('"SPECIALS-- Rainer Tall Boys" is a Rainer Tall Boy deal', () => {
    const [first] = parsePrices('HAPPY HOUR DRINK SPECIALS-- Rainer Tall Boys $5.00/16oz Classic Pacific Northwest lager in a big 16oz can', true);
    expect(first?.item).toBe('Rainer Tall Boys');
  });
});
