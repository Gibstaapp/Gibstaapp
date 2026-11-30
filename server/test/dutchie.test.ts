import { describe, expect, it } from 'vitest';
import { parseAudience, parseDealText, parsePersistedRequest, persistedUrl, productsVariables, specialsVariables } from '../src/sources/dutchie.ts';

describe('dutchie parseDealText', () => {
  it('percent / amount / bundle', () => {
    expect(parseDealText('Alien Labs 50% OFF')).toMatchObject({ kind: 'percent', value: 50, audience: 'everyone' });
    expect(parseDealText('$5 off Kiva')).toMatchObject({ kind: 'amount', value: 5 });
    expect(parseDealText('Gelato 2 for $5 Pre-rolls')).toMatchObject({ kind: 'bundle', bundleQty: 2, bundlePrice: 5 });
    expect(parseDealText('CITY ROOTS: 4/$109+TAX PREMIUM FLOWER 7G')).toMatchObject({ kind: 'bundle', bundleQty: 4, bundlePrice: 109 });
    expect(parseDealText('CAM Select Pre-Rolls: Two For $12')).toMatchObject({ kind: 'bundle', bundleQty: 2, bundlePrice: 12 });
  });

  it('bogo variants', () => {
    expect(parseDealText('Royal Blunts | 1G BOGO')).toMatchObject({ kind: 'bogo', bogoBuy: 1, bogoGetPct: 100 });
    expect(parseDealText('BOGO 50% off carts')).toMatchObject({ kind: 'bogo', bogoBuy: 1, bogoGetPct: 50 });
    expect(parseDealText('Buy 2 Get 1 Free edibles')).toMatchObject({ kind: 'bogo', bogoBuy: 2, bogoGetPct: 100 });
    expect(parseDealText('B2G1 gummies')).toMatchObject({ kind: 'bogo', bogoBuy: 2, bogoGetPct: 100 });
    expect(parseDealText('Kanha: B2GO For $0.01')).toMatchObject({ kind: 'bogo', bogoBuy: 2, bogoGetPct: 100 });
  });

  it('refuses to guess', () => {
    expect(parseDealText('VIOR Vapes: BOGO for $1')).toBeNull();
    expect(parseDealText('WYLD: Buy Any 2, Get A 3rd For $1')).toBeNull();
    expect(parseDealText('Smokiez Gummies: Buy 2, Get 1 For $1')).toBeNull();
    expect(parseDealText('LEGACY GENETIX: AIOS 2/$25 OTD')).toBeNull();
    expect(parseDealText('Quiet King: Buy A 1/2oz, Get A Pre-Roll 5-Pack For $1')).toBeNull();
    expect(parseDealText('New arrivals!')).toBeNull();
  });

  it('audience and conditions', () => {
    expect(parseDealText('First time customers 30% off')).toMatchObject({ kind: 'percent', value: 30, audience: 'first_time' });
    expect(parseDealText('Veterans 15% off with valid ID')).toMatchObject({ audience: 'veteran', conditions: { idRequired: true } });
    expect(parseDealText('Spend $50 get 10% off')?.conditions.minSpend).toBe(50);
    expect(parseAudience('Seniors 65+ save 10%')).toBe('senior');
    expect(parseAudience('UP!: 2/$60+TAX POD 1G')).toBe('everyone');
    expect(parseAudience('Student discount 10%')).toBe('student');
  });
});

describe('dutchie persisted queries', () => {
  const hash = '91c683bfbce943059b6c958264577c1cff4a2623889a1c9db0be4a10ca7afd35';

  it('reads operation, path and hash from the menu page\'s own GET request', () => {
    // A real request dutchie.com's menu sent (Nov 30 2026), trimmed variables.
    const url = 'https://dutchie.com/api-3/graphql?operationName=FilteredProducts&variables=%7B%22includeEnterpriseSpecials%22%3Afalse%2C%22productsFilter%22%3A%7B%22dispensaryId%22%3A%226a62b39680b83c79e71e78e7%22%7D%2C%22page%22%3A0%2C%22perPage%22%3A25%7D&extensions=%7B%22persistedQuery%22%3A%7B%22version%22%3A1%2C%22sha256Hash%22%3A%2291c683bfbce943059b6c958264577c1cff4a2623889a1c9db0be4a10ca7afd35%22%7D%7D';
    expect(parsePersistedRequest(url)).toEqual({ operationName: 'FilteredProducts', path: '/api-3/graphql', hash });
    expect(parsePersistedRequest(url.replace('/api-3/graphql', '/graphql'))?.path).toBe('/graphql');
  });

  it('ignores anything that is not a persisted-query GET', () => {
    expect(parsePersistedRequest('https://dutchie.com/graphql')).toBeNull(); // ad-hoc POST
    expect(parsePersistedRequest('https://dutchie.com/api-2/graphql?operationName=X&extensions=%7B%7D')).toBeNull();
    expect(parsePersistedRequest('https://dutchie.com/api-2/graphql?operationName=X&extensions=%7B%22persistedQuery%22%3A%7B%22sha256Hash%22%3A%22abc%22%7D%7D')).toBeNull(); // not a sha256
    expect(parsePersistedRequest('https://dutchie.com/api-2/graphql?operationName=X&extensions=not-json')).toBeNull();
    expect(parsePersistedRequest(`https://assets2.dutchie.com/_next/static/chunks/main.js?operationName=X&extensions=${encodeURIComponent(JSON.stringify({ persistedQuery: { sha256Hash: hash } }))}`)).toBeNull();
    expect(parsePersistedRequest('not a url')).toBeNull();
  });

  it('builds a GET the server reads back as the same operation and variables', () => {
    const vars = productsVariables('6a62b39680b83c79e71e78e7', false, 2);
    const path = persistedUrl({ path: '/api-2/graphql', hash }, 'FilteredProducts', vars);
    expect(path.startsWith('/api-2/graphql?')).toBe(true);
    const u = new URL(`https://dutchie.com${path}`);
    expect(parsePersistedRequest(u.href)).toEqual({ operationName: 'FilteredProducts', path: '/api-2/graphql', hash });
    expect(JSON.parse(u.searchParams.get('variables')!)).toEqual(vars);
    expect(JSON.parse(u.searchParams.get('extensions')!)).toEqual({ persistedQuery: { version: 1, sha256Hash: hash } });
  });

  it('variables match the shape the menu sends', () => {
    const rec = productsVariables('abc', false, 0) as any;
    expect(rec).toMatchObject({ page: 0, perPage: 100, productsFilter: { dispensaryId: 'abc', pricingType: 'rec', Status: 'Active', platformType: 'ONLINE_MENU' } });
    expect(rec.productsFilter.types).toContain('Flower');
    expect((productsVariables('abc', true, 0) as any).productsFilter.pricingType).toBe('med');
    expect(specialsVariables('abc')).toEqual({ includeEnterpriseSpecials: false, specialsFilter: { dispensaryId: 'abc', current: true, platformType: 'ONLINE_MENU', preOrderType: null } });
  });
});
