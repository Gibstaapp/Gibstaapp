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

## Trying it on your PC first

`npx wrangler dev --port 8790` runs the Worker locally with a local database (run
`npx wrangler d1 execute gibstaapp-reports --local --file=schema.sql` once first). Build the website with
`VITE_REPORTS_URL=http://localhost:8790` to point it there. Local pages (`localhost`) are always allowed to call it.
(Port 8790 so it doesn't clash with the PC server on 8787.)

## The API

| Call | What it does |
|---|---|
| `POST /reports` | Body: `{ id, venueId, lat, lng, item, price, currency?, size?, kind?, days?, start?, end?, note? }`, header `X-Device-Id`. Returns `{ report, token }`. The same `id` again returns the same answer and adds nothing. |
| `GET /reports?tiles=a,b,c` | Live reports in up to 25 map squares: `{ reports: BeerPrice[] }`. |
| `DELETE /reports/:id` | `Authorization: Bearer <token>` (the reporter) or `X-Admin-Key` (you). |
| `GET /health` | `{ ok: true }` |

A report is a normal `BeerPrice` with `source: 'user'`, so the ranking in the app is unchanged.
Tests: `npm test` (see `server/test/reports-worker.test.ts`; they run the Worker against an in-memory SQLite).
