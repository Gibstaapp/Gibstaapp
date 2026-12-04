/**
 * What to tell a person when today's data could not be loaded. The browser's own messages ("Failed to fetch", "Load failed",
 * "NetworkError when attempting to fetch resource") say nothing a person can use; a message the app wrote itself is kept.
 */
const BROWSER_NETWORK = /^(failed to fetch|load failed|networkerror|network request failed|the network connection was lost|the internet connection appears to be offline|fetch failed)|networkerror when attempting|err_internet_disconnected|err_network|aborterror|the user aborted/i;

export function friendlyLoadError(message: string | null | undefined): string {
  const m = (message ?? '').trim();
  if (!m || BROWSER_NETWORK.test(m)) return "Couldn't load the places. Check your connection and try again.";
  return m;
}
