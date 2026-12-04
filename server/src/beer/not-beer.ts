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
// Wine, cocktail and juice words that OTHER_DRINK misses because \b does not work next to accented letters ("Rosé /") or plurals ("Juices",
// "Mojitos"), and sparkling-wine words (brut, cava, crémant...). Letter-aware boundaries, so "Gin" never matches inside "Virgin" or "Ginger".
const WINE_EXTRA = /(?<![\p{L}\p{N}])(?:brut|cava|cr[eé]mants?|franciacorta|cuv[eé]e|spumante|espumante|ros[eé]s?|juices?|mojitos?|gin|rum|scotch|sekt|tavel|bandol|txakolina|vermentino|albari[nñ]o|gr[uü]ner)(?![\p{L}\p{N}])/iu;
const SPIRIT_BRAND = /(?<![\p{L}\p{N}])(?:jameson|chandon|mo[eë]t|makgeolli|makkoli|cognac|champagne|whisk(?:e)?y(?!\s+(?:barrel|aged|cask|ale|stout|porter))|bourbon(?!\s+(?:barrel|aged|cask|ale|stout|porter)))(?![\p{L}\p{N}])/iu;
const NO_ALCOHOL_NAME = /(?<![\p{L}\p{N}.,])00(?![\p{L}\p{N}.,])|(?<![\p{L}])(?:anef|ανεφ)/iu;
const VINTAGE = /(?<![\p{L}\p{N}])(?:19[5-9]\d|20[0-3]\d)(?![\p{L}\p{N}%])/u;
const BEER_STYLE =/\b(?:beers?|ipas?|dipa|neipa|lagers?|pils(?:ner|ener)?|stouts?|porters?|ales?|saison|gose|kölsch|kolsch|hefe(?:weizen)?|weiss(?:bier)?|witbier|bock|dunkel|helles|tripel|dubbel|lambic|m[aä]rzen|radler|shandy)\b/i;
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

// Formats that really do cost more than $16 ('4-pack', 'pitcher', 'growler', 'tower', a 22oz bomber, a flight...).
const BIG_FORMAT = /(?:pitchers?|towers?|buckets?|packs?|cases?|kegs?|growlers?|crowlers?|bombers?|bottles?|cans?|flights?|mugs?|boots?|\d+\s?(?:oz|ml|l)\b|\d+[- ]?(?:pk|pack))/i;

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

// Things a menu page sells that are not a drink at all: credits, passes, memberships, fees ("Annual online dining credit $15", "Only $3.75 per month").
const COMMERCE = /\b(?:credits?|gift ?cards?|e-?gift|memberships?|subscriptions?|rewards?|loyalty|points|plate pass|per (?:month|year)|a (?:month|year)|billed|annual(?:ly)?|delivery fee|service fee|surcharge|gratuity|tip)\b/i;
// The same, found in the text around a price (kept narrow: ordinary words like "tip" or "points" can sit near a real beer).
const COMMERCE_TEXT = /\b(?:per (?:month|year)|billed (?:monthly|annually|every)|dining credit|gift ?cards?|memberships?|plate pass)\b/i;
// A name that is only a word of an offer ("Only", "From", "Save"): the real name was lost.
const OFFER_WORD = /^(?:only|just|from|save|get|add|plus|each|starting|now|was|reg)\W*$/i;

// Soft drinks, bottled water and wine that were read as beer prices (found by the audit of live data: "Orange Crush Can $1.84", "Polland Spring $2",
// "Stella Rosa $2", "Matua Sauv Blanc / New Zealand 68 15 19"). A beer style in the name still wins.
const SODA_WATER_WINE = /(?<![\p{L}\p{N}])(?:(?:orange|grape|strawberry|cherry|pineapple|diet|cream)\s+crush|brisk|fresca|squirt|mug root|a&w|barq'?s|dr\.?\s?br\w*|pol+an?d\s+spring|arrowhead|dasani|aquafina|smartwater|gatorade|powerade|vitaminwater|lipton|stella rosa|sauv(?:ignon)?\.?\s+blanc|chenin|riesling|chardonnay|merlot|cabernet|pinot\s+(?:grigio|gris|noir)|malbec|zinfandel|tempranillo|syrah|shiraz|prosecco|moscato|lambrusco|sangiovese|montepulciano|barbera|nebbiolo|gew[uü]rztraminer|viognier|grenache)(?![\p{L}\p{N}])/iu;
// Not a drink at all: snacks, fees, event names ("Chips $2", "Corkage per can $2", "Aero Club Annual Beer Pong Tournament"), or a name that is only a generic word.
const EVENT_OR_FEE = /\b(?:tournament|beer pong|corkage|cover charge|admission|tickets?|beer of the month)\b/i;
const NOT_A_DRINK = /(?:\b(?:chips|corkage|tournament|pong|tickets?|cover charge|admission|popcorn|pretzels?|peanuts|fries|wings|nachos|beer of the month)\b|^(?:take|per bottle|per can|can drinks?|canned drinks?|drinks?|beverages?|sodas?|ice)\W*$)/i;

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

/** True when an item listed as beer is really something else. `snippet` = the text it was read from. */
export function isNotBeer(item: string, snippet = '', price?: number): boolean {
  const name = item.trim();
  // A price over $16 on a line with no sign of a beer (no style word, no size, no pack / pitcher / growler / bottle word) is a cocktail,
  // a bottle of wine or a dish that landed under a drinks heading ("Espresso Martini $25", "Charcuterie Board $33").
  if (price !== undefined && price > 16 && !BEER_STYLE.test(name) && !BIG_FORMAT.test(`${name} ${snippet.slice(0, 160)}`)) return true;
  // A discount or an add-on read as a price: the number right after the name is "$2 off ..." ("Draft Beer $2 off draft beer",
  // "Member Monday: $2 Off Beers") or the name itself starts with "add" ("(add 7oz Sidecar of Modelo $3)", "Add Any 5 oz Beer $2.25").
  if (/^\(?\s*add\b/i.test(name)) return true;
  if (snippet) {
    const at = snippet.toLowerCase().indexOf(name.toLowerCase());
    if (at >= 0 && /^[\s:\-–—.]{0,4}\$\s?\d+(?:[.,]\d+)?\s*(?:off(?!\s+color)|discount)\b/i.test(snippet.slice(at + name.length, at + name.length + 24))) return true;
  }
  if (((name.match(/\p{L}/gu)?.length ?? 0) < 2 && !NUMBER_BEER.test(name)) || SIZE_AND_ABV.test(name) || isDish(name)) return true;
  // Spirits, champagne and rice wine even when "IPA" is in the name ("Jameson Caskmates IPA Edition"); "00" and "anef" (Greek: without) mean alcohol-free.
  if (SPIRIT_BRAND.test(name) || NO_ALCOHOL_NAME.test(name)) return true;
  // A size line or a heading read as an item name ("12 oz can", "(16 oz can) 7.1 ABV Queens, NY", "Draft Beer Price", "IPA and Golden Ale flavors"):
  // the real beer is on the next line, so this price has no beer to belong to.
  if (/^\(?\s*\d+(?:\.\d+)?\s*(?:oz|ounce|ml|cl)\s*(?:cans?|bottles?|btls?|draft|draught)\b/i.test(name) || /^(?:(?:draft|draught|regular|sale|beer)\s+)*prices?:?$/i.test(name) || /\bflavou?rs?\s*$/i.test(name)) return true;
  // A vintage year on a name that says no beer style is a wine ("Nero d'Avola Sicilia 2020").
  if (VINTAGE.test(name) && !BEER_STYLE.test(name)) return true;
  if (WINE_COLOUR.test(name) || NEVER.test(name) || FREE_AT_END.test(name) || GREEK_OTHER.test(plain(name))) return true;
  if ((OTHER_DRINK.test(name) || INGREDIENTS.test(name) || WINE_EXTRA.test(name)) && !BEER_STYLE.test(name)) return true;
  if (NA_MARK.test(name) || ABV_NAME.test(name)) return true;
  // A surcharge sentence read as an item ("we can add $3 to each item ordered" -> "Can add", $3): not a drink at all.
  if (/^(?:we\s+)?can\s+add(?![a-z])|^add[- ]?ons?$|^extras?$/i.test(name)) return true;
  if (EVENT_OR_FEE.test(name)) return true; // even when the name says "beer" ("Annual Beer Pong Tournament")
  if ((SODA_WATER_WINE.test(name) || NOT_A_DRINK.test(name)) && !BEER_STYLE.test(name)) return true;
  if (OFFER_WORD.test(name) || ((COMMERCE.test(name) || COMMERCE_TEXT.test(snippet.slice(0, 160))) && !BEER_STYLE.test(name))) return true;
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

// What a beer's own text shows: a style, a brewery, an ABV, a pour size, or a draft/bottle/can word.
const BREWERY = /\b(?:brew(?:ing|ery|eries|ers?|house|works|co)?|brewpub|ales?|beer|hops?|hoppy|cervecer[ií]a|bräu|brau)\b/i;
const BEER_TEXT = /\b\d+(?:\.\d+)?\s*%|\babv\b|\b\d+(?:\.\d+)?\s?oz\b|\bpints?\b|\bdraft\b|\bdraught\b|\bon tap\b|\bbottles?\b|\bcans?\b|\b(?:lager|ale|ipa|pils(?:ner)?|stout|porter|hefeweizen|k[oö]lsch|saison|gose|wheat|pale|amber)\b/i;
/**
 * Does anything show this priced item is a beer? A name with a beer style or brewery, or text around it (its snippet) with an ABV,
 * a size in oz or a pint, or a draft / bottle / can / style word. Used where the place is not a bar, so a menu's passes, credits and
 * other non-drinks that happen to have a "$" never become beer prices. People's own reports and the team's entries do not need it.
 */
export function hasBeerEvidence(item: string, snippet = ''): boolean {
  return BEER_STYLE.test(item) || BREWERY.test(item) || BRAND.test(item) || BEER_TEXT.test(snippet);
}

// Well-known beers whose names carry no style word ("Corona $7", "Guinness $9"). Not a filter for what to drop: it only counts as evidence.
const BRAND = /\b(?:corona|heineken|guinness|stella|budweiser|bud(?: light)?|coors|miller|michelob|modelo|pacifico|peroni|blue moon|lagunitas|allagash|brooklyn|sierra nevada|dos equis|tecate|carlsberg|kronenbourg|1664|amstel|becks?|beck's|asahi|sapporo|kirin|tsingtao|singha|chang|tiger|hoegaarden|paulaner|franziskaner|erdinger|weihenstephaner|leffe|chimay|duvel|smithwick'?s|harp|newcastle|red stripe|presidente|victoria|bohemia|sol|estrella|moretti|pilsner urquell|samuel adams|sam adams|yuengling|pabst|pbr|rolling rock|shiner|negra modelo|kaiser|mythos|fix|alfa|nisos|vergina|athenian|stone|ballast point|karl strauss|modern times|green flash|lost abbey|firestone|goose island|founders|bell'?s|dogfish|sixpoint|montauk|hitachino|saint archer|st\.? archer|mother earth|coronado|societe|pizza port|alesmith|belching beaver|helm'?s|abnormal|resident|rip current|harland)\b/i;

/**
 * Which of one place's website prices (not food) are beers, for a place that is not a bar (a restaurant). A price passes on its own
 * evidence; otherwise it passes when its page ALSO shows a beer list: two or more prices on the same page that pass on their own
 * vouch for the page's other prices. A page with no beer on it ("Plate Pass", membership credits) vouches for nothing.
 */
export function keepEvidenced<T extends { item: string; snippet?: string; sourceUrl?: string; source?: string }>(ps: T[]): Set<T> {
  const own = new Set(ps.filter((p) => p.source !== 'website' || hasBeerEvidence(p.item, p.snippet)));
  const seeds = new Map<string, number>();
  for (const p of own) seeds.set(p.sourceUrl ?? '', (seeds.get(p.sourceUrl ?? '') ?? 0) + 1);
  const out = new Set(own);
  for (const p of ps) if ((seeds.get(p.sourceUrl ?? '') ?? 0) >= 2 && !isNotBeer(p.item, p.snippet)) out.add(p);
  return out;
}

/** Text a menu prints with a happy-hour price ("Not valid on holidays or special events", "Monday through Friday | 4-6PM"). */
export const HAPPY_HOUR_TEXT = /\bhappy\s*hour\b|not valid on holidays|specials? events|unavailable for takeout/i;

/**
 * The ids of the website prices at restaurant venues that show nothing of being a beer, to leave out of the data. Matches by price id,
 * never by object: callers read the prices again (a fresh copy of every price) before filtering, and a comparison of objects then
 * matches nothing and drops every restaurant price (this happened once: all restaurant beer prices vanished from the live site).
 */
export function unevidencedIds<T extends { id: string; venueId: string; item: string; snippet?: string; sourceUrl?: string; source?: string }>(
  prices: T[], isRestaurant: (venueId: string) => boolean, isBeer: (p: T) => boolean,
): Set<string> {
  const groups = new Map<string, T[]>();
  for (const p of prices) {
    if (p.source !== 'website' || !isBeer(p) || isNotBeer(p.item, p.snippet) || !isRestaurant(p.venueId)) continue;
    (groups.get(p.venueId) ?? groups.set(p.venueId, []).get(p.venueId)!).push(p);
  }
  const drop = new Set<string>();
  for (const ps of groups.values()) {
    const ok = new Set([...keepEvidenced(ps)].map((p) => p.id));
    for (const p of ps) if (!ok.has(p.id)) drop.add(p.id);
  }
  return drop;
}

/**
 * Everything the export leaves out of the website beer prices, in ONE pass over ONE list (so there is nothing to match between two
 * reads): what is not beer at all, and, at restaurants, what shows no sign of being beer. Other prices pass through untouched.
 * Returns what it removed so the export can refuse to publish if the numbers look wrong.
 */
export function dropNonBeerWebsitePrices<T extends { id: string; venueId: string; item: string; snippet?: string; sourceUrl?: string; source?: string }>(
  prices: T[], isRestaurant: (venueId: string) => boolean, isBeer: (p: T) => boolean,
): { kept: T[]; considered: number; notBeer: number; noEvidence: number } {
  const websiteBeer = (p: T) => p.source === 'website' && isBeer(p);
  const unevidenced = unevidencedIds(prices, isRestaurant, isBeer);
  let considered = 0, notBeer = 0, noEvidence = 0;
  const kept = prices.filter((p) => {
    if (!websiteBeer(p)) return true;
    considered++;
    if (isNotBeer(p.item, p.snippet)) { notBeer++; return false; }
    if (unevidenced.has(p.id)) { noEvidence++; return false; }
    return true;
  });
  return { kept, considered, notBeer, noEvidence };
}
