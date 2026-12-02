import { tileBounds } from '../../shared/tiles.ts';

/**
 * Wanted map squares grouped into clusters of nearby squares, so one Overture query (a slow read of the data on the web) serves a whole
 * town instead of one square at a time. Squares join a cluster when they sit in the same half-degree cell (about 35 miles), then a
 * cluster is described as one circle that covers all its squares.
 */
export interface Cluster { tiles: string[]; lat: number; lng: number; miles: number }

const CELL = 0.5;
const MILES_PER_DEG = 69;

export function clusterTiles(tiles: string[]): Cluster[] {
  const cells = new Map<string, string[]>();
  for (const t of tiles) {
    const b = tileBounds(t);
    const key = `${Math.floor((b.south + b.north) / 2 / CELL)}:${Math.floor((b.west + b.east) / 2 / CELL)}`;
    (cells.get(key) ?? cells.set(key, []).get(key)!).push(t);
  }
  return [...cells.values()].map((group) => {
    const bs = group.map(tileBounds);
    const south = Math.min(...bs.map((b) => b.south)), north = Math.max(...bs.map((b) => b.north));
    const west = Math.min(...bs.map((b) => b.west)), east = Math.max(...bs.map((b) => b.east));
    const lat = (south + north) / 2, lng = (west + east) / 2;
    const miles = Math.hypot(((north - south) / 2) * MILES_PER_DEG, ((east - west) / 2) * MILES_PER_DEG * Math.cos((lat * Math.PI) / 180));
    // A little wider than the squares, like the city seeding: places sit right at a square's edge.
    return { tiles: group, lat, lng, miles: Math.ceil(miles) + 2 };
  });
}
