/**
 * The Worker on your own PC, for trying the app without a Cloudflare account:
 *
 *   npx tsx worker/dev.ts
 *
 * It runs the very same code as the deployed Worker (`handle` in src/index.ts): /reports and /places, for real,
 * including the real OpenStreetMap queries. The database is a SQLite file standing in for D1, the cache is in memory,
 * and background work (cache fills, refreshes) just runs. Nothing here is uploaded anywhere.
 *
 * Settings (environment variables, all optional):
 *   PORT             default 8790
 *   HOST             default 127.0.0.1 (use 0.0.0.0 to reach it from a phone on the same Wi-Fi)
 *   DB_FILE          default <temp folder>/gibstaapp-worker-dev.db
 *   IP_SALT          default "dev-only-salt-change-me"
 *   ADMIN_KEY        default none (admin deletes off)
 *   ALLOWED_ORIGINS  extra websites allowed to call it, comma separated (localhost is always allowed), for example
 *                    the address of a test link: ALLOWED_ORIGINS=https://something.trycloudflare.com
 */
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { handle, purge, type Env } from './src/index.ts';
import { applySchema, d1FromSqlite, memoryCache } from './src/d1-node.ts';

const PORT = Number(process.env.PORT ?? 8790);
const HOST = process.env.HOST ?? '127.0.0.1';
const DB_FILE = process.env.DB_FILE ?? join(tmpdir(), 'gibstaapp-worker-dev.db');

const sqlite = new DatabaseSync(DB_FILE);
applySchema(sqlite); // safe to repeat: every statement is IF NOT EXISTS
const env: Env = {
  DB: d1FromSqlite(sqlite),
  IP_SALT: process.env.IP_SALT ?? 'dev-only-salt-change-me',
  ADMIN_KEY: process.env.ADMIN_KEY || undefined,
  ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS || undefined,
};
const cache = memoryCache();
const ctx = { waitUntil: (p: Promise<unknown>) => { p.catch((e) => console.error('[background]', (e as Error).message)); } };

createServer(async (req, res) => {
  const t0 = Date.now();
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? `localhost:${PORT}`}`);
  try {
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
    // Cloudflare tells the Worker who is calling; here the socket (or the tunnel's own header) does.
    if (!headers.has('cf-connecting-ip') && req.socket.remoteAddress) headers.set('CF-Connecting-IP', req.socket.remoteAddress);
    const chunks: Buffer[] = [];
    if (req.method !== 'GET' && req.method !== 'HEAD') for await (const c of req) chunks.push(c as Buffer);
    const request = new Request(url, { method: req.method, headers, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) });
    const out = await handle(request, env, { cache, ctx });
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(Buffer.from(await out.arrayBuffer()));
    console.log(`${req.method} ${url.pathname}${url.search.slice(0, 80)} -> ${out.status} (${Date.now() - t0} ms)`);
  } catch (e) {
    console.error(`${req.method} ${url.pathname} failed:`, e);
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Server error' }));
  }
}).listen(PORT, HOST, () => {
  console.log(`Worker (dev) on http://${HOST}:${PORT}  — /health, /reports, /places`);
  console.log(`database: ${DB_FILE}`);
  console.log(`websites allowed besides localhost and gibstaapp.github.io: ${env.ALLOWED_ORIGINS ?? '(none; set ALLOWED_ORIGINS)'}`);
});

// The nightly clean-up, here at start and then every hour.
const clean = () => purge(env).catch((e) => console.error('[purge]', (e as Error).message));
void clean();
setInterval(clean, 3_600_000).unref();
