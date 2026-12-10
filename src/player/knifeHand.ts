import * as THREE from 'three';
import { blenderScene, swapMaterials } from '../render/blender';
import { knifeMaterial } from '../render/guns';
import type { KnifeAnim, KnifeSkin } from './knives';

/**
 * The first-person knife hand: the rigged glove from tools/blender/models/hand.py (bind pose = the grip) with the
 * knife carried in the fist or, for a ring knife, on the little finger. Fingers are hinged about the plane they
 * curl in, so opening and closing them reads like a real hand; the knife can be let go of, spun round the
 * little finger and thrown and caught.
 *
 * Hand design space (three.js, the Blender scene): wrist at the origin, fingers along -z, palm towards -y,
 * thumb towards -x; the handle runs through the fist along x, blade out of the thumb side.
 */
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const D = THREE.MathUtils.degToRad;
const FINGERS = ['index', 'middle', 'ring', 'pinky'] as const;
/** How far each joint (knuckle, middle, tip) opens from the grip: nearly straight, a slight natural bend left in. */
const OPEN: Record<(typeof FINGERS)[number], number[]> = {
  index: [D(66), D(86), D(38)], middle: [D(70), D(88), D(38)], ring: [D(72), D(86), D(36)], pinky: [D(72), D(82), D(36)],
};
/** The little finger held out for a ring spin: the ring's axis then points along the finger, away from the arm. */
const PINKY_OUT = [D(60), D(46), D(18)];
/** Centre of the handle channel through the fist (the 'grip' bone in the Blender rig). */
const SOCKET = V(-0.002, -0.0255, -0.08);

interface Joint { bone: THREE.Bone; rest: THREE.Quaternion; axes: THREE.Vector3[] }

export class KnifeHand {
  readonly root: THREE.Group;
  private joints = new Map<string, Joint>();
  private hand: THREE.Bone;
  private pinky1: THREE.Bone;
  private handBindInv = new THREE.Matrix4();
  private pinkyBindInv = new THREE.Matrix4();
  /** Knife attachment under the hand bone; its matrix is rebuilt every frame. */
  private mount = new THREE.Object3D();
  private models = new Map<string, THREE.Object3D>();
  private gripRel = new THREE.Matrix4();
  private skin: KnifeSkin | null = null;

  constructor(mats: Record<'glove' | 'pad' | 'sleeve', THREE.Material>, layer: number) {
    this.root = blenderScene('hand');
    swapMaterials(this.root, (n) => mats[n as keyof typeof mats] ?? mats.glove);
    this.root.updateMatrixWorld(true);
    const bone = (n: string) => {
      const b = this.root.getObjectByName(n) as THREE.Bone | undefined;
      if (!b) throw new Error(`hand rig: no bone ${n}`);
      return b;
    };
    const head = (n: string) => bone(n).getWorldPosition(new THREE.Vector3());
    // hinge axes are given in design space and stored in each bone's parent frame (bind pose)
    const joint = (name: string, ...axes: THREE.Vector3[]) => {
      const b = bone(name);
      const pq = b.parent!.getWorldQuaternion(new THREE.Quaternion()).invert();
      this.joints.set(name, { bone: b, rest: b.quaternion.clone(), axes: axes.map((a) => a.clone().normalize().applyQuaternion(pq)) });
    };
    for (const f of FINGERS) {
      const p = [1, 2, 3].map((i) => head(f + i));
      const n = new THREE.Vector3().crossVectors(p[1].clone().sub(p[0]), p[2].clone().sub(p[1])).normalize(); // + = curl
      for (const i of [1, 2, 3]) joint(f + i, n);
    }
    const t = [1, 2, 3].map((i) => head('thumb' + i));
    const tc = new THREE.Vector3().crossVectors(t[1].clone().sub(t[0]), t[2].clone().sub(t[1])).normalize();
    const abd = new THREE.Vector3().crossVectors(t[1].clone().sub(t[0]), V(0, -1, 0)).normalize(); // + = towards the palm
    joint('thumb1', tc, abd); joint('thumb2', tc); joint('thumb3', tc);
    joint('arm', head('hand').sub(head('arm'))); // pronation about the forearm
    joint('hand', V(1, 0, 0), V(0, 1, 0)); // wrist: extension (+), radial deviation (+)
    this.hand = bone('hand');
    this.pinky1 = bone('pinky1');
    this.handBindInv.copy(this.hand.matrixWorld).invert();
    this.pinkyBindInv.copy(this.pinky1.matrix).invert();
    this.mount.matrixAutoUpdate = false;
    this.hand.add(this.mount);
    this.root.traverse((o) => {
      o.layers.set(layer);
      o.castShadow = false;
      (o as THREE.Mesh).frustumCulled = false; // skinned: the bind-pose bounds do not follow the bones
    });
    this.layer = layer;
  }
  private layer: number;

  /** Puts the skin's knife in the hand (each model is set up once and kept). */
  setKnife(skin: KnifeSkin) {
    this.skin = skin;
    let m = this.models.get(skin.model);
    if (!m) {
      m = blenderScene(skin.model);
      swapMaterials(m, knifeMaterial);
      m.traverse((o) => { o.layers.set(this.layer); o.castShadow = false; (o as THREE.Mesh).frustumCulled = false; });
      this.models.set(skin.model, m);
    }
    this.mount.clear();
    this.mount.add(m);
    // knife space -> design space: blade (-z) out of the thumb side (-x), spine (+y) towards the wrist (+z),
    // the handle laid `diag` diagonally across the palm (turned about the palm's normal through the fist);
    // the edge's roll about the handle (tilt) is applied per frame in pose()
    const g = new THREE.Matrix4().makeBasis(V(0, 1, 0), V(0, 0, 1), V(1, 0, 0));
    g.setPosition(...skin.grip);
    const s = SOCKET;
    g.premultiply(new THREE.Matrix4().makeTranslation(-s.x, -s.y, -s.z)).premultiply(new THREE.Matrix4().makeRotationY(skin.diag)).premultiply(new THREE.Matrix4().makeTranslation(s.x, s.y, s.z));
    this.gripRel.multiplyMatrices(this.handBindInv, g);
  }

  private q = new THREE.Quaternion();
  private qa = new THREE.Quaternion();
  private set(name: string, ...angles: number[]) {
    const j = this.joints.get(name)!;
    this.q.copy(j.rest);
    angles.forEach((a, i) => { if (a) this.q.premultiply(this.qa.setFromAxisAngle(j.axes[i], a)); });
    j.bone.quaternion.copy(this.q);
  }

  /**
   * Poses the fingers, thumb, wrist and forearm and places the knife (time: seconds, for small idle motion;
   * view: the camera-fixed parent the throw offsets are measured in).
   */
  pose(o: KnifeAnim, time: number, view: THREE.Object3D) {
    const life = 1 - Math.min(1, o.open + o.thumb);
    FINGERS.forEach((f, k) => {
      // index lets go first, the little finger last
      const open = THREE.MathUtils.clamp(o.open * 1.3 - k * 0.1, 0, 1);
      const idle = Math.sin(time * 1.3 + k * 0.9) * 0.025 * life;
      for (let i = 0; i < 3; i++) {
        let a = -open * OPEN[f][i];
        if (f === 'pinky') a = a * (1 - o.pinky) - PINKY_OUT[i] * o.pinky;
        this.set(f + (i + 1), a + idle * (i ? 0.6 : 1));
      }
    });
    this.set('thumb1', -o.thumb * 0.25, -o.thumb * 0.5);
    this.set('thumb2', -o.thumb * 0.55);
    this.set('thumb3', -o.thumb * 0.4);
    this.set('arm', o.roll);
    this.set('hand', -o.flex, o.dev);

    // the knife: in the fist, or carried by the little finger through its ring; then any spin or throw
    const sk = this.skin;
    if (!sk) return;
    const m = this.mount.matrix;
    m.copy(this.gripRel);
    // edge rolled `tilt` about the handle (knife z); a ring knife hanging on the straightened little finger
    // settles square to it, so the finger runs through the ring
    const tilt = sk.tilt * (sk.ring ? 1 - o.pinky : 1);
    if (tilt) m.multiply(this.tmp.makeRotationZ(-tilt));
    if (sk.ring && o.spin) {
      const [x, y, z] = sk.ring;
      m.multiply(this.tmp.makeTranslation(x, y, z)).multiply(this.tmp2.makeRotationX(o.spin)).multiply(this.tmp.makeTranslation(-x, -y, -z));
    }
    if (o.flip) {
      const [x, y, z] = sk.com;
      m.multiply(this.tmp.makeTranslation(x, y, z)).multiply(this.tmp2.makeRotationX(o.flip)).multiply(this.tmp.makeTranslation(-x, -y, -z));
    }
    if (o.ring > 0) {
      this.pinky1.updateMatrix();
      const d = this.tmp.multiplyMatrices(this.pinky1.matrix, this.pinkyBindInv);
      d.decompose(this.dp, this.dq, this.ds);
      if (o.ring < 1) {
        this.dp.multiplyScalar(o.ring);
        this.dq.slerp(this.qa.identity(), 1 - o.ring); // (slerpQuaternions would overwrite dq before reading it)
      }
      m.premultiply(this.tmp2.compose(this.dp, this.dq, this.one));
    }
    if (o.tx || o.ty || o.tz) {
      // thrown: the offset is in camera space (up is up on screen), turned into the hand bone's frame
      this.hand.updateWorldMatrix(true, false);
      this.hand.getWorldQuaternion(this.dq).invert().multiply(view.getWorldQuaternion(this.qa));
      this.dp.set(o.tx, o.ty, o.tz).applyQuaternion(this.dq);
      m.premultiply(this.tmp.makeTranslation(this.dp.x, this.dp.y, this.dp.z));
    }
    this.mount.matrixWorldNeedsUpdate = true;
  }
  private tmp = new THREE.Matrix4();
  private tmp2 = new THREE.Matrix4();
  private dp = new THREE.Vector3();
  private dq = new THREE.Quaternion();
  private ds = new THREE.Vector3();
  private one = new THREE.Vector3(1, 1, 1);
}
