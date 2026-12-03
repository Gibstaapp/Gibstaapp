import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { handle, purge, LIMITS, type Env } from '../../worker/src/index.ts';
import { applySchema, d1FromSqlite, memoryCache } from '../../worker/src/d1-node.ts';
import { tileId } from '../../shared/tiles.ts';

// The Worker runs against Cloudflare's D1, which is SQLite: worker/src/d1-node.ts puts node:sqlite behind the same calls.
function makeEnv(extra: Partial<Env> = {}) {
  const sqlite = new DatabaseSync(':memory:');
  applySchema(sqlite);
  const queries: string[] = [];
  const env: Env = { DB: d1FromSqlite(sqlite, (sql) => queries.push(sql)), IP_SALT: 'test-salt', ADMIN_KEY: 'admin-secret-key', ...extra };
  return { env, sqlite, queries, tileReads: () => queries.filter((q) => q.startsWith('SELECT tile, json')).length };
}

const NOW = Date.UTC(2026, 10, 30, 20, 0);
const HOUR = 3_600_000, DAY = 24 * HOUR;
const SD = { lat: 32.7157, lng: -117.1611 };
const NYC = { lat: 40.758, lng: -73.9855 };
let n = 0;
const rid = () => `user:00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const dev = (i = 1) => `device-${String(i).padStart(16, '0')}`;
const good = (o: Record<string, unknown> = {}) => ({ id: rid(), venueId: 'osm:node/111', ...SD, item: 'Modelo draft', price: 5.5, kind: 'regular', ...o });

function post(body: unknown, o: { device?: string; ip?: string; origin?: string; headers?: Record<string, string> } = {}) {
  return new Request('https://w.test/reports', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': o.device ?? dev(), 'CF-Connecting-IP': o.ip ?? '1.2.3.4', ...(o.origin ? { Origin: o.origin } : {}), ...(o.headers ?? {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}
const get = (tiles: string, origin?: string) => new Request(`https://w.test/reports?tiles=${tiles}`, { headers: origin ? { Origin: origin } : {} });
const del = (id: string, headers: Record<string, string> = {}) => new Request(`https://w.test/reports/${encodeURIComponent(id)}`, { method: 'DELETE', headers });
const json = async (r: Response) => (await r.json()) as any;

describe('shared reports: adding', () => {
  it('stores a report with the tile worked out from its location, and gives back a delete token', async () => {
    const { env, sqlite } = makeEnv();
    const b = good();
    const res = await handle(post(b), env, { now: NOW, cache: null });
    expect(res.status).toBe(201);
    const out = await json(res);
    expect(out.duplicate).toBe(false);
    expect(out.token).toMatch(/^[0-9a-f]{40}$/);
    expect(out.report).toMatchObject({ id: b.id, venueId: 'osm:node/111', item: 'Modelo draft', price: 5.5, kind: 'regular', source: 'user', reportedAt: new Date(NOW).toISOString() });
    const row = sqlite.prepare('SELECT * FROM reports').get() as any;
    expect(row.tile).toBe(tileId(SD.lat, SD.lng));
    expect(row.expires_at).toBe(NOW + LIMITS.ttlMs);
    expect(LIMITS.ttlMs).toBe(90 * DAY);
  });

  it('keeps a cocktail or wine report as one (so it is never counted as a beer price); anything else is a beer', async () => {
    const { env } = makeEnv();
    for (const [category, expected] of [['cocktail', 'cocktail'], ['wine', 'wine'], ['food', undefined], ['<script>', undefined], [undefined, undefined]] as const) {
      const out = await json(await handle(post(good({ item: 'House pour', category })), env, { now: NOW, cache: null }));
      expect(out.report.category, String(category)).toBe(expected);
    }
  });

  it('never stores the address or the device id, only salted hashes', async () => {
    const { env, sqlite } = makeEnv();
    await handle(post(good(), { ip: '203.0.113.9', device: dev(7) }), env, { now: NOW, cache: null });
    const everything = JSON.stringify(sqlite.prepare('SELECT * FROM reports').all());
    expect(everything).not.toContain('203.0.113.9');
    expect(everything).not.toContain(dev(7));
    const row = sqlite.prepare('SELECT device_hash, ip_hash FROM reports').get() as any;
    expect(row.device_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.ip_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is idempotent: the same report sent twice is stored once and gets the same answer', async () => {
    const { env, sqlite } = makeEnv();
    const b = good();
    const first = await handle(post(b), env, { now: NOW, cache: null });
    const second = await handle(post(b), env, { now: NOW + 5000, cache: null });
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    const [a, c] = [await json(first), await json(second)];
    expect(c.duplicate).toBe(true);
    expect(c.token).toBe(a.token);
    expect(c.report).toEqual(a.report);
    expect((sqlite.prepare('SELECT COUNT(*) AS n FROM reports').get() as any).n).toBe(1);
  });

  it('refuses a report id that another phone already used', async () => {
    const { env } = makeEnv();
    const b = good();
    await handle(post(b, { device: dev(1) }), env, { now: NOW, cache: null });
    const res = await handle(post(b, { device: dev(2) }), env, { now: NOW, cache: null });
    expect(res.status).toBe(409);
  });

  it('checks what it is sent', async () => {
    const { env } = makeEnv();
    const bad: [string, Record<string, unknown>][] = [
      ['price 0', { price: 0 }], ['price 100', { price: 100 }], ['price text', { price: 'abc' }], ['no item', { item: '' }], ['blank item', { item: '   ' }],
      ['bad place', { venueId: 'x' }], ['place with spaces', { venueId: 'a b c' }], ['bad lat', { lat: 'north' }], ['lat out of range', { lat: 91 }],
      ['lng out of range', { lng: 181 }], ['bad id', { id: 'abc' }], ['link in note', { note: 'see www.spam.com for deals' }],
      ['link in item', { item: 'visit http://x.example' }], ['email in note', { note: 'mail me@x.io' }],
    ];
    for (const [label, over] of bad) {
      const res = await handle(post(good(over)), env, { now: NOW, cache: null });
      expect(res.status, label).toBe(400);
    }
  });

  it('cleans up what it keeps', async () => {
    const { env } = makeEnv();
    const res = await handle(post(good({ kind: 'bogus', currency: 'USD', days: [1, 1, 9, 'x', 3], start: '25:00', end: '18:30', price: 5.504, size: '  pint  ', note: '  tasty  ' })), env, { now: NOW, cache: null });
    const { report } = await json(res);
    expect(report).toMatchObject({ kind: 'regular', days: [1, 3], end: '18:30', price: 5.5, size: 'pint', snippet: 'tasty' });
    expect(report.currency).toBeUndefined();
    expect(report.start).toBeUndefined();
    const eur = await json(await handle(post(good({ currency: 'EUR' })), env, { now: NOW, cache: null }));
    expect(eur.report.currency).toBe('EUR');
    // Every currency the app offers is kept as itself (the website shares them all now).
    for (const c of ['GBP', 'CAD', 'JPY']) {
      const r = await json(await handle(post(good({ currency: c, price: c === 'JPY' ? 700 : 5 })), env, { now: NOW, cache: null }));
      expect(r.report?.currency, c).toBe(c);
    }
    // An unknown currency is refused: keeping the number without it would show it as dollars.
    expect((await handle(post(good({ currency: 'XXX' })), env, { now: NOW, cache: null })).status).toBe(400);
  });

  it('needs a device id, JSON, and a small body', async () => {
    const { env } = makeEnv();
    expect((await handle(post(good(), { device: 'short' }), env, { now: NOW, cache: null })).status).toBe(400);
    expect((await handle(post(good(), { headers: { 'Content-Type': 'text/plain' } }), env, { now: NOW, cache: null })).status).toBe(415);
    expect((await handle(post('{not json'), env, { now: NOW, cache: null })).status).toBe(400);
    expect((await handle(post(good({ note: 'x'.repeat(LIMITS.bodyBytes) })), env, { now: NOW, cache: null })).status).toBe(413);
  });
});

describe('shared reports: limits', () => {
  it('limits one phone per hour, and the hour passes', async () => {
    const { env } = makeEnv();
    for (let i = 0; i < LIMITS.deviceHour; i++) {
      expect((await handle(post(good({ venueId: `osm:node/${i}` })), env, { now: NOW + i, cache: null })).status).toBe(201);
    }
    const blocked = await handle(post(good()), env, { now: NOW + 100, cache: null });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('Retry-After')).toBe('3600');
    expect((await handle(post(good()), env, { now: NOW + HOUR + 1000, cache: null })).status).toBe(201);
  });

  it('limits one phone per day', async () => {
    const { env } = makeEnv();
    // 3 an hour for 20 hours stays under the hourly limit and reaches the daily one.
    for (let i = 0; i < LIMITS.deviceDay; i++) {
      const res = await handle(post(good({ venueId: `osm:node/${i}` })), env, { now: NOW + i * 20 * 60_000, cache: null });
      expect(res.status, `report ${i}`).toBe(201);
    }
    const next = await handle(post(good()), env, { now: NOW + LIMITS.deviceDay * 20 * 60_000, cache: null });
    expect(next.status).toBe(429);
  });

  it('limits one network address across many phones', async () => {
    const { env } = makeEnv();
    for (let i = 0; i < LIMITS.ipHour; i++) {
      const res = await handle(post(good({ venueId: `osm:node/${i}` }), { device: dev(i + 1), ip: '9.9.9.9' }), env, { now: NOW + i, cache: null });
      expect(res.status, `report ${i}`).toBe(201);
    }
    expect((await handle(post(good(), { device: dev(500), ip: '9.9.9.9' }), env, { now: NOW + 1000, cache: null })).status).toBe(429);
    // another address is fine
    expect((await handle(post(good(), { device: dev(501), ip: '8.8.8.8' }), env, { now: NOW + 1000, cache: null })).status).toBe(201);
  });

  it('caps the live reports one place can hold', async () => {
    const { env } = makeEnv();
    for (let i = 0; i < LIMITS.venueActive; i++) {
      expect((await handle(post(good(), { device: dev(i + 1), ip: `10.0.${Math.floor(i / 200)}.${i % 200}` }), env, { now: NOW + i, cache: null })).status).toBe(201);
    }
    expect((await handle(post(good(), { device: dev(999), ip: '10.9.9.9' }), env, { now: NOW + 500, cache: null })).status).toBe(429);
    // a different place is not affected
    expect((await handle(post(good({ venueId: 'osm:node/222' }), { device: dev(998), ip: '10.9.9.8' }), env, { now: NOW + 500, cache: null })).status).toBe(201);
  });
});

describe('shared reports: reading', () => {
  it('returns only the reports in the squares asked for', async () => {
    const { env } = makeEnv();
    await handle(post(good({ item: 'San Diego beer' })), env, { now: NOW, cache: null });
    await handle(post(good({ item: 'New York beer', ...NYC, venueId: 'osm:node/222' })), env, { now: NOW, cache: null });
    const sd = await json(await handle(get(tileId(SD.lat, SD.lng)), env, { now: NOW, cache: null }));
    expect(sd.reports.map((r: any) => r.item)).toEqual(['San Diego beer']);
    const both = await json(await handle(get(`${tileId(NYC.lat, NYC.lng)},${tileId(SD.lat, SD.lng)}`), env, { now: NOW, cache: null }));
    expect(both.reports).toHaveLength(2);
    expect((await json(await handle(get(''), env, { now: NOW, cache: null }))).reports).toEqual([]);
  });

  it('refuses nonsense and too many squares', async () => {
    const { env } = makeEnv();
    expect((await handle(get('abc'), env, { now: NOW, cache: null })).status).toBe(400);
    expect((await handle(get("1_1;DROP"), env, { now: NOW, cache: null })).status).toBe(400);
    const many = Array.from({ length: LIMITS.maxTiles + 1 }, (_, i) => `${i}_1`).join(',');
    expect((await handle(get(many), env, { now: NOW, cache: null })).status).toBe(400);
    const ok = Array.from({ length: LIMITS.maxTiles }, (_, i) => `${i}_1`).join(',');
    expect((await handle(get(ok), env, { now: NOW, cache: null })).status).toBe(200);
  });

  it('stops showing a report after 90 days', async () => {
    const { env } = makeEnv();
    await handle(post(good()), env, { now: NOW, cache: null });
    const tile = tileId(SD.lat, SD.lng);
    expect((await json(await handle(get(tile), env, { now: NOW + 89 * DAY, cache: null }))).reports).toHaveLength(1);
    expect((await json(await handle(get(tile), env, { now: NOW + 91 * DAY, cache: null }))).reports).toHaveLength(0);
  });

  it('is cached per square: many phones cost one database read, and a new report refreshes it', async () => {
    const { env, tileReads } = makeEnv();
    const cache = memoryCache();
    const tile = tileId(SD.lat, SD.lng);
    await handle(post(good()), env, { now: NOW, cache });
    const first = await handle(get(tile), env, { now: NOW, cache });
    expect(first.headers.get('Cache-Control')).toMatch(/s-maxage=60/);
    expect(tileReads()).toBe(1);
    for (let i = 0; i < 50; i++) await handle(get(tile), env, { now: NOW + i, cache });
    expect(tileReads()).toBe(1);
    // overlapping but different areas share the squares they have in common
    await handle(get(`${tile},${tileId(NYC.lat, NYC.lng)}`), env, { now: NOW, cache });
    expect(tileReads()).toBe(2);
    // a new report in that square drops its cached copy, so the next read sees it
    await handle(post(good({ item: 'Fresh report' }), { device: dev(2) }), env, { now: NOW + 10, cache });
    const after = await json(await handle(get(tile), env, { now: NOW + 20, cache }));
    expect(after.reports.map((r: any) => r.item)).toContain('Fresh report');
    expect(tileReads()).toBe(3);
  });
});

describe('shared reports: removing', () => {
  it('lets the reporter remove their own report, and nobody else', async () => {
    const { env } = makeEnv();
    const tile = tileId(SD.lat, SD.lng);
    const { report, token } = await json(await handle(post(good()), env, { now: NOW, cache: null }));
    expect((await handle(del(report.id), env, { now: NOW, cache: null })).status).toBe(403);
    expect((await handle(del(report.id, { Authorization: 'Bearer nottherightone' }), env, { now: NOW, cache: null })).status).toBe(403);
    expect((await json(await handle(get(tile), env, { now: NOW, cache: null }))).reports).toHaveLength(1);
    expect((await handle(del(report.id, { Authorization: `Bearer ${token}` }), env, { now: NOW + 1, cache: null })).status).toBe(200);
    expect((await json(await handle(get(tile), env, { now: NOW + 2, cache: null }))).reports).toHaveLength(0);
    // removing it again is fine
    expect((await handle(del(report.id, { Authorization: `Bearer ${token}` }), env, { now: NOW + 3, cache: null })).status).toBe(200);
  });

  it("a report's token only works for that report", async () => {
    const { env } = makeEnv();
    const a = await json(await handle(post(good()), env, { now: NOW, cache: null }));
    const b = await json(await handle(post(good(), { device: dev(2) }), env, { now: NOW, cache: null }));
    expect((await handle(del(b.report.id, { Authorization: `Bearer ${a.token}` }), env, { now: NOW, cache: null })).status).toBe(403);
  });

  it('lets the owner remove any report with the admin key, and only when one is set', async () => {
    const { env } = makeEnv();
    const { report } = await json(await handle(post(good()), env, { now: NOW, cache: null }));
    expect((await handle(del(report.id, { 'X-Admin-Key': 'wrong' }), env, { now: NOW, cache: null })).status).toBe(403);
    expect((await handle(del(report.id, { 'X-Admin-Key': 'admin-secret-key' }), env, { now: NOW, cache: null })).status).toBe(200);
    const noAdmin = makeEnv({ ADMIN_KEY: undefined });
    const r2 = await json(await handle(post(good()), noAdmin.env, { now: NOW, cache: null }));
    expect((await handle(del(r2.report.id, { 'X-Admin-Key': 'undefined' }), noAdmin.env, { now: NOW, cache: null })).status).toBe(403);
    expect((await handle(del(r2.report.id, { 'X-Admin-Key': '' }), noAdmin.env, { now: NOW, cache: null })).status).toBe(403);
  });

  it('says 404 for a report that does not exist, and 400 for a bad id', async () => {
    const { env } = makeEnv();
    expect((await handle(del('user:00000000-0000-4000-8000-999999999999', { 'X-Admin-Key': 'admin-secret-key' }), env, { now: NOW, cache: null })).status).toBe(404);
    expect((await handle(del('nope', { 'X-Admin-Key': 'admin-secret-key' }), env, { now: NOW, cache: null })).status).toBe(400);
    expect((await handle(new Request('https://w.test/reports/%E0%A4%A', { method: 'DELETE' }), env, { now: NOW, cache: null })).status).toBe(400);
  });

  it('the nightly clean-up removes only old and removed rows', async () => {
    const { env, sqlite } = makeEnv();
    await handle(post(good()), env, { now: NOW, cache: null }); // expires in 90 days
    const gone = await json(await handle(post(good(), { device: dev(2) }), env, { now: NOW, cache: null }));
    await handle(del(gone.report.id, { 'X-Admin-Key': 'admin-secret-key' }), env, { now: NOW + DAY, cache: null });
    expect(await purge(env, NOW + 2 * DAY)).toBe(0); // the removed one is kept a few days (it still counts toward the limits)
    expect(await purge(env, NOW + 9 * DAY)).toBe(1);
    expect((sqlite.prepare('SELECT COUNT(*) AS n FROM reports').get() as any).n).toBe(1);
    expect(await purge(env, NOW + 98 * DAY)).toBe(1); // 90 days + the 7 days of grace
    expect((sqlite.prepare('SELECT COUNT(*) AS n FROM reports').get() as any).n).toBe(0);
  });
});

describe('shared reports: which websites may call it', () => {
  it('answers the website and local development, and nobody else', async () => {
    const { env } = makeEnv();
    for (const origin of ['https://gibstaapp.github.io', 'http://localhost:5173', 'http://127.0.0.1:8788', 'http://localhost']) {
      const res = await handle(get('1_1', origin), env, { now: NOW, cache: null });
      expect(res.headers.get('Access-Control-Allow-Origin'), origin).toBe(origin);
      expect(res.headers.get('Vary')).toBe('Origin');
    }
    const evil = await handle(get('1_1', 'https://evil.example'), env, { now: NOW, cache: null });
    expect(evil.status).toBe(403);
    expect(evil.headers.get('Access-Control-Allow-Origin')).toBeNull();
    // look-alikes don't pass
    for (const origin of ['https://gibstaapp.github.io.evil.example', 'http://localhost.evil.example', 'https://localhost:5173', 'http://evil.example:5173']) {
      expect((await handle(get('1_1', origin), env, { now: NOW, cache: null })).status, origin).toBe(403);
    }
  });

  it('will not take a report from another website, but takes one with no Origin (a script)', async () => {
    const { env, sqlite } = makeEnv();
    expect((await handle(post(good(), { origin: 'https://evil.example' }), env, { now: NOW, cache: null })).status).toBe(403);
    expect((sqlite.prepare('SELECT COUNT(*) AS n FROM reports').get() as any).n).toBe(0);
    expect((await handle(post(good(), { origin: 'https://gibstaapp.github.io' }), env, { now: NOW, cache: null })).status).toBe(201);
    expect((await handle(post(good(), { device: dev(2) }), env, { now: NOW, cache: null })).status).toBe(201);
  });

  it('answers the browser\'s pre-flight question', async () => {
    const { env } = makeEnv();
    const ask = (origin: string) => new Request('https://w.test/reports', { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' } });
    const ok = await handle(ask('https://gibstaapp.github.io'), env, { now: NOW, cache: null });
    expect(ok.status).toBe(204);
    expect(ok.headers.get('Access-Control-Allow-Origin')).toBe('https://gibstaapp.github.io');
    expect(ok.headers.get('Access-Control-Allow-Methods')).toContain('DELETE');
    expect(ok.headers.get('Access-Control-Allow-Headers')?.toLowerCase()).toContain('x-device-id');
    expect((await handle(ask('https://evil.example'), env, { now: NOW, cache: null })).status).toBe(403);
  });

  it('takes more websites from ALLOWED_ORIGINS', async () => {
    const { env } = makeEnv({ ALLOWED_ORIGINS: 'https://gibsta.example, https://other.example' });
    expect((await handle(get('1_1', 'https://gibsta.example'), env, { now: NOW, cache: null })).status).toBe(200);
    expect((await handle(get('1_1', 'https://other.example'), env, { now: NOW, cache: null })).status).toBe(200);
  });
});

describe('shared reports: the rest', () => {
  it('answers /health and 404s unknown paths', async () => {
    const { env } = makeEnv();
    expect(await json(await handle(new Request('https://w.test/health'), env, { now: NOW, cache: null }))).toEqual({ ok: true });
    expect((await handle(new Request('https://w.test/nothing'), env, { now: NOW, cache: null })).status).toBe(404);
  });
});
