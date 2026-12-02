/**
 * Map tiles for the beer data on the always-on website. Instead of one big file with every place in every city,
 * the data is cut into fixed squares of the map (0.1 degrees, about 7 miles). A phone loads only the squares
 * around it. Browser-safe: no node: imports (the web app uses this too).
 */

/** Side of one square, in degrees. Changing it changes every file name, so it is part of the data format. */
export const TILE_DEG = 0.1;
const MILES_PER_DEG = 69;

/** Folder (inside data/) that holds the tile files and the index. */
export const TILE_DIR = 'beer';
export const TILE_INDEX = `${TILE_DIR}/index.json`;
export const tileFile = (id: string) => `${TILE_DIR}/${id}.json`;

/** "163_-590": which square a point is in. */
export const tileId = (lat: number, lng: number) => `${Math.floor(lat / TILE_DEG)}_${Math.floor(lng / TILE_DEG)}`;

export interface Bounds { south: number; west: number; north: number; east: number }
export function tileBounds(id: string): Bounds {
  const [y, x] = id.split('_').map(Number);
  return { south: y * TILE_DEG, west: x * TILE_DEG, north: (y + 1) * TILE_DEG, east: (x + 1) * TILE_DEG };
}

function miles(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 3958.8, rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(bLat - aLat) / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(rad(bLng - aLng) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Every square that a circle of `radius` miles around (lat, lng) touches. */
export function tilesForCircle(lat: number, lng: number, radius: number): string[] {
  const dLat = radius / MILES_PER_DEG;
  const dLng = radius / (MILES_PER_DEG * Math.max(0.05, Math.cos((lat * Math.PI) / 180)));
  const out: string[] = [];
  for (let y = Math.floor((lat - dLat) / TILE_DEG); y <= Math.floor((lat + dLat) / TILE_DEG); y++) {
    for (let x = Math.floor((lng - dLng) / TILE_DEG); x <= Math.floor((lng + dLng) / TILE_DEG); x++) {
      const id = `${y}_${x}`, b = tileBounds(id);
      // Nearest point of the square to the center: skips the corners of the box the circle doesn't reach.
      const nLat = Math.min(Math.max(lat, b.south), b.north), nLng = Math.min(Math.max(lng, b.west), b.east);
      if (miles(lat, lng, nLat, nLng) <= radius) out.push(id);
    }
  }
  return out;
}

/** What the phone downloads first: which squares have a file, where the data is complete, and the freshness line. */
export interface TileIndex<S = unknown> {
  /** Data format: bump if the tile files change shape. */
  v: 1;
  builtAt: string;
  /** Every square that has a file (squares with no place in them have none). */
  tiles: string[];
  /** Size of each square's file in bytes (as the phone reads it, after unzipping), so a loading bar can follow real bytes. Older files have none. */
  sizes?: Record<string, number>;
  /** Circles whose places are all in the data. Search inside one and no map server is needed; outside, OpenStreetMap fills in. */
  areas: { lat: number; lng: number; miles: number }[];
  venues: number;
  status: S;
}
