import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DuckDBInstance } from '@duckdb/node-api';
import { gatePlace, type Gated, type OverturePlaceRow } from '../../server/src/beer/overture.ts';

/**
 * Writes server/data/overture-cities.json: the bars, breweries, liquor stores and bar-and-grill restaurants Overture Maps lists around
 * every city of scripts/browser-crawl/cities.json (and any --area), passing the same gate as the daily data (open, confident, its own
 * website or three listing datasets, permissive licenses only). The overnight seeding (scripts/browser-crawl/seed.ts) adds the ones
 * OpenStreetMap does not list to each map square it stores for the Worker, so small towns (a ski resort has a handful of OpenStreetMap bars
 * and many more in Overture) are not left nearly empty. The seeder runs this itself when the file is missing or older than 30 days.
 *
 *   npx tsx places-cities.ts [--release 2026-11-18.0] [--area lat,lng,miles]... [--only-areas] [--out file.json]
 */
const here = dirname(fileURLToPath(import.meta.url));
const PERMISSIVE = ['CDLA-Permissive-2.0', 'CDLA-Permissive-1.0', 'Apache-2.0', 'CC0-1.0', 'MIT', 'CC-BY-4.0'].map((l) => `'${l}'`).join(',');

const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const all = (name: string) => args.flatMap((a, i) => (a === `--${name}` ? [args[i + 1]] : []));
// --only-areas: just the --area circles, not the cities of cities.json (the demand seeding asks for the squares people searched);
// --out: where to write the result (default server/data/overture-cities.json).
const ONLY_AREAS = args.includes('--only-areas');
const OUT = resolve(flag('out') ?? resolve(here, '../../server/data/overture-cities.json'));

const latestRelease = async () => {
  const xml = await (await fetch('https://overturemaps-us-west-2.s3.amazonaws.com/?list-type=2&prefix=release/&delimiter=/')).text();
  const names = [...xml.matchAll(/<Prefix>release\/([^/<]+)\/<\/Prefix>/g)].map((m) => m[1]).sort();
  if (!names.length) throw new Error('no Overture release found');
  return names[names.length - 1];
};

const cities = (JSON.parse(readFileSync(resolve(here, '../browser-crawl/cities.json'), 'utf8')) as { cities: { name: string; lat: number; lng: number; radius: number }[] }).cities;
// A little wider than the seeded circle: the seeder stores whole map squares, which stick out past it.
const areas: [string, number, number, number][] = [
  ...(ONLY_AREAS ? [] : cities).map((c): [string, number, number, number] => [c.name, c.lat, c.lng, c.radius + 5]),
  ...all('area').map((a): [string, number, number, number] => { const [lat, lng, miles] = a.split(',').map(Number); return [`area ${a}`, lat, lng, miles]; }),
];
const release = flag('release') ?? await latestRelease();
const con = await (await DuckDBInstance.create(':memory:')).connect();
await con.run("INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial; SET s3_region='us-west-2'; SET s3_url_style='path';");
console.log(`Overture release ${release}; ${areas.length} areas`);

const places = new Map<string, Gated>();
for (const [name, lat, lng, miles] of areas) {
  const dLat = miles / 69, dLng = miles / (69 * Math.cos((lat * Math.PI) / 180));
  const rows = (await (await con.runAndReadAll(`
    SELECT id, names.primary AS name, taxonomy.primary AS category, websites, operating_status AS status, confidence,
           len(sources) AS nsources, addresses[1].freeform AS address, ST_Y(geometry) AS lat, ST_X(geometry) AS lng
    FROM read_parquet('s3://overturemaps-us-west-2/release/${release}/theme=places/type=place/*', hive_partitioning=1)
    WHERE bbox.xmin BETWEEN ${lng - dLng} AND ${lng + dLng} AND bbox.ymin BETWEEN ${lat - dLat} AND ${lat + dLat}
      AND names.primary IS NOT NULL AND operating_status = 'open'
      AND list_bool_and(list_transform(sources, lambda s: s.license IN (${PERMISSIVE})))`)).getRowObjectsJson()) as unknown as OverturePlaceRow[];
  let kept = 0;
  for (const r of rows) { const g = gatePlace(r); if (g) { places.set(g.id, g); kept++; } }
  console.log(`  ${name}: ${rows.length} open places, ${kept} pass the gate`);
}
const list = [...places.values()].sort((a, b) => a.id.localeCompare(b.id));
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({ release, generatedAt: new Date().toISOString(), places: list }) + '\n');
console.log(`wrote ${list.length} places to ${OUT}`);
