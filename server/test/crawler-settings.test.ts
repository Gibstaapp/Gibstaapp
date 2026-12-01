import { afterEach, describe, expect, it } from 'vitest';
import { crawlerSettings } from '../../scripts/browser-crawl/settings.ts';

const saved = { u: process.env.REPORTS_URL, a: process.env.ADMIN_KEY, c: process.env.CRAWLER_KEY };
afterEach(() => {
  for (const [k, v] of [['REPORTS_URL', saved.u], ['ADMIN_KEY', saved.a], ['CRAWLER_KEY', saved.c]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});

describe('crawler settings (address and key for the crawling scripts)', () => {
  it('the environment wins over the private file, and a trailing slash on the address is dropped', () => {
    process.env.REPORTS_URL = 'https://example.workers.dev/';
    process.env.ADMIN_KEY = 'from-environment';
    delete process.env.CRAWLER_KEY;
    expect(crawlerSettings()).toEqual({ worker: 'https://example.workers.dev', key: 'from-environment', from: 'environment' });
  });
  it('CRAWLER_KEY in the environment works too (GitHub secrets use it)', () => {
    process.env.REPORTS_URL = 'https://example.workers.dev';
    delete process.env.ADMIN_KEY;
    process.env.CRAWLER_KEY = 'narrow-key';
    expect(crawlerSettings().key).toBe('narrow-key');
  });
  it('a --worker flag beats the environment address; the key is never part of the address', () => {
    process.env.REPORTS_URL = 'https://env.example';
    process.env.ADMIN_KEY = 'k';
    expect(crawlerSettings('https://flag.example/').worker).toBe('https://flag.example');
  });
});
