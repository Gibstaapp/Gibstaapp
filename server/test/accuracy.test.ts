import { describe, expect, it } from 'vitest';
import type { Store } from '@gib/shared';
import { checkIn, earnedBadges, placeBadge, visitsToNext, type VisitLog } from '@gib/shared';
import { parseDays, extractHappyHour, extractSpecials, parseEuroPrices, parseFoodPrices, parseMenuSections, parsePrices, parseTimeRange } from '../src/beer/extract.ts';
import { mergeResults, parseGrams } from '../src/normalize.ts';
import { menuHostLinks, siteLinks } from '../src/beer/websites.ts';
import { repairPackWeight } from '../src/sanitize.ts';

// Real snippets from bar websites that used to produce wrong "beer prices".
describe('beer prices: things that are not a beer price', () => {
  const items = (text: string, hh = false) => parsePrices(text, hh).map((p) => `${p.item} $${p.price}`);
  it('"can" inside American / Mexican / Moroccan is not a can of beer', () => {
    expect(items('Cocktails American Pie $13.00 Apple Pie Whiskey, Pineapple Juice')).toEqual([]);
    expect(items('simple syrup Mexican Mullet $13.00 Smirnoff Tamarind Vodka')).toEqual([]);
    expect(items('Moroccan Green Mint $6.0 Re')).toEqual([]);
    expect(items('watermelon, lemon, cucumber $ 15.00 Beach Cruiser Cane run rum, coconut', true)).toEqual([]);
  });
  it('food, champagne, cocktails, add-ons and combos', () => {
    expect(items('Happy Hour 5:00 pm - 11:00 pm $8 All You Can Eat Spaghetti', true)).toEqual([]);
    expect(items('topped with bacon. Bottle of Champagne $15.00 Order Parties')).toEqual([]);
    expect(items('$6 vodka highballs, $10 draft cocktails and $12 signature cocktails.', true)).toEqual([]);
    expect(items('Make it spicy +$1 Absinthe spritz +$2 Try a Draft Cocktail Flight', true)).toEqual([]);
    expect(items('Taco Tuesday • 2 Tacos + Mexican Lager $14 10:00 AM')).toEqual([]);
  });
  it('food combos on dollar menus (real PDF snippet)', () => {
    expect(items('Wednesday: ½ off wings Thursday: Nachos & a Beer $14 PLEASE PLACE YOUR ORDER', true)).toEqual([]);
    expect(items('Pizza and a Pint $17', true)).toEqual([]);
    // A heading with '+' isn't an add-on. (Coors Light is skipped as too close to 'SELTZER': a missed price, never a wrong one.)
    expect(items('BEER + SELTZER + NON-ALCOHOLIC Coors Light $8 Corona $10 Peroni $10')).toEqual(['Corona $10']);
  });
  it('a price that belongs to the next thing, or only applies until a time', () => {
    expect(items('$24 Pitchers on select drafts $5 Mimosas')).toEqual([]);
    expect(items('ALL beers are just $6 until 6pm & VINYL SLICES')).toEqual([]);
  });
  it('wine in a can, bare "Can", and the name of the special', () => {
    expect(items('Wine Archer Roose Pinot Noir 8.4oz can $12.00 Archer Roose Sauvignon Blanc 8.4')).toEqual([]);
    expect(items('Woodbridge Cabernet 6.3oz can $10.00 Woodbridge, Chardonnay 6.3oz Can')).toEqual([]);
    expect(items('all $9.00 PBR 24oz Tall Can $9.00 Seltzers')).toEqual([]);
    expect(items('DAILY Drink & Food SPECIALS Bottled Beer Mondays $5 Select bottled beers Taco Tuesdays', true)).toEqual(['Select bottled beers $5']);
  });
  it('keeps brand names and drops lone generic items (real NYC menu snippets)', () => {
    expect(items('$ 11 Fiddlehead IPA $ 11')).toEqual(['Fiddlehead IPA $11']);
    expect(items('Draft Beer Threes Vliet Pilsner $ 8')).toEqual(['Threes Vliet Pilsner $8']);
    expect(items('and enjoy our IPA $8 tonight')).toEqual([]);
    expect(items('/ $ 14 / $ 56 BEER $ 8.32 / $ 8 Corona, Mexico')).toEqual([]);
    expect(items('Bottles Pacifico $ 8')).toEqual(['Pacifico $8']);
  });
  it('still finds the real ones', () => {
    expect(items('Bud Light $6.00 Budweiser $6.00 Coors Light $6.00 Stella $7.00')).toEqual(['Bud Light $6', 'Coors Light $6', 'Stella $7']);
    expect(items('HAPPY HOUR · $5 Wells · $5 Select Drafts · $2 Off Cocktails', true)).toEqual(['Select Drafts $5']);
    expect(items('$4 House Wines $3.50 Domestic Bottles We also spin the wheel', true)).toEqual(['Domestic Bottles $3.5']);
  });
});

describe('pre-roll pack weights', () => {
  it('"14pk 7g" is 7g in total, "5pk 0.35g" is five 0.35g joints', () => {
    expect(parseGrams('Modified Mints Sungrown Pre-Roll 14pk 7g')).toBe(7);
    expect(parseGrams('DIME- Infused Preroll 10pk Wedding Cake Hybrid 7g')).toBe(7);
    expect(parseGrams('City Roots - Blue Dream 7pk Live Resin Infused Prerolls 7g')).toBe(7);
    expect(parseGrams('Mini Dogwalkers 5pk 0.35g')).toBe(1.75);
    expect(parseGrams('Shorties 10pk 0.35g')).toBe(3.5);
    expect(parseGrams('0.5g x 5')).toBe(2.5);
  });
});

describe('old data with wrong pack weights is repaired', () => {
  const p = (name: string, grams: number) => ({ id: name, storeId: 's', source: 'dutchie' as const, name, category: 'preroll' as const, grams, price: 20 });
  it('fixes count x weight, leaves everything else alone', () => {
    expect(repairPackWeight(p('West Coast Cure - GMO (Indica) 6pk Minis Preroll 2.1g', 12.6)).grams).toBe(2.1);
    expect(repairPackWeight(p('Modified Mints Sungrown Pre-Roll 14pk 7g', 98)).grams).toBe(7);
    expect(repairPackWeight(p('Mini Dogwalkers 5pk 0.35g', 1.75)).grams).toBe(1.75);
    expect(repairPackWeight(p('Modified Mints Sungrown Pre-Roll 14pk 7g', 7)).grams).toBe(7);
    expect(repairPackWeight(p('Blue Dream 1g', 1)).grams).toBe(1);
  });
});

describe('same shop under two ids', () => {
  const store = (id: string, source: 'dutchie' | 'weedmaps', name: string, address: string): Store => ({
    id, name, address, city: 'San Diego', lat: 32.8213, lng: -117.15, sources: [{ source, externalId: id }], pickup: true, ownSitePickup: null, taxIncluded: null, delivery: [],
  });
  it('is folded into one store and products follow', () => {
    const a = store('dutchie:1', 'dutchie', 'Wellgreens - Balboa', '8039 Balboa Ave # A');
    const b = store('weedmaps:wg', 'weedmaps', 'Wellgreens - Kearny Mesa', 'Wellgreens Kearny Mesa Cannabis Dispensary, 8039 Balboa Ave SUITE B,');
    const p = { id: 'p1', storeId: 'weedmaps:wg', source: 'weedmaps' as const, name: 'Blue Dream 3.5g', category: 'flower' as const, grams: 3.5, price: 20 };
    const m = mergeResults([{ stores: [b, a], products: [p], deals: [] }]);
    expect(m.stores.map((s) => s.id)).toEqual(['dutchie:1']);
    expect(m.products[0].storeId).toBe('dutchie:1');
    // merging the same pair again doesn't list a source twice
    const again = mergeResults([{ stores: [...m.stores, b], products: [], deals: [] }]);
    expect(again.stores[0].sources).toHaveLength(2);
  });
});

describe('badges', () => {
  const place = { id: 'osm:1', name: 'The Shack', side: 'beer' as const };
  const days = (n: number) => Array.from({ length: n }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`);
  const visit = (n: number) => days(n).reduce<VisitLog>((log, d) => checkIn(log, place, d).log, {});
  it('one check-in per place per day', () => {
    const first = checkIn({}, place, '2026-11-13');
    expect(first).toMatchObject({ added: true, visits: 1, newBadges: [] });
    expect(checkIn(first.log, place, '2026-11-13')).toMatchObject({ added: false, visits: 1 });
  });
  it('fifth visit earns the first badge, tenth the next', () => {
    expect(placeBadge(visit(4)[place.id])).toBeNull();
    expect(visitsToNext('beer', 4)).toMatchObject({ need: 1 });
    const fifth = checkIn(visit(4), place, '2026-11-20');
    expect(fifth.newBadges.map((b) => b.title)).toEqual(['The Regular']);
    expect(placeBadge(visit(9)[place.id])?.title).toBe('The Regular');
    expect(placeBadge(visit(10)[place.id])?.title).toBe('Barfly');
    expect(checkIn(visit(5), place, '2026-11-20').newBadges).toEqual([]); // 6th visit: nothing new
  });
  it('five different places earns the explorer badge', () => {
    let log: VisitLog = {};
    for (let i = 0; i < 5; i++) log = checkIn(log, { id: `s${i}`, name: `Shop ${i}`, side: 'weed' }, '2026-11-13').log;
    expect(earnedBadges(log).map((b) => b.title)).toEqual(['Trailblazer']);
  });
});

describe('euro prices (Athens bar websites)', () => {
  const eu = (text: string, hh = false) => parseEuroPrices(text, hh).map((p) => `${p.item} | ${p.size ?? '-'} | €${p.price}`);
  it('menu lines in English and Greek, with sizes and decimal commas', () => {
    expect(eu('Draft\nMythos 500ml\n\n5% vol – \n\n4.00€\nFix 400ml\n\n5% vol – \n\n3.50€')).toEqual(['Mythos | 500ml | €4', 'Fix | 400ml | €3.5']);
    expect(eu('Μπύρα βαρέλι 0,5L 5,50 €')).toEqual(['Μπύρα βαρέλι | 500ml | €5.5']);
    expect(eu('Amstel 33cl €4')).toEqual(['Amstel | 330ml | €4']);
  });
  it('happy-hour style "€4 draft beers"', () => {
    expect(eu('HAPPY HOUR 18:00-21:00 €4 draft beers and €6 cocktails', true)).toEqual(['Draft beers | - | €4']);
    expect(eu('Happy hour: 5€ μπύρα βαρέλι, 7€ ποτό', true)).toEqual(['Μπύρα βαρέλι | - | €5']);
  });
  it('skips wine, cocktails, food combos, and two-price lines where the size is unclear', () => {
    expect(eu('Κρασί ποτήρι 6 € Κοκτέιλ 9€ Gin tonic 9€')).toEqual([]);
    expect(eu('Burger & beer 14€')).toEqual([]);
    expect(eu('Draft Beers 330ml / 500ml Nymfi (5 Hops Lager - Greece) 4€ / 5€')).toEqual([]);
    expect(eu('Ginger beer 4€')).toEqual([]);
    // From real Athens PDFs: a wine list ("Κτήμα Avantis Νύμφη", an Assyrtiko named Corona) and a lone style word.
    expect(eu('Λευκά κρασιά  Κτήμα Avantis Νύμφη  5,50 €  Ασύρτικο Corona  6,50 €')).toEqual([]);
    expect(eu('Complexity in aromas and flavors. Ale  330ml  €7.50')).toEqual([]);
    expect(eu('House lager  500ml  €4.00')).toEqual(['House lager | 500ml | €4']);
    // From Barrett's real menu: a whiskey called "IPA Edition", under the whiskey heading.
    expect(eu('whiskey Jameson Irish Whiskey 8€ Jameson Black Barrel 10€ Jameson IPA Edition 10€')).toEqual([]);
    expect(eu('(3.42)\n\n440ml Can\n8.70 EUR')).toEqual([]);
  });
});

// Real New York snippets that gave wrong prices or names (checked against the bars' own pages, Nov 2026).
describe('New York menus', () => {
  const items = (t: string, hh = false) => parsePrices(t, hh).map((p) => `${p.item}|${p.price}`);
  it('"$5 Boot Brew – any draft $7 & under" is $5, not a $7 draft', () => {
    expect(items('HAPPY HOUR $ 5 BOOT BREW $ 5 any draft $7 & under $ 9 add a flavor +1 BOOTRITA house margarita', true)).not.toContain('Draft|7');
  });
  it('combos with a shot or food are not beer prices', () => {
    expect(items('All day everyday!!! $7 can of Miller and a shot of whiskey $8 can of Modelo and a shot of tequila Happy Hour!', true)).toEqual([]);
    expect(items('Wing Tuesdays $1 wings 5–8 PM, minimum of 6 per order. Plus $10 beer, shot & 6 wings.', true)).toEqual([]);
    expect(items('onions, pickles. Served with curly fries & a pint of house lager $15 Draft Beer $2 OFF', true)).toEqual([]);
  });
  it('a price before the name belongs to the item before it when the menu puts prices after names', () => {
    const r = items('Blue Moon $10.00 Mich Ultra $7.00 Bronx Hazy $10.00 Coors Light $7.00 Colorado Downeast Unfiltered Cider $9.00', true);
    expect(r).toContain('Coors Light|7');
    expect(r).not.toContain('Coors Light|10');
    expect(items('$ 10 Negroni $ 10 $ 10 Well Liquor $ 10 DRAFT $ 7 Founders Lager $ 7', true)).not.toContain('DRAFT|10');
  });
  it('price-first happy hour lists still work', () => {
    expect(items('HAPPY HOUR MONDAY THROUGH FRIDAY UNTIL 7PM $6 DRAFT BEER $6 WELL DRINKS $6 WINES', true)).toContain('DRAFT BEER|6');
    expect(items('$4 pbr tall boy $4 miller high life $8 Wine', true)).toContain('Miller high life|4');
  });
  it('names: no "TO ANY", "ABV" or "NY" in front; three brand words kept', () => {
    expect(items('CANS *** $3 - SHOT ADD ON TO ANY CAN $5 - BUD - NARRAGANSETT')).toEqual([]);
    expect(items('Stella Artois $8.00 Lager, 16oz, Leuven, BELG 4.8% ABV Michelob Ultra $7.00 Goose Island IPA $9.00')).toContain('Michelob Ultra|7');
    expect(items('$8.00 Coney Island Pilsner $9.00 Coney Island, NY Coors Light $8.00 Colorado')).toContain('Coors Light|8');
    expect(items('Coney Island Mermaid Pilsner $ 10')).toEqual(['Coney Island Mermaid Pilsner|10']);
  });
  it('non-alcoholic beer is skipped', () => {
    expect(items('Athletic Free Wave Hazy IPA $ 8 Athletic Run Wild IPA $ 8')).toEqual([]);
  });
  it('real ones stay', () => {
    expect(items('oast IPA $9.00 Cans/Bottles Genesee* $3.00 Miller High Life $5.00 Budweiser $6.00 Bud Light Lime $4.00')).toContain('Miller High Life|5');
    expect(items('Peroni $ 8 Coors Light $ 7 Miller Lite $ 7')).toEqual(['Coors Light|7', 'Miller Lite|7']);
  });
});

describe('New York happy-hour times', () => {
  const win = (t: string) => extractHappyHour(t).windows.map((w) => `${w.start}-${w.end}`);
  it('opening hours after a "Happy Hour" link are not the happy hour', () => {
    expect(win('Cocktails Beer & Wine Happy Hour Events Come Visit Hours of Operation Monday : 3:00 pm – 12:00 am Tuesday')).toEqual([]);
    expect(win('All Day Happy Hour Monday! Hours Mon–Thu: 3PM–12AM | Fri: 3PM–3AM')).toEqual([]);
    expect(win('agave amari other spirits what we’re drinking happy hour dinner daily from 6:00 - 11:00 | v = vegan')).toEqual([]);
  });
  it('real happy hours stay, including late-night ones', () => {
    expect(win('UES Happy Hour Tue–Fri 4:20–6:20PM · $8 Draft Beers')).toEqual(['16:20-18:20']);
    expect(win('during happy hour (Sunday and Monday: 4 p.m. -4 a.m., the rest of the week')).toEqual(['16:00-04:00']);
    expect(win('HAPPY HOUR: Monday-Friday 2-6 TUESDAY: 8pm Bingo')).toEqual(['14:00-18:00']);
  });
});

describe('happy-hour lists: price-first vs name-first', () => {
  const items = (t: string) => parsePrices(t, true).map((p) => `${p.item}|${p.price}`);
  it('price-first: each price goes with the words after it', () => {
    expect(items('HAPPY HOUR MONDAY - FRIDAY [4pm - 8pm] $5 Bottled Beers $6 Drafts $8 Pinot Grigio, Pinot Noir')).toEqual(expect.arrayContaining(['Bottled Beers|5', 'Drafts|6']));
    expect(items('HAPPY HOUR MONDAY - FRIDAY [4pm - 8pm] $5 Bottled Beers $6 Drafts $8 Pinot Grigio')).not.toContain('Bottled Beers|6');
    expect(items('HOUR TUESDAY TO FRIDAY | 3PM-6PM AVAILABLE AT THE BAR ONLY $6 BOTTLED BEER $7 DRAFT PINTS $8 WINES $10 M')).toEqual(expect.arrayContaining(['BOTTLED BEER|6', 'DRAFT PINTS|7']));
    expect(items('Happy Hour (excluding holidays) Monday - Friday 4pm - 8pm $5 Beers $6 Guinness and Stella Drafts $8 Wine')).toContain('Beers|5');
  });
  it('name-first: the price after the name wins', () => {
    const r = items('HAPPY HOUR Monday to Friday 4pm – 7pm Wines $8 Draught Beers $7 Bottles/Cans $6 Cocktails $10');
    expect(r).toContain('Draught Beers|7');
    expect(r).not.toContain('Draught Beers|8');
    expect(items('Happy Hour Monday through Friday, 4–7pm. Apps $10 Draft Beer $5 Featured Cocktails $10')).toEqual(['Draft Beer|5']);
  });
});

describe('name-first happy hours never take the price before a name', () => {
  it('"Coors Light Draft $5 Harpoon Draft, Stella Draft / Kona Draft $7": Harpoon is $7, not $5', () => {
    const r = parsePrices('HAPPY HOUR Miller Lite / Coors Light Draft $5 Harpoon Draft, Stella Draft / Kona Draft $7 Rotating Seasonal Draft $8', true).map((p) => `${p.item}|${p.price}`);
    expect(r).toContain('Coors Light Draft|5');
    expect(r).not.toContain('Harpoon Draft|5');
  });
  it('"Happy hour specials $5 drafts" is still price-first', () => {
    expect(parsePrices('Happy hour specials $5 drafts $6 wells', true).map((p) => `${p.item}|${p.price}`)).toEqual(['Drafts|5']);
  });
});

describe('double-printed prices, price-first menus, cocktails', () => {
  const items = (t: string, hh = false) => parsePrices(t, hh).map((p) => `${p.item}|${p.price}`);
  it('"$ 10 Well Liquor $ 10 DRAFT $ 7 Founders Lager $ 7": DRAFT is a heading, not $10', () => {
    const r = items('Happy Hour Monday - Friday 2pm - 6pm $ 14 $ 10 Negroni $ 10 $ 10 Manhattan $ 10 $ 10 Well Liquor $ 10 DRAFT $ 7 Founders Lager $ 7 $ 8 Founders IPA $ 8', true);
    expect(r).not.toContain('DRAFT|10');
    expect(r).toEqual(expect.arrayContaining(['Founders Lager|7', 'Founders IPA|8']));
  });
  it('a price-first list read as a menu does not shift prices', () => {
    expect(items('HAPPY HOUR MONDAY - FRIDAY [4pm - 8pm] $5 Bottled Beers $6 Drafts $8 Pinot Grigio')).not.toContain('Bottled Beers|6');
  });
  it('a beer cocktail is not a beer price', () => {
    expect(items('HAPPY HOUR $ 7 SPAGHETT miller high life, aperol, lemon $ 7 $ 8 ROSE $ 8', true)).toEqual([]);
  });
  it('"ASK BARTENDER" is not part of a name', () => {
    expect(items('HOT DRINKS - ASK BARTENDER DRAFTS $8 - LAGER - PILSNER')).not.toContain('ASK BARTENDER DRAFTS|8');
  });
});

describe('live New York leftovers (Nov 16)', () => {
  const items = (t: string, hh = false) => parsePrices(t, hh).map((p) => `${p.item}|${p.price}`);
  it("Triona's: a block that starts price-first still gives Harpoon $7, not $5", () => {
    const t = 'Happy Hours & Specials LATE NIGHT $10 Espresso Martini $7 Draft Beer $8 03:00 PM - 07:00 PM HAPPY HOUR Miller Lite / Coors Light Draft $5 Harpoon Draft, Stella Draft / Kona Draft $7 Rotating Seasonal Draft $8';
    const r = items(t, true);
    expect(r).not.toContain('Harpoon Draft|5');
    expect(r).toContain('Coors Light Draft|5');
  });
  it('non-alcoholic named before the brand, or marked 0.0% after the price', () => {
    expect(items('eaux, France • 2014 Non-Alcoholic Bitburger Drive Pilsner $9 0.0% ABV Athletic Brewing Run Wild IPA $9 Less than 0.05% ABV')).toEqual([]);
  });
});

describe('restaurants and food deals (Chicago Fire Grill, Nov 2026)', () => {
  // The menu as their GoDaddy site lays it out: name on one line, price on the next.
  const menu = [
    'Burgers', 'Breakfast in America', '$12 Craft beer $14', 'Need we say more! 1/2 lb Prime beef',
    'The Big Shoulders', '$10 w Craft beer/soda', 'Our classic Cheeseburger', 'Add blue cheese & mushrooms $2',
    'Burger Combo Deal', 'Add $2', 'Choose your burger Choose your Local Craft beer includes Hand Cut fries',
    'Hot Dogs', 'Chicago dog', '$9 Craft beer $11',
    'Local Craft Beer', 'Grab a pint of one of our Local craft beers',
    'Stone - Delicious IPA', '$5', "One of Stone's best IPA's 7.7%", 'Stone - Smoked Porter', '$5', '5.9%',
    'Alesmith - Lil Devil', '$5', 'Belgian style Pale Ale 5.7%',
    'Soft Drinks', 'Soda & Iced Tea', '$2/$2.50',
  ].join('\n');
  const { beer, food } = parseMenuSections(menu);
  it('beers under the beer heading, brewery names kept', () => {
    expect(beer.map((b) => `${b.item}|${b.price}`)).toEqual(['Stone Delicious IPA|5', 'Stone Smoked Porter|5', 'Alesmith Lil Devil|5']);
  });
  it('food with its with-a-beer price, and the +$2 beer combo', () => {
    const f = food.map((x) => `${x.item}|${x.price}${x.withBeer ? '|beer' : ''}${x.addOn ? '|add' : ''}`);
    expect(f).toEqual(expect.arrayContaining(['Breakfast in America|12', 'Breakfast in America + craft beer|14|beer', 'The Big Shoulders|10|beer', 'Burger Combo Deal|2|beer|add', 'Chicago dog|9', 'Chicago dog + craft beer|11|beer']));
    expect(f.some((x) => /blue cheese|soda/i.test(x))).toBe(false);
  });
  it('"$12 Craft beer $14" is never a $14 beer', () => {
    expect(parsePrices('Da Beef $12 Craft beer $14 Our Homemade Italian Beef', false)).toEqual([]);
  });
  it('event, parking, discount and date lines are not food deals', () => {
    const t = ['Private Events', 'Up to 30 Guests $2', 'Horton Plaza Parking Lot (4th & F St entrance) $12', 'Thursday November 26th $2 off Flatbreads', 'Mixed cheese, bacon, green onions $10.95', 'Wings $9'].join('\n');
    expect(parseMenuSections(t).food.map((x) => x.item)).toEqual(['Wings']);
    expect(parseFoodPrices('Happy Hour $2 off Flatbreads | $7 Titos | $4 Tallboys | $1 wings', true).map((x) => `${x.item}|${x.price}`)).toEqual(['Wings|1']);
  });
  it('hard seltzers and ciders are not beer', () => {
    expect(parseMenuSections('Beer\nWhite Claw $7\nTopo Chico $7\nAngry Orchard $7\nModelo $7').beer.map((b) => b.item)).toEqual(['Modelo']);
  });
});

describe('crawler never stops on one odd site', () => {
  it('broken "%" codes and malformed addresses give no links instead of throwing', () => {
    expect(siteLinks('<a href="/menu%E0%A4%A">Menu</a><a href="/happy-hour">Happy Hour</a>', 'https://a.com/')).toEqual(['https://a.com/happy-hour', 'https://a.com/menu%E0%A4%A']);
    expect(siteLinks('<a href="/menu">Menu</a>', 'www.bad url.com')).toEqual([]);
  });
});

describe('Ocean Beach and University City checks (Nov 26)', () => {
  it("Wonderland: a happy-hour block's $5 drafts are never the everyday price", () => {
    const t = 'Happy Hour Monday-Friday 3PM-5PM | $5 Drafts, $8 House Wine, $11 Select Cocktails & Food Specials Specials subject to change. Monday through Friday | 3PM-5PM | Not valid on takeout orders, holidays or special events Drinks Drafts $ 5.00 House Wine Glass $ 8.00';
    expect(parsePrices(t, false)).toEqual([]);
    expect(extractHappyHour(t).prices.map((p) => `${p.item}|${p.price}`)).toContain('Drafts|5');
  });
  it('restaurant drinks under a beer heading are not beers', () => {
    const t = 'Beer & Sake\nKingfisher\n$8\nPepsi\n$3\nNama\n$7\nRegular Water Bottle\n$1.99\nSix Pack Cans To Go\n$6\nPint\n$9.95';
    expect(parseMenuSections(t).beer.map((b) => `${b.item}|${b.price}`)).toEqual(['Kingfisher|8']);
  });
  it('descriptions are not dish names', () => {
    const t = 'Entrees\nTikka Masala\n$18\nCreamy tomato curry with spices\n$18\nWeekend brunch favorite\n$5';
    expect(parseMenuSections(t).food.map((f) => f.item)).toEqual(['Tikka Masala']);
  });
});

describe('Wonderland draft list layout (name / style | place / ABV / price)', () => {
  it('names come from above the detail lines; a brewery called Pizza Port is still beer', () => {
    const t = ['Drafts', 'Latitude 33 Blonde Ale', 'Blonde Ale | Vista, CA', '5%', '$ 9.00', "Pizza Port Cruisin' Pale Ale", 'Pale Ale | Carlsbad, CA', '5.2%', '$ 9.00', 'Food', 'Onion Rings', '$ 10.00', 'Soup', 'Cup', '$ 5.25', 'Bowl', '$ 9.00'].join('\n');
    const r = parseMenuSections(t);
    expect(r.beer.map((b) => `${b.item}|${b.price}`)).toEqual(['Latitude 33 Blonde Ale|9', "Pizza Port Cruisin' Pale Ale|9"]);
    expect(r.food.map((f) => `${f.item}|${f.price}`)).toEqual(['Onion Rings|10']);
  });
});

// Found by reading real bar websites that gave no price (San Diego, Nov 2026).
describe('beer prices: soda is not beer', () => {
  it('"Cans To Go" under a soda list (pizza place menu) is soda', () => {
    const t = 'ns - Coke, Diet Coke, Sprite Dine-in Fountain Drinks $2.95 Cans To Go $1.50 Six Pack Cans To Go $6 FRESH BREWED ICED TEA $2.95 COFFEE';
    expect(parsePrices(t, false)).toEqual([]);
  });
  it('cans of a named beer with no soda list are still beer', () => {
    expect(parsePrices('Draft list Modelo Cans $4', false).map((p) => `${p.item} $${p.price}`)).toEqual(['Modelo Cans $4']);
  });
});

describe('standing weekly specials outside a happy-hour block', () => {
  const found = (t: string) => extractSpecials(t).map((p) => `${p.item} $${p.price} days=${p.days.join('')} ${p.start ?? ''}-${p.end ?? ''}`);
  it('reads "$7 draft beer ... Sunday-Thursday from 10 pm till closing"', () => {
    expect(found('$7 draft beer and $7 “The Curse of The Luau” cocktail, Sunday-Thursday from 10 pm till closing')).toEqual(['Draft beer $7 days=01234 22:00-02:00']);
  });
  it('reads a day heading on the same line and "all day" lines', () => {
    expect(found('Monday: $4 drafts (all drafts) | $6 well drinks')).toEqual(['Drafts $4 days=1 -']);
    expect(found('Every day: $5 pints all day')).toEqual(['Pints $5 days=0123456 -']);
  });
  it('ignores one-time events, happy-hour blocks, discounts and lines with no schedule', () => {
    expect(found('Just in case you missed it, our Thanksgiving Eve special is $7 wells and $7 drafts ALL DAY! 🍻')).toEqual([]);
    expect(found('Join us Wednesday, November 25, for $7 wells and $7 drafts ALL DAY!')).toEqual([]);
    expect(found('Happy Hour 3-6 daily $5 drafts')).toEqual([]);
    expect(found('$2 off drafts daily')).toEqual([]);
    expect(found('$7 Draft Beers')).toEqual([]);
    expect(found('Taco Tuesday $5 tacos and $3 beers')).toEqual([]);
  });
});

describe('tap-list menus a bar links to (the one behind the QR code)', () => {
  const page = (links: string) => `<html><body>${links}</body></html>`;
  it('follows open tap-list hosts and nothing else', () => {
    const html = page(`
      <a href="https://www.taphunter.com/location/main-tap-tavern/9052">Beer list</a>
      <a href="https://order.toasttab.com/online/some-bar">Order online</a>
      <a href="https://www.doordash.com/store/some-bar">DoorDash</a>
      <a href="https://untappd.com/v/some-bar/123">Untappd</a>
      <a href="https://www.instagram.com/somebar">IG</a>
      <iframe src="https://digitalpour.com/tapmenu/1234"></iframe>`);
    expect(menuHostLinks(html, 'https://somebar.com/')).toEqual(['https://www.taphunter.com/location/main-tap-tavern/9052', 'https://digitalpour.com/tapmenu/1234']);
  });
  it('ignores a bare host, broken links and relative links', () => {
    expect(menuHostLinks(page('<a href="https://taphunter.com/">home</a><a href="http://[bad">x</a><a href="/menu">m</a>'), 'https://somebar.com/')).toEqual([]);
  });
});

describe('weekly line-up pages: the day is a heading above the price', () => {
  const found = (t: string) => extractSpecials(t).map((p) => `${p.item} $${p.price} days=${p.days.join('')}`);
  it('takes the day from the heading line (real Double Deuce page)', () => {
    const page = [
      'Weekly Line-Up',
      "Tuesday - Shit Kickin' Tuesdays",
      'Open format DJ on DD side | Table pong tournament by Beerpongsd w/ cash prizes',
      '$1 coors banquet drafts | $5 house margaritas',
      'Wednesday - Endless summer house party',
      'Table pong and cornhole set up on the bull side karaoke night 8PM - close',
      '$4 drafts (all drafts) | $6 well drinks',
      'Thursday - Yeedm night',
      'Bottle service special: 1 818 bottle + 1 bucket of sprinters for $350 | Karaoke night 8PM - close',
      '$4 coors light/banquet drafts | $7 Jack Daniels',
    ].join('\n');
    // (The Tuesday "$1 coors banquet drafts" is skipped on purpose: under $1.50 is read as "$1 off", never as a price.)
    expect(found(page)).toEqual(['Drafts $4 days=3', 'Coors light $4 days=4']);
  });
  it('does not carry a heading far down the page', () => {
    expect(found(['Monday', 'a', 'b', 'c', 'd', 'e', '$5 drafts'].join('\n'))).toEqual([]);
  });
});

describe('happy-hour days and times seen wrong in a sample of the live data', () => {
  it('days that close an opening-hours table are not the happy hour\'s days (Ms. Yoo was shown on its closed days)', () => {
    const w = extractHappyHour('Opening Hours Thursday | 5:00pm – midnight Friday & Saturday | 5:00pm – close Sunday to Wednesday | Closed Happy Hour 5:00pm - 7:00pm Special Days Closed').windows;
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ start: '17:00', end: '19:00', days: [] });
  });
  it('days after the time still count when the happy hour lists them there (Belltown Pub: Sunday to Thursday)', () => {
    const w = extractHappyHour('HOURS OF OPERATION: 11:00am – 2:00am • Monday – Friday 9:00am – 2:00am • Saturday and Sunday HAPPY HOURS: 4:00pm – 6:30pm & 10:00pm – 1:00am • Sunday – Thursday 4:00pm – 6:30pm • Friday & Saturday').windows;
    expect(w[0]).toMatchObject({ start: '16:00', end: '18:30', days: [0, 1, 2, 3, 4] });
  });
  it('a time that belongs to a nearby event is not the happy hour\'s time (U31: Live DJ Fridays and Saturdays 9pm-2am)', () => {
    expect(extractHappyHour('u31sd Happy Hour Sunday-Thursday! Live DJ Fridays and Saturdays 9pm-2am Rack em up and let the games begin').windows).toEqual([]);
  });
  it('headings still work: "Monday Happy Hour | 4-6PM" and "Happy Hour Mon-Fri 3-6pm"', () => {
    expect(extractHappyHour('Monday Happy Hour | 4-6PM $5 drafts').windows[0]).toMatchObject({ days: [1], start: '16:00', end: '18:00' });
    expect(extractHappyHour('Happy Hour Mon-Fri 3-6pm $5 drafts').windows[0]).toMatchObject({ days: [1, 2, 3, 4, 5], start: '15:00', end: '18:00' });
  });
});

describe('happy-hour false positives and day forms found by the 40-row audit', () => {
  it('"M-F" after the time is Monday to Friday (As Is: FOOD HAPPY HOUR 3PM-6PM M-F)', () => {
    expect(extractHappyHour('FOOD HAPPY HOUR 3PM-6PM M-F half off appetizers').windows[0]).toMatchObject({ start: '15:00', end: '18:00', days: [1, 2, 3, 4, 5] });
  });
  it('party-booking copy is not a happy hour (Rosa\'s: Private Room 18-22 Guests ... corporate happy hours)', () => {
    expect(extractHappyHour('Private Room 18-22 Guests perfect for corporate happy hours 18-22 guests').windows).toEqual([]);
  });
  it('a dated one-off event is not a weekly window (California Wild Ales: 01 Dec Happy Hour 3:30pm-5:00pm)', () => {
    expect(extractHappyHour('01 Dec Happy Hour 3:30pm-5:00pm with live music').windows).toEqual([]);
  });
});

describe('times written with a single letter ("4p-6p")', () => {
  it('reads Understory Bar\'s happy hour (4p-6p weekdays)', () => {
    const r = extractHappyHour("DEL MARTIAN HAPPY HOUR 50% Off Cocktails Mon – Fri 4p-6p Late Night | Fri & Sat 10p-12a OLD OAK Old Fashioned WINES $3 OFF Chardonnay BEERS $3 OFF Follow");
    expect(r.windows[0]).toMatchObject({ start: '16:00', end: '18:00', days: [1, 2, 3, 4, 5] });
  });
  it('parseTimeRange: 4p-6p, 10p-12a, 4:30p-6:30p', () => {
    expect(parseTimeRange('Happy Hour 4p-6p')).toEqual({ start: '16:00', end: '18:00' });
    expect(parseTimeRange('4:30p-6:30p')).toEqual({ start: '16:30', end: '18:30' });
  });
  it('does not read words as am/pm (an "a" or "p" that starts a word)', () => {
    expect(parseTimeRange('Open 5 and 7 to pay')).toBeNull();
    expect(parseTimeRange('2 pints - 4 pints')).toBeNull();
  });
});

describe('Leucadian: "HAPPY HOUR MON-FRI | OPEN-6PM" and an "ALL DAY - EVERYDAY" price list', () => {
  const page = 'HAPPY HOUR HAPPY HOUR MON-FRI | OPEN-6PM $5 | WELLS DISCOUNTS ON SELECT DRAFTS ALL DAY - EVERYDAY ALL DAY - EVERYDAY PBR (16oz) - $5.50 ROLLING ROCK - $4.50 HIGH LIFE - $5.00 HAMMS TALL BOYS $5.50 1542 N Coast Hwy 101';
  it('reads "open-6pm" from the place\'s own opening time, and not at all without one', () => {
    expect(extractHappyHour(page, { openTime: '11:00' }).windows[0]).toMatchObject({ start: '11:00', end: '18:00', days: [1, 2, 3, 4, 5] });
    expect(extractHappyHour(page).windows).toEqual([]);
  });
  it('the everyday list under "ALL DAY - EVERYDAY" is not a happy-hour price', () => {
    expect(extractHappyHour(page, { openTime: '11:00' }).prices).toEqual([]);
  });
  it('a happy hour written "daily 4-6pm" still works', () => {
    expect(extractHappyHour('Happy hour daily 4-6pm $5 wells').windows[0]).toMatchObject({ start: '16:00', end: '18:00' });
  });
});

describe('"open" as a start time (follow-ups to the Leucadian fix)', () => {
  const page = 'HAPPY HOUR MON-FRI | OPEN-6PM $5 | WELLS DISCOUNTS ON SELECT DRAFTS';
  it('keeps the site\'s own words as the snippet', () => {
    const w = extractHappyHour(page, { openTime: '11:00' }).windows[0];
    expect(w.text).toContain('OPEN-6PM');
    expect(w.text).not.toContain('11:00am');
  });
  it('"happy hour daily, open until 2am" is opening hours, not a happy-hour window', () => {
    expect(extractHappyHour('Happy hour daily, open until 2am', { openTime: '11:00' }).windows).toEqual([]);
    expect(extractHappyHour('Happy hour: open until 9pm Mon-Fri $4 drafts', { openTime: '11:00' }).windows[0]).toMatchObject({ start: '11:00', end: '21:00' });
  });
});

describe('days written in ways we missed (found by the audit)', () => {
  const days = (t: string) => extractHappyHour(t).windows.map((w) => w.days.join(''));
  it('"Tuesdays – Thursdays plus Sundays" after a "!"', () => expect(days('NEW HAPPY HOUR! Tuesdays – Thursdays plus Sundays, 5-8:45PM. VIEW LOCATION')).toEqual(['0234']));
  it('a full plural day name is one word ("Thursdays")', () => { expect(parseDays('Thursdays')).toEqual([4]); expect(parseDays('Tues & Thurs')).toEqual([2, 4]); });
  it('"M to Th" and "F-Sa"', () => { expect(days('Happy hour M to Th 3-6pm')).toEqual(['1234']); expect(parseDays('F-Sa')).toEqual([5, 6]); });
  it('a heading with days above the block sets them (Moonshine Flats)', () => {
    expect(days('FRIDAY & SATURDAY NIGHTLY LINE-UP Doors Open at 7pm Dive Bar Happy Hour • 7pm - 9pm Line Dancing & Lessons • 7pm – 10pm')).toEqual(['56']);
  });
  it('a dated promotion is not a weekly happy hour (Tommy Bahama)', () => expect(days('Happy Hour OFFER VALID from 11 am – 5 pm, 8/10 – 8/16/26. Dine-in only at the bar')).toEqual([]));
  it('the repeat of a window without days is dropped (Hennessey\'s)', () => expect(days('Wednesday Hump Day Happy Hour Wednesday Hump Happy Hour | 4–7 PM with 23 oz Coors Light drafts')).toEqual(['3']));
  it('"Happy Hour! Live music Friday 9pm-1am" is still an event, not a happy hour', () => expect(days('Happy Hour! Live music Friday 9pm-1am')).toEqual([]));
});

describe('a discount amount is never a beer price (audit of live data, 2 Dec 2026)', () => {
  it.each([
    'Draft Beer $2 off draft beer 7',
    'Specials $2 off select pints from 3pm-5pm!',
    'Draft Beer $2 OFF Well Drinks',
    'Draft Beer $2 off All 1 Liter Steins',
  ])('%s', (t) => {
    expect(parsePrices(t, true).filter((p) => p.price === 2)).toEqual([]);
    expect(parsePrices(t, false).filter((p) => p.price === 2)).toEqual([]);
  });
  it('a real price next to an offer still counts', () => {
    expect(parsePrices('Draft Beer $5', false).map((p) => p.price)).toContain(5);
  });
});

describe('a day heading that starts the next entry is not this happy hour\'s day (Horn\'s Hook Tavern)', () => {
  it('"MONDAY: Happy Hour Wings 2PM-Close TUESDAY: 8pm Bingo" is Monday, never Tuesday', () => {
    const w = extractHappyHour('HAPPY HOUR: Monday-Friday 2-6 MONDAY: Happy Hour Wings and Snacks 2PM-Close TUESDAY: 8pm Mixed Tape Bingo WEDNESDAY: 8pm TRIVIA', {}).windows;
    const wings = w.find((x) => x.end === '02:00');
    expect(wings ? wings.days : [1]).toEqual([1]);
    expect(w.some((x) => x.start === '14:00' && x.end === '18:00')).toBe(true);
  });
});

describe('"DAYS time" pairs that follow the first one are windows too (Here Today Brewery)', () => {
  it('Monday-Tuesday 4-6 and Wednesday-Friday 2-6 give two windows', () => {
    const w = extractHappyHour('HAPPY HOUR MONDAY-TUESDAY 4-6 P.M. WEDNESDAY-FRIDAY 2-6 P.M. $6 BEER OF THE WEEK $5.5 BASKET OF FRIES', {}).windows;
    expect(w.find((x) => x.start === '16:00')?.days).toEqual([1, 2]);
    expect(w.find((x) => x.start === '14:00')?.days).toEqual([3, 4, 5]);
  });
  it('a price after the first window ends the list', () => {
    const w = extractHappyHour('HAPPY HOUR MONDAY-FRIDAY 4-6 P.M. $5 pints Saturday 2-4 live music', {}).windows;
    expect(w.length).toBe(1);
  });
});

describe('a second time with no day of its own keeps the first one\'s days (Camp West)', () => {
  it('"every day open to 5pm and from 8pm until close" is two daily windows', () => {
    const w = extractHappyHour('Camp West runs the best happy hour every day – open to 5pm and from 8pm until close . That’s $2 off all food items', { openTime: '12:00' }).windows;
    expect(w.map((x) => [x.start, x.end, x.days.length])).toEqual([['12:00', '17:00', 7], ['20:00', '02:00', 7]]);
  });
});
