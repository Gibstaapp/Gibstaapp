import { readFileSync } from 'node:fs';
import { rankItems } from './src/pricing/engine.ts';
const S = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const d = JSON.parse(readFileSync(S + 'weed.json', 'utf8'));
const stores = new Map<string, any>(d.stores.map((s: any) => [s.id, s]));
const prof: any = { homeZip: '92101', lat: 32.7157, lng: -117.1611, radiusMiles: 20, veteran: false, senior: false, student: false, visitedStoreIds: [], onboarded: true, notifyHour: 7 };
const cats = new Set<string>(d.products.map((p: any) => p.category));
console.log('categories', [...cats].join(','));
for (const cat of ['flower', 'vape', 'edible']) {
  for (const openNow of [false]) {
    const r = rankItems(d.products, stores, d.deals, new Map(), prof, { category: cat as any, mode: 'pickup', maxMiles: 20, openNow, limit: 200 } as any);
    const shown = r.slice(0, 200);
    const ids = new Set(shown.map((i: any) => i.store.id));
    const all = new Set(r.map((i: any) => i.store.id));
    const ma = [...all].filter((id) => /march/i.test(stores.get(id as string).name));
    const maShown = [...ids].filter((id) => /march/i.test(stores.get(id as string).name));
    console.log(cat, 'items', r.length, '| stores in full ranking', all.size, '| stores in top 200', ids.size, '| M&A in ranking', ma.length, 'in top200', maShown.length);
  }
}
const per: Record<string, number> = {};
for (const p of d.products) per[p.storeId] = (per[p.storeId] ?? 0) + 1;
const counts = Object.values(per).sort((a, b) => a - b);
console.log('products per store: min', counts[0], 'median', counts[counts.length >> 1], 'max', counts.at(-1), '| stores at exactly 300:', counts.filter((c) => c === 300).length, 'of', counts.length);
const bySrc: Record<string, number[]> = {};
for (const s of d.stores) (bySrc[s.id.split(':')[0]] ??= []).push(per[s.id] ?? 0);
for (const [k, v] of Object.entries(bySrc)) console.log(k, 'stores', v.length, 'max products', Math.max(...v), 'at300', v.filter((x) => x === 300).length);
