import { DuckDBInstance } from '@duckdb/node-api';
import { nameKey } from '../../server/src/beer/hints.ts';

/**
 * How much would Overture add to OpenStreetMap around one city? Counts only, writes nothing:
 *
 *   npx tsx places-probe.ts [lat lng miles] [name fragment to look for]
 *
 * Overture bars/pubs/breweries/liquor stores (permissive licenses only) are matched to the live site's OpenStreetMap places by
 * name key within 150 m; the rest are "Overture only". Confidence of matched (known to exist) vs Overture-only places shows
 * where a "probably exists" cutoff belongs.
 */
const [lat, lng, miles, find] = [Number(process.argv[2] ?? 47.6062), Number(process.argv[3] ?? -122.3321), Number(process.argv[4] ?? 15), process.argv[5] ?? 'tig'];
const PERMISSIVE = ['CDLA-Permissive-2.0', 'CDLA-Permissive-1.0', 'Apache-2.0', 'CC0-1.0', 'MIT', 'CC-BY-4.0'].map((l) => `'${l}'`).join(',');

const xml = await (await fetch('https://overturemaps-us-west-2.s3.amazonaws.com/?list-type=2&prefix=release/&delimiter=/')).text();
const release = [...xml.matchAll(/<Prefix>release\/([^/<]+)\/<\/Prefix>/g)].map((m) => m[1]).sort().pop()!;
const dLat = miles / 69, dLng = miles / (69 * Math.cos((lat * Math.PI) / 180));
const con = await (await DuckDBInstance.create(':memory:')).connect();
await con.run("INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial; SET s3_region='us-west-2'; SET s3_url_style='path';");
const t0 = Date.now();
const rows = (await (await con.runAndReadAll(`
  SELECT id, names.primary AS name, taxonomy.primary AS category, websites, operating_status AS status, confidence,
         len(sources) AS nsources, list_bool_and(list_transform(sources, lambda s: s.license IN (${PERMISSIVE}))) AS permissive,
         ST_Y(geometry) AS lat, ST_X(geometry) AS lng
  FROM read_parquet('s3://overturemaps-us-west-2/release/${release}/theme=places/type=place/*', hive_partitioning=1)
  WHERE bbox.xmin BETWEEN ${lng - dLng} AND ${lng + dLng} AND bbox.ymin BETWEEN ${lat - dLat} AND ${lat + dLat}
    AND names.primary IS NOT NULL
    AND regexp_matches(taxonomy.primary, 'bar|pub|brew|beer|tavern|taproom|liquor|nightclub|lounge')
    AND NOT regexp_matches(taxonomy.primary, 'barber|public|publish')`)).getRowObjectsJson()) as any[];
console.log(`release ${release}: ${rows.length} Overture bar-like places within ${miles} mi of ${lat},${lng} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);

// The live site's OpenStreetMap places for the same circle.
const tileOf = (a: number, b: number) => `${Math.floor(a * 10)}_${Math.floor(b * 10)}`;
const idx = await (await fetch('https://gibstaapp.github.io/Gibstaapp/data/beer/index.json')).json() as { tiles: string[] };
const osm: { id: string; name: string; lat: number; lng: number; kind: string }[] = [];
const want = new Set<string>();
for (let a = lat - dLat; a <= lat + dLat + 0.1; a += 0.1) for (let b = lng - dLng; b <= lng + dLng + 0.1; b += 0.1) want.add(tileOf(a, b));
for (const t of idx.tiles.filter((x) => want.has(x))) {
  const res = await fetch(`https://gibstaapp.github.io/Gibstaapp/data/beer/${t}.json`);
  if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) { console.log(`  (tile ${t} not available: ${res.status})`); continue; }
  osm.push(...(await res.json() as { venues: any[] }).venues);
}
console.log(`${osm.length} OpenStreetMap places on the live site in those squares`);

const metres = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => { const R = 6371000, r = (d: number) => (d * Math.PI) / 180; const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
const osmKeys = osm.map((v) => ({ k: nameKey(v.name), v }));
const bin = (c: number) => (c >= 0.9 ? '>=0.9' : c >= 0.8 ? '0.8-0.9' : c >= 0.7 ? '0.7-0.8' : c >= 0.5 ? '0.5-0.7' : '<0.5');
const matched: Record<string, number> = {}, only: Record<string, number> = {}, onlyOpen: Record<string, number> = {};
let onlyN = 0, onlyOpenSite = 0;
for (const r of rows.filter((x) => x.permissive)) {
  const k = nameKey(r.name);
  const twin = k && osmKeys.some((o) => o.k === k && metres(o.v, r) <= 150);
  const b = bin(Number(r.confidence));
  if (twin) matched[b] = (matched[b] ?? 0) + 1;
  else { only[b] = (only[b] ?? 0) + 1; onlyN++; if (r.status === 'open' || !r.status) { onlyOpen[b] = (onlyOpen[b] ?? 0) + 1; if (r.websites?.length) onlyOpenSite++; } }
}
const cats = (rows2: any[]) => Object.entries(rows2.reduce((a: Record<string, number>, r) => (a[r.category] = (a[r.category] ?? 0) + 1, a), {})).sort((a, b) => b[1] - a[1]).slice(0, 18).map(([k, n]) => `${k}:${n}`).join('  ');
const isTwin = (r: any) => { const k = nameKey(r.name); return !!k && osmKeys.some((o) => o.k === k && metres(o.v, r) <= 150); };
console.log('categories, matched to OSM  :', cats(rows.filter((r) => r.permissive && isTwin(r))));
console.log('categories, Overture only   :', cats(rows.filter((r) => r.permissive && !isTwin(r) && Number(r.confidence) >= 0.8 && (r.status === 'open' || !r.status))));
console.log('confidence of Overture places that DO match an OSM place (they exist):', matched);
console.log(`Overture-only places: ${onlyN} (open status: ${Object.values(onlyOpen).reduce((a, b) => a + b, 0)}, with a website: ${onlyOpenSite})`);
console.log('  all Overture-only by confidence:', only);
console.log('  open Overture-only by confidence:', onlyOpen);
const hit = rows.filter((r) => new RegExp(find, 'i').test(r.name));
console.log(`\nnames matching "${find}" in Overture:`);
for (const r of hit) console.log(`  ${r.name} | ${r.category} | ${r.status} | conf ${Number(r.confidence).toFixed(2)} | sources ${r.nsources} | ${r.websites?.[0] ?? '-'} | OSM twin: ${osmKeys.some((o) => o.k === nameKey(r.name) && metres(o.v, r) <= 150)}`);
