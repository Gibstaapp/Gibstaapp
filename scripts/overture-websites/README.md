# Regenerating `server/website-hints.json`

Most bars on OpenStreetMap have no website tag, so the daily website crawl can't read their prices. Overture Maps
(open data, https://overturemaps.org) knows a website for many of them. This tool matches the two and writes the matches
to `server/website-hints.json`, which the app applies after every OpenStreetMap load (`applySeed()` in
`server/src/beer/refresh.ts`; the rules are in `server/src/beer/hints.ts`, with tests).

Results in San Diego, New York and Athens (Nov 2026 data): 684 places got a website, and about one in four of those
gives a beer price or happy hour when crawled, roughly 145 places that had no price before.

## Run it (about 2 minutes, a few hundred MB of reads from Overture's public bucket, nothing is installed globally)

```
cd scripts/overture-websites
npm install                       # its own dependency (DuckDB), kept out of the main package-lock
npx tsx generate.ts --beer https://<github-owner>.github.io/Gibstaapp/data/beer.json
```

- `--beer`: the current places (the live site's `beer.json`, or a local copy). Only places with no website of their own are matched.
- `--release 2026-11-18.0`: an Overture release (default: the newest one).
- `--area lat,lng,miles` (repeatable): cover another city. Default: the three launch cities. Keep this in step with
  `LAUNCH_AREAS` in `server/src/beer/refresh.ts`.

Regenerate about monthly (Overture publishes monthly), or when you add a city. Commit the new file; the diff is
reviewable line by line.

## How a match is made (and why it errs on the side of skipping)

A wrong match would put another bar's prices on this one, so a place is only matched when all of these hold:

1. Overture has a place with the same name (ignoring "the", "bar", "grill", punctuation, accents) within 150 m.
2. That record is not marked permanently closed.
3. Its website is the place's own: not Facebook, Instagram, Yelp, delivery, ticketing, ordering (Toast), reservation
   or directory/magazine pages (`UNUSABLE_SITE`). A site whose address has nothing in common with the name must be a
   front page, not a deep link (a deep link is usually a directory listing).
4. Exactly one website is left among the candidates (the same site on several records, or a chain's site, counts as one).
5. Every source record behind Overture's place carries a permissive license (CDLA-Permissive, Apache-2.0, CC0, MIT, CC-BY).

At crawl time there is a second check: a hinted website must mention the place's name on its homepage
(`looksLikeVenue`), otherwise it is skipped and nothing from it is used.

## Fixing a bad match by hand

Delete its line from `hints`, and add its `id` to a `"blocked": [...]` list at the top level of the file. A blocked place
is never matched again when the file is regenerated. A hinted website is removed from the place the next time the app
runs (a place that was hinted before and has no hint any more loses the website).

## Attribution

Websites in the hints come from Overture Maps Foundation places data, licensed CDLA-Permissive-2.0 (some sources
Apache-2.0 / CC0). See https://docs.overturemaps.org/attribution/ . The file's `license` field says so too.
Places themselves still come from OpenStreetMap (© OpenStreetMap contributors, ODbL).

## Overture-only places: `places.ts`

`npx tsx places.ts` writes `server/overture-places.json`: bars, breweries and liquor stores Overture lists around the launch
cities (`--area lat,lng,miles` adds another). `applySeed()` adds the ones OpenStreetMap does not list (`mergeOverture`,
`server/src/beer/overture.ts`) as places with `source: 'overture'`, and drops each one as soon as OpenStreetMap lists it too.

A place is only used when it passes the gate (`gatePlace`): status `open`, confidence of at least 0.8, a kind that sells beer
(no wineries, pizza chains, smoothie or salad "bars"), and evidence it exists: its own website, or three independent datasets
listing it. The website is read like any hinted one: the daily crawl drops the place when its homepage does not name it
(`looksLikeVenue`) or says it closed for good. `places-probe.ts` counts what Overture would add around a city, and compares
confidence for places that match OpenStreetMap (they exist) with the Overture-only ones.

Run it by hand after a new Overture release (about monthly), then commit the file. Check `git diff --stat` first: a release that
changes thousands of places deserves a look.

## Not done on purpose

- Overture-only places are only added for the launch cities in the daily data, not on demand in any city (the Worker can't run DuckDB).
- Places Overture marks permanently closed are not removed from the app: a wrong "closed" would delete a real bar.
- Greek places match poorly (names are written in Greek on one side and in Latin letters on the other).
