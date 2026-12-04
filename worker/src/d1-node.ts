/**
 * Node-only helpers: Cloudflare's D1 is SQLite, so node:sqlite can stand in for it. Used by the tests and by
 * worker/dev.ts (the local server). The deployed Worker never imports this file (index.ts does not), so it is
 * not part of what wrangler uploads.
 */
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { CacheLike, D1Database } from './index.ts';

/** The same calls D1 offers (prepare, bind, first, all, run), on an open node:sqlite database. */
export function d1FromSqlite(sqlite: DatabaseSync, onPrepare?: (sql: string) => void): D1Database {
  return {
    prepare(sql) {
      onPrepare?.(sql);
      const st = sqlite.prepare(sql);
      let args: unknown[] = [];
      const self = {
        // Real D1 refuses more than 100 bound values in one statement; the stand-in does the same so tests catch it (the hours-pass queue stalled on this, Dec 4 2026).
        bind(...v: unknown[]) { if (v.length > 100) throw new Error(`D1_ERROR: too many SQL variables (${v.length} > 100)`); args = v; return self; },
        async first<T>() { return ((st.get(...(args as never[])) as T | undefined) ?? null); },
        async all<T>() { return { results: st.all(...(args as never[])) as T[], success: true, meta: {} }; },
        async run() { const r = st.run(...(args as never[])); return { success: true, meta: { changes: Number(r.changes) } }; },
      };
      return self;
    },
  };
}

/** worker/schema.sql applied to a database (safe to repeat: every statement is IF NOT EXISTS). */
export function applySchema(sqlite: DatabaseSync, file = new URL('../schema.sql', import.meta.url)) {
  sqlite.exec(readFileSync(file, 'utf8'));
}

/** A cache that lives in memory (the Workers cache is not there in Node). Entries are plain text bodies. */
export function memoryCache(): CacheLike & { size(): number } {
  const m = new Map<string, string>();
  return {
    async match(k) { const v = m.get(k); return v === undefined ? undefined : new Response(v); },
    async put(k, r) { m.set(k, await r.text()); },
    async delete(k) { return m.delete(k); },
    size: () => m.size,
  };
}
