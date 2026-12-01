/**
 * A page left open (or an app left in the background) gets the newest data when you come back to it, without a reload.
 * Only after being away a while, so switching apps for a moment changes nothing. Browser-safe, no React.
 */
export const DATA_RECHECK_EVENT = 'gib-data-recheck'; // pages listen and load again
export const AWAY_MS = 15 * 60_000;

/** Returns a function to call each time the page is hidden or shown; it calls `onReturn` after a long enough absence. */
export function returnWatcher(onReturn: () => void, now: () => number = () => Date.now()) {
  let hiddenAt: number | null = null;
  return (hidden: boolean) => {
    if (hidden) { hiddenAt ??= now(); return; }
    const away = hiddenAt === null ? 0 : now() - hiddenAt;
    hiddenAt = null;
    if (away >= AWAY_MS) onReturn();
  };
}
