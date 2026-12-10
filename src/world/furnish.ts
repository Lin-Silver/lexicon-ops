import * as THREE from 'three';
import type { Ctx } from './ctx';
import { pick } from '../core/rng';
import { pools, getDef } from '../data/lexicon';
import { posterMaterial, chalkboardMaterial } from './signs';
import { flat } from '../render/materials';
import { pallet } from './kit';
import { schoolDesk, plasticChair, bookshelf, trashbag as bag } from './props';

export interface Room { x0: number; z0: number; x1: number; z1: number; y: number }
type Wall = 'n' | 's' | 'e' | 'w';

/** Wall-mounted plane (poster, board) on the inside of a room wall. */
function wallPlane(ctx: Ctx, r: Room, wall: Wall, along: number, y: number, w: number, h: number, mat: THREE.Material) {
  const g = new THREE.PlaneGeometry(w, h);
  const inset = 0.1;
  let x = 0, z = 0, rot = 0;
  if (wall === 'n') { x = r.x0 + along; z = r.z0 + inset; rot = 0; }
  if (wall === 's') { x = r.x0 + along; z = r.z1 - inset; rot = Math.PI; }
  if (wall === 'w') { x = r.x0 + inset; z = r.z0 + along; rot = Math.PI / 2; }
  if (wall === 'e') { x = r.x1 - inset; z = r.z0 + along; rot = -Math.PI / 2; }
  g.applyMatrix4(new THREE.Matrix4().makeRotationY(rot).setPosition(x, r.y + y, z));
  ctx.sb.add(g, mat, false, false);
}

function randomPoster(ctx: Ctx) {
  const t = Math.floor(ctx.rng() * 4);
  const d = getDef(pick(ctx.rng, pools.word[t]));
  return posterMaterial(d.name, d.phonetic ?? '', d.cn, `Tier: ${['White', 'Green', 'Blue', 'Purple'][t]} · learn it, loot it.`, Math.floor(ctx.rng() * 360));
}

const facing = (wall: Wall) => ({ n: Math.PI, s: 0, w: -Math.PI / 2, e: Math.PI / 2 }[wall]); // rotY so a prop's front (+z) faces away from that wall

/** Classroom: desk rows facing a chalkboard with an English sentence, posters, clock, teacher's desk. */
export function classroom(ctx: Ctx, r: Room, board: Wall, zone: string) {
  const w = r.x1 - r.x0, d = r.z1 - r.z0;
  const along = board === 'n' || board === 's' ? w : d;
  const pat = getDef(pick(ctx.rng, pools.pattern[3]));
  // board sits off-centre so it never covers the (centred) partition door
  const bw = Math.min(3.2, along * 0.5), bAt = Math.max(bw / 2 + 0.3, along * 0.24);
  wallPlane(ctx, r, board, bAt, 1.55, bw, 1.2, chalkboardMaterial([pat.name, pat.example![0], pat.example![1]]));
  wallPlane(ctx, r, board, bAt, 0.92, bw + 0.1, 0.06, ctx.M.darkWood); // chalk tray
  wallPlane(ctx, r, board, bAt, 2.18, bw + 0.14, 0.07, ctx.M.darkWood); // frame top
  // desks
  // desks fill an inner block: 2.6 m clear in front of the board, 1.5 m clear along every other wall (doors stay open)
  const alongBoard = board === 'n' || board === 's';
  const spanA = (alongBoard ? w : d) - 3.0, spanB = (alongBoard ? d : w) - 2.6 - 1.5;
  const cols = Math.max(1, Math.floor(spanA / 1.5) + 1), rows = Math.max(1, Math.floor(spanB / 1.45) + 1);
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
    if (ctx.rng() < 0.12) continue;
    const a = 1.5 + (cols > 1 ? (i * spanA) / (cols - 1) : spanA / 2);
    const bOff = 2.6 + j * 1.45;
    let x: number, z: number;
    if (alongBoard) { x = r.x0 + a; z = board === 'n' ? r.z0 + bOff : r.z1 - bOff; }
    else { z = r.z0 + a; x = board === 'w' ? r.x0 + bOff : r.x1 - bOff; }
    schoolDesk(ctx.sb, x, r.y, z, facing(board) + Math.PI + (ctx.rng() - 0.5) * 0.2);
  }
  // teacher desk near the board
  const tx = board === 'w' ? r.x0 + 1.4 : board === 'e' ? r.x1 - 1.4 : r.x0 + w * 0.75;
  const tz = board === 'n' ? r.z0 + 1.3 : board === 's' ? r.z1 - 1.3 : r.z0 + d * 0.75;
  ctx.lootAt(ctx.rng() < 0.5 ? 'drawer' : 'computer', zone, tx, tz, facing(board) + Math.PI, r.y);
  // posters on the side walls
  const side: Wall = board === 'n' || board === 's' ? 'e' : 's';
  wallPlane(ctx, r, side, (side === 'e' ? d : w) * 0.35, 1.6, 0.8, 1.1, randomPoster(ctx));
  wallPlane(ctx, r, side, (side === 'e' ? d : w) * 0.7, 1.6, 0.8, 1.1, randomPoster(ctx));
  ctx.prop('wall_clock', board === 'n' || board === 's' ? r.x0 + along / 2 : (board === 'w' ? r.x0 + 0.08 : r.x1 - 0.08), board === 'n' ? r.z0 + 0.06 : board === 's' ? r.z1 - 0.06 : r.z0 + along / 2, facing(board), r.y + 2.75, 1, false);
}

/** Office: desks with computers, filing cabinets, cabinet, chairs. */
export function office(ctx: Ctx, r: Room, zone: string, lootN = 2) {
  const w = r.x1 - r.x0, d = r.z1 - r.z0;
  const spots = [[r.x0 + 1.2, r.z0 + 1.0, 0], [r.x1 - 1.2, r.z1 - 1.0, Math.PI], [r.x0 + w / 2, r.z0 + d / 2, Math.PI / 2]];
  spots.slice(0, lootN).forEach(([x, z, rot], i) => ctx.lootAt(i === 0 ? 'computer' : ctx.rng() < 0.5 ? 'drawer' : 'filing', zone, x, z, rot, r.y));
  if (w > 3) ctx.prop('GreenChair_01', r.x0 + 1.3, r.z0 + 2.0, Math.PI + ctx.rng(), r.y, 1, false);
  ctx.prop('painted_wooden_cabinet', r.x1 - 0.7, r.z0 + 0.4, 0, r.y);
  ctx.prop('office_notepads', r.x0 + 1.2, r.z0 + 1.0, ctx.rng(), r.y + 0.8, 1, false);
  if (ctx.rng() < 0.6) ctx.prop('korean_fire_extinguisher_01', r.x0 + 0.3, r.z1 - 0.3, 0, r.y, 1, false);
  wallPlane(ctx, r, 'w', d / 2, 1.6, 0.8, 1.1, randomPoster(ctx));
}

/** Library stacks: rows of bookshelves (loot) with reading tables. */
export function libraryStacks(ctx: Ctx, r: Room, zone: string) {
  const books = [0x7a2a24, 0x2d4a6b, 0x3e5a32, 0x8a6a2a, 0x4a3a5a, 0x6b5a46, 0x24384a];
  const bookMats = books.map((c) => flat(c, 0.75, 0));
  for (let x = r.x0 + 1.5; x < r.x1 - 1.5; x += 3.2) {
    for (let z = r.z0 + 1.2; z < r.z1 - 5; z += 1.6) {
      const isLoot = ctx.rng() < 0.22;
      if (isLoot) ctx.lootAt('bookshelf', zone, x, z, 0, r.y);
      else bookshelf(ctx.sb, x, r.y, z, 0);
      // books on the 4 shelves (procedural spines)
      for (let shelf = 0; shelf < 4; shelf++) {
        let bx = x - 0.6;
        while (bx < x + 0.58) {
          const bw = 0.03 + ctx.rng() * 0.05, bh = 0.22 + ctx.rng() * 0.12;
          if (ctx.rng() > 0.1) ctx.sb.box(pick(ctx.rng, bookMats), bw, bh, 0.2, { x: bx + bw / 2, y: r.y + 0.12 + shelf * 0.47 + bh / 2, z: z + 0.04 }, 0, 1, false, false);
          bx += bw + 0.004;
        }
      }
    }
  }
  for (let x = r.x0 + 2.5; x < r.x1 - 2; x += 4) {
    ctx.prop('WoodenTable_01', x, r.z1 - 2.5, 0, r.y);
    for (const s of [-1, 1]) ctx.prop('GreenChair_01', x + s * 0.5, r.z1 - 1.8, Math.PI, r.y, 1, false);
  }
  wallPlane(ctx, r, 's', (r.x1 - r.x0) * 0.5, 1.7, 0.8, 1.1, randomPoster(ctx));
}

function bed(ctx: Ctx, x: number, z: number, rot: number, y: number) {
  const m = new THREE.Matrix4().makeRotationY(rot).setPosition(x, y, z);
  const at = (lx: number, ly: number, lz: number) => new THREE.Vector3(lx, ly, lz).applyMatrix4(m);
  const frame = flat(0x3c4145, 0.5, 0.7), sheet = flat(0xe8e6df, 0.9, 0), blanket = flat(pick(ctx.rng, [0x3a5a7a, 0x6b3a3a, 0x4a5a3a, 0x8a7a5a]), 0.95, 0);
  ctx.sb.box(frame, 0.95, 0.35, 2.0, at(0, 0.18, 0), rot, 1, true);
  ctx.sb.box(sheet, 0.9, 0.18, 1.95, at(0, 0.44, 0), rot, 1, false);
  ctx.sb.box(blanket, 0.92, 0.06, 1.3, at(0, 0.55, 0.3), rot, 1, false);
  ctx.sb.box(sheet, 0.6, 0.12, 0.35, at(0, 0.6, -0.7), rot, 1, false);
  ctx.sb.box(frame, 0.95, 0.7, 0.05, at(0, 0.35, -1.0), rot, 1, false);
}

/** Dormitory room: two beds, locker, desk, TV. */
export function dormRoom(ctx: Ctx, r: Room, zone: string, doorWall: Wall) {
  const w = r.x1 - r.x0;
  const across = doorWall === 'n' || doorWall === 's';
  if (across) {
    const zz = doorWall === 'n' ? r.z1 - 1.1 : r.z0 + 1.1;
    bed(ctx, r.x0 + 0.65, zz, doorWall === 'n' ? Math.PI : 0, r.y);
    if (w > 3.2) bed(ctx, r.x1 - 0.65, zz, doorWall === 'n' ? Math.PI : 0, r.y);
    ctx.lootAt('locker', zone, r.x0 + w / 2, doorWall === 'n' ? r.z1 - 0.35 : r.z0 + 0.35, doorWall === 'n' ? Math.PI : 0, r.y);
    if (ctx.rng() < 0.5) ctx.lootAt('drawer', zone, r.x1 - 0.7, doorWall === 'n' ? r.z0 + 1.2 : r.z1 - 1.2, Math.PI / 2, r.y);
    else ctx.prop('Television_01', r.x1 - 0.5, (r.z0 + r.z1) / 2, -Math.PI / 2, r.y, 1, true);
  }
  bag(ctx.sb, ctx.rng, r.x0 + 0.4, r.y, (r.z0 + r.z1) / 2);
}

/** Cafeteria hall: long tables with chairs, serving counter, kitchen crates. */
export function cafeteria(ctx: Ctx, r: Room, zone: string) {
  for (let x = r.x0 + 2.5; x < r.x1 - 6; x += 3.2) for (let z = r.z0 + 2.2; z < r.z1 - 2; z += 2.6) {
    ctx.prop('WoodenTable_01', x, z, Math.PI / 2, r.y);
    for (const s of [-1, 1]) for (const k of [-0.5, 0.5]) plasticChair(ctx.sb, x + s * 0.65, r.y, z + k, s > 0 ? -Math.PI / 2 : Math.PI / 2);
  }
  // serving counter along the east side
  const cx = r.x1 - 3;
  ctx.sb.box(ctx.M.darkWood, 0.8, 1.0, r.z1 - r.z0 - 4, { x: cx, y: r.y + 0.5, z: (r.z0 + r.z1) / 2 }, 0, 1);
  ctx.sb.box(ctx.M.white, 0.9, 0.05, r.z1 - r.z0 - 4, { x: cx, y: r.y + 1.02, z: (r.z0 + r.z1) / 2 }, 0, 1, false);
  ctx.lootAt('crate', zone, r.x1 - 1.2, r.z0 + 1.5, 0, r.y);
  ctx.lootAt('drawer', zone, r.x1 - 1.2, r.z1 - 1.5, Math.PI, r.y);
  wallPlane(ctx, r, 'n', (r.x1 - r.x0) / 2, 2.2, 0.8, 1.1, randomPoster(ctx));
}

/** Clinic ward: beds, med boxes, wheelchair, crutches. */
export function clinicWard(ctx: Ctx, r: Room, zone: string) {
  for (let x = r.x0 + 1.2; x < r.x1 - 1; x += 2.4) bed(ctx, x, r.z1 - 1.2, Math.PI, r.y);
  ctx.lootAt('medbox', zone, r.x0 + 1.5, r.z0 + 0.8, 0, r.y);
  ctx.lootAt('medbox', zone, r.x1 - 1.5, r.z0 + 0.8, 0, r.y);
  ctx.prop('wheelchair_01', (r.x0 + r.x1) / 2, r.z0 + 1.5, ctx.rng() * 6, r.y);
  ctx.prop('vintage_crutches_01', r.x0 + 0.3, (r.z0 + r.z1) / 2, Math.PI / 2, r.y, 1, false);
}

/** Storage / workshop clutter with shelving, pallets and crates. */
export function storage(ctx: Ctx, r: Room, zone: string, lootN = 2) {
  for (let x = r.x0 + 0.8; x < r.x1 - 0.8; x += 1.2) if (ctx.rng() < 0.7) ctx.prop(ctx.rng() < 0.5 ? 'worn_metal_rack' : 'steel_frame_shelves_02', x, r.z0 + 0.4, 0, r.y);
  // pallets in the middle band, 1.6 m clear of the side walls so doors stay usable
  for (let i = 0; i < 3; i++) pallet(ctx.sb, ctx.rng, r.x0 + 1.9 + ctx.rng() * Math.max(0.1, r.x1 - r.x0 - 3.8), (r.z0 + r.z1) / 2 + 0.6 + ctx.rng() * 0.8, r.y, ctx.rng() * 0.4, ctx.rng() < 0.7);
  for (let i = 0; i < lootN; i++) ctx.lootAt(ctx.rng() < 0.5 ? 'crate' : 'toolbox', zone, r.x0 + 1.8 + ctx.rng() * Math.max(0.1, r.x1 - r.x0 - 3.6), (r.z0 + r.z1) / 2 - 0.8 - ctx.rng() * 0.6, ctx.rng() * 6, r.y);
  ctx.prop('cardboard_box_01', r.x1 - 0.6, r.z1 - 0.5, ctx.rng(), r.y, 1, false);
}

/** Barracks bunk room: beds and lockers along both long walls, centre aisle left clear. */
export function barracksBunks(ctx: Ctx, r: Room, zone: string) {
  let n = 0;
  for (let x = r.x0 + 0.8; x < r.x1 - 0.6; x += 1.6) {
    bed(ctx, x, r.z0 + 1.1, 0, r.y);
    bed(ctx, x, r.z1 - 1.1, Math.PI, r.y);
    n++;
  }
  ctx.lootAt('locker', zone, r.x0 + 0.35, (r.z0 + r.z1) / 2 - 1.2, Math.PI / 2, r.y);
  ctx.lootAt('locker', zone, r.x0 + 0.35, (r.z0 + r.z1) / 2 + 1.2, Math.PI / 2, r.y);
  ctx.lootAt('drawer', zone, r.x1 - 0.8, r.z0 + 0.6 + 2.2, -Math.PI / 2, r.y);
  void n;
}
