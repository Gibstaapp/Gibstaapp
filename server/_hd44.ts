import { readSite } from './src/beer/site-fetch.ts';
for (const [name, url] of [['Los Cabos', 'https://loscabosbremerton.com/'], ['Jewel', 'https://www.jewelofindiawa.com/']] as const) {
  try {
    const r: any = await readSite({ id: 'osm:test', name, kind: 'restaurant', lat: 47.6, lng: -122.6, source: 'osm', website: url } as any, fetch as any);
    console.log(name, Object.keys(r), 'prices', r.prices?.length, 'hh', r.happyHours?.length, 'status', r.status, (r.prices ?? []).filter((p: any) => p.category !== 'food').slice(0, 3).map((p: any) => p.item + ' ' + p.price));
  } catch (e) { console.log(name, 'ERR', (e as Error).message.slice(0, 200)); }
}
