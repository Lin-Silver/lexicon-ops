import * as THREE from 'three';
import { init, NavMeshQuery, type NavMesh } from 'recast-navigation';
import { generateSoloNavMesh } from 'recast-navigation/generators';

/** Navigation mesh for AI path finding, generated at load from the collision geometry. */
export class Nav {
  private constructor(readonly navMesh: NavMesh, readonly query: NavMeshQuery) {}

  static async build(geos: THREE.BufferGeometry[], bounds: THREE.Box3): Promise<Nav> {
    await init();
    // gather triangles inside the playable bounds
    const pos: number[] = [];
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (const g of geos) {
      const p = g.getAttribute('position');
      for (let i = 0; i + 2 < p.count; i += 3) {
        a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
        if (!bounds.containsPoint(a) && !bounds.containsPoint(b) && !bounds.containsPoint(c)) continue;
        pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      }
    }
    const indices = new Uint32Array(pos.length / 3).map((_, i) => i);
    const cs = 0.3, ch = 0.2;
    const res = generateSoloNavMesh(new Float32Array(pos), indices, {
      cs, ch,
      walkableSlopeAngle: 42,
      walkableHeight: Math.ceil(1.7 / ch),
      walkableClimb: Math.floor(0.45 / ch),
      walkableRadius: 1, // 0.3 m: keeps 1.15 m interior doors passable
      maxEdgeLen: 40,
      maxSimplificationError: 1.3,
      minRegionArea: 20,
      mergeRegionArea: 40,
      detailSampleDist: 6,
      detailSampleMaxError: 1,
    });
    if (!res.success) throw new Error(`navmesh failed: ${res.error}`);
    return new Nav(res.navMesh, new NavMeshQuery(res.navMesh));
  }

  path(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3[] {
    const r = this.query.computePath(from, to, { halfExtents: { x: 2, y: 4, z: 2 } });
    if (!r.success || !r.path?.length) return [];
    return r.path.map((p) => new THREE.Vector3(p.x, p.y, p.z));
  }

  closest(p: THREE.Vector3): THREE.Vector3 | null {
    const r = this.query.findClosestPoint(p, { halfExtents: { x: 4, y: 6, z: 4 } });
    return r.success ? new THREE.Vector3(r.point.x, r.point.y, r.point.z) : null;
  }

  randomAround(p: THREE.Vector3, radius: number): THREE.Vector3 | null {
    const r = this.query.findRandomPointAroundCircle(p, radius, { halfExtents: { x: 4, y: 6, z: 4 } });
    return r.success ? new THREE.Vector3(r.randomPoint.x, r.randomPoint.y, r.randomPoint.z) : null;
  }
}
