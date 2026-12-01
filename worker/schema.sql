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

-- Counters for the cost limits: cold fetches per network address (hashed) per hour, and in all per UTC day.
CREATE TABLE IF NOT EXISTS place_counters (
  key TEXT PRIMARY KEY,              -- "ip:<hash>:<hour number>" or "day:<yyyy-mm-dd>"
  n   INTEGER NOT NULL,
  at  INTEGER NOT NULL               -- epoch milliseconds, for the nightly clean-up
);
