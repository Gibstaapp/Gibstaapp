# Gibstaapp: notes for Claude Code

Two developers each work with their own Claude Code on this repo. Use a branch + PR per change (see CONTRIBUTING.md). Never push straight to `main` unless asked.

## What it is
- One web app (plus an Android wrapper) with a 🌿 Weed / 🍺 Beer switch at the top.
- **Weed:** cheapest out-the-door cannabis around San Diego (deals, taxes, delivery).
- **Beer:** bars, breweries and liquor stores near wherever the user is, with happy hours and prices.
- Both modes have a compass that points to the chosen place.

## Architecture
- **npm workspaces:** `shared/` (types), `server/` (Fastify + `node:sqlite`, Node 24+), `web/` (React + Vite + Tailwind, react-leaflet).
- **Android:** a Capacitor wrapper in `web/android`. An iPhone app is a future consideration; nothing iOS exists yet.
- **Server data:** lives in `server/data/` (gitignored): `config.json` (passcode, sources, tunnel), `gibstaapp.db`, the APK.
- **Auth:** every `/api/*` call except `/api/auth` needs the `x-gib-pass` header when a passcode is set.
- **Refresh:** `POST /api/refresh` and `POST /api/beer/refresh` are throttled to once per 30 min. A 7 AM cron runs both (`server/src/scheduler.ts`).
- **Public link:** `server/src/tunnel.ts` runs a Cloudflare quick tunnel (`tools/cloudflared.exe`). The URL is random and changes on restart.

## Key files
- **Weed pricing:** `server/src/pricing/{engine,deals,taxes}.ts`
  - Sources: `server/src/sources/*.ts` (dutchie, jane, weedmaps, eaze, sample)
  - Merge/cleanup: `normalize.ts`, `sanitize.ts`, `refresh.ts`
- **Beer:** `server/src/beer/`
  - `osm.ts`: OpenStreetMap places for a bbox around a point.
  - `extract.ts`: happy-hour/price text parsing.
  - `websites.ts`: light crawl of bar sites.
  - `hours.ts`: opening_hours, time windows, bearing.
  - `rank.ts`: what applies now, $/pint ranking.
  - `refresh.ts`: per-area loading via `ensureArea`, weekly refresh, `beer-seed.json`.
- **Hand-entered beer deals:** `server/beer-seed.json` (source `team` = Verified).
- **Web:**
  - Shell and mode switch: `web/src/App.tsx`.
  - Pages: `pages/DealsPage.tsx` (weed), `pages/BeerPage.tsx` (beer compass/list/map, detail sheet, report form).
  - Compass: `web/src/compass/{sensors.ts,Compass.tsx}`, `components/WeedCompass.tsx`.
  - API client: `web/src/api.ts`.
  - Shared look for both sides (cards, filter bar, open badge, logo, accent colors): `components/Place.tsx`. Weed = green, beer = amber. Build new UI from these so the two sides stay identical. One deliberate exception: the beer view switch is Compass · List · Map (`BEER_VIEWS`), weed stays List · Map · Compass.
  - Opening screen: Beer, Compass, Best. `resetOpeningDefaults` (`components/Place.tsx`, run from `main.tsx`) moved returning phones there once (`gib.defaults`).
  - First visit: `pages/Welcome.tsx` (one button: asks for compass and location, saves the nearest area code). Discounts and ZIP are in Settings.
  - Following you (website only): `web/src/here.ts` holds the position in memory (never saved); rules in `shared/here.ts` (0.5 mi = moved, 5 mi or another city = new place, which renews downloads). Weed list, city rules and currency use it; the saved ZIP is the fallback. Saved map areas older than a day are rescanned when you're there.
  - Rules where you stand: `localRules` (`shared/areas.ts`): km outside the U.S. and U.K., Weed only within reach of San Diego or New York (`regionAt` still picks data and taxes). Report currency: fixed in the U.S. (USD) and Greece (EUR), otherwise the person picks (`CURRENCIES` in `shared/beer.ts`). Only USD/EUR are sent to the Worker (`canShare` in `reportsApi.ts`) until the Worker that accepts the rest is deployed; then widen it.
  - Visit history tab: `pages/HistoryPage.tsx`, rows and captions from `visitHistory` / `visitCaption` in `shared/badges.ts` (check-ins only; nothing else is recorded).
  - Compass closeness indicator (burn mark / sloshing beer): `compass/Heat.tsx`, animations in `index.css`.
  - Badges: rules in `shared/badges.ts`, phone storage in `web/src/badges.ts`, `pages/BadgesPage.tsx`, `components/BadgeParty.tsx`.
- **Regions / area codes:** `shared/areas.ts` (`us` = San Diego, `nyc` = New York, `europe` = Athens: currency, units, weedLegal, time zone), Athens list in `shared/athens-postcodes.ts` (generated from OpenStreetMap, see `scripts/athens-postcodes/`). Web gets the region from `web/src/region.ts` (`useRegion`). Never hard-code `$` or `mi` in new UI: use `fmtDistance` / `CURRENCY_SYMBOL`.
- **New York:** ZIPs in `shared/nyc-zips.ts` (Census ZCTA + OSM neighbourhoods, `scripts/nyc-zips/`). Weed refresh is per city (`refreshAll({ region: 'us' | 'nyc' })`, `server/src/refresh.ts`): each city searches its own area, replaces only its own stores, and its status lines carry `region`. NY tax in `server/src/pricing/taxes.ts` (9% state + 4% local, no sales tax), picked by the store's location. Each weed city has its own website file (`WEED_FILES`: `weed.json` San Diego, `weed-nyc.json` New York); the phone loads only its city's. Eaze and the sample source are California-only (`states`).
- **Launch cities** in the daily beer data: `LAUNCH_AREAS` in `server/src/beer/refresh.ts`.
- **Restaurants and food deals:** OpenStreetMap restaurants / fast food with a website are loaded as kind `restaurant` (nearest `MAX_RESTAURANTS` per city get read) but only shown, and exported, when their own site shows beer prices or a happy hour. Food prices ride along as `BeerPrice` with `category: 'food'` (`withBeer` = comes with a beer, `addOn` = "+$2"); ranking never counts food as beer (`RankedVenue.food`). Menus laid out in sections are read by `parseMenuSections` (beers under a beer heading, food under food headings, "$12 Craft beer $14" = the dish with a beer); happy-hour food by `parseFoodPrices`.
- **Website hints:** most OSM bars have no `website`. `server/website-hints.json` (generated monthly by `scripts/overture-websites/`, which has its own dependency and is not a workspace) maps OSM ids to a website found in Overture Maps. `applySeed()` applies it after every OSM load (`websiteSource: 'overture'`, never over an OSM website); `crawlVenueSites` skips a hinted site whose page doesn't name the place (`looksLikeVenue`). Rules and tests: `server/src/beer/hints.ts`. Fix a bad match by deleting its line and adding the id to `blocked`.
- **Crawl depth:** every page of a site's own menu bar (up to 10, happy hour / specials / menus first; privacy, careers, cart, blog pages skipped). Sites built by JavaScript (GoDaddy, Wix...) that come back nearly empty are opened in Playwright (`Renderer` in `websites.ts`, 150 pages a run).
- **Places that don't exist anymore:** after a good OpenStreetMap read of an area, OSM places it no longer lists are deleted with their prices (skipped if the answer looks partial); OSM lifecycle tags (`disused:`, `was:`, past `end_date`...) and a homepage saying "permanently closed" also remove a place.
- **PDF menus (both cities):** `server/src/beer/pdf.ts`. The website step also reads PDFs a bar links that are named like menus (never press clippings, grant posters or menus over 24 months old): text PDFs are rebuilt row by row; picture-only PDFs get OCR (tesseract.js, English for San Diego, Greek + English for Athens, max 30 pages a run). Each price keeps the menu's date (`menuDate`, shown as "dated May 2025"). A bar whose PDF fails to download keeps its previous prices.
- **Manual refresh per city:** GitHub Actions → Website → Run workflow → city (all / san-diego / new-york / athens); the app's beer refresh button (PC version) refreshes the city you're looking at; `npm run beer:athens -w server` / `beer:sandiego` / `beer:newyork`; `npx tsx src/sources/try-source.ts jane nyc` tries one weed source for New York.
- **Two separate daily beer refreshes:** San Diego (`refreshBeer({ region: 'us' })`, dollars, status lines `osm` + `bar-websites`) and Athens (`region: 'europe'`, euros, `athens-places` + `athens-menus`). Each at 7 AM local time on the PC (`scheduler.ts`); on GitHub the morning run does both and a separate 7 AM Athens run uses `REFRESH=athens`. One city's refresh never touches the other's data or status (`mergeBeerStatus`). `npm run beer -w server -- --region europe` runs one.
- **Opening hours (both sides):** `server/src/hours.ts` (open now, closing soon, Weedmaps hours -> opening_hours text, time zones).
- **Shared types:** `shared/types.ts`, `shared/beer.ts`, `shared/badges.ts`.
- **Prototype:** `BeerFinder/` is the original Kotlin + Python beer prototype, kept for reference only. Not built or run.

## Two ways it runs
- **PC server** (npm start: Fastify API + cloudflared quick-tunnel link).
- **GitHub Pages static site** (VITE_STATIC=1 build; web/src/staticApi.ts implements the same api surface in the browser; data comes from server/src/export-static.ts run by .github/workflows/pages.yml). Any API change must be mirrored in staticApi.ts. Server pricing/beer modules imported by the web must stay browser-safe (no node: imports).

- **Beer data on the static site is cut into map tiles** (`shared/tiles.ts`): `data/beer/index.json` (which squares have a file, the circles where data is complete, the freshness line) and `data/beer/<square>.json` (0.1 degrees, about 7 miles). Phones read the index plus the squares around them; `staticApi.ts` falls back to OpenStreetMap only when a search reaches outside `index.areas`, and keeps what it loads on the phone (`web/src/areaCache.ts`, IndexedDB). `data/beer.json` is still written: it is the pipeline's own copy (the next run and the PC's `data` branch read it back), phones don't use it. A very dense square (Manhattan) is one big file; split it if it grows.
- **Shared price reports (optional):** the static site has no server, so reports normally live on the phone. `worker/` is a Cloudflare Worker + D1 (`worker/README.md` has the one-time setup) that shares them: `POST/GET/DELETE /reports`, stateless and append-only, reads cached per map square (`shared/tiles.ts`), limits per phone / address / place, 90-day expiry. Reports stay plain `BeerPrice` objects (`source: 'user'`), so `rankVenues` is unchanged. The web side is `web/src/reportsApi.ts`, switched on only when the site is built with `VITE_REPORTS_URL` (the repo variable `REPORTS_URL` in `pages.yml`); unset = today's on-phone behaviour. A report that is busy/offline is kept and resent on a later visit (the phone-made id makes that safe). Only a report's author sees "remove" (`isMyReport`). The Worker's tests run on `node:sqlite` as a stand-in for D1 (`server/test/reports-worker.test.ts`); the Worker must stay dependency-free and must not store raw IP addresses.

- **Edge cache of OpenStreetMap places** (same Worker as the shared reports): `GET /places?tiles=a,b,c` in `worker/src/places.ts`. Each 0.1 degree map square is fetched from Overpass once and served to every phone from three layers (edge cache, D1 table `places`, Overpass): fresh 14 days, served stale up to 60 with one background refresh, a D1 lease so many phones cause one query, failures never cached and reported as `pending`, cost caps in `PLACE_LIMITS`. After deploying new code run `worker/schema.sql` again (it is all IF NOT EXISTS). Try it without Cloudflare: `npx tsx worker/dev.ts` (real Worker code, SQLite file as D1; see `worker/README.md`). Tests: `server/test/places-worker.test.ts`, with the node:sqlite D1 stand-in in `worker/src/d1-node.ts`.

- **On-demand prices** (same Worker): `GET /prices?tiles=a,b,c&near=lat,lng` in `worker/src/prices.ts` reads the websites of places in a new area the moment someone searches near them, with `readSite` (`server/src/beer/site-fetch.ts`, the same pages-to-prices step as the daily crawl), and stores each result in D1 `site_reads` (fresh 7 days when it worked, 1 when unreachable, 3 refused, 14 otherwise; stale is served at once while one background read renews it). A request reads at most 12 places (nearest first, 3 at a time, one per host, ~20 s budget), a lease per place stops double reads, the site address comes only from the stored place (never the request), caps live in `PRICE_LIMITS`. It needs the Workers **Paid** plan (the Free plan's 10 ms CPU / 50 subrequests can't read a dozen sites). `needs_browser` and `site_demand` are for a later background deep crawl. Tests: `server/test/prices-worker.test.ts`.
- **Browser layer for `needs_browser` places** (JavaScript sites, PDF menus, picture menus): `worker/src/admin.ts` has `GET /admin/needs-browser` and `POST /admin/ingest` (header `X-Admin-Key` = `ADMIN_KEY`; unset = 404, wrong = 403; every price/happy hour from the job is re-checked and rebuilt, only places with a stored read are accepted, results replace the `site_reads` row and are noted in `site_browser`). `scripts/browser-crawl/run.ts` (own tiny `package.json`, not a workspace) reads those places with the full `crawlVenueSites` (Playwright, PDFs, OCR) and sends the results; `.github/workflows/browser-crawl.yml` runs it daily but does nothing until the repo secrets `REPORTS_URL` and `ADMIN_KEY` exist. Tests: `server/test/admin-worker.test.ts`.
- **Demand queue and overnight seeding** (new cities for beer, same Worker): phones' searches record `site_demand`; `GET /admin/unread` hands out never-read places (claimed 45 min) and due re-reads, scanning up to 40 wanted squares per call and remembering finished ones in `site_scans` for 6 h. `POST /admin/places` stores squares the PC fetched itself (`cleanVenue` rebuilds every place from known fields; a square where under 80% of the places are usable is rejected whole), `GET /admin/places-have` says which are stored, `POST /admin/demand` marks squares wanted. `CRAWLER_KEY` (Worker secret) opens `/admin/*` only and can NOT delete reports; `ADMIN_KEY` does both. The PC keeps address and key in `server/data/crawl.json` (`{ "reportsUrl", "crawlerKey" }`, gitignored; environment variables win), read by `scripts/browser-crawl/settings.ts`. **`npm run overnight [-- --hours 8]`** runs `seed.ts` (fetches each city of `cities.json` from OpenStreetMap on the PC, ~12 min per city, then marks it wanted) and `loop.ts` (`run.ts` rounds of 300 places, 75-min limit, whole process tree killed) together, logs to `server/data/logs/`, keeps Windows awake, lowers `CRAWL_CONCURRENCY` when little memory is free. Only dollars (U.S.) and euros (Athens) are ever read (`fixedCurrencyAt`): other places are recorded as `skipped`, in the PC crawler and in `/prices`, so a "$" menu in Canada or Japan is never stored as U.S. dollars. A cold-square fetch in `/places` gives its allowance back when it fails. A round where under 25% of places answered marks nothing unreachable (offline guard).

## Commands
- `npm test`: server vitest suite (must stay green).
- `npx tsc -p server --noEmit` and `npx tsc -p web --noEmit`: typechecks.
- `npm run dev`: hot reload. `npm start`: build web + run server on :8787.
- `npm run beer -w server`: one-off beer refresh. `npm run refresh`: weed refresh.

## Conventions and gotchas
- **Data honesty:** only show prices that came from a real source (website, user report, team-verified seed). Always label the source and keep the original snippet as fine print. Never invent or "example" beer deals in live data.
- **Windows Git Bash:** `sed`, heredocs and `node -e` one-liners mangle regex `\b` (it becomes a backspace) and backticks / `${}`. Edit regex-heavy or template-literal code with the Edit tool.
- **Times:** the server runs in Pacific time. Beer queries send `tzOffset`, so open/closed and happy hours use the phone's local time.
  Weed store hours are always judged on San Diego time (`wallClockIn`). Tests pin the time zone in `server/vitest.config.ts`.
- **Athens prices** go in `server/beer-seed.json` only from the bar's own menu (website or its Untappd menu), with `currency: 'EUR'`, `url`, `date` and the original text as `note`. Never from blogs or reviews. A separate daily step, `refreshAthensMenus` (status "Athens bar menus (€)", `npm run athens -w server`), reads Athens bars' own websites with `parseEuroPrices`; Untappd is never read automatically.
- **100-mile rule (weed only):** no weed shop farther than `MAX_RESULT_MILES` (100) from the home area code is ever shown. The beer locator has no such limit: it searches around wherever the phone is (GPS), or the home area code without GPS. Prices are always in the place's own currency (`regionAt`), so Athens is always €.
- **Not beer:** `server/src/beer/not-beer.ts` (`isNotBeer`) rejects soft drinks, water, mocktails, alcohol-free, wine and cocktails. Parsers, ranking and the website export all use it; add new offenders to `server/test/not-beer.test.ts`.
- **Drink books and flipbooks:** PDFs are read to 80 pages; heyzine flipbooks are followed to their PDF; `parseBareBeerPrices` reads beer lists that print prices without "$" (beer heading + ABV lines). Sites that refuse automated visits are logged by name and never worked around: enter their prices in `beer-seed.json` from their own menu.
- **Deep sweep:** `BEER_DEEP=1 npm run beer -w server -- --region us` follows every link on each site (up to 60 pages, 15 PDFs) and reads every restaurant. Hand-run only; the daily run is unchanged.
- **Beer price parsing** is strict on purpose (`server/test/accuracy.test.ts` holds real snippets that used to produce wrong prices). Add the snippet as a test when you find a new bad one.
- **Weed sources** (Weedmaps/Eaze) scrape with Playwright and are fragile. A failed source keeps its previous data.
- **Dutchie menus** (products, specials) only answer persisted queries since Nov 2026. Each run reads the current hash and API path off a dispensary's own menu page (`discoverPersisted` in `sources/dutchie.ts`); never hard-code them except as the logged fallback.
- **Source freshness:** `shared/freshness.ts` (`sourceHealth`, `keepGood`): a source over 7 days old is named in the header and its weed cards are dated; an old line with no data never hides a failure.
- **Menu accuracy at read time:** `beer/size.ts` fills in only stated sizes, `beer/other-city.ts` drops other cities' location pages, `not-beer.ts` drops dishes and empty names.
- **Recheck on return:** the website reloads its data after 15+ minutes in the background (`web/src/recheck.ts`).
- **Weedmaps menus** page with `limit` + `offset` (`menuQuery` in `sources/weedmaps.ts`); the old `page` + `page_size` answers HTTP 406 since Nov 2026. An empty 406 also means it has stopped answering this computer after many requests: don't retry in a loop or work around it. The adapter stops asking for menus at the first refusal (`isRefusal`).
- **Jane specials** of unknown types (`bulk_pricing`, brand...) cover only the products their title names (category words, the store's brands); one whose products can't be told is skipped, never applied to the whole menu.
- Don't commit anything under `server/data/`, `tools/`, APKs or logs.
