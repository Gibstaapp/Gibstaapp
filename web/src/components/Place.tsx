import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useRealProgress } from '../loadProgress.ts';
import { fmtDistance, type OpenStatus } from '@gib/shared';
import { useRegion } from '../region.ts';
import { friendlyLoadError } from '../../../shared/loadError.ts';

/**
 * Pieces shared by the weed and beer screens so both look the same:
 * card shell, header row (name, distance, hours, big price), open/closing-soon line and filter controls.
 * Only the accent color differs: green for weed, amber for beer.
 */
export type Accent = 'weed' | 'beer';

export const ACCENT = {
  weed: { text: 'text-green-400', chip: 'bg-green-500 text-black border-green-500', card: 'bg-[#111c18]', header: 'bg-[#0b1210]/95', hex: '#22c55e' },
  beer: { text: 'text-amber-400', chip: 'bg-amber-500 text-black border-amber-500', card: 'bg-[#1a150c]', header: 'bg-[#14110b]/95', hex: '#f59e0b' },
} as const;

export const cardClass = (accent: Accent) => `rounded-2xl p-4 space-y-3 border border-zinc-800 ${ACCENT[accent].card}`;

/** Plain-text version (map popups). */
export function openText(s: OpenStatus): string {
  if (s.isOpen === null) return 'Hours not listed';
  return s.label ?? (s.isOpen ? 'Open now' : 'Closed');
}

/** Open / closing soon / closed / unknown. */
export function OpenBadge({ s }: { s: OpenStatus }) {
  if (s.isOpen === null) return <span className="text-zinc-500">Hours not listed</span>;
  if (s.closingSoon) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <span className="rounded bg-orange-500 text-black font-semibold px-1.5 py-px text-[11px]">Closing soon</span>
        <span className="text-orange-300">{s.label}</span>
      </span>
    );
  }
  if (s.isOpen) return <span className="text-green-400">● {s.label ?? 'Open now'}</span>;
  return <span className="text-red-400">{s.label ?? 'Closed'}</span>;
}

/** Top of every place card: #rank name / distance · address / hours, and the big price on the right. */
export function PlaceHeader({ accent, rank, icon, name, distanceMiles, address, open, price, unit, priceNote }: {
  accent: Accent;
  rank: number;
  icon?: string;
  name: string;
  distanceMiles?: number;
  address?: string;
  open: OpenStatus;
  price?: string;
  unit?: string;
  priceNote?: ReactNode;
}) {
  const { units } = useRegion();
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0 space-y-0.5">
        <div className="flex items-center gap-2">
          <span className="text-xs text-zinc-500">#{rank}</span>
          <h3 className="font-semibold truncate">{icon ? `${icon} ` : ''}{name}</h3>
        </div>
        <p className="text-xs text-zinc-400 truncate">
          {[distanceMiles != null ? fmtDistance(distanceMiles, units) : '', address].filter(Boolean).join(' · ')}
        </p>
        <p className="text-xs"><OpenBadge s={open} /></p>
      </div>
      <div className="text-right shrink-0">
        {price
          ? <div className={`text-2xl font-bold leading-none ${ACCENT[accent].text}`}>{price}{unit && <span className="text-sm font-normal">{unit}</span>}</div>
          : <div className="text-sm text-zinc-500 leading-none pt-1">No price yet</div>}
        {priceNote && <div className="text-xs text-zinc-400 mt-1">{priceNote}</div>}
      </div>
    </div>
  );
}

/** Category / kind chips under the Weed-Beer switch. */
export function Chips<T extends string>({ accent, items, value, onChange }: { accent: Accent; items: readonly (readonly [T, string])[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="flex gap-2 overflow-x-auto px-4 pb-2 no-scrollbar">
      {items.map(([id, label]) => (
        <button key={id} onClick={() => onChange(id)}
          className={`shrink-0 px-3 py-1.5 rounded-full text-sm border ${value === id ? `${ACCENT[accent].chip} font-semibold` : 'border-zinc-700 text-zinc-300'}`}>
          {label}
        </button>
      ))}
    </div>
  );
}

/** Segmented control (Pickup | Delivery, Compass | List | Map, ...). `block` stretches it across the screen: the page's main view switch. */
export function Segmented<T extends string>({ items, value, onChange, block }: { items: readonly (readonly [T, string])[]; value: T; onChange: (v: T) => void; block?: boolean }) {
  return (
    <div className={`flex rounded-xl overflow-hidden border border-zinc-700 ${block ? 'w-full' : ''}`}>
      {items.map(([id, label]) => (
        <button key={id} onClick={() => onChange(id)} className={`${block ? 'flex-1' : ''} px-3 py-1.5 text-sm ${value === id ? 'bg-zinc-200 text-black font-semibold' : 'text-zinc-300'}`}>{label}</button>
      ))}
    </div>
  );
}

/** The one-line filter strip under the chips: pills that scroll sideways instead of wrapping into rows. */
export function FilterRow({ children }: { children: ReactNode }) {
  return <div className="flex items-center gap-2 overflow-x-auto px-4 pb-2 text-sm no-scrollbar [mask-image:linear-gradient(to_right,black_calc(100%-1.5rem),transparent)]">{children}<span className="shrink-0 w-4" aria-hidden /></div>;
}

const PILL = 'shrink-0 h-8 inline-flex items-center rounded-full border px-2.5 text-[13px] whitespace-nowrap';

/** An on/off filter as a pill (replaces the little checkboxes). */
export function TogglePill({ accent = 'beer', value, onChange, children }: { accent?: Accent; value: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <button role="switch" aria-checked={value} onClick={() => onChange(!value)}
      className={`${PILL} gap-1 ${value ? `${ACCENT[accent].chip} font-semibold` : 'border-zinc-700 text-zinc-300'}`}>
      {value && <span aria-hidden>✓</span>}{children}
    </button>
  );
}

/** A choice among a few options as a pill with the phone's own picker inside (sort, distance, drink). */
export function SelectPill<T extends string | number>({ value, options, onChange, label }: { value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; label: string }) {
  const text = options.find(([v]) => v === value)?.[1] ?? '';
  return (
    <label className={`${PILL} relative gap-1 border-zinc-700 text-zinc-100`}>
      {text}<span aria-hidden className="text-zinc-400 text-xs">▾</span>
      <select aria-label={label} value={value} onChange={(e) => { const o = options.find(([v]) => String(v) === e.target.value); if (o) onChange(o[0]); }}
        className="absolute inset-0 w-full h-full opacity-0 text-base">
        {options.map(([v, l]) => <option key={String(v)} value={v}>{l}</option>)}
      </select>
    </label>
  );
}

/** Distance filter. `choices` are [miles, label] in the region's units (see distanceChoices); the value is always miles. */
export function MilesSelect({ value, choices, onChange }: { value: number; choices: [number, string][]; onChange: (n: number) => void }) {
  return <SelectPill label="Distance" value={value} options={choices} onChange={onChange} />;
}

export function OpenNowToggle({ value, onChange, accent }: { value: boolean; onChange: (v: boolean) => void; accent?: Accent }) {
  return <TogglePill accent={accent} value={value} onChange={onChange}>Open now</TogglePill>;
}

export function PricedToggle({ value, onChange, accent }: { value: boolean; onChange: (v: boolean) => void; accent?: Accent }) {
  return <TogglePill accent={accent} value={value} onChange={onChange}>With prices</TogglePill>;
}

export type PlaceView = 'list' | 'map' | 'compass';
export const VIEWS: readonly (readonly [PlaceView, string])[] = [['list', 'List'], ['map', 'Map'], ['compass', 'Compass']];
/** The beer page leads with its compass, so it comes first there (on purpose; weed keeps the order above). */
export const BEER_VIEWS: typeof VIEWS = [['compass', 'Compass'], ['list', 'List'], ['map', 'Map']];

/** Small text link at the bottom of a card ("🧭 Point me", "Open menu ↗"). */
export function CardLink({ accent, children, onClick, href }: { accent: Accent; children: ReactNode; onClick?: () => void; href?: string }) {
  const cls = `inline-block py-2.5 -my-2.5 text-xs underline underline-offset-2 ${ACCENT[accent].text}`;
  return href
    ? <a href={href} target="_blank" rel="noreferrer" className={cls} onClick={(e) => e.stopPropagation()}>{children}</a>
    : <button type="button" className={cls} onClick={(e) => { e.stopPropagation(); onClick?.(); }}>{children}</button>;
}

/** Read/write a small preference in localStorage without crashing in private mode. */
export const pref = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

/**
 * One time per phone: move returning phones to the current opening screen (Beer, Compass, Best).
 * Whatever they choose afterwards is remembered as usual. Bump the number to do it again.
 */
export function resetOpeningDefaults() {
  if (pref.get('gib.defaults') === '2') return;
  pref.set('gib.app', 'beer'); pref.set('gib.beer.view', 'compass'); pref.set('gib.beer.sort', 'best');
  pref.set('gib.defaults', '2');
}

/** The Gibstaapp logo: a compass. Half the needle is weed green, half is beer amber. */
export function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} role="img" aria-label="Gibstaapp" className="shrink-0">
      <circle cx="32" cy="32" r="27" fill="#18181b" stroke="#e4e4e7" strokeWidth="3.5" />
      <g stroke="#a1a1aa" strokeWidth="3" strokeLinecap="round"><path d="M32 9v5M32 50v5M9 32h5M50 32h5" /></g>
      <g transform="rotate(35 32 32)">
        <polygon points="32,10 39,32 25,32" fill="#22c55e" />
        <polygon points="32,54 39,32 25,32" fill="#f59e0b" />
      </g>
      <circle cx="32" cy="32" r="3.5" fill="#fafafa" />
    </svg>
  );
}

/**
 * Places your own filters are hiding, said out loud (a saved Bars chip or Open now once hid a place its owner stood in, with no hint why).
 * Counts by cause; "Show all" clears those filters (and so their saved values). Same on the weed and beer sides.
 */
export function HiddenNote({ accent, closed, wrongKind, kindWord, unpriced, onShowAll }: { accent: Accent; closed: number; wrongKind: number; kindWord: string; unpriced: number; onShowAll: () => void }) {
  const total = closed + wrongKind + unpriced;
  if (total <= 0) return null;
  const parts = [closed ? `${closed} closed now` : '', wrongKind ? `${wrongKind} not ${kindWord}` : '', unpriced ? `${unpriced} with no price yet` : ''].filter(Boolean);
  return (
    <div className="mx-4 mt-3 flex items-center justify-between gap-3 rounded-xl bg-zinc-800 px-3 py-2 text-xs text-zinc-300" role="status" data-testid="hidden-note">
      <span>{total} {total === 1 ? 'place is' : 'places are'} hidden by your filters: {parts.join(', ')}</span>
      <button className={`shrink-0 py-2.5 -my-2.5 px-1 font-semibold underline ${ACCENT[accent].text ?? ''}`} onClick={onShowAll}>Show all</button>
    </div>
  );
}

/** The list could not be loaded (offline, data down): say so in words, with one tap to try again. Same on both sides. */
export function LoadError({ accent, message, onRetry }: { accent: Accent; message: string; onRetry: () => void }) {
  return (
    <div className="m-4 p-3 rounded-lg bg-red-950 text-red-200 text-sm flex items-center justify-between gap-3" role="alert">
      <span>{friendlyLoadError(message)}</span>
      <button onClick={onRetry} className={`shrink-0 rounded-lg px-3 py-2 font-semibold border ${ACCENT[accent].chip}`}>Try again</button>
    </div>
  );
}

/** Nothing to show. When "Open now" is the reason, offer one tap to see closed places with their opening times. */
export function EmptyState({ accent, openNow, onShowClosed, children }: { accent: Accent; openNow: boolean; onShowClosed: () => void; children: ReactNode }) {
  return (
    <div className="p-8 text-center space-y-3">
      <div className="text-5xl" aria-hidden="true">{openNow ? '😴' : accent === 'weed' ? '🌵' : '🫗'}</div>
      <p className="font-semibold">{openNow ? 'Nothing is open right now' : 'Nothing here'}</p>
      <p className="text-sm text-zinc-400">{children}</p>
      {openNow && (
        <button onClick={onShowClosed} className={`rounded-xl px-4 py-2 text-sm font-semibold border ${ACCENT[accent].chip}`}>
          Show closed places and when they open
        </button>
      )}
    </div>
  );
}

/**
 * Where a search is up to: a label and a bar. `progress` is 0..1 when the end is known ("12 of 40 places checked"); without it
 * the bar slides along (finding where you are, loading places).
 */
/**
 * How far along a wait with no real measure probably is: fast at first, slower and slower, never quite done (it creeps toward
 * 94% and stays there if the wait is long). The bar is removed the moment the work finishes, so a quick answer jumps straight
 * past it and a slow one just sits near the end instead of lying about being finished.
 */
export function guessedProgress(seconds: number, typicalSeconds = 8): number {
  return 0.94 * (1 - Math.exp(-seconds / typicalSeconds));
}
function useElapsedSeconds(): number {
  const [s, setS] = useState(0);
  useEffect(() => {
    const t0 = Date.now();
    const id = setInterval(() => setS((Date.now() - t0) / 1000), 250);
    return () => clearInterval(id);
  }, []);
  return s;
}

/** progress 0..1 when it is really known, otherwise a guess from how long this has been going. */
export function LoadBar({ accent, label, progress }: { accent: Accent; label: string; progress?: number }) {
  const fill = accent === 'beer' ? 'bg-amber-400' : 'bg-green-500';
  const seconds = useElapsedSeconds();
  const real = useRealProgress();
  // Real steps when the search reports them; before that (finding your position) and for work with no steps, a slowing guess that stays under 12%/94%.
  const best = useRef(0);
  let value = progress ?? (real ?? guessedProgress(seconds, 8) * (real === null && label.startsWith('Finding where') ? 0.12 : 1));
  value = Math.max(best.current, 0.02, Math.min(0.99, value)); best.current = value; progress = value;
  return (
    <div className="mx-4 mt-3 rounded-xl bg-zinc-800 px-3 py-2 text-sm text-zinc-300" role="status" aria-live="polite">
      <div className="flex items-baseline justify-between gap-3"><span>{label}</span><span className="tabular-nums text-xs text-zinc-400">{Math.round(progress * 100)}%</span></div>
      <div className="mt-2 h-1.5 rounded-full bg-zinc-700 overflow-hidden">
        <div className={`h-full rounded-full ${fill} transition-[width] duration-300 ease-out`} style={{ width: `${Math.max(4, Math.min(100, progress * 100))}%` }} />
      </div>
    </div>
  );
}
