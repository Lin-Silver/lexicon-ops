import * as THREE from 'three';
import type { Ctx } from '../ctx';
import { building, stairs } from '../structures';
import { worldBox } from '../builder';
import { pave } from './roads';
import { SPORTS_FIELD } from '../layout';
import { car, bench, trashBin, flagPole, sign, roadLine, pallet, roofClutter, jersey, container, KM, type CarStyle } from '../kit';
import { classroom, office, libraryStacks, dormRoom, cafeteria, clinicWard, storage } from '../furnish';
import { flagMaterial, lineMaterial } from '../signs';
import { canvasTexture, flat, noiseNormalMap } from '../../render/materials';
import { hedgeMaterial } from '../vegetation';
import { pick } from '../../core/rng';
import { bookshelf, trashbag as bagP } from '../props';

const SIGN_DARK = { bg: '#1d2a3a', fg: '#ffffff' };
const SIGN_LIGHT = { bg: '#f2efe6', fg: '#1d2a3a' };

const zone = (ctx: Ctx, id: string, name: string, cx: number, cz: number, radius: number, guards: number, pts: [number, number, number?][], boss = false) =>
  ctx.zones.push({ id, name, center: new THREE.Vector3(cx, 0, cz), radius, guards, boss, points: pts.map(([x, z, y]) => new THREE.Vector3(x, y ?? 0.15, z)) });

function clockMaterial() {
  const tex = canvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#f4f1e6'; ctx.beginPath(); ctx.arc(s / 2, s / 2, s / 2 - 4, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#1b1b1b'; ctx.lineWidth = 8; ctx.stroke();
    ctx.fillStyle = '#1b1b1b';
    for (let i = 0; i < 12; i++) { ctx.save(); ctx.translate(s / 2, s / 2); ctx.rotate((i * Math.PI) / 6); ctx.fillRect(-4, -s / 2 + 14, 8, i % 3 ? 16 : 28); ctx.restore(); }
    ctx.lineCap = 'round';
    ctx.lineWidth = 10; ctx.beginPath(); ctx.moveTo(s / 2, s / 2); ctx.lineTo(s / 2 + 40, s / 2 - 50); ctx.stroke();
    ctx.lineWidth = 7; ctx.beginPath(); ctx.moveTo(s / 2, s / 2); ctx.lineTo(s / 2 - 70, s / 2 + 30); ctx.stroke();
  });
  return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, transparent: true, alphaTest: 0.1 });
}

// ------------------------------------------------------------------ Academy Hall + plaza
export function academyHall(ctx: Ctx) {
  const { sb, M } = ctx;
  const hz = 'Academy Hall';
  building(sb, {
    x0: -84, z0: -54, x1: -44, z1: -32, floors: 2, floorH: 3.6, ext: M.plasterExt, int: M.plaster, floor: M.greyTiles, roof: M.slab, trim: M.trim,
    doors: [{ side: 's', at: 20, w: 2.6, h: 2.9, canopy: true, steps: true, sign: { text: 'LEXICON ACADEMY', style: { ...SIGN_DARK, sub: 'HARBOR CAMPUS · EST. 1962' }, w: 4.6, h: 0.75 } }, { side: 'w', at: 6 }, { side: 'e', at: 15 }, { side: 'n', at: 26 }],
    partitions: [
      { x0: -84, z0: -43, x1: -44, z1: -43, doors: [5, 15, 25, 35] },
      { x0: -76, z0: -54, x1: -76, z1: -43, doors: [5] },
      { x0: -64, z0: -54, x1: -64, z1: -43, doors: [5] },
      { x0: -54, z0: -54, x1: -54, z1: -43, doors: [5] },
      { x0: -58, z0: -43, x1: -58, z1: -32, doors: [5] },
      { x0: -84, z0: -43, x1: -44, z1: -43, doors: [5, 15, 25, 35], floor: 1 },
      { x0: -76, z0: -54, x1: -76, z1: -43, doors: [5], floor: 1 },
      { x0: -64, z0: -54, x1: -64, z1: -43, doors: [5], floor: 1 },
      { x0: -54, z0: -54, x1: -54, z1: -32, doors: [5], floor: 1 },
      { x0: -64, z0: -43, x1: -64, z1: -32, doors: [5], floor: 1 },
    ],
    stair: { x0: -83.6, x1: -80.6, z0: -42.6, z1: -32.6 },
    style: { plinth: M.roughConcrete, band: M.trim, coping: M.trim, ceiling: M.ceiling, lights: true, downpipes: true, pilasters: 4.5, facade: 'classic', cornice: 'classic', accent: M.trim },
  });
  // clock tower rising from the roof centre
  const tx0 = -67.5, tx1 = -60.5, tz0 = -46.5, tz1 = -39.5, ty = 7.2;
  building(sb, { x0: tx0, z0: tz0, x1: tx1, z1: tz1, base: ty + 0.35, floors: 1, floorH: 6, ext: M.plasterExt, int: M.plaster, floor: M.slab, roof: M.slab, trim: M.trim, doors: [], windowEvery: 0, style: { band: M.trim, coping: M.trim, facade: 'classic', cornice: 'classic', quoins: true, accent: M.trim } });
  const clock = clockMaterial();
  for (const [x, z, r] of [[-64, tz1 + 0.17, 0], [-64, tz0 - 0.17, Math.PI], [tx1 + 0.17, -43, Math.PI / 2], [tx0 - 0.17, -43, -Math.PI / 2]] as const) {
    const g = new THREE.CircleGeometry(1.5, 40);
    g.applyMatrix4(new THREE.Matrix4().makeRotationY(r).setPosition(x, ty + 4.2, z));
    sb.add(g, clock, false, false);
  }
  const roofG = new THREE.ConeGeometry(5.6, 3.4, 4, 1);
  roofG.rotateY(Math.PI / 4);
  roofG.translate(-64, ty + 0.35 + 6 + 1.0 + 1.7, -43);
  sb.add(roofG, M.roofSlate, true);
  // clock surrounds, louvred belfry panels under each clock, a gilt finial with a weathervane
  const gilt = flat(0xd4af37, 0.3, 1);
  for (const [x, z, r] of [[-64, tz1 + 0.17, 0], [-64, tz0 - 0.17, Math.PI], [tx1 + 0.17, -43, Math.PI / 2], [tx0 - 0.17, -43, -Math.PI / 2]] as const) {
    const ring = new THREE.TorusGeometry(1.56, 0.08, 8, 48);
    ring.applyMatrix4(new THREE.Matrix4().makeRotationY(r).setPosition(x, ty + 4.2, z));
    sb.add(ring, M.trim, false, false);
    const ox = Math.sin(r), oz = Math.cos(r), ax = Math.cos(r), az = -Math.sin(r); // out of the face, along it
    for (const s of [-1.1, 1.1]) {
      const px = x + ax * s - ox * 0.02, pz = z + az * s - oz * 0.02; // on the wall face (the clocks stand 2 cm off it)
      sb.box(KM.black(), 0.7, 1.3, 0.04, { x: px + ox * 0.01, y: ty + 1.85, z: pz + oz * 0.01 }, r, 1, false, false);
      for (let k = 0; k < 6; k++) sb.box(M.trim, 0.66, 0.05, 0.05, { x: px + ox * 0.045, y: ty + 1.33 + k * 0.21, z: pz + oz * 0.045 }, r, 1, false, false);
      sb.box(M.trim, 0.9, 0.1, 0.08, { x: px + ox * 0.03, y: ty + 2.55, z: pz + oz * 0.03 }, r, 1, false, false);
      sb.box(M.trim, 0.9, 0.08, 0.12, { x: px + ox * 0.05, y: ty + 1.16, z: pz + oz * 0.05 }, r, 1, false, false);
    }
  }
  const apex = ty + 0.35 + 6 + 1.0 + 3.4;
  const spire = new THREE.CylinderGeometry(0.05, 0.08, 1.6, 8); spire.translate(-64, apex + 0.6, -43);
  sb.add(spire, gilt, false, false);
  const ball = new THREE.SphereGeometry(0.2, 14, 10); ball.translate(-64, apex + 0.35, -43);
  sb.add(ball, gilt, false, false);
  sb.box(gilt, 1.1, 0.06, 0.03, { x: -64.1, y: apex + 1.2, z: -43 }, 0.6, 1, false, false); // vane
  const tip = new THREE.ConeGeometry(0.1, 0.25, 4); tip.rotateZ(-Math.PI / 2); tip.applyMatrix4(new THREE.Matrix4().makeRotationY(0.6).setPosition(-64.1 + Math.cos(0.6) * 0.6, apex + 1.2, -43 - Math.sin(0.6) * 0.6));
  sb.add(tip, gilt, false, false);
  roofClutter(sb, ctx.rng, -84, -54, -70, -32, 7.55);
  roofClutter(sb, ctx.rng, -58, -54, -44, -32, 7.55);
  // archive door (2F corridor, x −49)
  const archiveDoorPos = new THREE.Vector3(-49, 3.6 + 1.15, -43);
  const mesh = new THREE.Mesh(worldBox(1.2, 2.3, 0.12, 1), M.darkSteel);
  mesh.position.copy(archiveDoorPos);
  mesh.castShadow = true;
  ctx.dyn.add(mesh);
  ctx.doors.push({ id: 'archive', mesh, box: new THREE.Box3().setFromCenterAndSize(archiveDoorPos, new THREE.Vector3(1.25, 2.3, 0.5)), open: false, requires: 'g:key_archive', slide: new THREE.Vector3(1.25, 0, 0) });
  sb.box(M.redPaint, 1.4, 0.12, 0.2, { x: -49, y: 3.6 + 2.45, z: -43 }, 0, 1, false);
  sign(sb, 'ARCHIVE · RESTRICTED', { bg: '#7a1414', fg: '#ffffff' }, -49, 3.6 + 2.75, -43.12, Math.PI, 1.6, 0.3);

  // interiors — ground floor
  const G = 0.14, U = 3.6;
  office(ctx, { x0: -84, z0: -54, x1: -76, z1: -43, y: G }, hz);
  classroom(ctx, { x0: -76, z0: -54, x1: -64, z1: -43, y: G }, 'w', hz);
  classroom(ctx, { x0: -64, z0: -54, x1: -54, z1: -43, y: G }, 'e', hz);
  storage(ctx, { x0: -54, z0: -54, x1: -44, z1: -43, y: G }, hz, 1);
  // lobby: reception desk, benches, notice posters
  sb.box(M.darkWood, 3.2, 1.05, 0.7, { x: -71, y: G + 0.52, z: -40 }, 0, 1);
  sb.box(M.white, 3.3, 0.04, 0.8, { x: -71, y: G + 1.07, z: -40 }, 0, 1, false);
  ctx.lootAt('drawer', hz, -73.5, -41.2, Math.PI, G);
  ctx.prop('Sofa_01', -66, -33.0, Math.PI, G);
  ctx.prop('korean_fire_extinguisher_01', -60.5, -32.6, Math.PI, G, 1, false);
  office(ctx, { x0: -58, z0: -43, x1: -44, z1: -32, y: G }, hz, 2);
  // upper floor
  office(ctx, { x0: -84, z0: -54, x1: -76, z1: -43, y: U }, hz, 1);
  classroom(ctx, { x0: -76, z0: -54, x1: -64, z1: -43, y: U }, 'w', hz);
  classroom(ctx, { x0: -64, z0: -54, x1: -54, z1: -43, y: U }, 'e', hz);
  ctx.lootAt('safe', hz, -60, -53.2, 0, U);
  office(ctx, { x0: -54, z0: -54, x1: -44, z1: -43, y: U }, hz, 1);
  ctx.prop('Sofa_01', -70, -33.0, Math.PI, U);
  ctx.prop('GreenChair_01', -73, -35, Math.PI * 0.8, U, 1, false);
  office(ctx, { x0: -64, z0: -43, x1: -54, z1: -32, y: U }, hz, 1);
  // archive room
  const az = 'Archive';
  ctx.lootAt('archive', az, -46.2, -35, -Math.PI / 2, U);
  ctx.lootAt('safe', az, -52.6, -33.2, Math.PI, U);
  ctx.lootAt('filing', az, -45.5, -41.5, -Math.PI / 2, U);
  ctx.lootAt('filing', az, -53, -41.8, 0, U);
  bookshelf(sb, -50, U, -42.4, 0);
  ctx.prop('exterior_aircon_unit', -84.6, -48, -Math.PI / 2, 1.2, 1, false);
  ctx.prop('exterior_aircon_unit', -84.6, -38, -Math.PI / 2, 4.8, 1, false);
  ctx.prop('security_camera_01', -61, -31.6, Math.PI, 3.1, 1, false);
  ctx.prop('security_light', -84.4, -36, -Math.PI / 2, 2.8, 1, false);
  zone(ctx, 'hall', 'Academy Hall', -64, -43, 24, 3, [[-74, -38], [-50, -38], [-69, -44.6], [-49, -44.6], [-64, -26], [-88, -40], [-40, -42], [-79, -44.6, 3.75], [-69, -44.6, 3.75]], true);

  // plaza
  pave(ctx, M.plaza, -90, -30, -38, -7, 0.07, 2);
  for (const [x0, x1] of [[-90, -76], [-52, -38]]) {
    sb.box(hedgeMaterial(), x1 - x0, 0.9, 0.9, { x: (x0 + x1) / 2, y: 0.52, z: -29.4 }, 0, 1.5, true);
  }
  // fountain
  const fx = -64, fz = -19;
  const ring = new THREE.CylinderGeometry(4.2, 4.4, 0.6, 48, 1, true);
  ring.translate(fx, 0.37, fz);
  sb.add(ring, M.stone, true);
  const rim = new THREE.TorusGeometry(4.3, 0.18, 8, 48); rim.rotateX(Math.PI / 2); rim.translate(fx, 0.68, fz);
  sb.add(rim, M.stone, false);
  const basin = new THREE.CircleGeometry(4.2, 48); basin.rotateX(-Math.PI / 2); basin.translate(fx, 0.5, fz);
  const ripple = noiseNormalMap(128, 6, 2.0, 3);
  ripple.repeat.set(3, 3);
  sb.add(basin, new THREE.MeshPhysicalMaterial({ color: 0x1e3c40, roughness: 0.08, normalMap: ripple, normalScale: new THREE.Vector2(0.25, 0.25), clearcoat: 0.8, envMapIntensity: 1.1 }), false, false);
  const col = new THREE.CylinderGeometry(0.4, 0.6, 2.2, 20); col.translate(fx, 1.5, fz);
  sb.add(col, M.stone, true);
  const bowl = new THREE.CylinderGeometry(1.4, 0.5, 0.4, 24); bowl.translate(fx, 2.5, fz);
  sb.add(bowl, M.stone, false);
  // flags, benches, planters, bins
  const flags = [flagMaterial('#1d3f6e', '#b8f03c', 'LEXICON'), flagMaterial('#7a1414', '#f2c14e', 'ACADEMY'), flagMaterial('#203b2a', '#e8e6e0', 'HARBOR')];
  [-70, -64, -58].forEach((x, i) => flagPole(sb, ctx.dyn, x, 0.07, -27.5, flags[i], 11));
  for (const [x, z, r] of [[-76, -15, Math.PI / 2], [-52, -15, -Math.PI / 2], [-76, -23, Math.PI / 2], [-52, -23, -Math.PI / 2], [-64, -11, 0]] as const) bench(sb, x, 0.07, z, r);
  for (const [x, z] of [[-86, -10], [-42, -10], [-86, -26], [-42, -26]] as const) {
    sb.box(M.stone, 2.4, 0.6, 2.4, { x, y: 0.37, z }, 0, 1, true);
    ctx.trees.broad.push({ x, y: 0.67, z, s: 0.9 + ctx.rng() * 0.2 });
  }
  trashBin(sb, -70, 0.07, -10); trashBin(sb, -58, 0.07, -10);
  ctx.prop('street_lamp_01', -78, -18, 0, 0.07); ctx.prop('street_lamp_01', -50, -18, 0, 0.07);
}

// ------------------------------------------------------------------ Library
export function library(ctx: Ctx) {
  const { sb, M } = ctx;
  const z = 'Library';
  building(sb, {
    x0: -134, z0: -36, x1: -108, z1: -14, floors: 2, floorH: 4, ext: M.brick, int: M.plaster, floor: M.laminate, roof: M.slab, trim: M.trim,
    doors: [{ side: 'e', at: 11, w: 2.4, h: 2.8, canopy: true, steps: true, sign: { text: 'LIBRARY', style: { ...SIGN_LIGHT, sub: 'READ · REMEMBER · RETRIEVE' }, w: 4.2, h: 0.9 } }, { side: 'w', at: 6 }],
    windowEvery: 3.4, windowSill: 0.9, windowTop: 3.0,
    stair: { x0: -133.6, x1: -130.6, z0: -26, z1: -16 },
    style: { plinth: M.roughConcrete, band: M.trim, ceiling: M.ceiling, lights: true, gable: { axis: 'x', mat: M.roofTiles, pitch: 0.5 }, downpipes: true, facade: 'brick', quoins: true, accent: M.stone },
  });
  libraryStacks(ctx, { x0: -130, z0: -35.6, x1: -108.5, z1: -14.5, y: 0.14 }, z);
  libraryStacks(ctx, { x0: -130, z0: -35.6, x1: -108.5, z1: -14.5, y: 4.0 }, z);
  ctx.lootAt('computer', z, -132, -34, 0, 0.14);
  for (const [x, zz] of [[-104, -38], [-104, -12]] as const) ctx.trees.broad.push({ x, y: 0, z: zz, s: 1 });
  zone(ctx, 'library', 'Library', -121, -25, 18, 2, [[-126, -20], [-114, -30], [-104, -25], [-121, -10], [-120, -28, 4.15]]);
}

// ------------------------------------------------------------------ Cafeteria & parking & clinic
export function cafeteriaAndParking(ctx: Ctx) {
  const { sb, M } = ctx;
  building(sb, {
    x0: -88, z0: 10, x1: -62, z1: 32, floors: 1, floorH: 4.6, ext: M.yellowPlaster, int: M.plaster, floor: M.greyTiles, roof: M.slab, trim: M.darkTrim,
    doors: [{ side: 'n', at: 8, w: 2.4, h: 2.8, canopy: true, steps: true, sign: { text: 'CAFETERIA', style: { bg: '#b8401f', fg: '#ffffff', sub: 'BREAKFAST · LUNCH · VOCABULARY' }, w: 4.6, h: 0.95 } }, { side: 'e', at: 18 }],
    windowEvery: 0,
    glazing: [
      { side: 's', at: 6, w: 4, bottom: 0.5, top: 3.6 }, { side: 's', at: 13, w: 4, bottom: 0.5, top: 3.6 }, { side: 's', at: 20, w: 4, bottom: 0.5, top: 3.6 },
      { side: 'w', at: 6, w: 4, bottom: 0.5, top: 3.6 }, { side: 'w', at: 15, w: 4, bottom: 0.5, top: 3.6 }, { side: 'n', at: 17, w: 5, bottom: 0.5, top: 3.6 },
    ],
    style: { plinth: M.roughConcrete, coping: M.darkTrim, ceiling: M.ceiling, lights: true, downpipes: true, facade: 'modern', cornice: 'fascia' },
  });
  cafeteria(ctx, { x0: -87.6, z0: 10.4, x1: -62.4, z1: 31.6, y: 0.14 }, 'Cafeteria');
  roofClutter(sb, ctx.rng, -88, 10, -62, 32, 4.95);
  ctx.prop('exterior_aircon_unit', -61.6, 26, Math.PI / 2, 0.06);
  for (let i = 0; i < 3; i++) bagP(sb, ctx.rng, -61 + ctx.rng(), 0.06, 14 + i * 0.7);
  zone(ctx, 'cafeteria', 'Cafeteria', -75, 21, 16, 1, [[-80, 16], [-68, 26], [-75, 36], [-60, 20]]);

  // parking lot
  pave(ctx, M.asphalt, -58, 8, -30, 28, 0.05, 5);
  const styles: CarStyle[] = ['sedan', 'hatch', 'suv', 'van', 'pickup', 'sedan', 'sedan'];
  for (let i = 0; i < 9; i++) {
    const x = -55.5 + i * 3.0;
    for (const [zz, rot] of [[12.2, Math.PI / 2], [23.8, -Math.PI / 2]] as const) {
      roadLine(sb, x - 1.5, zz - 2.6, x - 1.5, zz + 2.6, 0.06, 0.1, 0xeeeeea);
      if (ctx.rng() < 0.7) {
        if (ctx.rng() < 0.12) ctx.prop('covered_car', x, zz, rot, 0.05);
        else {
          car(sb, ctx.rng, x, 0.05, zz, rot + (ctx.rng() - 0.5) * 0.06, pick(ctx.rng, styles));
          if (ctx.rng() < 0.25) ctx.lootAt('car', 'Parking Lot', x, zz + (rot > 0 ? -2.4 : 2.4), 0, 0.05);
        }
      }
    }
  }
  zone(ctx, 'parking', 'Parking Lot', -44, 18, 14, 1, [[-56, 18], [-32, 18], [-44, 30]]);

  // clinic
  building(sb, {
    x0: -26, z0: 26, x1: -12, z1: 40, floors: 1, floorH: 3.6, ext: M.plasterExt, int: M.plaster, floor: M.greyTiles, roof: M.slab, trim: M.trim,
    doors: [{ side: 'n', at: 7, w: 1.8, canopy: true, steps: true, sign: { text: '+  CLINIC', style: { bg: '#ffffff', fg: '#c01d1d' }, w: 3.2, h: 0.7 } }, { side: 'e', at: 6 }], windowEvery: 3.4,
    partitions: [{ x0: -26, z0: 32, x1: -12, z1: 32, doors: [3, 10] }],
    style: { plinth: M.roughConcrete, band: M.redPaint, coping: M.trim, ceiling: M.ceiling, lights: true, facade: 'modern', cornice: 'fascia' },
  });
  clinicWard(ctx, { x0: -25.6, z0: 32.2, x1: -12.4, z1: 39.6, y: 0.14 }, 'Clinic');
  office(ctx, { x0: -25.6, z0: 26.4, x1: -12.4, z1: 31.8, y: 0.14 }, 'Clinic', 1);
  car(sb, ctx.rng, -8.5, 0.05, 33, 0, 'van', 0xf2f2ee);
  sb.box(M.redPaint, 3.4, 0.25, 0.02, { x: -8.5, y: 1.0, z: 33.99 }, 0, 1, false);
  zone(ctx, 'clinic', 'Clinic', -19, 33, 14, 1, [[-22, 24], [-10, 36], [-19, 44]]);
}

// ------------------------------------------------------------------ Dormitory
export function dormitory(ctx: Ctx) {
  const { sb, M } = ctx;
  const z = 'Dormitory';
  const x0 = -84, x1 = -48, z0 = 42, z1 = 62, H = 3.3;
  const parts = [];
  for (const f of [0, 1]) {
    parts.push({ x0: -80, z0, x1: -80, z1, doors: [10], floor: f });
    parts.push({ x0: -80, z0: 50.8, x1, z1: 50.8, doors: [2, 6, 10, 14, 18, 22, 26, 30], floor: f });
    parts.push({ x0: -80, z0: 53.2, x1, z1: 53.2, doors: [2, 6, 10, 14, 18, 22, 26, 30], floor: f });
    for (let x = -76; x < x1; x += 4) {
      parts.push({ x0: x, z0, x1: x, z1: 50.8, floor: f });
      parts.push({ x0: x, z0: 53.2, x1: x, z1, floor: f });
    }
  }
  building(sb, {
    x0, z0, x1, z1, floors: 2, floorH: H, ext: M.beige, int: M.plaster, floor: M.laminate, roof: M.slab, trim: M.trim,
    doors: [{ side: 'w', at: 16.5, w: 1.8, canopy: true, steps: true, sign: { text: 'DORMITORY', style: SIGN_LIGHT, w: 3.6, h: 0.7 } }, { side: 'e', at: 10, w: 1.6 }],
    partitions: parts, windowEvery: 4, windowSill: 0.9, windowTop: 2.3,
    stair: { x0: -83.8, x1: -81.4, z0: 44, z1: 56 },
    style: { plinth: M.roughConcrete, band: M.trim, coping: M.trim, ceiling: M.ceiling, lights: true, downpipes: true, facade: 'classic', cornice: 'fascia', quoins: true, accent: M.stone },
  });
  // balconies on the south facade (upper floor)
  for (let x = -78; x < x1; x += 4) {
    sb.box(M.slab, 2.6, 0.18, 1.3, { x, y: H + 0.05, z: z1 + 0.8 }, 0, 2);
    sb.box(M.railing, 2.6, 1.0, 0.05, { x, y: H + 0.6, z: z1 + 1.43 }, 0, 1, true);
    for (const s of [-1, 1]) sb.box(M.railing, 0.05, 1.0, 1.3, { x: x + s * 1.3, y: H + 0.6, z: z1 + 0.8 }, 0, 1, true);
  }
  for (const f of [0, 1]) {
    const y = f * H + 0.14 - (f ? 0.14 : 0);
    for (let x = -80; x < x1 - 0.1; x += 4) {
      dormRoom(ctx, { x0: x + 0.1, z0: z0 + 0.2, x1: x + 3.9, z1: 50.7, y }, z, 's');
      dormRoom(ctx, { x0: x + 0.1, z0: 53.3, x1: x + 3.9, z1: z1 - 0.2, y }, z, 'n');
    }
  }
  roofClutter(sb, ctx.rng, x0, z0, x1, z1, 2 * H + 0.35);
  zone(ctx, 'dorm', 'Dormitory', -66, 52, 22, 2, [[-76, 52], [-56, 52], [-88, 50], [-66, 66], [-70, 52, H + 0.15]]);
}

// ------------------------------------------------------------------ Construction site
export function constructionSite(ctx: Ctx) {
  const { sb, M } = ctx;
  const z = 'Construction Site';
  pave(ctx, M.gravel, -148, 10, -110, 48, 0.04, 4);
  // concrete frame: 4×4 bays of 6 m, three levels
  const fx0 = -144, fz0 = 16, bays = 4, bay = 6, lh = 3.4;
  for (let i = 0; i <= bays; i++) for (let j = 0; j <= bays; j++) {
    const h = i === bays && j > 1 ? lh * 2 : lh * 3;
    sb.box(M.roughConcrete, 0.5, h, 0.5, { x: fx0 + i * bay, y: h / 2, z: fz0 + j * bay }, 0, 1.5);
  }
  for (let l = 1; l <= 3; l++) {
    const y = l * lh;
    // slabs with a stair opening in the NW bay; top level only partly cast
    sb.box(M.roughConcrete, 3.3, 0.3, bay, { x: fx0 + 4.35, y: y - 0.15, z: fz0 + bay / 2 }, 0, 2); // beside the stair hole
    sb.box(M.roughConcrete, 2.7, 0.3, 0.9, { x: fx0 + 1.35, y: y - 0.15, z: fz0 + 0.45 }, 0, 2); // landing
    for (let i = 0; i < bays; i++) for (let j = 0; j < bays; j++) {
      if (i === 0 && j === 0) continue;
      if (l === 3 && (i + j) % 3 === 0) continue;
      sb.box(M.roughConcrete, bay, 0.3, bay, { x: fx0 + i * bay + bay / 2, y: y - 0.15, z: fz0 + j * bay + bay / 2 }, 0, 2); // abutting, not overlapping
    }
    // edge beams
    for (let i = 0; i < bays; i++) for (const zz of [fz0, fz0 + bays * bay]) sb.box(M.roughConcrete, bay, 0.45, 0.35, { x: fx0 + i * bay + bay / 2, y: y - 0.3, z: zz }, 0, 1.5, false);
    // switch-back stairs in the NW bay
    // flight rises southward from the landing so it arrives on the full slab of the next bay
    stairs(sb, M.roughConcrete, fx0 + 0.2, fx0 + 2.5, fz0 + 0.9, fz0 + bay + 0.02, y - lh, y);
    // edge protection railings
    const W = bays * bay;
    for (const [ax, az, bx2, bz2] of [[fx0, fz0, fx0 + W, fz0], [fx0, fz0 + W, fx0 + W, fz0 + W], [fx0, fz0, fx0, fz0 + W], [fx0 + W, fz0, fx0 + W, fz0 + W]]) {
      const len = Math.hypot(bx2 - ax, bz2 - az), rot = -Math.atan2(bz2 - az, bx2 - ax);
      for (const hh of [0.5, 1.0]) sb.box(KM.yellow(), len, 0.05, 0.05, { x: (ax + bx2) / 2, y: y + hh, z: (az + bz2) / 2 }, rot, 1, false);
      sb.colliderBox(len, 1.1, 0.1, new THREE.Matrix4().makeRotationY(rot).setPosition((ax + bx2) / 2, y + 0.55, (az + bz2) / 2));
    }
  }
  // part-built block walls on the ground floor
  for (let i = 0; i < bays; i++) if (i !== 1) sb.box(M.factoryBrick, bay - 0.5, 1.2 + ctx.rng() * 1.6, 0.25, { x: fx0 + i * bay + bay / 2, y: 0.9, z: fz0 + bays * bay }, 0, 2);
  // scaffolding on the east face
  const sx = fx0 + bays * bay + 1.2;
  const tube = KM.galv();
  for (let j = 0; j <= 8; j++) for (const dx of [0, 1.1]) {
    const g = new THREE.CylinderGeometry(0.03, 0.03, 9.6, 6); g.translate(sx + dx, 4.8, fz0 + j * 3);
    sb.add(g, tube, false);
  }
  for (let l = 1; l <= 3; l++) {
    sb.box(M.planks, 1.2, 0.05, bays * bay, { x: sx + 0.55, y: l * 3.2, z: fz0 + (bays * bay) / 2 }, 0, 1.5, true);
    sb.box(tube, 0.04, 0.04, bays * bay, { x: sx + 1.1, y: l * 3.2 + 1.0, z: fz0 + (bays * bay) / 2 }, 0, 1, false);
  }
  // tower crane
  const cx = -116, cz = 44, mh = 34;
  for (const [dx, dz] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]]) sb.box(M.yellow, 0.16, mh, 0.16, { x: cx + dx, y: mh / 2, z: cz + dz }, 0, 1, true);
  for (let y = 2; y < mh; y += 2) {
    sb.box(M.yellow, 1.7, 0.08, 0.08, { x: cx, y, z: cz - 0.8 }, 0, 1, false);
    sb.box(M.yellow, 1.7, 0.08, 0.08, { x: cx, y, z: cz + 0.8 }, 0, 1, false);
    sb.box(M.yellow, 0.08, 0.08, 1.7, { x: cx - 0.8, y, z: cz }, 0, 1, false);
    sb.box(M.yellow, 0.08, 0.08, 1.7, { x: cx + 0.8, y, z: cz }, 0, 1, false);
  }
  const jibRot = -0.6;
  const jm = new THREE.Matrix4().makeRotationY(jibRot).setPosition(cx, mh + 0.8, cz);
  const at = (lx: number) => new THREE.Vector3(lx, 0, 0).applyMatrix4(jm);
  for (let lx = -12; lx < 40; lx += 2) {
    const p = at(lx + 1);
    sb.box(M.yellow, 2, 0.12, 0.12, { x: p.x, y: mh + 0.4, z: p.z }, jibRot, 1, false);
    sb.box(M.yellow, 2, 0.12, 0.12, { x: p.x, y: mh + 1.6, z: p.z }, jibRot, 1, false);
    sb.box(M.yellow, 0.1, 1.2, 0.1, { x: at(lx).x, y: mh + 1.0, z: at(lx).z }, jibRot, 1, false);
  }
  const cw = at(-10);
  sb.box(M.roughConcrete, 3, 2, 2, { x: cw.x, y: mh - 0.4, z: cw.z }, jibRot, 1, false); // counterweight
  sb.box(M.white, 2, 2, 2, { x: cx, y: mh - 1.2, z: cz + 1.6 }, 0, 1, false); // cab
  const hook = at(24);
  const cable = new THREE.CylinderGeometry(0.02, 0.02, 18, 4); cable.translate(hook.x, mh - 8.6, hook.z);
  sb.add(cable, KM.black(), false);
  sb.box(M.redPaint, 0.6, 0.6, 0.6, { x: hook.x, y: mh - 17.8, z: hook.z }, 0, 1, false);
  // site clutter, office cabin, toilets, hoarding
  container(sb, M.containers[8], M.planks, -140, 0.05, 44.5, 0, { open: false, brand: undefined });
  sb.box(KM.glassDark(), 1.4, 0.8, 0.04, { x: -140, y: 1.6, z: 43.26 }, 0, 1, false);
  for (const xx of [-131, -129.8]) sb.box(M.bluePaint, 1.1, 2.2, 1.1, { x: xx, y: 1.15, z: 45.5 }, 0, 1, true);
  for (let i = 0; i < 6; i++) pallet(sb, ctx.rng, -118 + (i % 3) * 1.6, 0.05, 14 + Math.floor(i / 3) * 1.6, ctx.rng() * 0.3, ctx.rng() < 0.6);
  for (let i = 0; i < 10; i++) ctx.prop('cement_bag', -122 + ctx.rng() * 3, 20 + ctx.rng() * 3, ctx.rng() * 6, 0.05 + Math.floor(i / 5) * 0.18, 1, false);
  for (let i = 0; i < 12; i++) {
    const g = new THREE.CylinderGeometry(0.016, 0.016, 6, 5); g.rotateZ(Math.PI / 2); g.translate(-125, 0.12 + (i % 3) * 0.04, 38 + Math.floor(i / 3) * 0.05);
    sb.add(g, M.rust, false);
  }
  for (let i = 0; i < 4; i++) jersey(sb, -112, 0.04, 12 + i * 2.2, Math.PI / 2, 0xd8d0c0);
  ctx.lootAt('toolbox', z, -120, 26, 0.3, 0.04);
  ctx.lootAt('crate', z, -134, 22, 0, 3.4);
  ctx.lootAt('toolbox', z, -126, 34, 1.2, 6.8);
  ctx.lootAt('weaponcrate', z, -141, 42.2, 0, 0.05);
  zone(ctx, 'construction', 'Construction Site', -130, 30, 20, 2, [[-140, 20], [-122, 28], [-116, 18], [-138, 36, 3.55], [-128, 24, 6.95]]);
}

// ------------------------------------------------------------------ Workshop & sports field
export function workshopAndSports(ctx: Ctx) {
  const { sb, M } = ctx;
  building(sb, {
    x0: -128, z0: 54, x1: -110, z1: 68, floors: 1, floorH: 4.2, ext: M.factoryBrick, int: M.paintedConcrete, floor: M.slab, roof: M.rustSheet, trim: M.darkTrim,
    doors: [{ side: 'e', at: 7, w: 3.4, h: 3.2 }, { side: 'n', at: 4 }], windowEvery: 3.6, windowSill: 1.6, windowTop: 3.0,
    style: { plinth: M.roughConcrete, gable: { axis: 'z', mat: M.rustSheet, pitch: 0.32 }, lights: true, facade: 'industrial' },
  });
  ctx.prop('rollershutter_door', -109.8, 61, Math.PI / 2, 3.2, 1.1, false);
  sign(sb, 'WORKSHOP', { bg: '#2b2f33', fg: '#f2c14e' }, -109.82, 3.7, 61, Math.PI / 2, 3.0, 0.6);
  storage(ctx, { x0: -127.6, z0: 54.4, x1: -110.4, z1: 67.6, y: 0.14 }, 'Workshop', 2);
  ctx.prop('bench_vice_01', -126, 60, Math.PI / 2, 0.95, 1, false);
  sb.box(M.darkWood, 0.8, 0.9, 3.2, { x: -126.6, y: 0.59, z: 61 }, 0, 1);
  ctx.prop('drill_press_01', -126.5, 64.5, Math.PI / 2, 0.14);
  ctx.prop('tool_cart', -118, 66.6, Math.PI, 0.14);
  ctx.prop('portable_welding_cart', -113, 56, 0.4, 0.14);
  ctx.lootAt('weaponcrate', 'Workshop', -122, 58, 0, 0.14);
  zone(ctx, 'workshop', 'Workshop', -119, 61, 14, 1, [[-122, 58], [-114, 64], [-106, 60], [-119, 50]]);

  // sports field
  const [x0, z0, x1, z1] = SPORTS_FIELD;
  pave(ctx, M.redSand, x0, z0, x1, z1, 0.05, 4);
  // the pitch stands 4 cm proud of the track, its markings sit on it with a depth offset
  ctx.sb.box(M.grassField, x1 - x0 - 12, 0.04, z1 - z0 - 12, { x: (x0 + x1) / 2, y: 0.07, z: (z0 + z1) / 2 }, 0, 4, false, false);
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, fw = x1 - x0 - 16, fl = z1 - z0 - 16;
  const W = 0xf2f2ee;
  roadLine(sb, cx - fw / 2, cz - fl / 2, cx + fw / 2, cz - fl / 2, 0.092, 0.12, W);
  roadLine(sb, cx - fw / 2, cz + fl / 2, cx + fw / 2, cz + fl / 2, 0.092, 0.12, W);
  roadLine(sb, cx - fw / 2, cz - fl / 2, cx - fw / 2, cz + fl / 2, 0.092, 0.12, W);
  roadLine(sb, cx + fw / 2, cz - fl / 2, cx + fw / 2, cz + fl / 2, 0.092, 0.12, W);
  roadLine(sb, cx - fw / 2, cz, cx + fw / 2, cz, 0.092, 0.12, W);
  const circ = new THREE.RingGeometry(6.6, 6.75, 48); circ.rotateX(-Math.PI / 2); circ.translate(cx, 0.092, cz);
  sb.add(circ, lineMaterial(W), false, false);
  for (let l = 1; l < 6; l++) {
    roadLine(sb, x0 + 0.5, z0 + l, x1 - 0.5, z0 + l, 0.075, 0.06, W);
    roadLine(sb, x0 + 0.5, z1 - l, x1 - 0.5, z1 - l, 0.075, 0.06, W);
  }
  for (const zz of [cz - fl / 2, cz + fl / 2]) {
    for (const s of [-1, 1]) { const g = new THREE.CylinderGeometry(0.06, 0.06, 2.44, 8); g.translate(cx + s * 3.66, 1.28, zz); sb.add(g, M.white, true); }
    const bar = new THREE.CylinderGeometry(0.06, 0.06, 7.32, 8); bar.rotateZ(Math.PI / 2); bar.translate(cx, 2.48, zz); sb.add(bar, M.white, false);
  }
  // bleachers along the west side
  for (let r = 0; r < 5; r++) sb.box(M.paintedConcrete, 0.9, 0.45 + r * 0.45, 30, { x: x0 - 1 - r * 0.9, y: (0.45 + r * 0.45) / 2, z: cz }, 0, 2, true);
  for (let r = 0; r < 5; r++) sb.box(r % 2 ? M.bluePaint : M.white, 0.6, 0.08, 30, { x: x0 - 1 - r * 0.9, y: 0.49 + r * 0.45, z: cz }, 0, 1, false);
  // floodlight masts
  for (const [x, zz] of [[x0 - 2, z0 - 2], [x1 + 2, z0 - 2], [x0 - 2, z1 + 2], [x1 + 2, z1 + 2]] as const) {
    const g = new THREE.CylinderGeometry(0.18, 0.3, 18, 10); g.translate(x, 9, zz); sb.add(g, KM.galv(), true);
    sb.box(KM.frame(), 2.6, 1.4, 0.3, { x, y: 18.4, z: zz }, Math.atan2(cx - x, cz - zz) + Math.PI / 2, 1, false);
  }
  container(sb, M.containers[1], M.planks, x1 + 4, 0.05, z0 + 6, Math.PI / 2, { open: true, brand: 3 });
  ctx.lootAt('crate', 'Sports Field', x1 + 4, z0 + 6, 0, 0.18); // on the container floor (base 0.05 + 0.13)
  ctx.bareRect(x0 - 6, z0 - 3, x1 + 7, z1 + 3);
  for (let i = 0; i < 8; i++) ctx.trees.broad.push({ x: x0 - 8 - ctx.rng() * 4, y: 0, z: z0 + i * 7, s: 0.85 + ctx.rng() * 0.3 });
  zone(ctx, 'sports', 'Sports Field', cx, cz, 30, 1, [[cx, z0 + 4], [cx, z1 - 4], [x0 - 3, cz], [x1 + 4, z0 + 6]]);
  void flat;
}
