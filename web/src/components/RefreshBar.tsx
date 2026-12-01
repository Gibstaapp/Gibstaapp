import { useEffect, useRef, useState } from 'react';
import { ageDays, sourceHealth, STALE_DAYS, type RefreshStatus } from '@gib/shared';
import { api } from '../api.ts';
import { ago, sourceName } from '../freshness.ts';

/** Refresh button + "updated X ago" + per-source status (tap to see which sources failed). */
export default function RefreshBar({ onRefreshed, statusFn = api.status, refreshFn = api.refresh, accent = 'weed' }: {
  onRefreshed: () => void;
  accent?: 'weed' | 'beer';
  statusFn?: () => Promise<RefreshStatus>;
  refreshFn?: () => Promise<RefreshStatus>;
}) {
  const [status, setStatus] = useState<RefreshStatus | null>(null);
  const [showDetail, setShowDetail] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const wasRunning = useRef(false);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const s = await statusFn();
        if (!alive) return;
        setStatus(s);
        if (wasRunning.current && !s.running) onRefreshed();
        wasRunning.current = s.running;
      } catch { /* server unreachable; App handles */ }
    };
    tick();
    const id = setInterval(tick, status?.running ? 2000 : 30000);
    return () => { alive = false; clearInterval(id); };
  }, [status?.running, onRefreshed, statusFn]);

  const health = status?.sources.map((s) => ({ s, h: sourceHealth(s) })) ?? [];
  const failed = health.filter((x) => x.h === 'failed' || x.h === 'empty');
  const stale = health.filter((x) => x.h === 'stale');
  // The headline time is the newest source's, so anything older or missing is called out beside it.
  const oldest = stale.map((x) => ageDays(x.s.finishedAt)).sort((a, b) => b - a)[0];
  const warnings = [
    stale.length === 1 ? `${sourceName(stale[0].s.source)} ${Math.floor(oldest)}d old` : stale.length ? `${stale.length} sources over ${STALE_DAYS}d old` : '',
    failed.length ? `${failed.length} failed` : '',
  ].filter(Boolean);

  return (
    <div className="relative flex items-center gap-2">
      {/* On phones the two parts stack, so they never run into the Weed/Beer switch. */}
      <button onClick={() => setShowDetail(!showDetail)} className="text-xs text-zinc-400 text-right whitespace-nowrap leading-tight flex flex-col items-end sm:flex-row sm:gap-1" title="When prices were last updated">
        <span>{status?.running ? 'Refreshing…' : <><span className="hidden sm:inline">Updated </span>{ago(status?.lastRefreshAt)}</>}</span>
        {warnings.map((w) => <span key={w} className="text-amber-400"><span className="hidden sm:inline">· </span>⚠ {w}</span>)}
      </button>
      <button
        disabled={status?.running}
        onClick={async () => {
          const s = await refreshFn();
          if (s.throttled) {
            onRefreshed();
            setNote(`Prices are fresh (updated ${ago(s.lastRefreshAt)}). Next full re-check after ${new Date(s.nextAllowedAt!).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`);
            setTimeout(() => setNote(null), 5000);
            return;
          }
          wasRunning.current = true;
          setStatus(s);
        }}
        className={`rounded-full ${accent === 'beer' ? 'bg-amber-500' : 'bg-green-500'} text-black w-9 h-9 grid place-items-center font-bold disabled:opacity-60`}
        aria-label="Refresh prices"
      >
        <span className={status?.running ? 'animate-spin inline-block' : ''}>↻</span>
      </button>
      {note && <div className="absolute right-0 top-11 z-30 w-64 rounded-xl bg-zinc-900 border border-zinc-700 p-3 text-xs text-zinc-300 shadow-xl">{note}</div>}
      {showDetail && status && (
        <div className="absolute right-0 top-11 z-30 w-72 rounded-xl bg-zinc-900 border border-zinc-700 p-3 text-xs space-y-1 shadow-xl">
          <p className="text-zinc-300 font-medium mb-1">Sources</p>
          {status.sources.length === 0 && <p className="text-zinc-500">No refresh yet.</p>}
          {health.map(({ s, h }) => (
            <div key={s.source} className="py-0.5">
              <div className="flex justify-between gap-2">
                <span>{h === 'ok' ? '✅' : '⚠️'} {sourceName(s.source)}</span>
                <span className="text-zinc-400 text-right">{h === 'failed' ? (s.error ?? 'failed').slice(0, 80) : h === 'empty' ? 'no prices read' : `${s.stores} stores · ${s.products} items`}</span>
              </div>
              <p className={`pl-6 ${h === 'stale' ? 'text-amber-400' : 'text-zinc-500'}`}>
                {h === 'failed' ? 'tried' : 'read'} {ago(s.finishedAt)}{s.lastTriedAt ? ` · couldn't read it ${ago(s.lastTriedAt)}` : ''}
              </p>
            </div>
          ))}
          <p className="text-zinc-500 pt-1">Auto-refreshes every morning.</p>
        </div>
      )}
    </div>
  );
}
