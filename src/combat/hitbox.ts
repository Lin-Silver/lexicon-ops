import * as THREE from 'three';

const ba = new THREE.Vector3(), oa = new THREE.Vector3(), oc = new THREE.Vector3();

/** Distance along a normalized ray to a sphere, or null. */
export function raySphere(o: THREE.Vector3, d: THREE.Vector3, c: THREE.Vector3, r: number): number | null {
  oc.subVectors(o, c);
  const b = oc.dot(d);
  const cc = oc.dot(oc) - r * r;
  const h = b * b - cc;
  if (h < 0) return null;
  const t = -b - Math.sqrt(h);
  return t >= 0 ? t : cc < 0 ? 0 : null;
}

/** Distance along a normalized ray to a capsule (segment a–b, radius r), or null. */
export function rayCapsule(o: THREE.Vector3, d: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3, r: number): number | null {
  ba.subVectors(b, a);
  oa.subVectors(o, a);
  const baba = ba.dot(ba), bard = ba.dot(d), baoa = ba.dot(oa), rdoa = d.dot(oa), oaoa = oa.dot(oa);
  const A = baba - bard * bard;
  const B = baba * rdoa - baoa * bard;
  const C = baba * oaoa - baoa * baoa - r * r * baba;
  const h = B * B - A * C;
  if (h >= 0 && A > 1e-8) {
    const t = (-B - Math.sqrt(h)) / A;
    const y = baoa + t * bard;
    if (y > 0 && y < baba && t >= 0) return t;
  }
  // caps
  const t1 = raySphere(o, d, a, r);
  const t2 = raySphere(o, d, b, r);
  if (t1 === null) return t2;
  if (t2 === null) return t1;
  return Math.min(t1, t2);
}
