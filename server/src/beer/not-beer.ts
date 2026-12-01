/**
 * Last gate before anything is shown as a beer price: is this item something else (a soft drink, water, a
 * mocktail, alcohol-free "beer", wine, a cocktail)? Every reader of prices goes through it, and so do the
 * website's data files, so prices saved before a rule existed are dropped too. Browser-safe.
 */

// Never beer, whatever else the name says.
const NEVER = /\b(?:ginger\s?(?:ale|beer)|root\s?beer|birch beer|mocktails?|zero[- ]?proof|spirit[- ]?free|virgin|nojito|non[- ]?alc\w*|alcohol[- ]?free|n\/a|na beer|hard seltzer|seltzers?|hard (?:tea|kombucha)|kombucha)\b|(?<![\d.])0[.,]0(?![\d])/i;
// Soft drinks, wine and cocktails: not beer unless the name also says a beer style ("Kentucky Cocoa Porter",
// "Japanese Matcha Beer", "Sloop Juice IPA", "Bourbon Barrel Stout").
const OTHER_DRINK = /\b(?:water|waters|sparkling|spring bottle|poland spring|pellegrino|perrier|evian|red ?bull|monster energy|energy drink|snapple|jarritos?|sunkist|pepsi|coke|coca[- ]?cola|cola|sprite|fanta|dr\.? ?pepper|mountain dew|7 ?up|limca|thums up|lemonade|arnold palmer|iced tea|ice tea|sweet tea|green tea|thai tea|milk tea|boba|chai|coffee|espresso|latte|cappuccino|cocoa|matcha|juice|nectar|soda|soft drinks?|tonic|smoothie|milkshake|shake|horchata|agua(?:s)? fresca|lassi|wine|chianti|malbec|moscato|prosecco|champagne|pinot|cabernet|chardonnay|sauvignon|merlot|ros[eé]|montepulciano|sangiovese|vernaccia|lambrusco|grenache|riesling|sake|soju|shochu|negroni|margaritas?|paloma|mojito|spritz|martinis?|mimosas?|bellinis?|colada|daiquiri|mezcalitas?|sangria|sangrita|fizz|tea|falanghina|aglianico|super tuscan|nebbiolo|tempranillo|barbera|primitivo|dry white|chilled red|red blend|chilaquiles|tamales|french toast|granola|hummus|wings|pretzel knots|aioli|prosciutto|arrosticini|cheeses|dessert|cocktails?|tequila|vodka|whiske?y|bourbon|mezcal|liqueur|aperitivo|dressing|ciders?|perry|mead|vermou?th|vermut|amaro|clamato|michelada|cold brew|flights?|pours?)\b/i;
const BEER_STYLE = /\b(?:beers?|ipas?|dipa|neipa|lagers?|pils(?:ner|ener)?|stouts?|porters?|ales?|saison|gose|kölsch|kolsch|hefe(?:weizen)?|weiss(?:bier)?|witbier|bock|dunkel|helles|tripel|dubbel|lambic|m[aä]rzen|radler|shandy)\b/i;
// A list of ingredients ("Kale, spinach, ginger, lemon") is a juice or a dish, not a beer's name.
const INGREDIENTS = /^[^,$%\d]+(?:,[^,$%\d]+){2,}$/;
// A whole name that is only a wine colour.
const WINE_COLOUR = /^(?:house\s+)?(?:red|white|ros[eé]|orange|sparkling)s?(?:\s+wine)?$/i;
// "NA" after a name means non-alcoholic ("Sober Carpenter Red Ale NA $8"). Capitals only: "na" is also part of ordinary words.
const NA_MARK = /\bNA\b|\bN\.A\.(?!\w)/;
// An ABV printed as the name ("4.5% ALC"): the real name was lost, and what is left is not an item you could order.
const ABV_NAME = /^\d+(?:[.,]\d+)?\s*%/;
// What a menu says right after an item's price when the item is a cocktail, a mocktail or a cider
// ("The Harvest Sour $14 Ketel One Vodka, cranberry, fresh lime", "After School Special $7 Chilled espresso, vanilla, cream").
const DESCRIBES_OTHER = /\b(?:vodka|gin|rum|whisk(?:e)?y|bourbon|rye|tequila|mezcal|cognac|brandy|liqueur|vermouth|bitters|amaro|syrup|cordial|espresso|cream|sparkling water|soda water|tonic|lime juice|lemon juice|grenadine|ciders?|perry|mead)\b/i;
// "ΑΛΦΑ FREE", "Heineken Free", "Βεργίνα Χωρίς Αλκοόλ" (but "Gluten Free" beer is beer).
const FREE_AT_END = /(?<!gluten[- ])\bfree\s*(?:\d+\s?ml)?\s*$/i;
const GREEK_OTHER = /χωρις(?!\s+γλουτ)|ανευ|αναψυκτικ|νερο\b|νερο\s|χυμο|καφε/;
// A name that only says how it's served ("12 Oz Can", "To Go", "Ginger Can"): what it is comes from the lines before.
const CONTAINER_ONLY = /^(?:(?:\d+(?:\.\d+)?\s*(?:oz|ml|l)\.?|oz|bottled?|bottles?|cans?|canned|large|small|regular|glass|cold|ice|to go|ginger|bot|six[- ]?packs?|\d+[- ]?(?:packs?|pks?))\s*)+$/i;
const SOFT_CONTEXT = /\b(?:soda|soft drinks?|coke|cola|pepsi|sprite|dr\.? ?pepper|lemonade|iced tea|juice|water|fountain|snapple|jarritos|fanta|limca|beverages?|drink)\b/i;

// Dishes that land under a beer heading (a sushi bar's list runs straight on from its Sapporo). A beer style wins.
export const DISH = /\b(?:sashimi|nigiri|sushi|edamame|tempura|hand rolls?|cut rolls?|spring rolls?|steamed buns?|dumplings?|ground beef|salmon eggs)\b/i;
// A whole name that is only a protein.
const PROTEIN_ONLY = /^(?:ground )?(?:beef|pork|chicken|tuna|salmon|shrimp|albacore|unagi|yellowtail)$/i;
// A name that says nothing: under two letters ("/", "G"), or only a size and a strength ("12oz 5% ABV").
const SIZE_AND_ABV = /^(?:\d+(?:\.\d+)?\s*(?:oz|ml|cl|l)\.?\s*)?\d+(?:\.\d+)?\s*%\s*(?:abv)?$/i;
/** A food name, whatever heading it sits under. */
export const isDish = (name: string) => (DISH.test(name) || PROTEIN_ONLY.test(name.trim())) && !BEER_STYLE.test(name);

// Beers whose whole name is a number (Firestone Walker 805, Kronenbourg 1664).
const NUMBER_BEER = /^(?:805|1664)$/;

// Cocktails by name that no spirit word gives away ("Mink Julep", "Bottomless Bloody Marys").
const COCKTAIL_NAME = /\b(?:juleps?|bloody mar(?:y|ys|ies)|mimosas?|bellinis?|sangria|spritz|mai tai|negroni|old fashioned|margaritas?)\b/i;
// A heading whose text was cut off at a dash ("VOLCANO —", "BEACHCOMBER —"): its description never made it, so it is not a named item.
const CUT_OFF = /\s[—–]\s*$/;
// An offer line, not an item ("Make it a Pitcher for").
const UPSELL = /^make it (?:a|an|your)\b/i;

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

/** True when an item listed as beer is really something else. `snippet` = the text it was read from. */
export function isNotBeer(item: string, snippet = ''): boolean {
  const name = item.trim();
  if (((name.match(/\p{L}/gu)?.length ?? 0) < 2 && !NUMBER_BEER.test(name)) || SIZE_AND_ABV.test(name) || isDish(name)) return true;
  if (WINE_COLOUR.test(name) || NEVER.test(name) || FREE_AT_END.test(name) || GREEK_OTHER.test(plain(name))) return true;
  if ((OTHER_DRINK.test(name) || INGREDIENTS.test(name)) && !BEER_STYLE.test(name)) return true;
  if (NA_MARK.test(name) || ABV_NAME.test(name)) return true;
  if (!BEER_STYLE.test(name) && (COCKTAIL_NAME.test(name) || CUT_OFF.test(name) || UPSELL.test(name))) return true;
  // The words right after this item's own price, up to the next price: a description made of spirits, cream, espresso...
  // is a cocktail or a mocktail. (An item whose name already says a beer style is never judged by this.)
  if (snippet && !BEER_STYLE.test(name)) {
    const at = snippet.toLowerCase().indexOf(name.toLowerCase());
    if (at >= 0) {
      const after = snippet.slice(at + name.length).replace(/^[^$]*\$\s?\d+(?:[.,]\d+)?/, '').split('$')[0].slice(0, 90);
      if (after.includes(',') && DESCRIBES_OTHER.test(after)) return true;
    }
  }
  if (CONTAINER_ONLY.test(name)) {
    const at = snippet.toLowerCase().indexOf(name.toLowerCase());
    if (at >= 0 && SOFT_CONTEXT.test(snippet.slice(Math.max(0, at - 60), at))) return true;
  }
  return false;
}

/** "Mocktail and Drafts" ($5 for either): what's left once the soft drink is taken off is still a beer deal. */
export const trimSoftDrink = (item: string) => item.replace(/^(?:mocktails?|sodas?|soft drinks?)\s*(?:and|&|\/|,)\s*(?=(?:drafts?|draughts?|beers?|pints?)\b)/i, '');
