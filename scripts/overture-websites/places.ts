import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DuckDBInstance } from '@duckdb/node-api';
import { gatePlace, type Gated, type OverturePlaceRow } from '../../server/src/beer/overture.ts';

/**
 * Writes server/overture-places.json: bars, breweries and liquor stores Overture Maps lists around the launch cities, passing the
 * gate in server/src/beer/overture.ts (open, confident, and either its own website or three listing datasets). The daily refresh
 * adds the ones OpenStreetMap does not list (applySeed in server/src/beer/refresh.ts). Overture data is open; every source record
 * must carry a permissive license. See README.md.
 *
 *   npx tsx places.ts [--release 2026-11-18.0] [--area lat,lng,miles]...
 */
const here = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(here, '../../server/overture-places.json');
// San Diego and Seattle. New York would add about 5,700 places (its daily crawl would nearly double) and Athens passes the gate
// with none: add them with --area (40.7306,-73.9352,20 and 37.9838,23.7275,25) once the daily run's time allows.
const DEFAULT_AREAS = ['32.8566,-117.2091,25', '47.6062,-122.3321,15'];
const PERMISSIVE = ['CDLA-Permissive-2.0', 'CDLA-Permissive-1.0', 'Apache-2.0', 'CC0-1.0', 'MIT', 'CC-BY-4.0'].map((l) => `'${l}'`).join(',');

const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const all = (name: string) => args.flatMap((a, i) => (a === `--${name}` ? [args[i + 1]] : []));

const latestRelease = async () => {
  const xml = await (await fetch('https://overturemaps-us-west-2.s3.amazonaws.com/?list-type=2&prefix=release/&delimiter=/')).text();
  const names = [...xml.matchAll(/<Prefix>release\/([^/<]+)\/<\/Prefix>/g)].map((m) => m[1]).sort();
  if (!names.length) throw new Error('no Overture release found');
  return names[names.length - 1];
};

const release = flag('release') ?? await latestRelease();
const areas = (all('area').length ? all('area') : DEFAULT_AREAS).map((a) => a.split(',').map(Number) as [number, number, number]);
const con = await (await DuckDBInstance.create(':memory:')).connect();
await con.run("INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial; SET s3_region='us-west-2'; SET s3_url_style='path';");
console.log(`Overture release ${release}; ${areas.length} areas`);

const places = new Map<string, Gated>();
for (const [lat, lng, miles] of areas) {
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
  console.log(`  ${lat},${lng} (${miles} mi): ${rows.length} open places, ${kept} pass the gate`);
}
const list = [...places.values()].sort((a, b) => a.id.localeCompare(b.id));
writeFileSync(OUT, JSON.stringify({ release, generatedAt: new Date().toISOString(), places: list }) + '\n');
console.log(`wrote ${list.length} places to ${OUT}`);
