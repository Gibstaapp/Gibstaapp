import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DuckDBInstance } from '@duckdb/node-api';
import type { BeerVenue } from '@gib/shared';
import { matchWebsites, type HintsFile, type MatchStats, type OvertureRow, type WebsiteHint } from '../../server/src/beer/hints.ts';

/**
 * Writes server/website-hints.json: websites for places OpenStreetMap lists without one, found by matching them to
 * Overture Maps places (open data; every source record must carry a permissive license). See README.md.
 *
 *   npx tsx generate.ts --beer <beer.json file or URL> [--release 2026-11-18.0] [--area lat,lng,miles]...
 */
const here = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(here, '../../server/website-hints.json');
// The cities of LAUNCH_AREAS (server/src/beer/refresh.ts) and the home area. Pass --area to cover another city.
const DEFAULT_AREAS = ['32.8566,-117.2091,25', '40.7306,-73.9352,20', '37.9838,23.7275,25'];
const PERMISSIVE = ['CDLA-Permissive-2.0', 'CDLA-Permissive-1.0', 'Apache-2.0', 'CC0-1.0', 'MIT', 'CC-BY-4.0'];

const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const all = (name: string) => args.flatMap((a, i) => (a === `--${name}` ? [args[i + 1]] : []));

async function readBeer(src: string): Promise<{ venues: BeerVenue[] }> {
  if (/^https?:\/\//.test(src)) {
    const r = await fetch(src);
    if (!r.ok) throw new Error(`${src}: ${r.status}`);
    return r.json() as Promise<{ venues: BeerVenue[] }>;
  }
  return JSON.parse(readFileSync(src, 'utf8'));
}

async function latestRelease(): Promise<string> {
  const xml = await (await fetch('https://overturemaps-us-west-2.s3.amazonaws.com/?list-type=2&prefix=release/&delimiter=/')).text();
  const names = [...xml.matchAll(/<Prefix>release\/([^/<]+)\/<\/Prefix>/g)].map((m) => m[1]).sort();
  if (!names.length) throw new Error('no Overture release found');
  return names[names.length - 1];
}

async function overturePlaces(release: string, lat: number, lng: number, miles: number): Promise<OvertureRow[]> {
  const dLat = miles / 69, dLng = miles / (69 * Math.cos((lat * Math.PI) / 180));
  const con = await (await DuckDBInstance.create(':memory:')).connect();
  await con.run("INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial; SET s3_region='us-west-2'; SET s3_url_style='path';");
  const licenses = PERMISSIVE.map((l) => `'${l}'`).join(',');
  const sql = `
    SELECT id, names.primary AS name, taxonomy.primary AS category, websites, operating_status AS status, confidence,
           ST_Y(geometry) AS lat, ST_X(geometry) AS lng
    FROM read_parquet('s3://overturemaps-us-west-2/release/${release}/theme=places/type=place/*', hive_partitioning=1)
    WHERE bbox.xmin BETWEEN ${lng - dLng} AND ${lng + dLng} AND bbox.ymin BETWEEN ${lat - dLat} AND ${lat + dLat}
      AND names.primary IS NOT NULL AND websites IS NOT NULL AND len(websites) > 0
      AND regexp_matches(taxonomy.primary, 'bar|pub|brew|beer|tavern|nightclub|lounge|restaurant|grill|taproom|winery|distill|liquor|gastro|cafe|brasserie|bistro')
      AND NOT regexp_matches(taxonomy.primary, 'barber|public|publish')
      AND list_bool_and(list_transform(sources, lambda s: s.license IN (${licenses})))`;
  return (await (await con.runAndReadAll(sql)).getRowObjectsJson()) as unknown as OvertureRow[];
}

const beerSrc = flag('beer');
if (!beerSrc) { console.error('usage: npx tsx generate.ts --beer <beer.json file or URL> [--release ID] [--area lat,lng,miles]...'); process.exit(1); }
const release = flag('release') ?? await latestRelease();
const areas = (all('area').length ? all('area') : DEFAULT_AREAS).map((a) => a.split(',').map(Number) as [number, number, number]);
const previous: Partial<HintsFile> = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : {};
const blocked = new Set(previous.blocked ?? []);
const beer = await readBeer(beerSrc);
console.log(`Overture release ${release}; ${areas.length} areas; ${blocked.size} places blocked by hand`);

const hints = new Map<string, WebsiteHint>();
const total: MatchStats = { targets: 0, noName: 0, noCandidate: 0, closed: 0, noSite: 0, ambiguous: 0, matched: 0 };
for (const [lat, lng, miles] of areas) {
  const metres = (v: BeerVenue) => { const R = 3958.8, r = (d: number) => (d * Math.PI) / 180; const h = Math.sin(r(v.lat - lat) / 2) ** 2 + Math.cos(r(lat)) * Math.cos(r(v.lat)) * Math.sin(r(v.lng - lng) / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
  // Places that have no website of their own and that the website crawl would read (not shops, not hand-entered ones).
  const targets = beer.venues.filter((v) => v.source === 'osm' && (!v.website || v.websiteSource === 'overture') && (v.kind === 'bar' || v.kind === 'brewery') && metres(v) <= miles && !blocked.has(v.id));
  const rows = await overturePlaces(release, lat, lng, miles);
  const { hints: found, stats } = matchWebsites(targets, rows);
  for (const h of found) hints.set(h.id, h);
  for (const k of Object.keys(total) as (keyof MatchStats)[]) total[k] += stats[k];
  console.log(`  ${lat},${lng} (${miles} mi): ${rows.length} Overture places with a website, ${stats.targets} places to match -> ${stats.matched} matched (${stats.noCandidate} none nearby, ${stats.noSite} no usable site, ${stats.ambiguous} ambiguous, ${stats.closed} closed)`);
}

const file: HintsFile = {
  release,
  generatedAt: new Date().toISOString(),
  license: `Websites from Overture Maps Foundation places (release ${release}). Every source record is licensed CDLA-Permissive-2.0, Apache-2.0 or CC0-1.0; see https://docs.overturemaps.org/attribution/`,
  hints: [...hints.values()].sort((a, b) => a.id.localeCompare(b.id)),
  ...(blocked.size ? { blocked: [...blocked].sort() } : {}),
};
writeFileSync(OUT, JSON.stringify(file, null, 1) + '\n');
console.log(`wrote ${OUT}: ${file.hints.length} hints (${total.matched} of ${total.targets} places)`);
