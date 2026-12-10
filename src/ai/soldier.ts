import * as THREE from 'three';
import { buildGun, type GunKind } from '../render/guns';
import { skinRig } from '../render/merge';
import { blenderScene } from '../render/blender';
import { SOLDIER_REST } from './soldierRest';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export type Faction = 'guard' | 'rival' | 'boss';

/**
 * Surface kinds. Every part of a soldier carries one in a `kind` vertex attribute, so the whole
 * character (body, kit and rifle) shares one material and draws in a single call, while the shader
 * still gives each surface its own roughness, metalness and procedural detail.
 */
const S = { Nylon: 0, Webbing: 1, Skin: 2, Hard: 3, Rubber: 4, Leather: 5, Lens: 6, Metal: 7, Polymer: 8, Knit: 9, Camo: 10 } as const;
type Surf = (typeof S)[keyof typeof S];

const SOLDIER_PARS = /* glsl */ `
varying vec3 vSP;
varying float vKind;
uniform vec3 uCamo[4];
uniform float uCamoScale;
float sHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float sNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(sHash(i), sHash(i + vec3(1, 0, 0)), f.x), mix(sHash(i + vec3(0, 1, 0)), sHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(sHash(i + vec3(0, 0, 1)), sHash(i + vec3(1, 0, 1)), f.x), mix(sHash(i + vec3(0, 1, 1)), sHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float sFbm(vec3 p) { return sNoise(p) * 0.55 + sNoise(p * 2.13 + 7.3) * 0.3 + sNoise(p * 4.37 + 1.7) * 0.15; }
float sHeight;
float sRough;
float sMetal;
// bump mapping from a height in metres (Mikkelsen's surface-gradient form: resolution independent)
vec3 sPerturb(vec3 pos, vec3 n, float h, float faceDir) {
  vec3 sx = dFdx(pos), sy = dFdy(pos);
  vec3 r1 = cross(sy, n), r2 = cross(n, sx);
  float det = dot(sx, r1) * faceDir;
  vec3 grad = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
  return normalize(abs(det) * n - grad);
}
`;

const SOLDIER_SURFACE = /* glsl */ `
  int sK = int(vKind + 0.5);
  vec3 P = vSP;
  float fw = length(fwidth(P));                          // metres covered by one pixel
  float fine = 1.0 - smoothstep(0.00025, 0.0011, fw);     // weave-scale detail only where it resolves
  float mid = 1.0 - smoothstep(0.0025, 0.009, fw);       // stitching, wrinkles
  float gm = sNoise(P * 38.0), gf = sNoise(P * 400.0);
  float weave = (sin(P.x * 2900.0) + sin(P.y * 2900.0) + sin(P.z * 2900.0)) * 0.00003 * fine;
  vec3 col = diffuseColor.rgb;
  sHeight = 0.0; sRough = 0.8; sMetal = 0.0;
  if (sK == 10) {
    // organic woodland-style camo from 3D noise in the body's rest pose: no seams, same scale on every part
    vec3 q = P * uCamoScale;
    float a = sFbm(q), b = sFbm(q * 1.31 + 17.0), c = sFbm(q * 1.83 + 31.0);
    vec3 cc = uCamo[0];
    cc = mix(cc, uCamo[1], smoothstep(0.5, 0.53, a));
    cc = mix(cc, uCamo[2], smoothstep(0.57, 0.6, b));
    cc = mix(cc, uCamo[3], smoothstep(0.62, 0.645, c));
    col *= cc * (0.9 + 0.2 * gm);
    float twill = sin((P.x * 0.7 + P.y + P.z * 0.7) * 2600.0) * 0.000035 * fine;
    sHeight = twill + (sFbm(P * 22.0) - 0.5) * 0.004 * mid; // twill weave + soft fabric folds
    sRough = 0.93;
  } else if (sK <= 1) {
    col *= 0.9 + 0.2 * gm;
    sHeight = weave;
    sRough = 0.86;
    if (sK == 1) {
      // MOLLE webbing: 1-inch rows on a 1.5-inch pitch with bar-tacked columns
      float row = fract(P.y / 0.038);
      float strip = smoothstep(0.04, 0.1, row) * (1.0 - smoothstep(0.62, 0.68, row));
      float colm = abs(fract((P.x + P.z) / 0.038) - 0.5);
      float tack = (1.0 - smoothstep(0.025, 0.06, colm)) * strip;
      sHeight += (strip * 0.0011 - tack * 0.0007) * mid;
      col *= mix(1.0, (0.74 + 0.26 * strip) * (1.0 - 0.22 * tack), mid);
    }
  } else if (sK == 2) {
    col *= vec3(1.0 + 0.06 * (gm - 0.5), 1.0, 1.0) * (0.94 + 0.12 * gf);
    sHeight = (gf - 0.5) * 0.00008 * fine;
    sRough = 0.52;
  } else if (sK == 3) {
    col *= 0.93 + 0.14 * gm;
    sHeight = (gf - 0.5) * 0.00012 * fine; // textured bump coating
    sRough = 0.58 + 0.12 * gf;
  } else if (sK == 4) {
    col *= 0.9 + 0.2 * gm;
    sRough = 0.88;
  } else if (sK == 5) {
    col *= 0.86 + 0.28 * gm;
    sHeight = (sNoise(P * 900.0) - 0.5) * 0.00005 * fine;
    sRough = 0.66 + 0.1 * gm;
  } else if (sK == 6) {
    sRough = 0.06; sMetal = 0.7;
  } else if (sK == 7) {
    col *= 0.88 + 0.24 * gm;
    sRough = 0.34 + 0.18 * gf; sMetal = 0.85;
  } else if (sK == 8) {
    col *= 0.9 + 0.2 * gm;
    sRough = 0.55 + 0.15 * gf;
  } else {
    // knitted fabric (balaclava, shirt body)
    col *= 0.9 + 0.2 * gm;
    sHeight = sin(P.y * 2300.0) * sin((P.x + P.z) * 1200.0) * 0.00008 * fine + (gm - 0.5) * 0.0012 * mid;
    sRough = 0.95;
  }
  diffuseColor.rgb = col;
`;

const PALETTES: Record<Faction, { camo: string[]; camoScale: number; shirt: number; kit: number; kit2: number; helmet: number; boots: number; gloves: number; face: number; skin: number }> = {
  guard: { camo: ['#5b6143', '#3a3f2b', '#7a7656', '#2c2a20'], camoScale: 5.5, shirt: 0x55583f, kit: 0x4f553b, kit2: 0x3f4430, helmet: 0x4f553b, boots: 0x6a5840, gloves: 0x2a2b26, face: 0x2f3226, skin: 0xb48a6c },
  rival: { camo: ['#9a8a68', '#6f6249', '#b9a985', '#4a4132'], camoScale: 6.5, shirt: 0x8c7d62, kit: 0x7d6d52, kit2: 0x5f5341, helmet: 0x8a7a5e, boots: 0x7b6548, gloves: 0x6e6150, face: 0xa89878, skin: 0x9c7458 },
  boss: { camo: ['#2b2d31', '#1b1c1f', '#3f4247', '#222326'], camoScale: 6, shirt: 0x26272a, kit: 0x1d1e20, kit2: 0x151618, helmet: 0x1c1d1f, boots: 0x161616, gloves: 0x141414, face: 0x121212, skin: 0xa77e62 },
};

const matCache = new Map<Faction, THREE.MeshStandardMaterial>();
function soldierMaterial(f: Faction) {
  let m = matCache.get(f);
  if (m) return m;
  const pal = PALETTES[f];
  m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0 });
  const camo = pal.camo.map((c) => new THREE.Color(c));
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uCamo = { value: camo };
    sh.uniforms.uCamoScale = { value: pal.camoScale };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float kind;\nvarying vec3 vSP;\nvarying float vKind;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSP = position;\nvKind = kind;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + SOLDIER_PARS)
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + SOLDIER_SURFACE)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = sRough;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = sMetal;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = sPerturb(-vViewPosition, normal, sHeight, faceDirection);');
  };
  m.customProgramCacheKey = () => 'soldier';
  matCache.set(f, m);
  return m;
}

export interface SoldierRig {
  root: THREE.Group;
  hips: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  legL: THREE.Group; legR: THREE.Group;
  shinL: THREE.Group; shinR: THREE.Group;
  armR: THREE.Group; armL: THREE.Group;
  muzzle: THREE.Object3D;
  gunKind: GunKind;
}

// ---------------------------------------------------------------- part helpers
let MAT: THREE.Material;
/** Stamps a surface kind and colour into the geometry and wraps it in a mesh of the soldier material. */
function tag(geo: THREE.BufferGeometry, kind: Surf, color: THREE.ColorRepresentation) {
  const n = geo.getAttribute('position').count;
  const c = new THREE.Color(color);
  const col = new Float32Array(n * 3), k = new Float32Array(n);
  for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; k[i] = kind; }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('kind', new THREE.BufferAttribute(k, 1));
  return new THREE.Mesh(geo, MAT);
}
function at<T extends THREE.Object3D>(o: T, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): T {
  o.position.set(x, y, z);
  o.rotation.set(rx, ry, rz);
  return o;
}
/** Rounded box. */
const rb = (kind: Surf, color: THREE.ColorRepresentation, w: number, h: number, d: number, r = 0.012, seg = Math.min(w, h, d) < 0.05 ? 1 : 2) =>
  tag(new RoundedBoxGeometry(w, h, d, seg, Math.min(r, Math.min(w, h, d) * 0.45)), kind, color);
/** Horizontal elliptical band (belt, cummerbund): outer radii rx/rz, thickness t, height h, centred on y = 0. */
function band(kind: Surf, color: THREE.ColorRepresentation, rx: number, rz: number, t: number, h: number) {
  const s = new THREE.Shape();
  s.absellipse(0, 0, rx, rz, 0, Math.PI * 2, false, 0);
  const hole = new THREE.Path();
  hole.absellipse(0, 0, rx - t, rz - t, 0, Math.PI * 2, true, 0);
  s.holes.push(hole);
  const geo = new THREE.ExtrudeGeometry(s, { depth: h - 0.008, bevelEnabled: true, bevelSize: 0.004, bevelThickness: 0.004, bevelSegments: 1, curveSegments: 20 });
  geo.translate(0, 0, -(h - 0.008) / 2);
  geo.rotateX(Math.PI / 2);
  return tag(geo, kind, color);
}
/**
 * A piece of the Blender kit (tools/blender/models/soldier.py), modelled in the local frame of the part it hangs
 * on. Its material names are "Kind|role": each primitive is tagged with that surface kind and the faction's
 * colour for the role, so it joins the soldier's single draw call.
 */
/** Colour of a Blender material role for a faction ("Kind|role" material names). */
function roleColor(role: string, f: Faction) {
  const pal = PALETTES[f];
  const color: Record<string, number> = {
    helmet: pal.helmet, kit: pal.kit, kit2: pal.kit2, black: 0x18191a, boots: pal.boots, gloves: pal.gloves,
    sole: 0x1c1b19, dark: f === 'rival' ? 0x4a4238 : 0x242424,
    cloth: 0xffffff, shirt: pal.shirt, face: pal.face, skin: pal.skin, hair: f === 'boss' ? 0x141414 : 0x2b221a,
    patch: f === 'boss' ? 0x5a1414 : pal.kit2,
  };
  return color[role] ?? pal.kit;
}

function kitPart(name: string, f: Faction) {
  const src = blenderScene('soldier_kit').getObjectByName(THREE.PropertyBinding.sanitizeNodeName(name)); // ':' becomes '_'
  if (!src) throw new Error(`soldier kit: no part ${name}`);
  src.updateWorldMatrix(true, true);
  const g = new THREE.Group();
  src.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const [kindName, role] = (m.material as THREE.Material).name.split('|');
    let kind = S[kindName as keyof typeof S] ?? S.Nylon;
    let c = roleColor(role, f);
    if (role === 'helmet' && f === 'guard') { kind = S.Camo; c = 0xd8d8d8; } // the guards' helmets wear the camo cover
    g.add(tag(m.geometry.clone().applyMatrix4(m.matrixWorld), kind, c));
  });
  return g;
}

/** Rest frame (root space) of each body bone in the Blender model: see tools/blender/models/soldier_body.py. */
function restFrame(bone: string): THREE.Matrix4 {
  const R = SOLDIER_REST, m = new THREE.Matrix4();
  const v = (a: readonly number[]) => new THREE.Vector3(a[0], a[1], a[2]);
  const side = bone.endsWith('R') ? 1 : -1;
  if (bone === 'hips' || bone === 'chest') return m.makeTranslation(v(R.hips));
  if (bone === 'head') return m.makeTranslation(v(R.head));
  if (bone.startsWith('arm')) return m.makeRotationZ(R.aPose * side).setPosition(v(side > 0 ? R.armR : R.armL));
  if (bone.startsWith('elbow')) return restFrame(side > 0 ? 'armR' : 'armL').multiply(new THREE.Matrix4().makeTranslation(0, -R.upper, 0));
  if (bone.startsWith('leg')) return m.makeTranslation(v(side > 0 ? R.legR : R.legL));
  return m.makeTranslation(v(side > 0 ? R.legR : R.legL)).multiply(new THREE.Matrix4().makeTranslation(0, -R.thigh, 0)); // shin
}

/**
 * The Blender body (head, shirt, sleeves, trousers, pockets, knee pads): one smoothly weighted mesh per material.
 * It is modelled in a rest pose; each vertex is carried onto the posed rig (bladed chest, arms on the weapon, head
 * on the stock) by blending its bones' moves from rest, then the meshes keep those weights for skinRig.
 */
function bodyParts(f: Faction, root: THREE.Object3D, bones: Record<string, THREE.Object3D>) {
  root.updateMatrixWorld(true);
  const rootInv = root.matrixWorld.clone().invert();
  const out: THREE.Mesh[] = [];
  const p = new THREE.Vector3(), n = new THREE.Vector3(), acc = new THREE.Vector3(), accN = new THREE.Vector3(), t = new THREE.Vector3();
  blenderScene('soldier_body').traverse((o) => {
    const sm = o as THREE.SkinnedMesh;
    if (!sm.isSkinnedMesh) return;
    const rig = sm.skeleton.bones.map((b) => bones[b.name]);
    if (rig.some((b) => !b)) throw new Error(`soldier body: unknown bone in ${sm.skeleton.bones.map((b) => b.name)}`);
    // per bone: rest -> posed, in root space
    const move = rig.map((b, i) => rootInv.clone().multiply(b.matrixWorld).multiply(restFrame(sm.skeleton.bones[i].name).invert()));
    const rot = move.map((m) => new THREE.Matrix3().setFromMatrix4(m));
    const geo = sm.geometry.clone();
    const pos = geo.getAttribute('position'), nor = geo.getAttribute('normal');
    const si = geo.getAttribute('skinIndex'), sw = geo.getAttribute('skinWeight');
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i); n.fromBufferAttribute(nor, i);
      acc.set(0, 0, 0); accN.set(0, 0, 0);
      for (let k = 0; k < 4; k++) {
        const w = sw.getComponent(i, k);
        if (!w) continue;
        const j = si.getComponent(i, k);
        acc.addScaledVector(t.copy(p).applyMatrix4(move[j]), w);
        accN.addScaledVector(t.copy(n).applyMatrix3(rot[j]), w);
      }
      pos.setXYZ(i, acc.x, acc.y, acc.z);
      accN.normalize();
      nor.setXYZ(i, accN.x, accN.y, accN.z);
    }
    const [kindName, role] = (sm.material as THREE.Material).name.split('|');
    const mesh = tag(geo, S[kindName as keyof typeof S] ?? S.Nylon, roleColor(role, f));
    mesh.userData.skinBones = rig;
    out.push(mesh);
  });
  return out;
}

// ---------------------------------------------------------------- two-bone arm IK
/**
 * Poses a shoulder→elbow→hand chain (arm hanging along −y, elbow bending about its local x) so the
 * hand lands on `target`, bending towards `pole`. Positions are in the shoulder's parent space.
 */
function solveArm(shoulder: THREE.Group, elbow: THREE.Group, a: number, b: number, target: THREE.Vector3, pole: THREE.Vector3) {
  const S0 = shoulder.position;
  const toT = target.clone().sub(S0);
  const d = Math.min(toT.length(), a + b - 0.002);
  const u = toT.normalize();
  const cosA = THREE.MathUtils.clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
  const p = pole.clone().sub(u.clone().multiplyScalar(pole.dot(u))).normalize();
  const upperDir = u.clone().multiplyScalar(cosA).addScaledVector(p, Math.sqrt(1 - cosA * cosA));
  const E = upperDir.clone().multiplyScalar(a);
  const T = u.clone().multiplyScalar(d);
  const f = T.clone().sub(E).normalize();
  const yAxis = upperDir.clone().negate();
  const zAxis = f.clone().negate().addScaledVector(yAxis, f.dot(yAxis)).normalize();
  const xAxis = new THREE.Vector3().crossVectors(yAxis, zAxis);
  shoulder.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis));
  elbow.rotation.set(Math.acos(THREE.MathUtils.clamp(upperDir.dot(f), -1, 1)), 0, 0);
}

/** Where the hands and the shoulder pocket sit on each weapon (gun-local, unscaled). */
const HOLD: Record<GunKind, { grip: [number, number, number]; fore: [number, number, number]; butt: number; scale: number }> = {
  ar: { grip: [0, -0.078, 0.07], fore: [-0.004, -0.02, -0.25], butt: 0.39, scale: 0.88 },
  dmr: { grip: [0, -0.078, 0.07], fore: [-0.004, -0.02, -0.27], butt: 0.4, scale: 0.86 },
  smg: { grip: [0, -0.078, 0.07], fore: [-0.004, -0.02, -0.2], butt: 0.345, scale: 0.9 },
  bolt: { grip: [0, -0.035, 0.13], fore: [-0.004, -0.02, -0.26], butt: 0.275, scale: 0.86 },
  pistol: { grip: [0, -0.045, 0.028], fore: [-0.026, -0.05, 0.02], butt: 0, scale: 1 },
};

// ---------------------------------------------------------------- the soldier
export function buildSoldier(faction: Faction, gunKind: GunKind): SoldierRig {
  const pal = PALETTES[faction];
  MAT = soldierMaterial(faction);
  const kit = pal.kit, kit2 = pal.kit2, black = 0x18191a;

  const root = new THREE.Group();
  const hips = new THREE.Group(); hips.position.y = 0.95; root.add(hips);

  // ---- battle belt and its pouches
  hips.add(at(band(S.Webbing, kit, 0.184, 0.142, 0.022, 0.055), 0, 0.03, 0));
  hips.add(at(rb(S.Metal, 0x2a2a2a, 0.055, 0.035, 0.014, 0.004), 0, 0.03, -0.138)); // cobra buckle
  hips.add(at(rb(S.Nylon, kit2, 0.11, 0.09, 0.07, 0.02), 0.11, -0.01, 0.13, 0, -0.5)); // dump pouch
  hips.add(at(rb(S.Nylon, kit, 0.09, 0.08, 0.06, 0.018), -0.05, 0.0, 0.155)); // IFAK
  for (const sx of [-0.14, -0.1]) {
    hips.add(at(rb(S.Nylon, kit, 0.035, 0.08, 0.04, 0.01), sx, 0.0, -0.11, 0, 0.5)); // pistol mag pouches
    hips.add(at(rb(S.Polymer, black, 0.024, 0.02, 0.03, 0.005), sx, 0.045, -0.11, 0, 0.5));
  }

  // ---- torso: the chest is bladed (left shoulder forward) behind the shouldered rifle
  const torso = new THREE.Group(); hips.add(torso);
  const chest = new THREE.Group(); chest.rotation.y = -0.38; torso.add(chest);
  // plate carrier (Blender kit): plate bags, cummerbund, padded straps, magazine shingle, admin and radio pouches
  chest.add(kitPart('chest:carrier', faction));
  // radio antenna, tourniquet
  chest.add(at(tag(new THREE.CylinderGeometry(0.004, 0.006, 0.34, 6), S.Rubber, black), -0.215, 0.55, -0.01));
  chest.add(at(tag(new THREE.CylinderGeometry(0.018, 0.018, 0.09, 8), S.Rubber, 0x262626), 0.105, 0.48, -0.17, 0, 0, 0.1)); // tourniquet
  if (faction !== 'boss') {
    // assault pack with webbing, lid, compression straps and a bedroll
    chest.add(at(rb(S.Webbing, kit2, 0.3, 0.38, 0.15, 0.04, 2), 0, 0.36, 0.26));
    chest.add(at(rb(S.Nylon, kit2, 0.29, 0.08, 0.16, 0.03), 0, 0.53, 0.265));
    for (const sx of [-1, 1]) chest.add(at(rb(S.Nylon, black, 0.028, 0.36, 0.008, 0.003), 0.155 * sx, 0.35, 0.29, 0, 0, 0));
    chest.add(at(tag(new THREE.CylinderGeometry(0.048, 0.048, 0.33, 12), S.Nylon, kit), 0, 0.6, 0.24, 0, 0, Math.PI / 2));
  } else {
    chest.add(at(rb(S.Nylon, kit2, 0.2, 0.26, 0.05, 0.02), 0, 0.33, 0.195)); // hydration carrier
  }

  // ---- head (the face, face cover and hair are the Blender body): ballistic glasses, high-cut helmet with headset
  const head = new THREE.Group(); head.position.set(0.012, 0.665, -0.01); head.rotation.set(-0.08, 0, -0.08); torso.add(head);
  const lens = tag(new THREE.CylinderGeometry(0.112, 0.112, 0.034, 18, 1, true, Math.PI - 1.05, 2.1), S.Lens, 0x0e1216);
  lens.scale.set(0.84, 1, 1); lens.position.y = 0.017; head.add(lens);
  const frame = tag(new THREE.CylinderGeometry(0.114, 0.114, 0.007, 18, 1, true, Math.PI - 1.1, 2.2), S.Polymer, black);
  frame.scale.set(0.84, 1, 1); frame.position.y = 0.036; head.add(frame);
  // high-cut helmet with rails, NVG shroud, velcro, counterweight and strobe, and the headset (Blender kit)
  head.add(kitPart('head:helmet', faction), kitPart('head:headset', faction));
  for (const sx of [-1, 1]) head.add(at(tag(new THREE.TorusGeometry(0.085, 0.006, 6, 18, Math.PI * 0.9), S.Nylon, black), 0.08 * sx, 0.0, 0.0, 0, Math.PI / 2, -0.15 * sx)); // retention harness
  head.add(at(tag(new THREE.CylinderGeometry(0.004, 0.004, 0.11, 6), S.Polymer, black), -0.072, -0.05, -0.06, 0.9, 0.35, 0)); // mic boom
  if (faction === 'boss') head.add(at(tag(new THREE.TorusGeometry(0.127, 0.011, 6, 32), S.Nylon, 0x9e1b1b), 0, 0.068, 0, Math.PI / 2));

  // ---- legs
  const leg = (side: number) => {
    const g = new THREE.Group(); g.position.set(0.1 * side, 0.018, 0); hips.add(g); // soles rest on the ground at hips.y = 0.95
    if (side > 0) {
      // drop-leg holster with a sidearm, over the cargo pocket
      g.add(at(rb(S.Nylon, kit, 0.03, 0.2, 0.09, 0.01), 0.112, -0.2, 0.01));
      g.add(at(rb(S.Polymer, black, 0.045, 0.17, 0.06, 0.012), 0.132, -0.22, 0.0));
      g.add(at(rb(S.Polymer, 0x202020, 0.03, 0.08, 0.035, 0.008), 0.132, -0.1, 0.02, 0.25));
      for (const y of [-0.15, -0.27]) g.add(at(band(S.Nylon, black, 0.104, y > -0.2 ? 0.096 : 0.089, 0.008, 0.02), 0, y, 0.0)); // leg straps
    }
    const knee = new THREE.Group(); knee.position.y = -0.45; g.add(knee);
    // boot: shaft and padded collar, shaped upper, laces and eyelets, lug sole (Blender kit)
    knee.add(kitPart('knee:boot', faction));
    return [g, knee] as const;
  };
  const [legL, shinL] = leg(-1);
  const [legR, shinR] = leg(1);

  // ---- weapon, shouldered: butt in the right shoulder pocket, sights in front of the eye
  const hold = HOLD[gunKind];
  const gun = buildGun(gunKind, {}, true);
  gun.group.scale.setScalar(hold.scale);
  if (gunKind === 'pistol') gun.group.position.set(0.04, 0.5, -0.56);
  else gun.group.position.set(0.105, 0.54, -0.15 - hold.butt * hold.scale);
  torso.add(gun.group);
  const muzzle = new THREE.Object3D();
  muzzle.position.copy(gun.muzzle);
  gun.group.add(muzzle);
  // the rifle joins the single soldier draw call: steel → metal, everything else → polymer
  gun.group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const src = m.material as THREE.MeshStandardMaterial;
    const kind = src.metalness > 0.5 ? S.Metal : S.Polymer;
    const t = tag(m.geometry.clone(), kind, src.color);
    m.geometry = t.geometry;
    m.material = MAT;
  });
  gun.group.updateMatrix();
  const toTorso = (p: [number, number, number]) => new THREE.Vector3(...p).applyMatrix4(gun.group.matrix);

  // ---- arms: sleeves, flag patch, gloved fists, posed onto the weapon by IK
  const A = 0.315, B = 0.34;
  const arm = (side: number) => {
    const g = new THREE.Group(); torso.add(g);
    const elbow = new THREE.Group(); elbow.position.y = -A; g.add(elbow);
    const fist = kitPart(side > 0 ? 'hand:R' : 'hand:L', faction); // gloved fist with knuckle guard and cuff (Blender kit)
    elbow.add(fist);
    return [g, elbow, fist] as const;
  };
  const [armR, elbowR, fistR] = arm(1);
  const [armL, elbowL, fistL] = arm(-1);
  armR.position.set(0.17, 0.485, 0.068);
  armL.position.set(-0.165, 0.485, -0.125);
  solveArm(armR, elbowR, A, B, toTorso(hold.grip), new THREE.Vector3(0.8, -1, 0.3));
  solveArm(armL, elbowL, A, B, toTorso(hold.fore), new THREE.Vector3(-0.5, -1, 0));
  // turn each fist about its forearm so it closes round the weapon: the fist grips a bar along its local x
  // (thumb end at -x on the right hand, +x on the left), which should follow the pistol grip (right hand,
  // thumb up) or the handguard (left hand, thumb forward)
  root.updateMatrixWorld(true);
  const gunDir = (v: THREE.Vector3, elbow: THREE.Group) => v.transformDirection(gun.group.matrixWorld).transformDirection(elbow.matrixWorld.clone().invert());
  const twist = (fist: THREE.Group, elbow: THREE.Group, along: THREE.Vector3) => {
    const d = gunDir(along, elbow);
    fist.rotation.y = Math.atan2(-d.z, d.x);
  };
  twist(fistR, elbowR, new THREE.Vector3(0, -1, 0));
  twist(fistL, elbowL, new THREE.Vector3(0, 0, -1));

  // the Blender body, carried onto this pose and smoothly weighted to the same bones
  root.add(...bodyParts(faction, root, { hips, chest, head, armR, elbowR, armL, elbowL, legR, shinR, legL, shinL }));

  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
  skinRig(root); // body, kit and weapon draw in one call
  return { root, hips, torso, head, legL, legR, shinL, shinR, armR, armL, muzzle, gunKind };
}

/** Procedural locomotion: walk/run cycle, aim pitch, crouch. */
export function animateSoldier(r: SoldierRig, phase: number, speed: number, aimPitch: number, crouch: number) {
  const amp = Math.min(1, speed / 2) * (speed > 3 ? 0.75 : 0.5);
  const s = Math.sin(phase);
  // standing still: a shooter's stance (left foot forward, feet apart, soft knees) instead of a mannequin pose
  const still = (1 - Math.min(1, speed / 1.2)) * (1 - crouch);
  r.legL.rotation.set(s * amp + crouch * 1.0 + 0.2 * still, 0, -0.07 * still);
  r.legR.rotation.set(-s * amp + crouch * 1.0 - 0.02 * still, 0, 0.07 * still);
  r.shinL.rotation.x = -Math.max(0, -Math.cos(phase)) * amp * 1.2 - crouch * 1.7 - 0.12 * still;
  r.shinR.rotation.x = -Math.max(0, Math.cos(phase)) * amp * 1.2 - crouch * 1.7 - 0.16 * still;
  r.hips.position.y = 0.95 - crouch * 0.38 + Math.abs(Math.cos(phase)) * 0.03 * amp - 0.012 * still;
  r.torso.rotation.x = aimPitch * 0.8 + (speed > 3 ? -0.15 : 0) - crouch * 0.15;
  r.torso.rotation.y = Math.sin(phase) * 0.06 * amp;
}
