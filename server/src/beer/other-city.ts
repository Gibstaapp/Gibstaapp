/**
 * A chain's site has a menu page per location, and its other cities' prices aren't this place's prices
 * ("/miami-menus/" read for a New York bar). Only a path step that is plainly a city counts. Browser-safe.
 */
type Home = 'us' | 'nyc' | 'europe';

// Left out on purpose: names that are also streets or neighbourhoods here (Houston St, Washington St).
const ELSEWHERE = ['miami', 'detroit', 'dallas', 'las-vegas', 'chicago', 'atlanta', 'seattle', 'denver', 'nashville', 'philadelphia', 'philly', 'orlando', 'austin', 'boston', 'phoenix', 'portland', 'scottsdale', 'san-francisco', 'washington-dc', 'charlotte', 'minneapolis', 'tampa', 'toronto', 'london'];
const CITIES: Record<string, Home | undefined> = {
  ...Object.fromEntries(ELSEWHERE.map((c) => [c, undefined])),
  'los-angeles': undefined, 'san-diego': 'us', 'new-york': 'nyc', nyc: 'nyc', brooklyn: 'nyc', athens: 'europe',
};
// "miami", "miami-menus", "dallas-menu", "las-vegas-drinks"
const STEP = new RegExp(`^(${Object.keys(CITIES).join('|')})(?:-(?:drinks?-|food-|bar-)?(?:menus?|drinks|location|taproom))?$`);

/** True when this page is about another city's location. The place's own listed website is never ruled out. */
export function otherCityPage(url: string | undefined, home: Home, website?: string): boolean {
  if (!url) return false;
  const steps = (u: string) => { try { return new URL(u).pathname.toLowerCase().split('/').filter(Boolean); } catch { return []; } };
  const own = new Set(website ? steps(website) : []);
  return steps(url).some((s) => { const m = STEP.exec(s); return !!m && !own.has(s) && CITIES[m[1]] !== home; });
}
