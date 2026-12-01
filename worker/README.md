# Shared price reports (Cloudflare Worker)

The website on GitHub Pages has no server, so a price someone reports today only lives on their own phone.
This small service lets everyone's reports show up for everyone nearby. It runs on Cloudflare's free plan
(a Worker plus a D1 database) and nothing else in the app depends on it: **until you turn it on, reports stay on
the phone exactly as they do now.**

## How it works (and why it can grow)

- **Stateless.** Every request stands alone, so Cloudflare runs as many copies as people need. There is no PC
  and no single file that becomes the bottleneck.
- **Writes only add.** A report is one new row. The phone makes the report's id itself, so a retry after a bad
  connection cannot post it twice.
- **Reads are cached per map square for a minute.** The app asks for the squares around you (the same squares
  as the daily data, `shared/tiles.ts`), so a thousand phones in one city cost about one database read per square.
- **Limits** keep a few bad actors from flooding it: 20 reports an hour (60 a day) per phone, 120 an hour
  (400 a day) per network address, and at most 100 live reports per place. No links or addresses in the text.
  Addresses are stored only as a salted hash.
- **Reports expire after 90 days.** A nightly job deletes old and removed rows.

## The second job: an edge cache for OpenStreetMap places (`GET /places`)

Places for areas the daily data doesn't cover come from OpenStreetMap's free, volunteer-run servers. Without this, every
phone opening the app in such a place asks them itself: a thousand phones in one city are a thousand identical
queries, which is how an app gets blocked. With this, each map square (`shared/tiles.ts`, 0.1 degree, about 7 miles)
is fetched **once** and served to everybody.

- **Three layers, nearest first:** Cloudflare's edge cache, then the D1 table `places`, then OpenStreetMap.
- **Fresh for 14 days.** From 14 to 60 days a square is answered at once while **one** background refresh runs (a phone
  never waits for a refresh). Older than 60 days counts as missing; after 90 days the nightly job deletes it.
- **A thousand phones, one query.** A lease row in D1 is taken with one atomic statement; phones that find a square
  already being fetched wait for that answer (up to about 20 s) instead of asking again.
- **Failures are never cached.** If OpenStreetMap is slow or busy the square comes back in `pending` and the phone
  tries again later (or uses the map servers directly).
- **Costs are capped:** at most 3 cold squares per request, 40 cold fetches per network address per hour, 3000 per UTC
  day in all. Squares that are already cached are always served, whatever the caps have refused. The limits are in
  one place: `PLACE_LIMITS` in `src/places.ts`.
- **Only places whose own position is inside the square** are kept for it (no restaurants), so squares never overlap.

Nothing new to set up: it is the same Worker, the same database and the same secrets.

## The third job: prices for places nobody has read yet (`GET /prices`)

The daily crawl only reads the websites of San Diego, New York and Athens. Everywhere else the places are known (the job
above) but every one of them says "No price yet". `GET /prices?tiles=a,b,c&near=lat,lng` reads those places' websites
**the moment somebody searches near them** and keeps the result for everybody.

- **Same reading code as the daily crawl** (`readSite` in `server/src/beer/site-fetch.ts`, which shares its pages-to-prices
  step with `websites.ts`), so a place gets the same prices either way and the phone dedupes them.
- **Read once for everybody:** results live in the D1 table `site_reads` (one row per place). Fresh for 7 days when it
  worked, 1 day when the site did not answer, 3 days when it turned the visit away, 14 otherwise. After that the old result is
  still served at once while one background read renews it.
- **A request reads at most 12 places**, nearest to `near` first, 3 at a time, never two on the same website at once, and starts
  no new one after about 20 s. The rest come back as `pending`; the phone asks again.
- **Two requests never read one place together:** a lease row per place (`site_leases`), taken with one atomic statement. A
  request that finds the lease held does not wait; that place is `pending`.
- **The website always comes from the place's own stored record,** never from the request. A `website=` or `url=` in the
  address is ignored. Only the site's own pages (and open tap-list hosts) are fetched, never an IP address, `localhost` or
  an internal name; pages are cut off at 600 KB.
- **Caps** (`PRICE_LIMITS` in `src/prices.ts`): 300 places read per network address per hour and 6000 per UTC day. Stored
  results are always served, whatever the caps say.
- **`needs_browser`** marks places whose site is built by JavaScript or whose menu is a PDF: neither can be read here. The daily
  crawl can, and `site_demand` records which map squares people ask prices for, so a later job can deep-crawl the busy ones.

> **This needs the Workers Paid plan ($5/month).** On the Free plan a request gets **10 ms of CPU** and **50 outgoing
> requests**, and reading a dozen websites (about ten pages each, parsed) needs far more of both. The Paid plan allows 30 s of
> CPU and 10,000 outgoing requests per request, which is plenty. `/reports` and `/places` are light enough for the Free plan;
> only `/prices` needs Paid. Without it, `/prices` would fail with a Cloudflare limit error and the phone would show prices
> only where the daily crawl has been.

### If you already deployed the reports Worker

Two steps, once (the schema file is written so that running it again changes nothing that exists):

```
cd worker
npx wrangler d1 execute gibstaapp-reports --remote --file=schema.sql
npx wrangler deploy
```

Without the first step `/places` and `/prices` answer with an error (503), because their tables do not exist yet. `/reports` keeps working.

## The fourth job: a real browser for the sites plain fetch can't read (`/admin/*` and `scripts/browser-crawl`)

`/prices` reads a website with plain fetch. That cannot open a site built by JavaScript (Wix, GoDaddy, Squarespace...), a
menu that is a PDF, or a menu that is only a picture, so those places are stored with `needs_browser = 1` and little or no
prices. The daily crawl (`crawlVenueSites`) can read all of those, so a small job closes the loop:

```
phone asks /prices ──► Worker reads with fetch ──► place stored, needs_browser = 1
                                                          │
   daily job (GitHub Action)  GET /admin/needs-browser ◄──┘   (squares people asked about most recently first)
        │  reads the sites with Playwright, PDF text and OCR
        └─► POST /admin/ingest ──► row replaced, needs_browser = 0 ──► the next phone gets the prices
```

**The two endpoints** (header `X-Admin-Key` = the `ADMIN_KEY` secret; with `ADMIN_KEY` unset they do not exist, 404; a missing or
wrong key is 403; they open no CORS to browsers):

- `GET /admin/needs-browser?limit=100` (at most 300): `{ venues: BeerVenue[] }`, taken from the Worker's own stored places,
  so the website to read is the stored one. A place the browser already read is left out until the Worker has read it again
  (a plain re-read after 7 days would otherwise replace the browser's richer result and nobody would ever notice).
- `POST /admin/ingest` with `{ results: { "<venue id>": { prices, happyHours, status } } }` (at most 200 places and 2 MB per
  call) replies `{ accepted, dropped }`. Only places that already have a stored read are accepted. Every price and happy hour
  is **checked and rebuilt field by field**: a price needs `source: 'website'`, an id starting `web:<that place>:`, the right
  `venueId`, a price above 0 and below 100, an item and a kind; a happy hour needs the right `venueId` and valid `HH:MM` times.
  Anything else is dropped (and counted), and a place is cut at 300 prices and 50 happy hours. A result with an unknown
  `status` is dropped; no `status` means `ok`.

**Schema:** one new table, `site_browser` (which places the browser read, and when). `schema.sql` is safe to re-run:
`npx wrangler d1 execute gibstaapp-reports --remote --file=schema.sql`. Without it the admin endpoints answer 503 with a readable
message and everything else keeps working. The nightly job forgets browser reads older than 60 days.

**The runner** (`scripts/browser-crawl/run.ts`) fetches the list, reads those sites with the full crawler (4 sites at a time, up
to 200 pages through a real browser, up to 60 pages of OCR, PDFs on) and sends the results back in batches of 50. It only sends
places it really read: a site that did not answer today is left as it was. It prints a summary and never prints the key.

**Running it daily on GitHub** (`.github/workflows/browser-crawl.yml`, 11:30 UTC, or Actions → Browser crawl → Run workflow).
It does nothing until you add two repository secrets (Settings → Secrets and variables → Actions):

| Secret | Value |
|---|---|
| `REPORTS_URL` | the Worker's address, for example `https://gibstaapp-reports.<you>.workers.dev` |
| `ADMIN_KEY` | the same `ADMIN_KEY` the Worker has (`npx wrangler secret put ADMIN_KEY`, the one that also lets you delete reports) |

With either missing the run says so and stops, so merging the file changes nothing by itself.

**By hand against the dev server on your PC** (no account needed):

```
# terminal 1 (PowerShell; bash: ADMIN_KEY=dev-key PORT=8793 npx tsx worker/dev.ts)
$env:ADMIN_KEY = 'dev-key'; $env:PORT = '8793'; npx tsx worker/dev.ts

# open the app (or call /places and /prices) so the Worker has places and has read some sites, then, terminal 2:
$env:ADMIN_KEY = 'dev-key'; npx tsx scripts/browser-crawl/run.ts --worker http://localhost:8793 --limit 50
```

(`npx playwright install chromium` once, for the browser.)

### Seeding cities overnight, and the narrower crawler key

- `npx wrangler secret put CRAWLER_KEY` makes a second key that opens only `/admin/*` (not report deletes). Put it, and the Worker address, in `server/data/crawl.json` on the crawling PC: `{ "reportsUrl": "https://...", "crawlerKey": "..." }` (that folder is never committed). Revoke it with `npx wrangler secret delete CRAWLER_KEY`.
- Run `npm run overnight` from the repo root. `seed.ts` fetches the map squares around each city in `scripts/browser-crawl/cities.json` on the PC and sends them to `POST /admin/places`; `loop.ts` reads the websites in those squares. After deploying new code, run `worker/schema.sql` again (`site_scans` is new).

## Going live (once, about 10 minutes)

You need a free Cloudflare account. Run these from the `worker` folder.

1. **Sign up** at <https://dash.cloudflare.com/sign-up> (free).
2. **Log in from your terminal:**
   ```
   cd worker
   npx wrangler login
   ```
3. **Create the database** and copy the `database_id` it prints into `wrangler.toml`:
   ```
   npx wrangler d1 create gibstaapp-reports
   ```
4. **Create the table:**
   ```
   npx wrangler d1 execute gibstaapp-reports --remote --file=schema.sql
   ```
5. **Set the two secrets** (it asks you to type each value; use long random text and keep a copy somewhere safe):
   ```
   npx wrangler secret put IP_SALT
   npx wrangler secret put ADMIN_KEY
   ```
   `IP_SALT` scrambles addresses before they are stored and is the key behind each reporter's delete token.
   Changing it later makes old delete tokens stop working. `ADMIN_KEY` lets you delete any report (see below);
   skip it if you don't want that.
6. **Deploy:**
   ```
   npx wrangler deploy
   ```
   It prints the address, like `https://gibstaapp-reports.<your-name>.workers.dev`. Check
   `<that address>/health` in a browser: it should say `{"ok":true}`.
7. **Tell the website about it.** On GitHub: repository **Settings, Secrets and variables, Actions,
   Variables tab, New repository variable**: name `REPORTS_URL`, value the address from step 6 (no trailing slash).
   Then run the **Website** workflow (Actions tab, Run workflow). The next build switches shared reports on.

To switch it off again, delete the `REPORTS_URL` variable and re-run the workflow.

## Removing a report (you, as the owner)

```
curl -X DELETE -H "X-Admin-Key: YOUR_ADMIN_KEY" "https://YOUR-WORKER-ADDRESS/reports/user%3AREPORT-ID"
```

To find a report's id, ask for the map square it is in (`https://YOUR-WORKER-ADDRESS/reports?tiles=SQUARE`, squares look
like `328_-1173`); every report in the answer has its `id`, which starts with `user:`.
Reporters can remove their own reports from the app.

## Trying it on your PC first (no account needed)

```
npx tsx worker/dev.ts
```

runs the **same Worker code** (reports and places, including real OpenStreetMap queries) on `http://127.0.0.1:8790`.
The database is a SQLite file in your temp folder standing in for D1 (the file keeps the data between runs), the
cache is in memory, and background work just runs. Build the website with `VITE_REPORTS_URL=http://localhost:8790` to
point it there. Local pages (`localhost`) are always allowed to call it.

| Environment variable | Default | |
|---|---|---|
| `PORT` | `8790` | (so it doesn't clash with the PC server on 8787) |
| `HOST` | `127.0.0.1` | `0.0.0.0` lets a phone on the same Wi-Fi reach it |
| `DB_FILE` | `<temp folder>/gibstaapp-worker-dev.db` | delete the file to start empty |
| `IP_SALT`, `ADMIN_KEY` | a dev-only salt, no admin | as in the real Worker |
| `ALLOWED_ORIGINS` | none | a website allowed to call it, e.g. a test link: `ALLOWED_ORIGINS=https://xxxx.trycloudflare.com` |

To test from a phone, put a tunnel in front of it (`tools/cloudflared.exe tunnel --url http://localhost:8790`), build the
website with `VITE_REPORTS_URL=<the tunnel address>`, and start the dev server with `ALLOWED_ORIGINS=<the website's
own address>`.

`npx wrangler dev --port 8790` also works, with a local database (run
`npx wrangler d1 execute gibstaapp-reports --local --file=schema.sql` once first).

## The API

| Call | What it does |
|---|---|
| `POST /reports` | Body: `{ id, venueId, lat, lng, item, price, currency?, size?, kind?, days?, start?, end?, note? }`, header `X-Device-Id`. Returns `{ report, token }`. The same `id` again returns the same answer and adds nothing. |
| `GET /reports?tiles=a,b,c` | Live reports in up to 25 map squares: `{ reports: BeerPrice[] }`. |
| `DELETE /reports/:id` | `Authorization: Bearer <token>` (the reporter) or `X-Admin-Key` (you). |
| `GET /places?tiles=a,b,c` | OpenStreetMap places in up to 12 map squares (listed nearest first): `{ tiles: { "<square>": { venues: BeerVenue[], fetchedAt } }, pending: ["<square>", ...] }`. `pending` squares could not be delivered yet; ask again. |
| `GET /prices?tiles=a,b,c&near=lat,lng` | On-demand prices for the places in up to 12 map squares (see the next section): `{ venues: { "<osm id>": { prices, happyHours, status, needsBrowser, fetchedAt } }, pending: ["<osm id>", ...], total, checked }`. `pending` places have not been read yet; ask again. |
| `GET /admin/needs-browser?limit=100` | `X-Admin-Key`. The places whose site needs a real browser: `{ venues: BeerVenue[] }` (the fourth job, above). |
| `POST /admin/ingest` | `X-Admin-Key`. `{ results: { "<osm id>": { prices, happyHours, status } } }` from the browser job: `{ accepted, dropped }`. |
| `GET /health` | `{ ok: true }` |

A report is a normal `BeerPrice` with `source: 'user'`, so the ranking in the app is unchanged.
Tests: `npm test` (see `server/test/reports-worker.test.ts`; they run the Worker against an in-memory SQLite).
