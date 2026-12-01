// Watch list: things the user has flagged before, checked against the LIVE data. Run after every workflow run and before saying anything is fixed.
//   node scripts/check-live.mjs [site url]
// Exit code 1 when anything fails. Add a check here whenever a bug is reported (what it was, and the place that showed it).
const SITE = (process.argv[2] ?? 'https://gibstaapp.github.io/Gibstaapp').replace(/\/+$/, '');
const get = async (p) => (await fetch(`${SITE}/data/${p}`)).json();
const index = await get('beer/index.json');
const tiles = new Map();
const tile = async (t) => { if (!tiles.has(t)) tiles.set(t, await get(`beer/${t}.json`).catch(() => null)); return tiles.get(t); };
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`); };
const drinks = (t, v) => t.prices.filter((p) => p.venueId === v.id && p.category !== 'food');

console.log(`site ${SITE}, built ${index.builtAt}`);

// Monarch Ocean Pub, Del Mar: $7 Calidad is a happy-hour price (Mon-Fri 4-6 pm), the regular price is higher ($8.50 on its menu).
{
  const t = await tile('329_-1173'); const v = t?.venues.find((x) => /monarch ocean pub/i.test(x.name));
  if (!v) check('Monarch is listed', false); else {
    const ds = drinks(t, v), hh = t.happyHours.filter((h) => h.venueId === v.id);
    check('Monarch has drink prices', ds.length > 0, `${ds.length} drink prices`);
    const days = hh.map((h) => (h.days ?? []).join('')).sort();
    check('Monarch happy hour is Mon-Fri 4-6 pm', hh.some((h) => (h.days ?? []).join('') === '12345' && h.start === '16:00' && h.end === '18:00'), `happy hours: ${days.join(' | ') || 'none'}`);
    const cal = ds.filter((p) => /calidad/i.test(p.item));
    check('Calidad $7 is a happy-hour price, never an everyday one', !cal.some((p) => p.price === 7 && p.kind === 'regular') && cal.some((p) => p.price === 7 && p.kind === 'happy_hour'), cal.map((p) => `$${p.price} ${p.kind}`).join(', ') || 'no Calidad');
    check('Calidad has a regular price above the happy-hour one', cal.some((p) => p.kind === 'regular' && p.price > 7));
  }
}
// Urban Plates: no membership / dining-credit lines as beer prices.
{
  let seen = 0, bad = 0;
  for (const name of index.tiles) {
    const t = await tile(name); if (!t) continue;
    for (const v of t.venues.filter((x) => /urban plates/i.test(x.name))) for (const p of drinks(t, v)) { seen++; if (/credit|plate pass|per month|membership/i.test(`${p.item} ${p.snippet}`)) bad++; }
  }
  check('Urban Plates shows no dining-credit / membership prices', bad === 0, `${bad} bad of ${seen} price rows`);
}
// Pacific Beach: lots of bars, most should have prices or a happy hour after the hinted websites are read (was 2 of 60, then 17).
{
  const t = await tile('327_-1173');
  const pb = t.venues.filter((v) => v.lat > 32.78 && v.lat < 32.81 && v.lng > -117.27 && v.lng < -117.235 && v.kind !== 'restaurant');
  const withInfo = pb.filter((v) => t.prices.some((p) => p.venueId === v.id) || t.happyHours.some((h) => h.venueId === v.id)).length;
  check('Pacific Beach: at least 15 places with prices or a happy hour', withInfo >= 15, `${withInfo} of ${pb.length}`);
}
// Restaurants with beer prices must not vanish (a filter bug once removed all of them: 399 -> 0).
{
  let withBeer = 0, restaurants = 0, bars = 0, hoursKnown = 0, nonRestaurant = 0;
  for (const name of index.tiles) {
    const t = await tile(name); if (!t) continue;
    const ids = new Set(t.prices.filter((p) => p.category !== 'food').map((p) => p.venueId));
    for (const v of t.venues) {
      if (v.kind === 'restaurant') { restaurants++; if (ids.has(v.id)) withBeer++; } else { nonRestaurant++; if (v.openingHours) hoursKnown++; if (ids.has(v.id)) bars++; }
    }
  }
  check('Restaurants with beer prices (was 399 before the filters)', withBeer >= 300, `${withBeer} of ${restaurants} restaurants`);
  console.log(`info  bars, breweries and stores with beer prices: ${bars} (no baseline yet: write it down after a good run and turn this into a check)`);
  check('Places with opening hours are at least 30% (was 30%, then 36%)', hoursKnown >= nonRestaurant * 0.3, `${hoursKnown} of ${nonRestaurant}`);
}
// Hours that were filled in from sites: North Park Beer Co and Cordova.
for (const [name, tileName] of [['North Park Beer Company', '327_-1171'], ['The Cordova Bar', '327_-1171']]) {
  for (const tn of [tileName, ...index.tiles.filter((x) => /^32[6-9]_-117/.test(x))]) {
    const t = await tile(tn); const v = t?.venues.find((x) => x.name === name);
    if (v) { check(`${name} has hours`, !!v.openingHours); break; }
  }
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} of ${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
