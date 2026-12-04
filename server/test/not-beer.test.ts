import { describe, expect, it } from 'vitest';
import { isNotBeer, trimSoftDrink } from '../src/beer/not-beer.ts';
import { parseEuroPrices, parseMenuSections, parsePrices } from '../src/beer/extract.ts';

// Names that were on the live beer page as beer deals (Nov 30).
describe('soft drinks, wine and cocktails are not beer', () => {
  it.each([
    'Water Bottle', 'W WATER BOTTLE', 'BOTTLE SPARKLING WATER', 'Pepsi Can', 'Sunkist Can', 'Pellegrino Can', 'RED BULL', 'Mandarin Jarritos',
    'Mocktail', 'Free AF Paloma Mocktail', 'Zero Proof Michelada', 'Strawberry Nojito', 'Ginger Arnold Palmer', 'Poland Spring Bottle', 'Evian',
    'Mango Lassi', 'Limca', 'Malbec', 'Rosé', 'WHITE', 'Chianti', 'Mezcalitas', 'Virgin Piña Colada', 'Caesar Dressing', 'Kale, spinach, ginger, lemon',
    'ΑΛΦΑ FREE', 'ΑΛΦΑ Χωρίς', 'Βεργίνα Χωρίς Αλκοόλ', 'Beer Fix Ανευ', 'Heineken Free', 'Heineken 0.0', 'Zero-Proof Beer', 'Root Beer',
  ])('%s', (name) => expect(isNotBeer(name)).toBe(true));

  it.each([
    'Left Hand Milk Stout', 'Kentucky Cocoa Porter (Imperial Porter, KY, 8%)', 'Japanese Matcha Beer', 'Sloop Juice IPA', 'Coopers Sparkling Ale',
    'Bourbon Barrel Stout', 'House Lager', 'Drafts', 'Bottles', 'Stone Pale Ale 2.0', 'Chimay Rouge', 'Guinness', 'Red Stripe', 'Belgian White',
    'Coney Island Mermaid', 'Blue Point Toasted', 'Gluten Free Lager', 'Νήσος Χωρίς Γλουτένη', 'ΜΑΜΟΣ', 'Citra, Mosaic, Simcoe IPA',
  ])('keeps %s', (name) => expect(isNotBeer(name)).toBe(false));

  it('judges a bare container by what was listed before it', () => {
    expect(isNotBeer('To Go', 'Coke, Diet Coke, Sprite Dine-in Fountain Drinks $2.95 Cans To Go $1.50')).toBe(true);
    expect(isNotBeer('Oz Can', 'Water Bottle $ 1.99 Add to cart Coca Cola - 12 Oz Can $ 2.99')).toBe(true);
    expect(isNotBeer('Bottles', 'Happy Hour $5 Drafts $4 Bottles $4')).toBe(false);
  });
  it('keeps the beer half of "Mocktail and Drafts"', () => {
    expect(trimSoftDrink('Mocktail and Drafts')).toBe('Drafts');
  });
  it('the menu readers skip them', () => {
    expect(parsePrices('Beverages Water Bottle $1.99 Add to cart', false)).toEqual([]);
    expect(parsePrices('ICED TEA $3 BOTTLE SPARKLING WATER $6 BOTTLE SPRING WATER $6', false)).toEqual([]);
    const s = parseMenuSections('Draft Beer\nRed Bull $6\nMocktail $12\nLeft Hand Milk Stout $8\nStone IPA $7');
    expect(s.beer.map((p) => p.item)).toEqual(['Left Hand Milk Stout', 'Stone IPA']);
    expect(parseEuroPrices('ΑΛΦΑ FREE 330ml 2,30 €', false)).toEqual([]);
  });
});

describe('cocktails and offer lines seen in the first overnight run', () => {
  it.each(['Mink Julep', 'Bottomless Bloody Marys*', 'BEACHCOMBER —', 'VOLCANO —', 'Make it a Pitcher for'])('%s is not a beer', (n) => { expect(isNotBeer(n)).toBe(true); });
  it.each(['Hazy IPA', 'Mint Julep Sour Ale', 'Pilsner - 16oz', 'Bloody Mary Gose'])('%s stays a beer', (n) => { expect(isNotBeer(n)).toBe(false); });
});

describe('sparkling wine, rosé, juice and cocktails found in a sample of the live data (the accented "é" and plurals broke \b)', () => {
  it.each(['Brotte 2025 Tavel Rosé / Southern Rhône', 'Wycliffe Brut, France', 'Cava Brut', 'Brut', 'Opera Prima Brut CA', 'Mouillard Crémant de Bourgogne Brut 2024', 'Berlucchi 61 Franciacorta Extra Brut', 'JUICES', 'Mojitos', 'Gin & Lychee', 'German Gilabert Rosé Cava', 'Kendall Jackson Brut Cuvee'])('%s is not a beer', (n) => { expect(isNotBeer(n)).toBe(true); });
  it.each(['Brut IPA', 'Rum Barrel Porter', 'Kronenbourg 1664 Blanc', 'Alhambra Reserva 1925', 'Ginger Wheat Ale', 'Rosé Gose', 'Guinness Stout'])('%s stays a beer', (n) => { expect(isNotBeer(n)).toBe(false); });
});

describe('spirits, champagne, vintage wine and alcohol-free items found by the 60-price audit', () => {
  it.each(['Hair of The Wolf whiskey shot', 'Chandon bottle', 'Heinken 00', "Nero D'avola Sicilia 2020", 'White Lotus Makgeolli', 'Jameson Caskmates IPA Edition', 'Fix Anef', 'Moët & Chandon'])('%s is not a beer', (n) => { expect(isNotBeer(n)).toBe(true); });
  it.each(['Bourbon Barrel Stout', 'Whiskey Barrel Aged Porter', '2023 Imperial Stout', 'Guinness 0.0 Pint'.replace('0.0 ', ''), 'Heineken', 'Founders KBS 2022 Stout'])('%s stays a beer', (n) => { expect(isNotBeer(n)).toBe(false); });
});

describe('size lines and headings read as item names (60-price audit)', () => {
  it.each(['12 oz can', '(16 oz can) 7.1 ABV Queens, NY', 'Draft Beer Price', 'IPA and Golden Ale flavors', '16 oz bottle'])('%s is not a beer', (n) => { expect(isNotBeer(n)).toBe(true); });
  it.each(['Brooklyn Lager Price', 'Peroni Price', '12oz PBR', '16oz Hazy IPA', '12 oz Pilsner', 'Pilsner - 16oz', 'Drafts', 'Stone IPA'])('%s stays a beer', (n) => { expect(isNotBeer(n)).toBe(false); });
});

describe('items found in live data that were not beer (audit of 2 Dec 2026)', () => {
  it.each(['Polland Spring', 'Orange Crush Can', 'Grape Crush Can', 'Brisk Can', 'Dr Br. Cream Can', 'Stella Rosa', 'Matua Sauv Blanc / New Zealand 68 15 19',
    'Can Drinks', 'Take', 'Chips', 'Corkage per can', 'Per bottle', 'Arrowhead 20oz Plastic Bottle', 'Aero Club Annual Beer Pong Tournament', 'Beer of the Month get', 'Can add', 'Add-ons'])('%s is not beer', (n) => {
    expect(isNotBeer(n)).toBe(true);
  });
  it.each(['KCBC Vicious Crush', 'Arizona Wilderness Refuge IPA', 'Draft Beer', 'Pint', 'Miller Lite', 'Chardonnay Barrel Aged Ale', 'Crush Hazy IPA', 'Stella Artois'])('%s stays beer', (n) => {
    expect(isNotBeer(n)).toBe(false);
  });
});

// Discounts and add-ons that live data showed as regular beer prices (found by the UI sweep and a scan of stored reads, Dec 4 2026).
describe('a "$N off" or an add-on is never a beer price', () => {
  it.each([
    ['Draft Beer', 'Draft Beer $2 off draft beer 7'],
    ['Member Monday', 'Member Monday: $2 Off Beers for Members All Day December 14, 2026'],
    ['ALL DAY SUNDAY', 'ALL DAY SUNDAY $2 OFF ALL COCKTAILS, BEER & WINE $1 Pool EveryDay'],
    ['Tuesday', "Tuesday - $2 off Tito's cocktails ALL DAY! Wednesday - $7 Pacifico ALL DAY!"],
    ['Available Until 5pm', 'Available Until 5pm $2 Off Resident Tap Beer $ 5.50 - $ 6.50'],
    ['(add 7oz Sidecar of Modelo Especial', '(add 7oz Sidecar of Modelo Especial $3) $ 10'],
    ['Add Any 5 oz Beer', 'Add Any 5 oz Beer $2.25 GROWLERS/CROWLERS'],
  ])('%s is not beer', (item, snippet) => { expect(isNotBeer(item, snippet)).toBe(true); });
  it.each([
    ['Draft Beer', 'Draft Beer $6 Pint $5 off your first visit'],
    ['Modelo', 'Modelo $5 Pacifico $5 $2 off any pitcher'],
    ['Pacifico', 'Wednesday - $7 Pacifico ALL DAY!'],
  ])('%s with a real price stays beer', (item, snippet) => { expect(isNotBeer(item, snippet)).toBe(false); });
});

it('"Off Color Brewing" is a brewery, not a discount', () => {
  expect(isNotBeer('Ireland, Stout 4.2%', 'Ireland, Stout 4.2% $ 9.50 Off Color Brewing Apex Predator')).toBe(false);
  expect(isNotBeer('apex predator', 'apex predator $ 9 Off Color \ Saison')).toBe(false);
});

describe('a price over $16 with no sign of a beer is not a beer price', () => {
  it.each([
    ['Espresso Martini', 'Espresso Martini $25.00 Tito\'s Vodka, Kahlua', 25],
    ['Charcuterie Board', 'Charcuterie Board $33 Chef\'s Selection of Seasonal Cheeses', 33],
    ['The Garden', 'The Garden $22.00 Condesa Prickly Pear Gin, Fresh Basil', 22],
  ])('%s', (item, snippet, price) => { expect(isNotBeer(item, snippet, price)).toBe(true); });
  it.each([
    ['Hazy IPA 4-pack', 'Hazy IPA 4-pack $18', 18],
    ['Stone IPA', 'Stone IPA $17', 17],
    ['Pitcher of Bud', 'Pitcher of Bud $18', 18],
    ['Russian Imperial', 'Russian Imperial 22oz $19', 19],
    ['Modelo', 'Modelo $7', 7],
  ])('%s stays', (item, snippet, price) => { expect(isNotBeer(item, snippet, price)).toBe(false); });
});
