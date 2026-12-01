import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Where the crawler scripts (run.ts, seed.ts, loop.ts) get the Worker's address and key, first found wins:
 *   1. the command line (--worker) and the environment (REPORTS_URL, ADMIN_KEY or CRAWLER_KEY): what GitHub Actions uses,
 *   2. server/data/crawl.json on this computer: { "reportsUrl": "https://...", "crawlerKey": "..." }.
 * server/data/ is never committed. The key is never printed. The crawler key (CRAWLER_KEY on the Worker) only opens the crawler's
 * /admin endpoints: unlike ADMIN_KEY it can not delete shared price reports, so it is the one to keep on a PC.
 */
const here = dirname(fileURLToPath(import.meta.url));
export const SETTINGS_FILE = resolve(here, '../../server/data/crawl.json');

export function crawlerSettings(flagWorker?: string, flagKey?: string): { worker: string; key: string; from: string } {
  let file: { reportsUrl?: string; crawlerKey?: string } = {};
  if (existsSync(SETTINGS_FILE)) {
    try { file = JSON.parse(readFileSync(SETTINGS_FILE, 'utf8')); } catch { console.warn(`could not read ${SETTINGS_FILE}: is it valid JSON?`); }
  }
  const worker = (flagWorker ?? process.env.REPORTS_URL ?? file.reportsUrl ?? '').trim().replace(/\/+$/, '');
  const fromEnv = process.env.ADMIN_KEY ?? process.env.CRAWLER_KEY ?? flagKey;
  const key = (fromEnv ?? file.crawlerKey ?? '').trim();
  return { worker, key, from: fromEnv ? 'environment' : file.crawlerKey ? 'server/data/crawl.json' : 'nowhere' };
}
