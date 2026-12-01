/** How "last read" times and source names are written on screen. */
export function ago(iso?: string) {
  if (!iso) return 'never';
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const h = Math.round(mins / 60);
  return h < 24 ? `${h}h ago` : shortDate(iso);
}

export const shortDate = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

const SOURCE_NAMES: Record<string, string> = {
  dutchie: 'Dutchie', jane: 'Jane', weedmaps: 'Weedmaps', eaze: 'Eaze', sample: 'Sample',
  osm: 'Places (OpenStreetMap)', 'bar-websites': 'Bar websites', 'athens-places': 'Athens places (OpenStreetMap)', 'athens-menus': 'Athens bar menus (€)', 'nyc-places': 'New York places (OpenStreetMap)', 'nyc-bar-websites': 'New York bar websites',
};
export const sourceName = (id: string) => SOURCE_NAMES[id] ?? id;
