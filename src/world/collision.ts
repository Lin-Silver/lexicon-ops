import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface RayHit { point: THREE.Vector3; normal: THREE.Vector3; distance: number }

const tmpBox = new THREE.Box3();
const tmpSeg = new THREE.Line3();
const triPoint = new THREE.Vector3();
const capPoint = new THREE.Vector3();
const tmpVec = new THREE.Vector3();
const ray = new THREE.Ray();

/** Static-world collision built on a BVH of all collidable triangles. */
export class CollisionWorld {
  readonly bvh: MeshBVH;
  readonly geometry: THREE.BufferGeometry;

  constructor(geos: THREE.BufferGeometry[]) {
    const clean = geos.map((g) => {
      const c = new THREE.BufferGeometry();
      c.setAttribute('position', g.getAttribute('position'));
      return c;
    });
    this.geometry = mergeGeometries(clean, false)!;
    this.bvh = new MeshBVH(this.geometry);
  }

  raycast(origin: THREE.Vector3, dir: THREE.Vector3, far: number): RayHit | null {
    ray.set(origin, dir);
    const hit = this.bvh.raycastFirst(ray, THREE.DoubleSide, 0, far);
    if (!hit || hit.distance > far) return null;
    const normal = hit.face ? hit.face.normal.clone() : new THREE.Vector3(0, 1, 0);
    if (normal.dot(dir) > 0) normal.negate();
    return { point: hit.point.clone(), normal, distance: hit.distance };
  }

  lineOfSight(a: THREE.Vector3, b: THREE.Vector3): boolean {
    const d = tmpVec.subVectors(b, a);
    const len = d.length();
    return !this.raycast(a, d.clone().divideScalar(len), len - 0.05);
  }

  /** Ground height under a point (searching downward from y+up). */
  groundAt(x: number, y: number, z: number, up = 1.5, far = 60): number | null {
    const h = this.raycast(new THREE.Vector3(x, y + up, z), new THREE.Vector3(0, -1, 0), far);
    return h ? h.point.y : null;
  }

  /**
   * Pushes a capsule (segment start→end, radius) out of the geometry.
   * Mutates the segment and returns the total correction.
   */
  resolveCapsule(start: THREE.Vector3, end: THREE.Vector3, radius: number): THREE.Vector3 {
    tmpSeg.set(start.clone(), end.clone());
    const origStart = tmpSeg.start.clone();
    for (let iter = 0; iter < 3; iter++) {
      tmpBox.makeEmpty().expandByPoint(tmpSeg.start).expandByPoint(tmpSeg.end);
      tmpBox.min.addScalar(-radius);
      tmpBox.max.addScalar(radius);
      let moved = false;
      this.bvh.shapecast({
        intersectsBounds: (box) => box.intersectsBox(tmpBox),
        intersectsTriangle: (tri) => {
          const dist = tri.closestPointToSegment(tmpSeg, triPoint, capPoint);
          if (dist < radius) {
            const depth = radius - dist;
            const dir = capPoint.sub(triPoint);
            if (dir.lengthSq() < 1e-10) dir.copy(tri.getNormal(tmpVec));
            dir.normalize();
            tmpSeg.start.addScaledVector(dir, depth);
            tmpSeg.end.addScaledVector(dir, depth);
            moved = true;
          }
          return false;
        },
      });
      if (!moved) break;
    }
    const delta = tmpSeg.start.clone().sub(origStart);
    start.copy(tmpSeg.start);
    end.copy(tmpSeg.end);
    return delta;
  }
}
