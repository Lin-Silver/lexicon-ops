/**
 * Harbor Academy master layout (metres; north = −z, east = +x, sea to the east of x≈142).
 * Shared by terrain flattening, grass/tree exclusion and the area builders.
 */
export type Rect = [number, number, number, number]; // x0, z0, x1, z1

export interface Road { x0: number; z0: number; x1: number; z1: number; w: number; walk?: boolean }
export const ROADS: Road[] = [
  { x0: -150, z0: 0, x1: 34, z1: 0, w: 9, walk: true }, // main east–west avenue (ends at the container yard)
  { x0: 20, z0: -150, x1: 20, z1: 150, w: 9, walk: true }, // north–south avenue
  { x0: 20, z0: -240, x1: 20, z1: -150, w: 8 }, // north gate road
  { x0: 108, z0: -142, x1: 108, z1: 142, w: 8 }, // quay road
  { x0: -96, z0: -96, x1: -96, z1: 76, w: 7, walk: true }, // west campus road
  { x0: -99.5, z0: 76, x1: -30, z1: 76, w: 7, walk: true }, // south campus road
  { x0: -150, z0: -96, x1: -30, z1: -96, w: 7 }, // depot road, continuing past the academy to warehouse A
  { x0: -70, z0: -112, x1: -70, z1: -96, w: 6 }, // motor pool access
  { x0: -74, z0: -96, x1: -74, z1: -76, w: 6 }, // academy staff car park drive
  { x0: -96, z0: 76, x1: -96, z1: 134, w: 6 }, // lane to the staff housing
  { x0: -146, z0: 134, x1: -96, z1: 134, w: 6 }, // Maple Lane (staff housing)
];

/** The running track around the sports pitch (the warehouse B apron stops at it). */
export const SPORTS_FIELD: Rect = [-90, 86, -30, 140];

/** Building footprints and paved areas (no grass, terrain flattened). */
export const FOOTPRINTS: Record<string, Rect> = {
  hall: [-84, -54, -44, -32],
  hallTower: [-69, -36, -59, -31],
  plaza: [-90, -30, -38, -7],
  library: [-134, -36, -108, -14],
  barracks: [-124, -82, -104, -68],
  depot: [-146, -146, -102, -104],
  security: [-16, -138, 8, -122],
  truckPark: [-44, -144, -18, -108],
  gate: [8, -152, 34, -138],
  warehouseA: [-24, -97, 24, -73],
  apronA: [-32, -104, 32, -66],
  cafeteria: [-88, 10, -62, 32],
  parking: [-58, 8, -30, 28],
  clinic: [-26, 26, -12, 40],
  dorm: [-84, 42, -48, 62],
  construction: [-148, 10, -110, 48],
  workshop: [-128, 54, -110, 68],
  sports: [-92, 84, -28, 142],
  warehouseB: [-24, 73, 24, 97],
  apronB: [-32, 66, 32, 104],
  yard: [34, -122, 104, 122],
  quay: [104, -142, 142, 142],
  motorPool: [-94, -148, -48, -112],
  hallPark: [-86, -76, -44, -57],
  house1: [-142, 117, -133, 125],
  house2: [-128, 117, -119, 125],
  house3: [-114, 117, -105, 125],
  house4: [-140, 141.2, -132, 147.2],
  house5: [-124, 141.2, -116, 147.2],
  pump: [-26, 106, 13, 146],
  tower: [-186, 32, -158, 58],
};

export const inRect = (x: number, z: number, r: Rect, pad = 0) => x > r[0] - pad && x < r[2] + pad && z > r[1] - pad && z < r[3] + pad;

/** True when (x,z) lies on a road (incl. sidewalks) or a footprint. */
export function isBuilt(x: number, z: number, pad = 0): boolean {
  for (const r of ROADS) {
    const half = r.w / 2 + (r.walk ? 3 : 0.6) + pad;
    if (inRect(x, z, [Math.min(r.x0, r.x1) - half, Math.min(r.z0, r.z1) - half, Math.max(r.x0, r.x1) + half, Math.max(r.z0, r.z1) + half])) return true;
  }
  for (const k in FOOTPRINTS) if (k !== 'tower' && inRect(x, z, FOOTPRINTS[k], pad)) return true;
  return false;
}
