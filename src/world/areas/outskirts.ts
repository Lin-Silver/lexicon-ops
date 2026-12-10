import * as THREE from 'three';
import type { Ctx } from '../ctx';
import { building } from '../structures';
import { pave } from './roads';
import { fence, jersey, truck, container, sign, roofClutter, pallet, KM } from '../kit';
import { office, storage, barracksBunks } from '../furnish';
import { pick } from '../../core/rng';
import { BASE } from '../terrain';
import { rock, shrub } from '../props';
import { isBuilt } from '../layout';
import { canvasTexture } from '../../render/materials';
import { storageTank } from './fringe';

/** Monitor face of the uplink console: green terminal text, offline or online. */
function uplinkScreen(online: boolean) {
  const tex = canvasTexture(512, (c, s) => {
    c.fillStyle = '#020c06';
    c.fillRect(0, 0, s, s);
    c.font = 'bold 34px monospace';
    c.fillStyle = '#5dff8f';
    const lines = online
      ? ['LEXICON OPS // UPLINK 2.3', '', '> PASSCODE ACCEPTED', '> CHANNEL ........ OPEN', '> EXTRACTION ... ONLINE', '', 'Helicopter inbound:', 'RADIO TOWER LANDING']
      : ['LEXICON OPS // UPLINK 2.3', '', '> LINK STATUS .. OFFLINE', '> SIGNAL ........ 12%', '', 'ENTER ACCESS PASSCODE:', '> _'];
    lines.forEach((l, i) => c.fillText(l, 26, 70 + i * 54));
    for (let y = 0; y < s; y += 4) { c.fillStyle = 'rgba(0,0,0,0.25)'; c.fillRect(0, y, s, 2); }
  });
  return new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 1.6, roughness: 0.25 });
}

const zone = (ctx: Ctx, id: string, name: string, cx: number, cz: number, radius: number, guards: number, pts: [number, number, number?][]) =>
  ctx.zones.push({ id, name, center: new THREE.Vector3(cx, 0, cz), radius, guards, points: pts.map(([x, z, y]) => new THREE.Vector3(x, y ?? ctx.ground(x, z) + 0.15, z)) });

/** North checkpoint, security HQ and the truck park. */
export function northGate(ctx: Ctx) {
  const { sb, M } = ctx;
  // checkpoint booth & barrier
  building(sb, { x0: 27, z0: -145, x1: 31, z1: -140, floors: 1, floorH: 3, ext: M.plasterExt, int: M.plaster, floor: M.greyTiles, roof: M.slab, trim: M.darkTrim, doors: [{ side: 's', at: 2 }], windowEvery: 1.8, windowSill: 1.0, windowTop: 2.3, style: { band: M.redPaint, coping: M.darkTrim, facade: 'modern', cornice: 'fascia' } });
  sb.box(M.slab, 9, 0.35, 7, { x: 29, y: 3.6, z: -142.5 }, 0, 2, false);
  for (const s of [-1, 1]) { const g = new THREE.CylinderGeometry(0.15, 0.15, 3.4, 10); g.translate(29 + s * 4, 1.7, -146); sb.add(g, M.white, true); }
  // barrier arm with red/white stripes
  for (let i = 0; i < 8; i++) sb.box(i % 2 ? M.redPaint : M.white, 0.9, 0.12, 0.12, { x: 16.5 + i * 0.9, y: 1.05, z: -147 }, 0, 1, false);
  sb.box(M.darkSteel, 0.4, 1.1, 0.4, { x: 24.3, y: 0.55, z: -147 }, 0, 1, true);
  for (const x of [8, 10.5, 29.5, 32]) jersey(sb, x, 0.03, -147, 0);
  sign(sb, 'NORTH GATE · CHECKPOINT', { bg: '#7a1414', fg: '#ffffff', sub: 'STOP · SHOW YOUR VOCABULARY' }, 29, 4.3, -138.95, 0, 4.4, 1.0);
  ctx.lootAt('drawer', 'North Gate', 29, -143.5, 0, 0.14);
  ctx.prop('security_camera_02', 30.8, -139.8, 0, 2.6, 1, false);
  zone(ctx, 'gate', 'North Gate', 20, -138, 18, 2, [[14, -136], [26, -134], [20, -126], [34, -140]]);

  // security HQ
  building(sb, {
    x0: -16, z0: -138, x1: 8, z1: -122, floors: 1, floorH: 3.6, ext: M.paintedConcrete, int: M.plaster, floor: M.greyTiles, roof: M.slab, trim: M.darkTrim,
    doors: [{ side: 's', at: 12, w: 1.8, canopy: true, steps: true, sign: { text: 'SECURITY', style: { bg: '#1d2a3a', fg: '#ffffff', sub: 'LEXICON ACADEMY · PORT POLICE' }, w: 4, h: 0.9 } }, { side: 'e', at: 8 }], windowEvery: 3.2,
    partitions: [{ x0: -16, z0: -130, x1: 8, z1: -130, doors: [4, 12, 20] }, { x0: -4, z0: -138, x1: -4, z1: -130, doors: [4] }],
    style: { plinth: M.roughConcrete, band: M.darkTrim, coping: M.darkTrim, ceiling: M.ceiling, lights: true, downpipes: true, facade: 'modern', cornice: 'fascia' },
  });
  office(ctx, { x0: -15.6, z0: -137.6, x1: -4.2, z1: -130.2, y: 0.14 }, 'Security HQ', 2);
  storage(ctx, { x0: -3.8, z0: -137.6, x1: 7.6, z1: -130.2, y: 0.14 }, 'Security HQ', 1);
  ctx.lootAt('weaponcrate', 'Security HQ', 6, -124, Math.PI, 0.14);
  ctx.lootAt('safe', 'Security HQ', -15.2, -127, Math.PI / 2, 0.14);
  ctx.lootAt('locker', 'Security HQ', -10, -122.6, Math.PI, 0.14);
  ctx.lootAt('locker', 'Security HQ', -8.8, -122.6, Math.PI, 0.14);
  // radio mast on the roof
  const mast = new THREE.CylinderGeometry(0.06, 0.12, 9, 6); mast.translate(4, 3.95 + 4.5, -134); sb.add(mast, KM.galv(), false);
  roofClutter(sb, ctx.rng, -16, -138, 8, -122, 3.95);
  zone(ctx, 'security', 'Security HQ', -4, -130, 16, 2, [[-10, -126], [4, -134], [-4, -118], [10, -126]]);

  // truck park
  pave(ctx, M.asphalt, -44, -144, -18, -108, 0.05, 5);
  truck(sb, ctx.rng, -31, 0.05, -138, Math.PI / 2, true, (x, y, z, r) => container(sb, pick(ctx.rng, M.containers), M.planks, x, y, z, r, { brand: 1 }));
  truck(sb, ctx.rng, -37, 0.05, -138, Math.PI / 2, true, (x, y, z, r) => container(sb, pick(ctx.rng, M.containers), M.planks, x, y, z, r, { brand: 5, open: true }));
  truck(sb, ctx.rng, -25, 0.05, -120, -Math.PI / 2, false);
  ctx.lootAt('car', 'Truck Park', -37, -126, 0, 0.05);
}

/** Barracks and the fuel depot in the north-west. */
export function barracksAndDepot(ctx: Ctx) {
  const { sb, M } = ctx;
  building(sb, {
    x0: -124, z0: -82, x1: -104, z1: -68, floors: 1, floorH: 3.4, ext: M.brick, int: M.plaster, floor: M.greyTiles, roof: M.slab, trim: M.trim,
    doors: [{ side: 'e', at: 7, canopy: true, steps: true, sign: { text: 'BARRACKS', style: { bg: '#2b3a22', fg: '#e8e6e0' }, w: 2.8, h: 0.6 } }, { side: 's', at: 4 }], windowEvery: 3.4,
    partitions: [{ x0: -114, z0: -82, x1: -114, z1: -68, doors: [7] }],
    style: { plinth: M.roughConcrete, band: M.trim, coping: M.trim, ceiling: M.ceiling, lights: true, gable: { axis: 'x', mat: M.roofSlate, pitch: 0.45 }, facade: 'brick', quoins: true, accent: M.stone },
  });
  barracksBunks(ctx, { x0: -123.6, z0: -81.6, x1: -114.4, z1: -68.4, y: 0.14 }, 'Barracks');
  storage(ctx, { x0: -113.6, z0: -81.6, x1: -104.4, z1: -68.4, y: 0.14 }, 'Barracks', 1);
  ctx.lootAt('weaponcrate', 'Barracks', -106, -80, 0, 0.14);
  ctx.lootAt('medbox', 'Barracks', -112.8, -69.5, Math.PI, 0.14);
  zone(ctx, 'barracks', 'Barracks', -114, -75, 16, 2, [[-118, -64], [-108, -86], [-100, -75], [-114, -75]]);

  // fuel depot: tanks with ladders, pipe runs and a fence
  const tanks: [number, number, number][] = [[-134, -128, 6.5], [-116, -134, 6], [-126, -112, 5]];
  for (const [x, z, r] of tanks) {
    storageTank(ctx, x, z, r, 9);
    // hazard band and product label on the side facing the road
    const band = new THREE.CylinderGeometry(r + 0.02, r + 0.02, 0.5, 48, 1, true, Math.PI * 0.15, Math.PI * 0.7);
    band.translate(x, 4.6, z);
    sb.add(band, M.redPaint, false, false);
  }
  for (const zz of [-120, -118.8]) {
    const p = new THREE.CylinderGeometry(0.18, 0.18, 30, 10); p.rotateZ(Math.PI / 2); p.translate(-125, 0.8, zz); sb.add(p, M.yellow, false);
  }
  for (let x = -138; x < -112; x += 4) sb.box(M.roughConcrete, 0.4, 0.8, 2.2, { x, y: 0.4, z: -119.4 }, 0, 1, true);
  fence(sb, ctx.ground, -146, -146, -102, -146);
  fence(sb, ctx.ground, -102, -146, -102, -104);
  fence(sb, ctx.ground, -146, -104, -112, -104);
  ctx.lootAt('toolbox', 'Fuel Depot', -110, -110, 0.4, 0.05);
  ctx.lootAt('crate', 'Fuel Depot', -140, -108, 0.2, 0.05);
  ctx.prop('propane_tank', -106, -126, 0); ctx.prop('portable_generator', -108, -118, 1);
  for (let i = 0; i < 4; i++) pallet(sb, ctx.rng, -142 + i * 1.5, ctx.ground(-142, -142) + 0.02, -142, 0, true);
  zone(ctx, 'depot', 'Fuel Depot', -124, -124, 20, 1, [[-110, -112], [-140, -140], [-130, -106]]);
}

/** Radio tower on the western hill (conditional extraction) — lattice mast and uplink hut. */
export function radioTower(ctx: Ctx) {
  const { sb, M } = ctx;
  const tx = -172, tz = 45, ty = ctx.ground(tx, tz);
  const H = 34;
  const legs: [number, number][] = [[-1.7, -1.7], [1.7, -1.7], [-1.7, 1.7], [1.7, 1.7]];
  const taper = (y: number) => 1 - (y / H) * 0.7;
  for (const [dx, dz] of legs) {
    const g = new THREE.CylinderGeometry(0.09, 0.14, H, 6);
    g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-dz * 0.0105, 0, dx * 0.0105)));
    g.translate(tx + dx * 0.65, ty + H / 2, tz + dz * 0.65);
    sb.add(g, M.redPaint, true);
  }
  for (let y = 2; y < H; y += 2.5) {
    const k = taper(y) * 1.7;
    const mat = Math.floor(y / 5) % 2 ? M.redPaint : M.white;
    for (const [ax, az, bx, bz] of [[-k, -k, k, -k], [k, -k, k, k], [k, k, -k, k], [-k, k, -k, -k]]) {
      const len = Math.hypot(bx - ax, bz - az);
      sb.box(mat, len, 0.07, 0.07, { x: tx + (ax + bx) / 2, y: ty + y, z: tz + (az + bz) / 2 }, -Math.atan2(bz - az, bx - ax), 1, false);
      // diagonal brace
      const d = new THREE.BoxGeometry(0.05, 2.9, 0.05);
      d.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0, -Math.atan2(bz - az, bx - ax), 0.7)).setPosition(tx + (ax + bx) / 2, ty + y + 1.25, tz + (az + bz) / 2));
      sb.add(d, mat, false, false);
    }
  }
  for (const [y, s] of [[22, 1.0], [28, 0.8]] as const) { const dish = new THREE.CylinderGeometry(s, s * 0.6, 0.3, 20); dish.rotateZ(Math.PI / 2); dish.translate(tx + 1.2, ty + y, tz); sb.add(dish, M.white, false); }
  const glow = new THREE.Mesh(new THREE.SphereGeometry(0.35, 12, 8), new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff2a1a, emissiveIntensity: 8 }));
  glow.position.set(tx, ty + H + 0.4, tz);
  glow.name = 'towerGlow';
  ctx.dyn.add(glow);
  building(sb, { x0: tx + 4, z0: tz - 3, x1: tx + 10, z1: tz + 3, base: ty, floors: 1, floorH: 3, ext: M.concreteWall, int: M.plaster, floor: M.greyTiles, roof: M.slab, trim: M.darkTrim, doors: [{ side: 'e', at: 3 }], windowEvery: 3, style: { coping: M.darkTrim, plinth: M.roughConcrete, facade: 'modern', cornice: 'fascia' } });
  sign(sb, 'UPLINK STATION', { bg: '#1d2a3a', fg: '#b8f03c' }, tx + 10.17, ty + 2.6, tz - 1.6, Math.PI / 2, 2.2, 0.45);
  // uplink console: cabinet, slanted keyboard deck and a monitor showing the link status
  const cx = tx + 6, cz = tz - 2.2, top = ty + 0.14 + 0.95;
  sb.box(M.darkSteel, 1.2, 0.95, 0.6, { x: cx, y: ty + 0.14 + 0.475, z: cz }, 0, 1);
  const deck = new THREE.BoxGeometry(1.1, 0.05, 0.3);
  deck.applyMatrix4(new THREE.Matrix4().makeRotationX(0.32).setPosition(cx, top + 0.05, cz + 0.13));
  sb.add(deck, M.darkTrim, false);
  for (let k = 0; k < 3; k++) sb.box(M.darkSteel, 0.9 - k * 0.12, 0.012, 0.06, { x: cx, y: top + 0.085 - k * 0.02, z: cz + 0.06 + k * 0.07 }, 0, 1, false);
  sb.box(M.darkSteel, 0.92, 0.58, 0.08, { x: cx, y: top + 0.42, z: cz - 0.16 }, 0, 1, false); // monitor housing
  sb.box(M.darkSteel, 0.12, 0.14, 0.08, { x: cx, y: top + 0.07, z: cz - 0.18 }, 0, 1, false); // stand
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.82, 0.48), uplinkScreen(false));
  screen.position.set(cx, top + 0.42, cz - 0.115);
  screen.name = 'uplinkScreen';
  screen.userData.online = uplinkScreen(true);
  screen.userData.offline = screen.material;
  ctx.dyn.add(screen);
  // interaction point sits on the screen surface so line-of-sight from the room reaches it
  const terminal = new THREE.Vector3(cx, top + 0.42, cz - 0.08);
  ctx.lootAt('computer', 'Radio Tower', tx + 8.6, tz + 1.8, Math.PI, ty + 0.14);
  fence(sb, ctx.ground, tx - 6, tz - 7, tx + 12, tz - 7);
  fence(sb, ctx.ground, tx - 6, tz + 7, tx + 12, tz + 7);
  fence(sb, ctx.ground, tx - 6, tz - 7, tx - 6, tz + 7);
  ctx.bareRect(tx - 7, tz - 8, tx + 13, tz + 8);
  zone(ctx, 'tower', 'Radio Tower', tx + 4, tz, 16, 1, [[tx + 3, tz + 4], [tx - 3, tz - 4], [tx + 8, tz + 5]]);
  return { terminal, tx, tz, ty };
}

/** Perimeter fence (with gaps for roads), forest, shrubs and boulders outside the base. */
export function perimeterAndNature(ctx: Ctx, veg: number) {
  const { sb, rng } = ctx;
  const fx0 = BASE.minX + 4, fx1 = 104, fz0 = BASE.minZ + 2, fz1 = BASE.maxZ - 2;
  // north side with a gap for the gate road
  fence(sb, ctx.ground, fx0, fz0, 12, fz0);
  fence(sb, ctx.ground, 28, fz0, fx1, fz0);
  fence(sb, ctx.ground, fx0, fz0, fx0, fz1);
  fence(sb, ctx.ground, fx0, fz1, 14, fz1);
  fence(sb, ctx.ground, 26, fz1, fx1, fz1);
  // forest outside the fence and scattered broadleaf trees inside
  const target = Math.round(650 * Math.max(0.4, veg));
  for (let i = 0; i < 4000 && ctx.trees.pines.length < target; i++) {
    const x = -330 + rng() * 480, z = -330 + rng() * 660;
    const inside = x > BASE.minX + 2 && x < BASE.maxX && z > BASE.minZ && z < BASE.maxZ;
    if (inside || (Math.abs(x - 20) < 12 && z < -140)) continue;
    if (ctx.bare.some(([a, b, c, d]) => x > a && x < c && z > b && z < d)) continue;
    const y = ctx.ground(x, z);
    if (y < 0.6) continue;
    ctx.trees.pines.push({ x, y, z, s: 0.75 + rng() * 0.55 });
    if (Math.hypot(x, z) < 340) sb.colliderBox(0.7, 8, 0.7, new THREE.Matrix4().setPosition(x, y + 4, z));
  }
  for (let i = 0; i < 400; i++) {
    const x = BASE.minX + 8 + rng() * (100 - BASE.minX), z = BASE.minZ + 8 + rng() * (BASE.maxZ - BASE.minZ - 16);
    if (isBuilt(x, z, 5) || ctx.bare.some(([a, b, c, d]) => x > a - 3 && x < c + 3 && z > b - 3 && z < d + 3)) continue;
    if (rng() < 0.82) continue;
    ctx.trees.broad.push({ x, y: ctx.ground(x, z), z, s: 0.8 + rng() * 0.45 });
    sb.colliderBox(0.6, 5, 0.6, new THREE.Matrix4().setPosition(x, ctx.ground(x, z) + 2.5, z));
  }
  for (let i = 0; i < 180; i++) {
    const x = -220 + rng() * 360, z = -220 + rng() * 440;
    const y = ctx.ground(x, z);
    if (y < 0.2 || isBuilt(x, z, 3) || ctx.bare.some(([a, b, c, d]) => x > a && x < c && z > b && z < d)) continue;
    shrub(sb, rng, x, y, z, 1.1 + rng() * 0.9);
  }
  for (let i = 0; i < 16; i++) {
    const x = -235 + rng() * 70, z = -200 + rng() * 400;
    rock(sb, rng, x, ctx.ground(x, z) - 0.2, z, 0.8 + rng() * 1.4);
  }
  for (let z = -150; z <= 150; z += 13) rock(sb, rng, 144 + rng() * 6, -1.6 - rng(), z + rng() * 8, 1.6 + rng() * 1.6, false);
  void pick;
}
