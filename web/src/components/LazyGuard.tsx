import { Component, lazy, type ComponentType, type ReactNode } from 'react';

const FLAG = 'gib.chunkReload';

/**
 * lazy() for a page or panel. After a new version of the site is published, a page that was left open still asks for the old file
 * names, which no longer exist. The first time that fails the page reloads itself to pick up the new version (once: a flag stops a loop);
 * if it still fails, the error boundary below shows a button instead of a blank screen.
 */
export function lazyPage<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return lazy(() => load().then(
    (m) => { try { sessionStorage.removeItem(FLAG); } catch { /* private mode */ } return m; },
    (err) => {
      let already = true;
      try { already = sessionStorage.getItem(FLAG) === '1'; if (!already) sessionStorage.setItem(FLAG, '1'); } catch { /* private mode: do not loop */ }
      if (!already) { location.reload(); return new Promise<never>(() => {}); } // the page is going away
      throw err;
    },
  ));
}

/** Shows "Tap to reload" instead of a blank screen when a page fails to load or crashes. */
export class LoadGuard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="p-8 text-center text-sm text-zinc-300">
        <p className="mb-3">This page didn't load. The app may have been updated.</p>
        <button className="rounded-full bg-amber-400 px-4 py-2 font-semibold text-black" onClick={() => location.reload()}>Tap to reload</button>
      </div>
    );
  }
}
