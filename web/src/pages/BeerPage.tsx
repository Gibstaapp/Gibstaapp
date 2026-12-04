import { Fragment, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { BEER_STATUS_SOURCES, CURRENCIES, CURRENCY_SYMBOL, DRINKS, fixedCurrencyAt, isCurrency, distanceChoices, fmtDistance, VISITOR_HOURS_LABEL, sameEveryDay, buildOpeningHours, type WeekHours, type BeerPrice, type BeerSort, type BeerVenueKind, type Currency, type DrinkCategory, type OpenStatus, type RankedVenue, type UserProfile } from '@gib/shared';
import { snapTo, useRegion } from '../region.ts';
import { money, venueOpen } from '../beerFormat.ts';
import { LoadGuard, lazyPage } from '../components/LazyGuard.tsx';
import { api, STATIC } from '../api.ts';
import { canShare, isMyHoursReport, isMyReport, reportsEnabled } from '../reportsApi.ts';
import { PLACES_MORE_EVENT } from '../placesApi.ts';
import { DATA_RECHECK_EVENT } from '../recheck.ts';
import { haversine } from '../geo.ts';
import Compass, { type CompassTarget } from '../compass/Compass.tsx';
import { directionsUrl, useLocation } from '../compass/sensors.ts';
import RefreshBar from '../components/RefreshBar.tsx';
import PlaceCommunity from '../components/PlaceCommunity.tsx';
import { ACCENT, CardLink, Chips, EmptyState, FilterRow, HiddenNote, LoadBar, LoadError, MilesSelect, OpenBadge, OpenNowToggle, PlaceHeader, PricedToggle, Segmented, SelectPill, BEER_VIEWS, cardClass, openText, pref, type PlaceView } from '../components/Place.tsx';

const KINDS: readonly (readonly [BeerVenueKind | 'all', string])[] = [['all', 'All'], ['bar', '🍻 Bars'], ['brewery', '🏭 Breweries'], ['restaurant', '🍔 Restaurants'], ['store', '🏪 Stores']];
const SORTS: readonly (readonly [BeerSort, string])[] = [['best', 'Best'], ['cheapest', 'Cheapest'], ['closest', 'Closest']];
const DISTANCES_MI = [1, 2, 5, 10, 20, 40], DISTANCES_KM = [1, 2, 5, 10, 20, 50];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const KIND_ICON: Record<BeerVenueKind, string> = { bar: '🍻', brewery: '🏭', store: '🏪', restaurant: '🍔' };

/** "Burger $10", "+$2 Burger combo (with beer)", "🍺 Da Beef + craft beer $14". */
const foodLabel = (p: BeerPrice) => `${p.withBeer && !/beer|draft|pint|lager|ipa/i.test(p.item) ? '🍺 ' : ''}${p.item} ${p.addOn ? '+' : ''}${money(p.price, p.currency)}${p.addOn && p.withBeer ? ' (with beer)' : ''}`;

/** $5 / €5.50: each price keeps the currency it was posted in (San Diego data is dollars). */
const t12 = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return `${((h + 11) % 12) + 1}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`; };
export function daysLabel(days?: number[]) {
  if (!days?.length) return 'Days not listed';
  if (days.length === 7) return 'Daily';
  const s = [...days].sort().join();
  if (s === '1,2,3,4,5') return 'Mon–Fri';
  if (s === '0,6') return 'Weekends';
  return days.map((d) => DAYS[d]).join(', ');
}
const whenLabel = (p: { days?: number[]; start?: string; end?: string }) =>
  p.start && p.end ? `${p.days?.length ? daysLabel(p.days) + ' ' : ''}${t12(p.start)}–${t12(p.end)}${p.days?.length ? '' : ' (days not listed)'}` : p.days?.length ? daysLabel(p.days) : '';
function ago(iso: string) {
  const d = (Date.now() - new Date(iso).getTime()) / 86400_000;
  return d < 1 ? 'today' : d < 2 ? 'yesterday' : d < 30 ? `${Math.floor(d)} days ago` : new Date(iso).toLocaleDateString();
}
function sourceBadge(p: BeerPrice): ReactNode {
  if (p.source === 'team') return <span className="text-[10px] px-1.5 py-0.5 rounded bg-green-500/20 text-green-300">✔ Verified</span>;
  if (p.source === 'user') return <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300">Reported {ago(p.reportedAt)}</span>;
  if (p.source === 'website') return <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-700 text-zinc-300">From their website</span>;
  // An old menu says how old it is ("dated May 2024"); otherwise, when we checked it.
  if (p.sourceUrl) return <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-700 text-zinc-300">From their menu · {p.menuDate ? `dated ${new Date(`${p.menuDate.slice(0, 7)}-15T12:00:00Z`).toLocaleDateString([], { month: 'short', year: 'numeric' })}` : new Date(p.reportedAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}</span>;
  return <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-700 text-zinc-300">Added by us</span>;
}
const sizeLabel = (p: Pick<BeerPrice, 'size'>) => (p.size ? ` · ${p.size}` : '');

/** Under the big price: what kind of price it is ("Happy hour till 6pm"). */
function priceNote(r: RankedVenue): ReactNode {
  if (!r.best) return r.happyHourNow ? <span className="text-amber-300 font-semibold">Happy hour now</span> : null;
  if (r.best.kind === 'happy_hour') return <span className="text-amber-300 font-semibold">{r.best.label}{r.best.end ? ` till ${t12(r.best.end)}` : ''}</span>;
  if (r.best.kind === 'special') return <span className="text-amber-300 font-semibold">{r.best.label}</span>;
  return r.best.label;
}

/** One place in the beer list. Same layout as a weed deal card. */
function VenueCard({ r, rank, onOpen, onPointMe }: { r: RankedVenue; rank: number; onOpen: () => void; onPointMe: () => void }) {
  // A price that applies right now, else the cheapest one we know that is for another time (a happy hour later today, say):
  // that is a price, and "No price yet" would be wrong.
  const later = !r.best && r.prices.length ? r.prices[0] : null;
  const shown = r.best ?? later;
  return (
    <article onClick={onOpen} className={`${cardClass('beer')} cursor-pointer active:bg-zinc-800`}>
      <PlaceHeader accent="beer" rank={rank} icon={KIND_ICON[r.venue.kind]} name={r.venue.name}
        distanceMiles={r.distanceMiles} address={r.venue.address} open={venueOpen(r)}
        price={shown ? money(shown.price, shown.currency) : undefined}
        priceNote={later ? <span className="text-zinc-400">Not right now{whenLabel(later) ? ` · ${whenLabel(later)}` : ''}</span> : priceNote(r)} />
      {shown && (
        <div>
          <p className="font-medium leading-snug">{shown.item}{sizeLabel(shown)}</p>
          {shown.snippet && <p className="text-xs text-zinc-500 line-clamp-2">“{shown.snippet}”</p>}
        </div>
      )}
      {r.food.length > 0 && (
        <p className="text-xs text-zinc-300 line-clamp-2">🍔 {r.food.slice(0, 3).map(foodLabel).join(' · ')}{r.food.length > 3 ? ` · +${r.food.length - 3} more` : ''}</p>
      )}
      {shown && (
        <div className="flex flex-wrap gap-1.5">
          {sourceBadge(shown)}
          {r.best && r.best.kind === 'regular' && r.happyHourNow && <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500 text-black font-semibold">Happy hour now</span>}
        </div>
      )}
      <div className="flex flex-wrap gap-4">
        <CardLink accent="beer" onClick={onPointMe}>🧭 Point me</CardLink>
        <CardLink accent="beer" onClick={onOpen}>Details & report a price</CardLink>
      </div>
    </article>
  );
}

// Farther than this from where the shown places were searched = a different area.
const NEW_AREA_MILES = 5;

// The map library is large: it is only downloaded when someone opens the Map view.
const BeerMap = lazyPage(() => import('../components/BeerMap.tsx'));

export default function BeerPage({ profile, top }: { profile: UserProfile; top: ReactNode }) {
  const [kind, setKind] = useState<BeerVenueKind | 'all'>(() => (pref.get('gib.beer.kind') as BeerVenueKind) || 'all');
  const [sort, setSort] = useState<BeerSort>(() => (pref.get('gib.beer.sort') as BeerSort) || 'best');
  const [openNow, setOpenNow] = useState(() => pref.get('gib.beer.open') !== '0');
  // Show only places we know a price for (most bars have none online); off = every place.
  const [withPrices, setWithPrices] = useState(() => pref.get('gib.beer.priced') !== '0');
  const [drink, setDrink] = useState<DrinkCategory>(() => { const d = pref.get('gib.beer.drink'); return d === 'cocktail' || d === 'wine' ? d : 'beer'; });
  // Nothing in this area has a price yet: every place is shown instead of an empty list, and the page says so.
  const [showingAll, setShowingAll] = useState(false);
  const [hideNote, setHideNote] = useState(false); // the "no prices known" note, closed by the person (until the page is reopened)
  // Prices of a new area are being looked up on the places' websites: how far along.
  const [lookup, setLookup] = useState<{ checked: number; total: number } | null>(null);
  const region = useRegion();
  const choices = distanceChoices(region.units, DISTANCES_MI, DISTANCES_KM);
  const [maxMiles, setMaxMiles] = useState(() => snapTo(Number(pref.get('gib.beer.miles')) || 10, choices));
  // Your city's own daily refresh: San Diego ($) and Athens (€) update separately.
  const statusFn = useCallback(async () => {
    const s = await api.beer.status();
    const sources = s.sources.filter((x) => BEER_STATUS_SOURCES[region.id].includes(x.source));
    return { ...s, sources, lastRefreshAt: sources.map((x) => x.finishedAt).sort().pop() ?? s.lastRefreshAt };
  }, [region.id]);
  const refreshFn = useCallback(() => api.beer.refresh(region.id), [region.id]);
  const [view, setView] = useState<PlaceView>(() => (pref.get('gib.beer.view') as PlaceView) || 'compass'); // first visit: the compass
  const [list, setList] = useState<RankedVenue[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [idx, setIdx] = useState(0);
  const [detail, setDetail] = useState<RankedVenue | null>(null);
  const [loadingNote, setLoadingNote] = useState<string | null>(null);
  const home = useMemo(() => ({ lat: profile.lat, lng: profile.lng }), [profile.lat, profile.lng]);
  const { fix, error: locError, retry } = useLocation(home);
  // Nothing is searched until we know where you are. Until then `fix` is only your saved home area, and searching it first shows
  // those places (University City...) for a moment before the page jumps to where you really are. If the phone gives no answer
  // (blocked, slow GPS), the home area is used after a short wait.
  const [waited, setWaited] = useState(false);
  useEffect(() => { const t = setTimeout(() => setWaited(true), 8000); return () => clearTimeout(t); }, []);
  const [queryAt, setQueryAt] = useState(home);
  // A place picked on the map ("Search this area"): the search is centred there instead of on where you are, while distances and
  // the compass still point from you. null = around you.
  const [area, setArea] = useState<{ lat: number; lng: number } | null>(null);
  const [searchingArea, setSearchingArea] = useState(false);
  const at = area ?? queryAt;
  const fixRef = useRef(fix);
  fixRef.current = fix;
  // (with a GPS fix, only once the search point has caught up with it, so the home area is never searched in between)
  const located = (fix.source === 'gps' && haversine(queryAt.lat, queryAt.lng, fix.lat, fix.lng) <= 0.15) || !!locError || waited;
  // Re-query only when we've moved a bit, not on every GPS jitter.
  // Beer is found around wherever you are, however far that is from your home area code (no 100-mile limit:
  // travelling to New York or Athens shows bars there). Without GPS it searches around your home area code.
  useEffect(() => {
    if (area) return;
    const want = { lat: fix.lat, lng: fix.lng };
    if (haversine(queryAt.lat, queryAt.lng, want.lat, want.lng) > 0.15) setQueryAt(want);
  }, [fix, queryAt, area]);

  useEffect(() => {
    pref.set('gib.beer.kind', kind); pref.set('gib.beer.sort', sort); pref.set('gib.beer.view', view);
    pref.set('gib.beer.open', openNow ? '1' : '0'); pref.set('gib.beer.miles', String(maxMiles));
    pref.set('gib.beer.priced', withPrices ? '1' : '0'); pref.set('gib.beer.drink', drink);
  }, [kind, sort, view, openNow, maxMiles, withPrices, drink]);

  // Several searches can be running at once (the home area first, then where the GPS says you are, then a filter change).
  // Only the newest one may show its answer: a slow old one finishing last must not replace it.
  const latestLoad = useRef(0);
  const searching = useRef(false), searchAgain = useRef(false);
  const moreRef = useRef(() => {});
  const idxRef = useRef(0);
  idxRef.current = idx;
  // The place on screen, so a recheck keeps the compass pointing at it.
  const shownId = useRef<string | undefined>(undefined);
  const keepId = useRef<string | undefined>(undefined);
  // Where the places on screen were searched from.
  const listAt = useRef<{ lat: number; lng: number } | null>(null);
  const load = useCallback(() => {
    if (!located) return;
    const mine = ++latestLoad.current;
    searching.current = true;
    setError(null);
    // Moved to another area: the old area's places would be wrong while the new ones load, so say we're looking.
    // A new area picked on the map keeps the map and its markers on screen while it loads; only moving yourself clears them.
    if (!area && listAt.current && haversine(listAt.current.lat, listAt.current.lng, at.lat, at.lng) > NEW_AREA_MILES) {
      listAt.current = null;
      setList(null); setDetail(null); setLoadingNote(null); setShowingAll(false); setLookup(null);
    }
    const q = { lat: at.lat, lng: at.lng, kind, sort, openNow, maxMiles, limit: 200, drink, ...(area ? { from: { lat: fixRef.current.lat, lng: fixRef.current.lng } } : {}) };
    api.beer.venues({ ...q, withPrices })
      .then(async (r) => {
        // Nothing priced here (a new area), or prices are still being looked up: show every place (priced ones come first)
        // rather than an empty list, or a list that shrinks to a few places as prices arrive.
        const looking = !!r.pricing?.running;
        let shown = r, all = false;
        // Also when only a few places are priced (a small town: Mammoth showed one place at 9 PM): the rest are shown after them.
        // Or when few are priced close by (Point Loma: a handful of priced places downtown made the neighbourhood look empty).
        const priceNearby = r.venues.filter((x) => haversine(q.lat, q.lng, x.venue.lat, x.venue.lng) <= 2).length;
        if (withPrices && (r.venues.length < 5 || priceNearby < 5 || looking)) {
          const every = await api.beer.venues(q);
          if (every.venues.length > r.venues.length) { shown ={ ...every, loading: every.loading ?? r.loading }; all = true; }
        }
        if (mine === latestLoad.current) {
          listAt.current = { lat: q.lat, lng: q.lng };
          setSearchingArea(false);
          setList(shown.venues); setLoadingNote(shown.loading); setShowingAll(all && !looking);
          setLookup(looking && r.pricing && r.pricing.checked < r.pricing.total ? { checked: r.pricing.checked, total: r.pricing.total } : null); // all checked: no bar left at 100%
          setIdx(Math.max(0, shown.venues.findIndex((x) => x.venue.id === keepId.current))); keepId.current = undefined;
        }
      })
      .catch((e) => { if (mine === latestLoad.current) { setError(String(e.message ?? e)); setSearchingArea(false); } })
      .finally(() => {
        if (mine !== latestLoad.current) return; // a newer search took over
        searching.current = false;
        if (searchAgain.current) { searchAgain.current = false; moreRef.current(); }
      });
  }, [at, area, kind, sort, openNow, maxMiles, withPrices, located, drink]);
  useEffect(load, [load]);
  // Places the filters hide, counted by cause, so a saved chip or Open now never makes a place vanish without a word.
  const [hidden, setHidden] = useState<{ closed: number; wrongKind: number; unpriced: number } | null>(null);
  useEffect(() => {
    setHidden(null);
    if (!list || !located || (kind === 'all' && !openNow && !withPrices)) return;
    let live = true;
    api.beer.venues({ lat: at.lat, lng: at.lng, kind: 'all', sort, openNow: false, maxMiles, limit: 400, drink, withPrices: false, ...(area ? { from: { lat: fixRef.current.lat, lng: fixRef.current.lng } } : {}) })
      .then((r) => {
        if (!live) return;
        const shown = new Set(list.map((x) => x.venue.id));
        let closed = 0, wrongKind = 0, unpriced = 0;
        for (const x of r.venues) {
          if (shown.has(x.venue.id)) continue;
          if (kind !== 'all' && x.venue.kind !== kind) wrongKind++;
          else if (openNow && x.isOpen === false) closed++;
          else if (withPrices && !x.best) unpriced++;
        }
        setHidden({ closed, wrongKind, unpriced });
      })
      .catch(() => { /* the note is a courtesy: no note on failure */ });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list]);
  // More places arrived in the background (a new area's farther squares): search again, quietly. A search still running is
  // left to finish first: while prices trickle in these come every second or two, and starting over each time would mean no
  // search ever got to show its list.
  const more = useCallback(() => {
    if (searching.current) { searchAgain.current = true; return; }
    if (idxRef.current > 0) keepId.current = shownId.current; // stay on the place you stepped to
    load();
  }, [load]);
  moreRef.current = more;
  useEffect(() => {
    window.addEventListener(PLACES_MORE_EVENT, more);
    return () => window.removeEventListener(PLACES_MORE_EVENT, more);
  }, [more]);
  // Back after a while: newer prices may be out.
  useEffect(() => {
    const again = () => { keepId.current = shownId.current; load(); };
    window.addEventListener(DATA_RECHECK_EVENT, again);
    return () => window.removeEventListener(DATA_RECHECK_EVENT, again);
  }, [load]);
  // Keep the detail sheet in sync after a report.
  const refreshDetail = useCallback(async (id: string) => {
    // The same distance as the list: asking wider would scan a bigger area before the new price could show.
    const r = await api.beer.venues({ lat: at.lat, lng: at.lng, kind, sort, openNow: false, maxMiles, limit: 400, drink, ...(area ? { from: { lat: fixRef.current.lat, lng: fixRef.current.lng } } : {}) });
    setList((cur) => cur?.map((x) => r.venues.find((y) => y.venue.id === x.venue.id) ?? x) ?? null);
    setDetail(r.venues.find((x) => x.venue.id === id) ?? null);
  }, [at, area, kind, sort, maxMiles, drink]);

  // A first visit to a new area can be slow: after a while, say why.
  const waiting = located && !list && !error;
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!waiting) return;
    const t = setTimeout(() => setSlow(true), 10_000);
    return () => clearTimeout(t);
  }, [waiting, at]);

  const pointAt = (venueId: string) => {
    const i = list?.findIndex((x) => x.venue.id === venueId) ?? -1;
    if (i >= 0) setIdx(i);
    setDetail(null);
    setView('compass');
    window.scrollTo(0, 0);
  };

  const current = list?.[idx] ?? null;
  shownId.current = current?.venue.id;
  const target: CompassTarget | null = current && {
    id: current.venue.id, name: `${KIND_ICON[current.venue.kind]} ${current.venue.name}`, placeName: current.venue.name, lat: current.venue.lat, lng: current.venue.lng, kind: current.venue.kind,
    headline: current.best ? (
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className={`text-2xl font-bold ${ACCENT.beer.text}`}>{money(current.best.price, current.best.currency)}</span>
        <span className="text-sm text-zinc-300">{current.best.item}{sizeLabel(current.best)}</span>
      </div>
    ) : <div className="text-sm text-zinc-400">No price yet</div>,
    detail: (<>
      <div><OpenBadge s={venueOpen(current)} />{current.venue.address ? ` · ${current.venue.address}` : ''}</div>
      {current.best && <div>{priceNote(current)}</div>}
      <button onClick={() => setDetail(current)} className="inline-block py-2.5 -my-2.5 text-xs underline text-zinc-300">Details & report a price</button>
    </>),
  };

  const priced = list?.filter((r) => r.best).length ?? 0;

  return (
    <div>
      <header className={`sticky top-0 z-20 ${ACCENT.beer.header} backdrop-blur border-b border-zinc-800 pt-[env(safe-area-inset-top)]`}>
        <div className="px-4 pt-3 pb-2 flex items-center justify-between gap-3">
          {top}
          <RefreshBar onRefreshed={load} statusFn={statusFn} refreshFn={refreshFn} accent="beer" />
        </div>
        <Chips accent="beer" items={KINDS} value={kind} onChange={setKind} />
        <div className="px-4 pb-2"><Segmented block items={BEER_VIEWS} value={view} onChange={setView} /></div>
        <FilterRow>
          <OpenNowToggle accent="beer" value={openNow} onChange={setOpenNow} />
          <PricedToggle accent="beer" value={withPrices} onChange={setWithPrices} />
          <SelectPill label="Sort" value={sort} options={SORTS} onChange={setSort} />
          <MilesSelect value={maxMiles} choices={choices} onChange={setMaxMiles} />
          <SelectPill label="Drink" value={drink} options={DRINKS} onChange={setDrink} />
        </FilterRow>
      </header>

      {hidden && <HiddenNote accent="beer" closed={hidden.closed} wrongKind={hidden.wrongKind} kindWord={(KINDS.find((k) => k[0] === kind)?.[1] ?? '').replace(/^[^ ]+ /, '').toLowerCase()} unpriced={hidden.unpriced} onShowAll={() => { setKind('all'); setOpenNow(false); setWithPrices(false); }} />}
      {!located && !error && <LoadBar accent="beer" label="Finding where you are…" />}
      {waiting && <LoadBar accent="beer" label={slow ? 'Still looking. The first visit to a new area can take a couple of minutes…' : area ? 'Finding beer in this area…' : 'Finding beer near you…'} />}
      {searchingArea && list && <LoadBar accent="beer" label="Searching this area…" />}
      {area && (
        <div className="mx-4 mt-3 flex items-center justify-between gap-3 rounded-xl bg-zinc-800 px-3 py-2 text-sm text-zinc-300">
          <span>Showing places around the spot you picked on the map. Distances and the compass still point from you.</span>
          <button className="shrink-0 underline" onClick={() => { setArea(null); setSearchingArea(false); }}>Back to me</button>
        </div>
      )}
      {loadingNote && <LoadBar accent="beer" label={loadingNote} />}
      {lookup && <LoadBar accent="beer" label={`Looking up prices on the bars' websites… ${lookup.checked} of ${lookup.total} places checked. Places with prices come first.`} progress={lookup.total ? lookup.checked / lookup.total : undefined} />}
      {showingAll && !hideNote && view !== 'map' && (
        <div className="mx-4 mt-3 flex items-start justify-between gap-3 rounded-xl bg-zinc-800 px-3 py-2 text-xs text-zinc-300">
          <span>Few prices are known around here yet, so other places are shown too (priced ones first). Saw a price? Tap a place, then "Report a price".</span>
          <button className="shrink-0 -my-2 -mr-2 size-11 grid place-items-center text-base leading-none text-zinc-400" aria-label="Dismiss" onClick={() => setHideNote(true)}>×</button>
        </div>
      )}
      {error && <LoadError accent="beer" message={error} onRetry={load} />}
      {list && list.length === 0 && !loadingNote && (
        <EmptyState accent="beer" openNow={openNow} onShowClosed={() => setOpenNow(false)}>
          No places{openNow ? ' open right now' : ''} within {fmtDistance(maxMiles, region.units, 0)}.
          {openNow ? ' Last call was a while ago.' : ' Try a wider distance. If this is the first run, places are still loading (tap the time at the top).'}
        </EmptyState>
      )}

      {list && list.length > 0 && view === 'compass' && (
        <Compass fix={fix} target={target} side="beer" locationError={locError} onRetryLocation={retry}
          afterCheckIn={current && current.prices.length === 0 ? <QuickPrice key={current.venue.id} venue={current.venue} onDone={async () => { await refreshDetail(current.venue.id); setDetail(null); }} /> : undefined}
          position={`${idx + 1} of ${list.length}`}
          onPrev={idx > 0 ? () => setIdx(idx - 1) : undefined}
          onNext={idx < list.length - 1 ? () => setIdx(idx + 1) : undefined} />
      )}

      {list && list.length > 0 && view === 'list' && (
        <div className="p-3 space-y-3">
          <p className="text-xs text-zinc-500 px-1">{openNow ? `${list.filter((r) => r.isOpen !== null).length} places open now${list.some((r) => r.isOpen === null) ? ` + ${list.filter((r) => r.isOpen === null).length} with no hours listed` : ''}` : `${list.length} places`} · {priced} with a price right now · from {fix.source === 'gps' ? 'your location' : `${region.codeName} ${profile.homeZip}`}</p>
          <ul className="space-y-3">
            {list.map((r, i) => (<Fragment key={r.venue.id}>
              {openNow && r.isOpen === null && (i === 0 || list[i - 1].isOpen !== null) && (
                <li className="text-xs text-zinc-500 px-1 pt-2">No hours listed for the places below. They may be closed.</li>
              )}
              <li><VenueCard r={r} rank={i + 1} onOpen={() => setDetail(r)} onPointMe={() => pointAt(r.venue.id)} /></li>
            </Fragment>))}
          </ul>
          <p className="text-xs text-zinc-500 p-2">Prices come from bar & brewery websites and from people's reports. Most bars don't post prices online. Saw one? Tap a place, then "Report a price".</p>
        </div>
      )}

      {/* The map only opens once there is something to show (or the search is over): never an empty map while places load. */}
      {list && view === 'map' && (list.length > 0 || !loadingNote) && <LoadGuard><Suspense fallback={<div className="p-6 text-center text-sm text-zinc-400">Loading the map…</div>}><BeerMap list={list} fix={fix} searchedAt={at} picked={!!area} busy={searchingArea} onPick={setDetail} onSearchHere={(c) => { setSearchingArea(true); setArea(c); }} onBack={() => { setArea(null); setSearchingArea(false); }} /></Suspense></LoadGuard>}

      {detail && <VenueSheet r={detail} onClose={() => setDetail(null)} onChanged={() => refreshDetail(detail.venue.id)}
        onCompass={() => pointAt(detail.venue.id)} />}
    </div>
  );
}

function VenueSheet({ r, onClose, onChanged, onCompass }: { r: RankedVenue; onClose: () => void; onChanged: () => void; onCompass: () => void }) {
  const v = r.venue;
  const { units } = useRegion();
  const [reporting, setReporting] = useState(false);
  const [reportingHours, setReportingHours] = useState(false);
  const sheet = useRef<HTMLDivElement>(null);
  useEffect(() => { sheet.current?.scrollTo(0, 0); }, [r.venue.id]);
  // Escape closes the sheet (a keyboard or desktop user has no other way besides the x)
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 bg-black/60 flex items-end sm:items-center justify-center" onClick={onClose}>
      <div ref={sheet} onClick={(e) => e.stopPropagation()} className="w-full max-w-lg max-h-[88vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-zinc-950 border border-zinc-800 p-5 space-y-4 pb-[calc(env(safe-area-inset-bottom)+1.25rem)]">
        <div className="flex justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold leading-tight">{KIND_ICON[v.kind]} {v.name}</h2>
            <p className="text-sm text-zinc-400">{fmtDistance(r.distanceMiles, units)} · <OpenBadge s={venueOpen(r)} />{v.hoursReportId && <span className="text-[10px] ml-1.5 px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300">{VISITOR_HOURS_LABEL}</span>}</p>
            {v.address && <p className="text-sm text-zinc-400">{v.address}</p>}
          </div>
          <button onClick={onClose} aria-label="Close" className="shrink-0 -mt-2 -mr-2 size-11 grid place-items-center text-zinc-400 text-2xl leading-none">×</button>
        </div>
        <div className="flex gap-2 text-sm">
          <button onClick={onCompass} className="flex-1 rounded-lg bg-amber-500 text-black font-semibold py-2">🧭 Compass</button>
          <a href={directionsUrl(v.lat, v.lng)} target="_blank" rel="noreferrer" className="flex-1 text-center rounded-lg bg-zinc-800 py-2">Directions</a>
          {v.website && <a href={v.website} target="_blank" rel="noreferrer" className="flex-1 text-center rounded-lg bg-zinc-800 py-2">Website</a>}
          {v.phone && <a href={`tel:${v.phone}`} className="rounded-lg bg-zinc-800 px-3 py-2">📞</a>}
        </div>

        <PlaceCommunity venueId={v.id} />

        <section>
          <h3 className="font-semibold mb-1">Prices we know</h3>
          {r.prices.length === 0 && <p className="text-sm text-zinc-500">None yet. Be the first to add one.</p>}
          {r.prices.length === 0 && !reporting && <QuickPrice venue={v} onDone={onChanged} />}
          <ul className="space-y-2">
            {r.prices.map((p) => (
              <li key={p.id} className={`rounded-xl border p-2.5 text-sm ${r.best?.id === p.id ? 'border-amber-500/70 bg-amber-500/10' : 'border-zinc-800 bg-zinc-900'}`}>
                <div className="flex justify-between gap-2">
                  <span><b className="text-amber-400">{money(p.price, p.currency)}</b> {p.item}{sizeLabel(p)}</span>
                  {sourceBadge(p)}
                </div>
                <div className="text-xs text-zinc-400 mt-0.5">
                  {p.kind === 'happy_hour' ? 'Happy hour' : p.kind === 'special' ? 'Special' : 'Regular'}
                  {whenLabel(p) ? ` · ${whenLabel(p)}` : ''}
                  {r.best?.id === p.id ? ' · ✅ applies now' : ''}
                </div>
                {p.snippet && <div className="text-xs text-zinc-500 mt-1">“{p.snippet}”</div>}
                {p.sourceUrl && <a href={p.sourceUrl} target="_blank" rel="noreferrer" className="text-[11px] text-zinc-500 underline">source</a>}
                {p.source === 'user' && (!reportsEnabled || isMyReport(p.id)) && <button onClick={async () => { await api.beer.removeReport(p.id); onChanged(); }} className="text-[11px] text-zinc-500 underline ml-2">remove</button>}
              </li>
            ))}
          </ul>
        </section>

        {r.food.length > 0 && (
          <section>
            <h3 className="font-semibold mb-1">Food deals</h3>
            <ul className="space-y-1.5">
              {r.food.map((p) => (
                <li key={p.id} className="text-sm rounded-xl border border-zinc-800 bg-zinc-900 p-2.5">
                  <div className="flex justify-between gap-2">
                    <span><b className="text-amber-400">{p.addOn ? '+' : ''}{money(p.price, p.currency)}</b> {p.item}{p.withBeer ? <span className="text-amber-300"> · with beer</span> : null}</span>
                    {sourceBadge(p)}
                  </div>
                  <div className="text-xs text-zinc-400 mt-0.5">{p.kind === 'happy_hour' ? 'Happy hour' : p.kind === 'special' ? 'Special' : 'Menu price'}{whenLabel(p) ? ` · ${whenLabel(p)}` : ''}</div>
                  {p.snippet && <div className="text-xs text-zinc-500 mt-1 line-clamp-2">“{p.snippet}”</div>}
                  {p.sourceUrl && <a href={p.sourceUrl} target="_blank" rel="noreferrer" className="text-[11px] text-zinc-500 underline">source</a>}
                </li>
              ))}
            </ul>
          </section>
        )}

        {r.happyHours.length > 0 && (
          <section>
            <h3 className="font-semibold mb-1">Happy hour {r.happyHourNow && <span className="text-xs ml-1 px-1.5 py-0.5 rounded bg-amber-500 text-black">NOW</span>}</h3>
            <ul className="space-y-1.5">
              {r.happyHours.map((h, i) => (
                <li key={i} className="text-sm">
                  <b>{whenLabel(h)}</b>
                  <div className="text-xs text-zinc-500">“{h.text}” {h.sourceUrl && <a href={h.sourceUrl} target="_blank" rel="noreferrer" className="underline">source</a>}</div>
                </li>
              ))}
            </ul>
            <p className="text-[11px] text-zinc-500 mt-1">{r.happyHours.every((h) => h.source === 'seed') ? 'From their website, checked by us.' : 'Read automatically from their website.'} Double-check before you go.</p>
          </section>
        )}

        {/* Hours: only for a place with none from the map or its website. A visitor's report fills the gap and is labelled. */}
        {STATIC && v.hoursReportId && (
          <section className="rounded-2xl border border-zinc-800 p-3 text-sm" data-testid="reported-hours">
            <h3 className="font-semibold mb-1">Hours</h3>
            <p className="text-zinc-300">{v.openingHours}</p>
            <p className="text-[11px] text-zinc-500 mt-1">{VISITOR_HOURS_LABEL}, not checked by us. Double-check before you go.{isMyHoursReport(v.hoursReportId) && <button onClick={async () => { await api.beer.removeHoursReport(v.hoursReportId!); onChanged(); }} className="underline ml-2">remove</button>}</p>
          </section>
        )}
        {STATIC && !v.openingHours && (reportingHours
          ? <HoursForm venueId={v.id} onDone={() => { setReportingHours(false); onChanged(); }} onCancel={() => setReportingHours(false)} />
          : <button onClick={() => setReportingHours(true)} className="w-full rounded-lg border border-amber-500/60 text-amber-300 py-2 text-sm font-semibold">+ Report opening hours</button>)}

        {reporting ? <ReportForm venue={v} onDone={() => { setReporting(false); onChanged(); }} onCancel={() => setReporting(false)} />
          : <button onClick={() => setReporting(true)} className="w-full rounded-lg border border-amber-500/60 text-amber-300 py-2 text-sm font-semibold">+ Report a price</button>}

        {/* Where the place itself came from, so a place no map has confirmed is not mistaken for a verified one. */}
        <p className="text-[11px] text-zinc-500">
          {v.source === 'overture'
            ? <>Place listed by <a className="underline" href="https://overturemaps.org" target="_blank" rel="noreferrer">Overture Maps</a> (open data); not yet on OpenStreetMap. Check it is open before you go.</>
            : v.source === 'seed' ? 'Place added by hand and checked by us.'
            : <>Place from <a className="underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors.</>}
          {v.websiteSource === 'overture' && v.source !== 'overture' ? ' Website found through Overture Maps.' : ''}
        </p>
      </div>
    </div>
  );
}

/**
 * One field for a place with no price yet: "What does a pint cost here?" Saved as a regular draft-beer price (the full form below
 * is for sizes, happy hours and other drinks). Shown only when the currency is known: fixed by the place, or the one this phone chose.
 */
function QuickPrice({ venue, onDone }: { venue: { id: string; lat: number; lng: number }; onDone: () => void }) {
  const fixed = fixedCurrencyAt(venue);
  const last = pref.get('gib.currency');
  const currency = fixed ?? (isCurrency(last) ? last : undefined);
  const [price, setPrice] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!currency) return null;
  const save = async () => {
    setErr(null); setBusy(true);
    try {
      await api.beer.report({ venueId: venue.id, item: 'Draft beer', price: Number(price), currency, kind: 'regular', note: '', size: 'pint' });
      setPrice(''); onDone();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="mt-2 rounded-xl border border-amber-500/40 bg-amber-500/5 p-2.5 space-y-1.5">
      <p className="text-sm font-semibold text-amber-200">What does a pint cost here?</p>
      <div className="flex gap-2">
        <input className="w-24 bg-zinc-900 border border-zinc-700 rounded-lg px-2 py-2 text-sm" inputMode="decimal" aria-label="Price of a pint" placeholder={CURRENCY_SYMBOL[currency]}
          value={price} onChange={(e) => setPrice(e.target.value.replace(/[^0-9.]/g, ''))} onKeyDown={(e) => { if (e.key === 'Enter' && price) save(); }} />
        <button onClick={save} disabled={!price || busy} className="flex-1 rounded-lg bg-amber-500 text-black font-semibold py-2 text-sm disabled:opacity-50">Save price</button>
      </div>
      {err && <p className="text-xs text-red-400">{err}</p>}
    </div>
  );
}

function ReportForm({ venue, onDone, onCancel }: { venue: { id: string; lat: number; lng: number }; onDone: () => void; onCancel: () => void }) {
  const venueId = venue.id;
  // U.S. places are in dollars and Greek ones in euros; elsewhere you say, and the phone remembers.
  const fixed = fixedCurrencyAt(venue);
  const [picked, setPicked] = useState<Currency | ''>(() => { const last = pref.get('gib.currency'); return isCurrency(last) ? last : ''; });
  const currency = fixed ?? (picked || undefined);
  const [item, setItem] = useState('');
  const [price, setPrice] = useState('');
  const [size, setSize] = useState('pint');
  const [kind, setKind] = useState<BeerPrice['kind']>('regular');
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [start, setStart] = useState('15:00');
  const [end, setEnd] = useState('18:00');
  const [note, setNote] = useState('');
  // What the price is for: starts as the drink the list is showing. A cocktail or wine price is never counted as a beer price.
  const [drink, setDrink] = useState<DrinkCategory>(() => { const d = pref.get('gib.beer.drink'); return d === 'cocktail' || d === 'wine' ? d : 'beer'; });
  const [err, setErr] = useState<string | null>(null);
  const timed = kind === 'happy_hour' || kind === 'special';
  const submit = async () => {
    setErr(null);
    if (!currency) { setErr('Choose a currency'); return; }
    try {
      await api.beer.report({ venueId, item, price: Number(price), currency, kind, note, ...(drink === 'beer' ? { size } : { category: drink }), ...(timed ? { days, start, end } : {}) });
      onDone();
    } catch (e: any) { setErr(e.message); }
  };
  const inp = 'bg-zinc-900 border border-zinc-700 rounded-lg px-2 py-2 text-sm';
  return (
    <section className="rounded-2xl border border-zinc-800 p-3 space-y-2">
      <h3 className="font-semibold">Report a price</h3>
      <Segmented items={DRINKS} value={drink} onChange={setDrink} />
      <input className={`${inp} w-full`} placeholder={drink === 'cocktail' ? 'Cocktail (e.g. house margarita, any well drink)' : drink === 'wine' ? 'Wine (e.g. house red, glass of Pinot)' : 'Beer (e.g. Modelo, house IPA, any draft)'} value={item} onChange={(e) => setItem(e.target.value)} />
      {!fixed && (
        <select className={`${inp} w-full`} aria-label="Currency" value={picked} onChange={(e) => { const c = e.target.value; if (isCurrency(c)) { setPicked(c); pref.set('gib.currency', c); } }}>
          <option value="" disabled>Currency of the price…</option>
          {Object.entries(CURRENCIES).map(([code, c]) => <option key={code} value={code}>{code} ({c.symbol.trim()})</option>)}
        </select>
      )}
      <div className="flex gap-2">
        <input className={`${inp} w-24`} inputMode="decimal" placeholder={currency ? CURRENCY_SYMBOL[currency] : 'Price'} value={price} onChange={(e) => setPrice(e.target.value.replace(/[^0-9.]/g, ''))} />
        {drink === 'beer' && (
          <select className={`${inp} flex-1`} value={size} onChange={(e) => setSize(e.target.value)}>
            {['pint', '12oz', '16oz', '20oz', '24oz', '6-pack', '12-pack', 'pitcher'].map((s) => <option key={s}>{s}</option>)}
          </select>
        )}
        <select className={`${inp} flex-1`} value={kind} onChange={(e) => setKind(e.target.value as BeerPrice['kind'])}>
          <option value="regular">Regular</option><option value="happy_hour">Happy hour</option><option value="special">Day special</option>
        </select>
      </div>
      {timed && (
        <div className="space-y-2">
          <div className="flex gap-1">
            {DAYS.map((d, i) => (
              <button key={d} onClick={() => setDays(days.includes(i) ? days.filter((x) => x !== i) : [...days, i])}
                className={`flex-1 rounded py-1 text-xs ${days.includes(i) ? 'bg-amber-500 text-black font-semibold' : 'bg-zinc-800 text-zinc-400'}`}>{d[0]}</button>
            ))}
          </div>
          <div className="flex gap-2 items-center text-sm">
            <input type="time" className={inp} value={start} onChange={(e) => setStart(e.target.value)} /> to
            <input type="time" className={inp} value={end} onChange={(e) => setEnd(e.target.value)} />
          </div>
        </div>
      )}
      <input className={`${inp} w-full`} placeholder="Note (optional): where you saw it, conditions" value={note} onChange={(e) => setNote(e.target.value)} />
      {err && <p className="text-sm text-red-400">{err}</p>}
      <div className="flex gap-2">
        <button onClick={submit} className="flex-1 rounded-lg bg-amber-500 text-black font-semibold py-2 text-sm">Save</button>
        <button onClick={onCancel} className="rounded-lg bg-zinc-800 px-4 py-2 text-sm">Cancel</button>
      </div>
      <p className="text-[11px] text-zinc-500">{STATIC ? (reportsEnabled && !canShare(currency) ? 'Prices in this currency are saved on this phone only for now.' : reportsEnabled ? 'Shared with everyone using the website, marked "Reported". You can remove your own.' : 'Saved on this phone only for now (shared reports need the PC version).') : 'Everyone using this link sees reports, marked "Reported".'}</p>
    </section>
  );
}

/** The weekly form for a place with no hours. Nothing is pre-filled: a hurried tap can't invent hours. */
function HoursForm({ venueId, onDone, onCancel }: { venueId: string; onDone: () => void; onCancel: () => void }) {
  const ORDER = [1, 2, 3, 4, 5, 6, 0]; // Monday first, like a calendar
  const [week, setWeek] = useState<WeekHours>(() => sameEveryDay({ open: '', close: '' }));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (i: number, d: WeekHours[number]) => setWeek(week.map((x, k) => (k === i ? d : x)));
  const first = week[ORDER[0]];
  const submit = async () => {
    setErr(null);
    const built = buildOpeningHours(week);
    if (!built.ok) { setErr(built.error); return; }
    setBusy(true);
    try { await api.beer.reportHours(venueId, week); onDone(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  const inp = 'bg-zinc-900 border border-zinc-700 rounded-lg px-2 py-1.5 text-sm';
  return (
    <section className="rounded-2xl border border-zinc-800 p-3 space-y-2" data-testid="hours-form">
      <h3 className="font-semibold">Report opening hours</h3>
      <p className="text-[11px] text-zinc-500">Only if you know them (a sign on the door, their menu). A close after midnight is fine: 11:00 to 02:00 means 2 AM the next morning.</p>
      {ORDER.map((i) => {
        const d = week[i];
        return (
          <div key={i} className="flex items-center gap-2 text-sm">
            <span className="w-9 shrink-0 text-zinc-400">{DAYS[i]}</span>
            <input type="time" aria-label={`${DAYS[i]} opens`} disabled={d.closed} className={`${inp} flex-1 min-w-0 disabled:opacity-40`} value={d.open ?? ''} onChange={(e) => set(i, { ...d, open: e.target.value })} />
            <span className="text-zinc-500 shrink-0">to</span>
            <input type="time" aria-label={`${DAYS[i]} closes`} disabled={d.closed} className={`${inp} flex-1 min-w-0 disabled:opacity-40`} value={d.close ?? ''} onChange={(e) => set(i, { ...d, close: e.target.value })} />
            <label className="flex items-center gap-1 text-xs text-zinc-400 shrink-0"><input type="checkbox" aria-label={`${DAYS[i]} closed`} checked={!!d.closed} onChange={(e) => set(i, { ...d, closed: e.target.checked })} />Closed</label>
          </div>
        );
      })}
      <button onClick={() => setWeek(sameEveryDay(first))} className="text-xs text-amber-300 underline">Copy {DAYS[ORDER[0]]} to all days</button>
      {err && <p className="text-sm text-red-400">{err}</p>}
      <div className="flex gap-2">
        <button onClick={submit} disabled={busy} className="flex-1 rounded-lg bg-amber-500 text-black font-semibold py-2 text-sm disabled:opacity-50">Save hours</button>
        <button onClick={onCancel} className="rounded-lg bg-zinc-800 px-4 py-2 text-sm">Cancel</button>
      </div>
      <p className="text-[11px] text-zinc-500">{reportsEnabled ? 'Shared with everyone using the website, marked "Reported by a visitor". Used only while the place has no hours of its own. You can remove yours.' : 'Saved on this phone only for now. Used only while the place has no hours of its own.'}</p>
    </section>
  );
}
