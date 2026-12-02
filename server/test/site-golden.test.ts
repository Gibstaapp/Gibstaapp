import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BeerVenue } from '@gib/shared';
import { crawlVenueSites } from '../src/beer/websites.ts';

/**
 * A golden test for the website crawler: real pages of four bars (recorded in fixtures/sites.json) are served in place of
 * the internet, and what the crawler makes of them must not change by accident. Moving code around (the crawler is shared
 * with the Worker that prices new areas on demand) must keep this output identical.
 *
 * To accept a deliberate change:  UPDATE_GOLDEN=1 npm test -w server -- site-golden
 */
const FIXTURES = new URL('./fixtures/', import.meta.url);
const pages = JSON.parse(readFileSync(new URL('sites.json', FIXTURES), 'utf8')) as Record<string, { status: number; type: string; body: string }>;
const EXPECTED = new URL('sites.expected.json', FIXTURES);

const SITES = [
  { id: 'osm:node/9001', name: "Earl's on the Ave", website: 'https://www.earlsontheave.com/' },
  { id: 'osm:node/9002', name: 'Hillcrest Brewing Company', website: 'https://hillcrestbrewingcompany.com/' },
  { id: 'osm:node/9003', name: 'Redwing Bar and Grill', website: 'http://www.redwingbar.com' },
  { id: 'osm:node/9004', name: 'Double Deuce', website: 'https://doubledeucesd.com/' },
];
const venues: BeerVenue[] = SITES.map((s) => ({ ...s, kind: 'bar', lat: 32.8, lng: -117.2, source: 'osm' }));

afterEach(() => vi.unstubAllGlobals());

async function crawlFromFixtures() {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const hit = pages[String(url)];
    if (!hit) return new Response('', { status: 404, headers: { 'content-type': 'text/html' } });
    return new Response(hit.body, { status: hit.status, headers: { 'content-type': hit.type } });
  }));
  const r = await crawlVenueSites(venues, () => {}, 2, 'USD', { pdfs: false, ocrPages: 0, renderPages: 0, deep: false });
  // `reportedAt` is the moment of the crawl; everything else must match.
  return JSON.parse(JSON.stringify({ prices: r.prices, happyHours: r.happyHours, readIds: r.readIds, closedIds: r.closedIds }, (k, v) => (k === 'reportedAt' ? 'NOW' : v)));
}

describe('the website crawler on four real bars (recorded pages)', () => {
  it('finds the same prices and happy hours as before', async () => {
    const got = await crawlFromFixtures();
    if (process.env.UPDATE_GOLDEN || !existsSync(EXPECTED)) {
      writeFileSync(EXPECTED, JSON.stringify(got, null, 1));
      return;
    }
    expect(got).toEqual(JSON.parse(readFileSync(EXPECTED, 'utf8')));
  });

  it('gets real numbers out of Earl\'s on the Ave (the regression that started this)', async () => {
    const got = await crawlFromFixtures();
    const earls = got.prices.filter((p: { venueId: string; category?: string }) => p.venueId === 'osm:node/9001' && p.category !== 'food');
    expect(earls.length).toBeGreaterThanOrEqual(15);
    expect(got.happyHours.some((h: { venueId: string }) => h.venueId === 'osm:node/9001')).toBe(false); // was a bogus 1 PM - 12 AM window read off the opening hours
  });
});

describe('a menu-bar page that fails today keeps the place\'s previous prices (audit finding)', () => {
  const home = '<html><body><h1>Tap House</h1><nav><a href="/happy-hour">Happy Hour</a></nav><p>Pints $7 Lager</p></body></html>';
  const run = async (status: number | 'timeout') => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).endsWith('/happy-hour')) { if (status === 'timeout') throw new Error('timeout'); return new Response('', { status, headers: { 'content-type': 'text/html' } }); }
      return new Response(home, { status: 200, headers: { 'content-type': 'text/html' } });
    }));
    const v: BeerVenue = { id: 'osm:node/1', name: 'Tap House', website: 'https://taphouse.test/', kind: 'bar', lat: 32.8, lng: -117.2, source: 'osm' };
    return crawlVenueSites([v], () => {}, 1, 'USD', { pdfs: false, ocrPages: 0, renderPages: 0, deep: false });
  };
  it('a timeout or 5xx on a tab: not marked read, so old rows stay', async () => {
    expect((await run('timeout')).readIds).not.toContain('osm:node/1');
    expect((await run(503)).readIds).not.toContain('osm:node/1');
  });
  it('a dead link (404) is no failed read: the place is refreshed as usual', async () => {
    expect((await run(404)).readIds).toContain('osm:node/1');
  });
});
