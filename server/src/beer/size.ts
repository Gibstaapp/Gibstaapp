/**
 * The serving size a menu actually states, for prices read without one, so "cheapest" doesn't rank a 12 oz bottle
 * as a pint. Only from the item's own name, or a size written right against its own price: the text around a price
 * also holds the neighbours' sizes, and a guessed size would be invented data. Browser-safe.
 */
const VOLUME = /(?<![\d.,])(\d{1,3}(?:[.,]\d+)?)\s?(fl\.?\s?oz|oz|ml|cl)(?![a-z])\.?/gi;

function volume(n: string, unit: string): string | undefined {
  const v = Number(n.replace(',', '.'));
  const u = unit.toLowerCase().includes('oz') ? 'oz' : unit.toLowerCase();
  const ml = u === 'ml' ? v : u === 'cl' ? v * 10 : 0;
  // Nothing bigger than one person's glass: a pitcher's price per ounce would make it "cheapest".
  if (u === 'oz') return v >= 2 && v <= 32 ? `${v}oz` : undefined;
  return ml >= 100 && ml <= 1000 ? `${ml}ml` : undefined;
}

/** The size an item's name states; nothing when it names two different ones. */
function sizeInName(name: string): string | undefined {
  // A bucket or a pack is several drinks: its size says nothing about what the price buys.
  if (/\b(?:bucket|pack|case|flight)\b|\d\s?-?\s?pk\b/i.test(name)) return undefined;
  const found = new Set([...name.matchAll(VOLUME)].map((m) => volume(m[1], m[2])).filter((x): x is string => !!x));
  if (found.size > 1) return undefined;
  if (found.size) return [...found][0];
  if (/\bpitchers?\b/i.test(name)) return undefined;
  const words = [/\bpints?\b/i.test(name) && 'pint', /\btall\s?boys?\b/i.test(name) && '24oz'].filter((x): x is string => !!x);
  return words.length === 1 ? words[0] : undefined;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function statedSize(item: string, price: number, snippet = ''): string | undefined {
  const named = sizeInName(item);
  if (named) return named;
  // The pattern below needs a slash between the price and the size: without one in the text there is nothing to find, so the
  // (costly) pattern is not even built. Most prices have no size, and this ran for every one of them on every ranking.
  if (!snippet.includes('/')) return undefined;
  // "House Blonde $4.00/16oz": this item, then this price, then a slash and the size.
  const amount = Number.isInteger(price) ? `${price}(?:\\.00)?` : `${price.toFixed(2).replace(/0$/, '0?').replace('.', '[.,]')}`;
  const m = new RegExp(`${escape(item)}[\\s\\-–—:|.]{0,5}\\$\\s?${amount}(?![\\d.,])\\s?/\\s?(\\d{1,3}(?:[.,]\\d+)?)\\s?(fl\\.?\\s?oz|oz|ml|cl)(?![a-z])`, 'i').exec(snippet);
  return m ? volume(m[1], m[2]) : undefined;
}

/** A website's beer price with its stated size filled in. Everything else is returned as it is. */
export function withStatedSize<T extends { item: string; price: number; size?: string; snippet?: string; source: string; category?: string }>(p: T): T {
  if (p.size || p.source !== 'website' || (p.category && p.category !== 'beer')) return p; // beer only: food, cocktails and wine are priced per item
  const size = statedSize(p.item, p.price, p.snippet);
  return size ? { ...p, size } : p;
}
