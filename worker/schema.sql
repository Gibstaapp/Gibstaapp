-- Shared price reports (Cloudflare D1 = SQLite). Append-only: a report is inserted once, never updated;
-- "deleting" one sets deleted_at, and a nightly job removes old rows for good.
CREATE TABLE IF NOT EXISTS reports (
  id          TEXT PRIMARY KEY,      -- "user:<uuid>", made by the phone: also the idempotency key (a retry can't double-post)
  tile        TEXT NOT NULL,         -- map square (shared/tiles.ts) of the place, worked out here from its lat/lng
  venue_id    TEXT NOT NULL,         -- "osm:node/123", "seed:..." (as in the beer data)
  json        TEXT NOT NULL,         -- the BeerPrice the phones show (source = 'user')
  device_hash TEXT NOT NULL,         -- sha256(IP_SALT + the phone's random device id)
  ip_hash     TEXT NOT NULL,         -- sha256(IP_SALT + IP address): the raw address is never stored
  created_at  INTEGER NOT NULL,      -- epoch milliseconds
  expires_at  INTEGER NOT NULL,      -- created_at + 90 days
  deleted_at  INTEGER                -- set by the reporter or the admin
);

-- Reading a map square: GET /reports?tiles=...
CREATE INDEX IF NOT EXISTS reports_tile   ON reports (tile, expires_at);
-- The rate limits and the per-place cap count rows in a time window, so they need these.
CREATE INDEX IF NOT EXISTS reports_device ON reports (device_hash, created_at);
CREATE INDEX IF NOT EXISTS reports_ip     ON reports (ip_hash, created_at);
CREATE INDEX IF NOT EXISTS reports_venue  ON reports (venue_id, expires_at);

-- ---- Edge cache of OpenStreetMap places: GET /places?tiles=... (worker/src/places.ts) ----
-- Everything below is IF NOT EXISTS, so re-running this whole file on a database that already has the reports table
-- is safe: `npx wrangler d1 execute gibstaapp-reports --remote --file=schema.sql`.

-- One row per map square (shared/tiles.ts): the bars, pubs, breweries and shops whose own position is inside it.
-- An empty square is stored too (json = '[]'), so the map servers are not asked again for an empty sea.
CREATE TABLE IF NOT EXISTS places (
  tile        TEXT PRIMARY KEY,
  json        TEXT NOT NULL,         -- BeerVenue[]
  fetched_at  INTEGER NOT NULL,      -- epoch milliseconds: fresh 14 days, served stale up to 60, deleted after 90
  venue_count INTEGER NOT NULL
);

-- "Somebody is already asking the map servers for this square": taken with one atomic statement, so a thousand phones
-- opening the same cold square cause one query. A lease that was never released (a crash) simply runs out.
CREATE TABLE IF NOT EXISTS place_leases (
  tile  TEXT PRIMARY KEY,
  until INTEGER NOT NULL             -- epoch milliseconds
);

-- ---- On-demand prices: GET /prices?tiles=...&near=... (worker/src/prices.ts) ----
-- One row per place whose website has been read: what was found there (BeerPrice[] and HappyHour[]) and how it went.
-- Fresh 7 days when it worked, 1 day when the site didn't answer, 3 when it turned the visit away, 14 otherwise;
-- past that it is still served while one background read renews it. Deleted after 60 days.
CREATE TABLE IF NOT EXISTS site_reads (
  venue_id      TEXT PRIMARY KEY,      -- "osm:node/123", as in the places
  tile          TEXT NOT NULL,         -- map square of the place
  json          TEXT NOT NULL,         -- {"prices": BeerPrice[], "happyHours": HappyHour[]}
  status        TEXT NOT NULL,         -- ok | unreachable | refused | closed | wrong-site | skipped
  needs_browser INTEGER NOT NULL DEFAULT 0, -- 1 = built by JavaScript or its menu is a PDF: the daily crawl can read more
  fetched_at    INTEGER NOT NULL       -- epoch milliseconds
);
CREATE INDEX IF NOT EXISTS site_reads_tile ON site_reads (tile);
-- The browser job's list (needs_browser = 1, oldest first) and the queue's newest-wanted squares: without these each call scans the whole table, and D1 Free counts every row scanned.
CREATE INDEX IF NOT EXISTS site_reads_browser ON site_reads (fetched_at) WHERE needs_browser = 1;

-- "Somebody is already reading this place's website": one atomic statement, so two requests never read one place together.
CREATE TABLE IF NOT EXISTS site_leases (
  venue_id TEXT PRIMARY KEY,
  until    INTEGER NOT NULL            -- epoch milliseconds
);

-- Which map squares people ask prices for, so a later background job can deep-crawl the busy ones (browser, PDFs, OCR).
CREATE TABLE IF NOT EXISTS site_demand (
  tile         TEXT PRIMARY KEY,
  requested_at INTEGER NOT NULL,       -- epoch milliseconds of the latest request
  requests     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS site_demand_recent ON site_demand (requested_at);

-- Squares the PC has filled in on purpose (OpenStreetMap places plus the Overture places OpenStreetMap lacks), written by POST /admin/places,
-- even when a square is empty. GET /admin/wanted-squares hands out searched squares that are not here yet.
CREATE TABLE IF NOT EXISTS place_seeds (
  tile      TEXT PRIMARY KEY,
  seeded_at INTEGER NOT NULL,          -- epoch milliseconds
  places    INTEGER NOT NULL
);
-- Squares stored before this table existed that already include Overture places count as seeded (so the first demand run does not redo them).
INSERT OR IGNORE INTO place_seeds (tile, seeded_at, places) SELECT tile, fetched_at, venue_count FROM places WHERE json LIKE '%"source":"overture"%';

-- Squares the browser job's queue (/admin/unread) found nothing to read in, so its next call goes on to the squares after them.
CREATE TABLE IF NOT EXISTS site_scans (
  tile       TEXT PRIMARY KEY,
  scanned_at INTEGER NOT NULL            -- epoch milliseconds
);

-- ---- The background browser layer (worker/src/admin.ts, scripts/browser-crawl) ----
-- Which places the browser job has read (it handles the sites site_reads marked needs_browser) and when, so it does not
-- read the same place again and again. Separate table: site_reads is not altered.
CREATE TABLE IF NOT EXISTS site_browser (
  venue_id TEXT PRIMARY KEY,
  read_at  INTEGER NOT NULL            -- epoch milliseconds; deleted after 60 days
);

-- Counters for the cost limits: cold fetches per network address (hashed) per hour, and in all per UTC day.
-- (The price reads count here too, under the keys "rip:<hash>:<hour>" and "rday:<yyyy-mm-dd>".)
CREATE TABLE IF NOT EXISTS place_counters (
  key TEXT PRIMARY KEY,              -- "ip:<hash>:<hour number>" or "day:<yyyy-mm-dd>"
  n   INTEGER NOT NULL,
  at  INTEGER NOT NULL               -- epoch milliseconds, for the nightly clean-up
);

-- ---- Shared check-ins and nicknames (worker/src/checkins.ts) ----
-- A nickname is public and unique (case-insensitive); the phone is only a salted hash. Not expired: history is the point.
CREATE TABLE IF NOT EXISTS people (
  nick_lc     TEXT PRIMARY KEY,
  nick        TEXT NOT NULL,
  device_hash TEXT NOT NULL UNIQUE,
  ip_hash     TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  renamed_at  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS people_ip ON people (ip_hash, created_at);
-- One row per place, phone and day (a retry can't count twice). Beer places only.
CREATE TABLE IF NOT EXISTS checkins (
  venue_id    TEXT NOT NULL,
  device_hash TEXT NOT NULL,
  day         TEXT NOT NULL,          -- the phone's calendar day, "2026-12-02"
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL,          -- bar | brewery | store | restaurant
  ip_hash     TEXT NOT NULL,
  created_at  INTEGER NOT NULL,       -- epoch milliseconds
  PRIMARY KEY (venue_id, device_hash, day)
);
CREATE INDEX IF NOT EXISTS checkins_device ON checkins (device_hash, created_at);
CREATE INDEX IF NOT EXISTS checkins_venue  ON checkins (venue_id, created_at);
CREATE INDEX IF NOT EXISTS checkins_ip     ON checkins (ip_hash, created_at);

-- ---- Visitor-reported opening hours: /hours-reports (worker/src/hours-reports.ts) ----
-- Append-only like `reports`: inserted once, "deleting" sets deleted_at, a nightly job removes old rows. `hours` is
-- opening_hours text the Worker built itself from the phone's weekly form (shared/hours-report.ts); no free text is stored.
CREATE TABLE IF NOT EXISTS hours_reports (
  id          TEXT PRIMARY KEY,      -- "hrs:<uuid>", made by the phone (retry key)
  tile        TEXT NOT NULL,         -- map square of the place
  venue_id    TEXT NOT NULL,
  hours       TEXT NOT NULL,         -- e.g. "Mo-Fr 11:00-02:00; Sa 10:00-02:00; Su off"
  device_hash TEXT NOT NULL,         -- sha256(IP_SALT + device id)
  ip_hash     TEXT NOT NULL,         -- sha256(IP_SALT + IP address): the raw address is never stored
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,      -- created_at + 90 days
  deleted_at  INTEGER
);
CREATE INDEX IF NOT EXISTS hours_reports_tile   ON hours_reports (tile, expires_at);
CREATE INDEX IF NOT EXISTS hours_reports_device ON hours_reports (device_hash, created_at);
CREATE INDEX IF NOT EXISTS hours_reports_ip     ON hours_reports (ip_hash, created_at);
CREATE INDEX IF NOT EXISTS hours_reports_venue  ON hours_reports (venue_id, expires_at);

-- The PC crawler's hours re-read queue (/admin/hours-pass): an index over exactly the rows it asks for, so each call reads the waiting
-- places only. Without it every call scanned all of site_reads (about 45,000 rows) and a night of rounds used up D1 Free's 5M daily row reads (Dec 4 2026).
CREATE INDEX IF NOT EXISTS site_reads_hpass ON site_reads (COALESCE(json_extract(json, '$.h'), 0))
  WHERE status IN ('ok', 'unreachable', 'refused') AND needs_browser = 0 AND json_extract(json, '$.openingHours') IS NULL;
