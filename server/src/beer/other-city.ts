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

// Where those cities are (miles), so a place IN one of them (Seattle is a launch city) is not told its own "/seattle/happy-hour" page is another city's.
const CENTER: Record<string, [number, number]> = {
  miami: [25.76, -80.19], detroit: [42.33, -83.05], dallas: [32.78, -96.8], 'las-vegas': [36.17, -115.14], chicago: [41.88, -87.63], atlanta: [33.75, -84.39],
  seattle: [47.61, -122.33], denver: [39.74, -104.99], nashville: [36.16, -86.78], philadelphia: [39.95, -75.17], philly: [39.95, -75.17], orlando: [28.54, -81.38],
  austin: [30.27, -97.74], boston: [42.36, -71.06], phoenix: [33.45, -112.07], portland: [45.52, -122.68], scottsdale: [33.49, -111.93],
  'san-francisco': [37.77, -122.42], 'washington-dc': [38.91, -77.04], charlotte: [35.23, -80.84], minneapolis: [44.98, -93.27], tampa: [27.95, -82.46],
  toronto: [43.65, -79.38], london: [51.51, -0.13], 'los-angeles': [34.05, -118.24],
};
const slug = (c: string | undefined) => (c ?? '').toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '');
const miles = (aLat: number, aLng: number, bLat: number, bLng: number) => Math.hypot((aLat - bLat) * 69, (aLng - bLng) * 69 * Math.cos((aLat * Math.PI) / 180));
/** Is this page step (a city name) the city the place itself is in? By its address city, else by being within 25 miles of that city's centre. */
function isOwnCity(city: string, at?: { lat: number; lng: number; city?: string }): boolean {
  if (!at) return false;
  if (slug(at.city) === city) return true;
  const c = CENTER[city];
  return !!c && miles(at.lat, at.lng, c[0], c[1]) <= 25;
}

/**
 * True when this page is about another city's location. The place's own listed website is never ruled out, and neither is a page about
 * the city the place is in (pass where the place is).
 */
export function otherCityPage(url: string | undefined, home: Home, website?: string, at?: { lat: number; lng: number; city?: string }): boolean {
  if (!url) return false;
  const steps = (u: string) => { try { return new URL(u).pathname.toLowerCase().split('/').filter(Boolean); } catch { return []; } };
  const own = new Set(website ? steps(website) : []);
  return steps(url).some((s) => { const m = STEP.exec(s); return !!m && !own.has(s) && CITIES[m[1]] !== home && !isOwnCity(m[1], at); });
}
