/**
 * Last gate before anything is shown as a beer price: is this item something else (a soft drink, water, a
 * mocktail, alcohol-free "beer", wine, a cocktail)? Every reader of prices goes through it, and so do the
 * website's data files, so prices saved before a rule existed are dropped too. Browser-safe.
 */

// Never beer, whatever else the name says.
const NEVER = /\b(?:ginger\s?(?:ale|beer)|root\s?beer|birch beer|mocktails?|zero[- ]?proof|spirit[- ]?free|virgin|nojito|non[- ]?alc\w*|alcohol[- ]?free|n\/a|na beer|hard seltzer|seltzers?|hard (?:tea|kombucha)|kombucha)\b|(?<![\d.])0[.,]0(?![\d])/i;
// Soft drinks, wine and cocktails: not beer unless the name also says a beer style ("Kentucky Cocoa Porter",
// "Japanese Matcha Beer", "Sloop Juice IPA", "Bourbon Barrel Stout").
const OTHER_DRINK = /\b(?:water|waters|sparkling|spring bottle|poland spring|pellegrino|perrier|evian|red ?bull|monster energy|energy drink|snapple|jarritos?|sunkist|pepsi|coke|coca[- ]?cola|cola|sprite|fanta|dr\.? ?pepper|mountain dew|7 ?up|limca|thums up|lemonade|arnold palmer|iced tea|ice tea|sweet tea|green tea|thai tea|milk tea|boba|chai|coffee|espresso|latte|cappuccino|cocoa|matcha|juice|nectar|soda|soft drinks?|tonic|smoothie|milkshake|shake|horchata|agua(?:s)? fresca|lassi|wine|chianti|malbec|moscato|prosecco|champagne|pinot|cabernet|chardonnay|sauvignon|merlot|ros[eé]|montepulciano|sangiovese|vernaccia|lambrusco|grenache|riesling|sake|soju|shochu|negroni|margaritas?|paloma|mojito|spritz|martinis?|mimosas?|bellinis?|colada|daiquiri|mezcalitas?|sangria|sangrita|fizz|tea|falanghina|aglianico|super tuscan|nebbiolo|tempranillo|barbera|primitivo|dry white|chilled red|red blend|chilaquiles|tamales|french toast|granola|hummus|wings|pretzel knots|aioli|prosciutto|arrosticini|cheeses|dessert|cocktails?|tequila|vodka|whiske?y|bourbon|mezcal|liqueur|aperitivo|dressing|ciders?|perry|mead)\b/i;
const BEER_STYLE = /\b(?:beers?|ipas?|dipa|neipa|lagers?|pils(?:ner|ener)?|stouts?|porters?|ales?|saison|gose|kölsch|kolsch|hefe(?:weizen)?|weiss(?:bier)?|witbier|bock|dunkel|helles|tripel|dubbel|lambic|m[aä]rzen|radler|shandy)\b/i;
// A list of ingredients ("Kale, spinach, ginger, lemon") is a juice or a dish, not a beer's name.
const INGREDIENTS = /^[^,$%\d]+(?:,[^,$%\d]+){2,}$/;
// A whole name that is only a wine colour.
const WINE_COLOUR = /^(?:red|white|ros[eé]|orange)$/i;
// "ΑΛΦΑ FREE", "Heineken Free", "Βεργίνα Χωρίς Αλκοόλ" (but "Gluten Free" beer is beer).
const FREE_AT_END = /(?<!gluten[- ])\bfree\s*(?:\d+\s?ml)?\s*$/i;
const GREEK_OTHER = /χωρις(?!\s+γλουτ)|ανευ|αναψυκτικ|νερο\b|νερο\s|χυμο|καφε/;
// A name that only says how it's served ("12 Oz Can", "To Go", "Ginger Can"): what it is comes from the lines before.
const CONTAINER_ONLY = /^(?:(?:\d+(?:\.\d+)?\s*(?:oz|ml|l)\.?|oz|bottled?|bottles?|cans?|canned|large|small|regular|glass|cold|ice|to go|ginger|bot|six[- ]?packs?|\d+[- ]?(?:packs?|pks?))\s*)+$/i;
const SOFT_CONTEXT = /\b(?:soda|soft drinks?|coke|cola|pepsi|sprite|dr\.? ?pepper|lemonade|iced tea|juice|water|fountain|snapple|jarritos|fanta|limca|beverages?|drink)\b/i;

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

/** True when an item listed as beer is really something else. `snippet` = the text it was read from. */
export function isNotBeer(item: string, snippet = ''): boolean {
  const name = item.trim();
  if (!name || WINE_COLOUR.test(name) || NEVER.test(name) || FREE_AT_END.test(name) || GREEK_OTHER.test(plain(name))) return true;
  if ((OTHER_DRINK.test(name) || INGREDIENTS.test(name)) && !BEER_STYLE.test(name)) return true;
  if (CONTAINER_ONLY.test(name)) {
    const at = snippet.toLowerCase().indexOf(name.toLowerCase());
    if (at >= 0 && SOFT_CONTEXT.test(snippet.slice(Math.max(0, at - 60), at))) return true;
  }
  return false;
}

/** "Mocktail and Drafts" ($5 for either): what's left once the soft drink is taken off is still a beer deal. */
export const trimSoftDrink = (item: string) => item.replace(/^(?:mocktails?|sodas?|soft drinks?)\s*(?:and|&|\/|,)\s*(?=(?:drafts?|draughts?|beers?|pints?)\b)/i, '');
