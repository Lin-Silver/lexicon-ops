import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { mergeChildren } from '../src/render/merge';

describe('mergeChildren', () => {
  it('keeps the baked matrix of meshes that have matrixAutoUpdate off (scanned prop parts)', () => {
    const mat = new THREE.MeshStandardMaterial();
    const group = new THREE.Group();
    // a prop part: transform lives only in .matrix, position/rotation/scale stay default
    const part = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat);
    part.matrixAutoUpdate = false;
    part.matrix.makeTranslation(10, 0, 0);
    // an ordinary mesh positioned through .position
    const plain = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat);
    plain.position.set(0, 5, 0);
    group.add(part, plain);

    mergeChildren(group);

    expect(group.children).toHaveLength(1);
    const merged = group.children[0] as THREE.Mesh;
    merged.geometry.computeBoundingBox();
    const box = merged.geometry.boundingBox!;
    expect(box.max.x).toBeCloseTo(10.5); // the prop part stayed at x = 10
    expect(box.max.y).toBeCloseTo(5.5); // the plain mesh stayed at y = 5
    expect(box.min.x).toBeCloseTo(-0.5);
  });
});
