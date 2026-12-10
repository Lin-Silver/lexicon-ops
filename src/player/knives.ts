import * as THREE from 'three';
import type { BlenderModel } from '../render/blender';

/*
 * Knife skins. Each one is a model (built in Blender, tools/blender/models/knives.py) plus its own handling:
 * how it sits in the hand, strike timings, reach and damage, combo, move speed and animations.
 *
 * The animations drive a rigged hand. They return offsets from the skin's rest hold:
 * - x, y, z: wrist position (camera space, metres); rx, ry, rz: hand rotation about the camera axes
 *   (+rx tips the blade back towards you, +ry turns it left, +rz leans it left), applied about the wrist;
 * - roll: forearm pronation (+) / supination; flex: wrist bent towards the palm (+); dev: towards the thumb (+);
 * - open / thumb: fingers / thumb off the handle (0..1); pinky: little finger straightened (0..1);
 * - ring: the knife rides on the little finger (1) instead of the fist (0); spin: turns round the finger ring;
 * - tx, ty, tz: the knife thrown clear of the hand (camera space, metres); flip: its end-over-end turn in the air.
 * A damped spring carries the hand to these targets, which gives the moves their weight and follow-through.
 */

export type KnifeSkinId = 'edge' | 'crescent';

/** One strike: timings (seconds; `at` = fraction of the swing where it lands), reach (m) and damage. */
export interface Strike { dur: number; cooldown: number; at: number; reach: number; body: number; head: number; pen: number; stop: number }
export interface KnifeAnim {
  x: number; y: number; z: number; rx: number; ry: number; rz: number;
  roll: number; flex: number; dev: number;
  open: number; thumb: number; pinky: number; ring: number; spin: number;
  tx: number; ty: number; tz: number; flip: number;
}
export const restAnim = (): KnifeAnim => ({ x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, roll: 0, flex: 0, dev: 0, open: 0, thumb: 0, pinky: 0, ring: 0, spin: 0, tx: 0, ty: 0, tz: 0, flip: 0 });

export interface KnifeSkin {
  id: KnifeSkinId;
  name: string;
  cn: string;
  /** The word the skin is named after (the game teaches it on the loadout card). */
  word: string; phonetic: string; wordCn: string;
  blurb: string;
  heavyName: string;
  model: BlenderModel;
  /**
   * Where the guard sits in hand space, how far the edge is turned about the handle and how far the handle runs
   * diagonally across the palm (negative: the blade leans towards the fingertips), in radians.
   */
  grip: [number, number, number]; tilt: number; diag: number;
  /** Finger-ring centre in knife space (the knife spins round the little finger through it), if any. */
  ring: [number, number, number] | null;
  /** Balance point in knife space: a thrown knife turns about it. */
  com: [number, number, number];
  /** Rest hold: wrist position and arm rotation (Euler XYZ) in camera space, and the wrist's bend (flex, dev). */
  pose: { x: number; y: number; z: number; rx: number; ry: number; rz: number; flex: number; dev: number };
  /** Light strikes in combo order (the chain resets after a pause). */
  light: Strike[];
  heavy: Strike;
  speed: number;
  inspectDur: number;
  swing: (t: number, strike: number, heavy: boolean, o: KnifeAnim) => void;
  inspect: (t: number, o: KnifeAnim) => void;
}

const ss = THREE.MathUtils.smoothstep;
/** Keyframed value: [time, value] pairs, eased (smoothstep) between keys, held before the first and after the last. */
function kf(t: number, keys: [number, number][]) {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [t1, v1] = keys[i];
    if (t <= t1) { const [t0, v0] = keys[i - 1]; return v0 + (v1 - v0) * ss(t, t0, t1); }
  }
  return keys[keys.length - 1][1];
}
/** Adds keyframed offsets to several channels at once. */
function track(t: number, o: KnifeAnim, ch: Partial<Record<keyof KnifeAnim, [number, number][]>>) {
  for (const k in ch) o[k as keyof KnifeAnim] += kf(t, ch[k as keyof KnifeAnim]!);
}
/** A throw: rises and falls over [t0, t1] (height h) while turning `turns` times end over end. */
function toss(t: number, t0: number, t1: number, h: number, turns: number, o: KnifeAnim) {
  if (t <= t0 || t >= t1) return;
  const s = (t - t0) / (t1 - t0);
  o.ty += 4 * h * s * (1 - s);
  o.tx -= 0.02 * Math.sin(s * Math.PI); // drifts a little towards the middle of the screen
  o.flip = -Math.PI * 2 * turns * s;
}

const EDGE: KnifeSkin = {
  id: 'edge', name: 'EDGE KNIFE', cn: '战术刀', word: 'edge', phonetic: '/edʒ/', wordCn: 'n. 刀刃；边缘；优势',
  blurb: '正握直刀：左键左右交替连招，右键重刺，攻击距离更远。',
  heavyName: '重刺',
  model: 'knife_edge',
  grip: [-0.047, -0.0255, -0.0795], tilt: 0.22, diag: -0.6,
  ring: null,
  com: [0, 0, 0.004],
  pose: { x: 0.2, y: -0.245, z: -0.29, rx: 0.96, ry: 0.24, rz: -0.38, flex: 0, dev: -0.5 },
  light: [
    { dur: 0.28, cooldown: 0.3, at: 0.38, reach: 2.1, body: 50, head: 31, pen: 3, stop: 0.055 },
    { dur: 0.28, cooldown: 0.3, at: 0.38, reach: 2.1, body: 50, head: 31, pen: 3, stop: 0.055 },
  ],
  heavy: { dur: 0.55, cooldown: 0.63, at: 0.46, reach: 2.4, body: 80, head: 45, pen: 4, stop: 0.09 },
  speed: 1.1,
  inspectDur: 3.0,
  swing(t, strike, heavy, o) {
    if (heavy) {
      // draw the fist back to the shoulder, then drive the point straight at the crosshair, hold, recover
      track(t, o, {
        x: [[0, 0], [0.32, 0.03], [0.46, -0.02], [0.62, -0.02], [1, 0]],
        y: [[0, 0], [0.32, 0.02], [0.46, 0.07], [0.62, 0.07], [1, 0]],
        z: [[0, 0], [0.32, 0.09], [0.46, -0.15], [0.62, -0.14], [1, 0]],
        rx: [[0, 0], [0.32, 0.25], [0.46, -0.85], [0.62, -0.8], [1, 0]],
        ry: [[0, 0], [0.32, -0.1], [0.46, -0.45], [0.62, -0.42], [1, 0]],
        flex: [[0, 0], [0.32, -0.25], [0.46, 0.2], [1, 0]],
      });
      return;
    }
    if (strike === 0) {
      // forehand: cock up and to the right, whip across to the lower left, the wrist snapping late
      track(t, o, {
        x: [[0, 0], [0.26, 0.05], [0.5, -0.19], [0.62, -0.2], [1, 0]],
        y: [[0, 0], [0.26, 0.06], [0.5, -0.07], [0.62, -0.08], [1, 0]],
        z: [[0, 0], [0.26, 0.03], [0.5, -0.07], [1, 0]],
        rx: [[0, 0], [0.26, 0.15], [0.5, -0.45], [0.62, -0.5], [1, 0]],
        ry: [[0, 0], [0.26, -0.3], [0.5, 0.55], [0.62, 0.6], [1, 0]],
        rz: [[0, 0], [0.26, -0.55], [0.5, 0.65], [0.62, 0.7], [1, 0]],
        flex: [[0, 0], [0.26, -0.3], [0.44, 0.15], [0.56, 0.45], [1, 0]],
      });
    } else {
      // backhand: cock to the left with the palm down, sweep out to the right with the edge leading
      track(t, o, {
        x: [[0, 0], [0.26, -0.12], [0.5, 0.07], [0.62, 0.08], [1, 0]],
        y: [[0, 0], [0.26, 0.05], [0.5, -0.04], [1, 0]],
        z: [[0, 0], [0.26, -0.04], [0.5, -0.04], [1, 0]],
        rx: [[0, 0], [0.26, 0.05], [0.5, -0.35], [1, 0]],
        ry: [[0, 0], [0.26, 0.55], [0.5, -0.5], [0.62, -0.55], [1, 0]],
        rz: [[0, 0], [0.26, 0.6], [0.5, -0.55], [0.62, -0.6], [1, 0]],
        roll: [[0, 0], [0.26, 0.5], [0.5, -0.45], [1, 0]],
        flex: [[0, 0], [0.26, 0.35], [0.5, -0.25], [1, 0]],
      });
    }
  },
  inspect(t, o) {
    // raise and turn one face of the blade to the light, roll over to the other face, then flip it up
    // end over end with the fingers open and catch it, settling back with a little wrist turn
    track(t, o, {
      x: [[0, 0], [0.12, -0.07], [0.42, -0.06], [0.5, -0.05], [0.58, -0.04], [0.7, -0.05], [0.74, -0.05], [0.9, -0.02], [1, 0]],
      y: [[0, 0], [0.12, 0.07], [0.42, 0.08], [0.48, 0.05], [0.55, 0.1], [0.7, 0.06], [0.74, 0.035], [0.8, 0.06], [1, 0]],
      z: [[0, 0], [0.12, 0.05], [0.42, 0.05], [0.7, 0.03], [1, 0]],
      rx: [[0, 0], [0.12, 0.25], [0.3, 0.1], [0.42, 0.2], [0.5, 0.15], [0.74, 0.12], [1, 0]],
      ry: [[0, 0], [0.12, -0.35], [0.42, -0.3], [0.5, -0.2], [1, 0]],
      roll: [[0, 0], [0.1, 0], [0.2, 1.3], [0.3, 1.3], [0.4, -1.0], [0.46, -0.9], [0.5, -0.2], [0.74, -0.1], [0.84, 0.25], [1, 0]],
      flex: [[0, 0], [0.42, 0.05], [0.48, 0.3], [0.53, -0.35], [0.7, -0.1], [0.74, 0.25], [0.8, 0], [1, 0]],
      open: [[0, 0], [0.47, 0.1], [0.52, 1], [0.68, 1], [0.725, 0], [1, 0]],
      thumb: [[0, 0], [0.47, 0.2], [0.52, 1], [0.68, 1], [0.72, 0], [1, 0]],
    });
    o.y += Math.sin(t * Math.PI * 6) * 0.002 * (1 - ss(t, 0.85, 1));
    toss(t, 0.515, 0.715, 0.13, 1, o);
  },
};

const CRESCENT: KnifeSkin = {
  id: 'crescent', name: 'CRESCENT RING KNIFE', cn: '新月指环刀', word: 'crescent', phonetic: '/ˈkresnt/', wordCn: 'n. 新月；新月形',
  blurb: '正握指环刀：小指穿过尾环，可绕指旋刀。出手更快、移速更高，左键三段连击（第三下上挑更重），右键绕指回旋斩；距离更短。',
  heavyName: '绕指回旋斩',
  model: 'knife_crescent',
  grip: [-0.047, -0.0255, -0.0815], tilt: 1.15, diag: 0, // straight across the palm: the ring stays on the little finger
  ring: [0, 0, 0.0745],
  com: [0, 0, 0.012],
  pose: { x: 0.19, y: -0.215, z: -0.3, rx: 0.28, ry: 0.16, rz: -0.98, flex: 0, dev: -0.7 },
  light: [
    { dur: 0.21, cooldown: 0.23, at: 0.42, reach: 1.85, body: 38, head: 24, pen: 2.5, stop: 0.045 },
    { dur: 0.21, cooldown: 0.23, at: 0.42, reach: 1.85, body: 38, head: 24, pen: 2.5, stop: 0.045 },
    { dur: 0.28, cooldown: 0.33, at: 0.44, reach: 1.95, body: 58, head: 34, pen: 3, stop: 0.07 },
  ],
  heavy: { dur: 0.6, cooldown: 0.67, at: 0.66, reach: 2.0, body: 72, head: 42, pen: 3.5, stop: 0.085 },
  speed: 1.15,
  inspectDur: 3.45,
  swing(t, strike, heavy, o) {
    if (heavy) {
      // let go with three fingers and spin the knife twice round the little finger while drawing back, catch it,
      // then a full-arm crescent cut from the upper right down to the lower left
      track(t, o, {
        x: [[0, 0], [0.4, 0.05], [0.52, 0.07], [0.68, -0.2], [0.78, -0.21], [1, 0]],
        y: [[0, 0], [0.4, 0.02], [0.52, 0.08], [0.68, -0.07], [1, 0]],
        z: [[0, 0], [0.4, 0.03], [0.52, 0.04], [0.68, -0.09], [1, 0]],
        rx: [[0, 0], [0.52, 0.15], [0.68, -0.32], [1, 0]],
        ry: [[0, 0], [0.52, -0.35], [0.68, 0.6], [0.78, 0.65], [1, 0]],
        rz: [[0, 0], [0.52, -0.6], [0.68, 0.75], [0.78, 0.8], [1, 0]],
        flex: [[0, 0], [0.52, -0.3], [0.64, 0.5], [1, 0]],
        open: [[0, 0], [0.06, 1], [0.4, 1], [0.47, 0], [1, 0]],
        thumb: [[0, 0], [0.06, 0.8], [0.4, 0.8], [0.47, 0], [1, 0]],
        pinky: [[0, 0], [0.06, 1], [0.4, 1], [0.47, 0], [1, 0]],
      });
      o.ring = 1;
      o.spin = -Math.PI * 4 * ss(t, 0.05, 0.45);
      return;
    }
    if (strike === 0) {
      // hook in from the right: the curve sweeps across to the left, wrist leading
      track(t, o, {
        x: [[0, 0], [0.3, 0.05], [0.52, -0.16], [0.64, -0.17], [1, 0]],
        y: [[0, 0], [0.3, 0.04], [0.52, -0.02], [1, 0]],
        z: [[0, 0], [0.3, 0.01], [0.52, -0.06], [1, 0]],
        rx: [[0, 0], [0.3, 0.1], [0.52, -0.3], [1, 0]],
        ry: [[0, 0], [0.3, -0.3], [0.52, 0.45], [0.64, 0.5], [1, 0]],
        rz: [[0, 0], [0.3, -0.4], [0.52, 0.55], [0.64, 0.6], [1, 0]],
        flex: [[0, 0], [0.3, -0.25], [0.5, 0.4], [1, 0]],
      });
    } else if (strike === 1) {
      // backhand rake out to the right
      track(t, o, {
        x: [[0, 0], [0.3, -0.1], [0.52, 0.07], [1, 0]],
        y: [[0, 0], [0.3, 0.03], [0.52, -0.03], [1, 0]],
        z: [[0, 0], [0.3, -0.03], [0.52, -0.04], [1, 0]],
        ry: [[0, 0], [0.3, 0.5], [0.52, -0.55], [1, 0]],
        rz: [[0, 0], [0.3, 0.45], [0.52, -0.5], [1, 0]],
        roll: [[0, 0], [0.3, 0.45], [0.52, -0.4], [1, 0]],
        flex: [[0, 0], [0.3, 0.3], [0.52, -0.25], [1, 0]],
      });
    } else {
      // drop low, then rip upwards and across
      track(t, o, {
        x: [[0, 0], [0.32, 0.0], [0.54, -0.1], [1, 0]],
        y: [[0, 0], [0.32, -0.07], [0.54, 0.08], [0.64, 0.09], [1, 0]],
        z: [[0, 0], [0.32, 0.02], [0.54, -0.08], [1, 0]],
        rx: [[0, 0], [0.32, 0.25], [0.54, -0.35], [0.64, -0.38], [1, 0]],
        ry: [[0, 0], [0.32, -0.1], [0.54, 0.3], [1, 0]],
        rz: [[0, 0], [0.32, 0.15], [0.54, -0.25], [1, 0]],
        flex: [[0, 0], [0.32, -0.35], [0.54, 0.45], [1, 0]],
      });
    }
  },
  inspect(t, o) {
    // raise the blade and tilt the inlay to the light; three fingers let go and the knife spins twice round the
    // little finger in its ring; the fist closes on it, then a flip up out of the hand and a catch to finish
    track(t, o, {
      x: [[0, 0], [0.1, -0.08], [0.2, -0.07], [0.5, -0.06], [0.58, -0.07], [0.66, -0.06], [0.84, -0.05], [1, 0]],
      y: [[0, 0], [0.1, 0.08], [0.2, 0.05], [0.5, 0.04], [0.58, 0.08], [0.66, 0.05], [0.7, 0.1], [0.82, 0.06], [0.85, 0.04], [0.9, 0.06], [1, 0]],
      z: [[0, 0], [0.1, 0.04], [0.2, 0.03], [0.5, 0.03], [0.58, 0.04], [1, 0]],
      rx: [[0, 0], [0.1, 0.3], [0.2, -0.05], [0.5, 0], [0.58, 0.25], [0.66, 0.15], [1, 0]],
      ry: [[0, 0], [0.1, -0.45], [0.2, -0.2], [0.5, -0.25], [0.58, -0.4], [1, 0]],
      roll: [[0, 0], [0.1, 0.4], [0.18, 0.2], [0.52, 0.1], [0.58, -0.6], [0.64, -0.5], [0.68, 0], [0.84, 0], [0.92, 0.2], [1, 0]],
      flex: [[0, 0], [0.2, 0.15], [0.5, 0.1], [0.66, 0.3], [0.71, -0.35], [0.82, -0.1], [0.85, 0.25], [0.9, 0], [1, 0]],
      dev: [[0, 0], [0.22, -0.15], [0.5, -0.15], [0.56, 0], [1, 0]],
      open: [[0, 0], [0.14, 0], [0.2, 1], [0.48, 1], [0.54, 0], [0.68, 0], [0.7, 1], [0.82, 1], [0.845, 0], [1, 0]],
      thumb: [[0, 0], [0.14, 0], [0.2, 0.7], [0.48, 0.7], [0.54, 0], [0.68, 0], [0.7, 1], [0.82, 1], [0.84, 0], [1, 0]],
      pinky: [[0, 0], [0.14, 0], [0.21, 1], [0.48, 1], [0.54, 0], [1, 0]],
    });
    o.ring = t < 0.6 ? 1 : 0;
    o.spin = -Math.PI * 4 * ss(t, 0.22, 0.5);
    o.y += Math.sin(t * Math.PI * 7) * 0.0015 * (1 - ss(t, 0.85, 1));
    toss(t, 0.7, 0.835, 0.11, 1, o);
  },
};

export const KNIVES: Record<KnifeSkinId, KnifeSkin> = { edge: EDGE, crescent: CRESCENT };
export const knifeSkin = (id: string | undefined): KnifeSkin => KNIVES[id as KnifeSkinId] ?? EDGE;
