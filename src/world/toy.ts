import { BoxGeometry, BufferGeometry, CapsuleGeometry, Color, Euler, Group, Material, Quaternion, Mesh, MeshStandardNodeMaterial, Object3D, PlaneGeometry, TorusGeometry, Vector3 } from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildBody, makeHead as buildHead, makeShoulders as buildShoulders } from './wawabot';
import { boxTextures } from '../core/labels';
import { color, float, mix, positionWorld, smoothstep, uniform, positionLocal, fract, step, abs, min, texture } from 'three/tsl';
import { box, cyl, mk, rbox, sphere, trimShadows } from '../core/geo';
import { M } from '../core/materials';
import { C, PAINTS } from '../core/palette';
import { app, themeU, xmasU } from '../core/state';
import { Antenna } from '../physics/antenna';
import { SpringAngle, SpringScalar, clamp, damp, lerp, wrapAngle } from '../math/spring';

/*
 * A toy robot built from rigid parts (geometry in wawabot.ts):
 *   body (+wheels)   ← hopper
 *   shoulders, head  ← two-bone IK arms
 *   paint            ← FABRIK spray arm (bottom-to-top TSL wipe)
 *   box              ← spring-hung packer
 * Toy origin = pallet top center, facing +Z (the camera).
 */

export const TOY = {
  shouldersY: 0.65,
  headY: 0.72,
  height: 1.14,
  box: { w: 0.98, h: 1.28, d: 0.84 },
};

const GEO = {
  boxShell: rbox(TOY.box.w, TOY.box.h, TOY.box.d, 0.03, 2),
  ribbonA: box(TOY.box.w + 0.02, TOY.box.h + 0.02, 0.12),
  ribbonB: box(0.12, TOY.box.h + 0.02, TOY.box.d + 0.02),
  bow: new TorusGeometry(0.12, 0.035, 10, 24),
};

/** White plastic that gets painted bottom-to-top as `level` rises (world Y). */
export function makePaintMaterial() {
  const level = uniform(-100);
  const paint = uniform(new Color(C.pink));
  const active = uniform(0);
  const wy = positionWorld.y;
  const mask = float(1).sub(smoothstep(level.sub(0.012), level.add(0.012), wy));
  const m = new MeshStandardNodeMaterial({ roughness: 0.3 });
  m.colorNode = mix(color(0xf6f7f9), paint, mask);
  const edge = float(1).sub(smoothstep(0.0, 0.04, wy.sub(level).abs())).mul(active);
  m.emissiveNode = paint.mul(edge.mul(2.0).add(mask.mul(themeU).mul(0.08)));
  return { mat: m, level, paint, active };
}

export const UNPAINTED = makePaintMaterial().mat;

export function makeShoulders(mat: Material = UNPAINTED) {
  return buildShoulders(mat);
}

export function makeHead(mat: Material = UNPAINTED) {
  return buildHead(mat);
}

// --- Packaging --------------------------------------------------------------------

const giftMat = (() => {
  // Gift paper: red with white polka dots (TSL, in box-local space).
  const m = new MeshStandardNodeMaterial({ roughness: 0.45 });
  const p = positionLocal.mul(9);
  const cell = fract(p).sub(0.5);
  const d = min(cell.x.mul(cell.x).add(cell.y.mul(cell.y)), cell.z.mul(cell.z).add(cell.y.mul(cell.y)));
  const dots = float(1).sub(step(0.045, d));
  m.colorNode = mix(color(0xd10f2a), color(0xffffff), dots.mul(0.9));
  return m;
})();
const goldMat = new MeshStandardNodeMaterial({ color: 0xffc23a, roughness: 0.25, metalness: 0.6 });
goldMat.emissiveNode = color(0xffb000).mul(mix(float(0.05), float(0.6), themeU));

/** Retail box parts (built lazily: the canvas prints need the webfont). */
let boxKit: { front: MeshStandardNodeMaterial; side: MeshStandardNodeMaterial; back: MeshStandardNodeMaterial; inner: MeshStandardNodeMaterial; geo: Record<string, BufferGeometry> } | null = null;
function kit() {
  if (boxKit) return boxKit;
  const t = boxTextures();
  const printed = (map: ReturnType<typeof boxTextures>['front'], cut = false) => {
    const m = new MeshStandardNodeMaterial({ roughness: 0.62, alphaTest: cut ? 0.5 : 0, transparent: cut });
    m.colorNode = texture(map);
    if (cut) m.opacityNode = texture(map).a;
    return m;
  };
  const { w, h, d } = TOY.box, e = 0.003, T = 0.02;
  boxKit = {
    front: printed(t.front, true),
    side: printed(t.side),
    back: printed(t.back),
    inner: new MeshStandardNodeMaterial({ color: 0xe6e6ff, roughness: 0.8 }),
    geo: {
      front: new PlaneGeometry(w, h).translate(0, h / 2, d / 2 + e),
      back: new PlaneGeometry(w, h).rotateY(Math.PI).translate(0, h / 2, -d / 2 - e),
      sides: mergeGeometries([
        new PlaneGeometry(d, h).rotateY(Math.PI / 2).translate(w / 2 + e, h / 2, 0),
        new PlaneGeometry(d, h).rotateY(-Math.PI / 2).translate(-w / 2 - e, h / 2, 0),
      ])!,
      // Card shell without a front (seen through the window), top with a hole for the antenna.
      shell: mergeGeometries([
        new BoxGeometry(w, h, T).translate(0, h / 2, -d / 2 + T / 2),
        new BoxGeometry(T, h, d).translate(-w / 2 + T / 2, h / 2, 0),
        new BoxGeometry(T, h, d).translate(w / 2 - T / 2, h / 2, 0),
        new BoxGeometry(w, T, d).translate(0, T / 2, 0),
        new BoxGeometry(w, T, d).translate(0, h - T / 2, 0),
      ].map((g) => g.toNonIndexed()))!,
      lid: new BoxGeometry(w + 0.01, 0.012, d + 0.01).translate(0, h + 0.006, 0),
    },
  };
  return boxKit;
}

export function makeBox() {
  const g = new Group();
  const normal = new Group();
  const gift = new Group();
  const hy = TOY.box.h / 2;
  const k = kit();
  // The thin card walls would sprinkle soft-shadow noise over the toy inside: no casting.
  mk(k.geo.shell, k.inner, normal, 0, 0, 0, false);
  mk(k.geo.front, k.front, normal, 0, 0, 0, false);
  mk(k.geo.back, k.back, normal, 0, 0, 0, false);
  mk(k.geo.sides, k.side, normal, 0, 0, 0, false);
  mk(k.geo.lid, M.white, normal, 0, 0, 0, false);

  mk(GEO.boxShell, giftMat, gift, 0, hy, 0);
  mk(GEO.ribbonA, goldMat, gift, 0, hy, 0, false);
  mk(GEO.ribbonB, goldMat, gift, 0, hy, 0, false);
  const bowL = mk(GEO.bow, goldMat, gift, -0.1, TOY.box.h + 0.09, 0);
  bowL.rotation.set(0, Math.PI / 2, 0.6);
  const bowR = mk(GEO.bow, goldMat, gift, 0.1, TOY.box.h + 0.09, 0);
  bowR.rotation.set(0, Math.PI / 2, -0.6);
  mk(sphere(0.05), goldMat, gift, 0, TOY.box.h + 0.04, 0);

  g.add(normal, gift);
  g.userData = { normal, gift };
  syncBox(g);
  return g;
}

export function syncBox(b: Object3D) {
  b.userData.normal.visible = !app.christmas;
  b.userData.gift.visible = app.christmas;
}

// --- Toy ------------------------------------------------------------------------------

let paintCursor = 0;
/** Every toy ever built (pooled), so theme toggles can re-skin all boxes. */
export const ALL_TOYS: Toy[] = [];
const tmp = new Vector3();
const tmpQ = new Quaternion();
/** Talking & laughing mouth shapes: [width, height] multipliers of the cavity ellipse. */
const VISEMES: Record<string, [number, number]> = {
  A: [0.95, 1.25], E: [1.2, 0.55], I: [1.08, 0.42], O: [0.62, 1.0], U: [0.45, 0.62],
  M: [0.9, 0.06], F: [0.95, 0.24], C: [0.85, 0.4], rest: [1, 0.5],
  L: [1.38, 1.54], l: [1.20, 1.02], H: [1.28, 1.20],
};
const tmpE = new Euler();

export class Toy {
  group = new Group();
  inner = new Group();
  body = new Group();
  shoulders: Group;
  head: Group;
  box: Group;
  /** Springy antenna, if the design has one (head.userData.antennaBase = null opts out). */
  antenna: Antenna | null;
  mat = makePaintMaterial();
  paintHex: number = C.pink;
  hasShoulders = false;
  hasHead = false;
  paint = 0;
  inspected = false;
  packed = false;
  /** Look at this point instead of the shared cursor (scenes other than the factory). */
  lookAt: Vector3 | null = null;
  /** False when another scene updates this toy itself (the factory loop skips it). */
  managed = true;
  /** True while the voice speaks: the talking mouth replaces the resting grin. */
  talking = false;

  /** 0..1: pink cheeks (fades in and out). */
  blush = 0;
  private blushNow = 0;
  /**
   * Make the pupil look somewhere on its own (offset in the eye's plane: +x is the bot's left,
   * +y up, about ±0.05), overriding the look-at; null hands it back. E.g. an innocent glance away.
   */
  glance: { x: number; y: number } | null = null;
  private glanceK = 0;
  private lastGlance = { x: 0, y: 0 };

  /** True while laughing: happy "^" eye squint, raised cheek, brow & wide laughing mouth. */
  laughing = false;
  private laughSquint = new SpringScalar(3.4, 0.52, 0);
  private laughBeat = new SpringScalar(5.0, 0.45, 0);
  private mouthW = new SpringScalar(5.5, 0.72, 1);
  private mouthH = new SpringScalar(5.5, 0.68, 0.5);
  private mouthTarget: [number, number] = [1, 0.5];
  private talkLinger = 0;
  private eyePop = new SpringScalar(4, 0.3, 0);
  /** Drop-in from the hopper. */
  private dropY = 0;
  private dropV = 0;
  private squash = new SpringScalar(3.2, 0.25, 1);
  private headYaw = new SpringAngle(1.6, 0.45);
  private eyeX = 0;

  constructor() {
    this.group.add(this.inner);
    this.inner.add(this.body);
    buildBody(this.body, this.mat.mat);
    this.shoulders = makeShoulders(this.mat.mat);
    this.shoulders.position.y = TOY.shouldersY;
    this.head = makeHead(this.mat.mat);
    this.head.position.y = TOY.headY;
    this.inner.add(this.shoulders, this.head);
    const base = this.head.userData.antennaBase as Vector3 | null | undefined;
    this.antenna = base === null ? null : new Antenna(this.head, base ?? new Vector3(0.12, 0.4, -0.05), 0.26, { frequency: 2.6, zeta: 0.12 });
    this.box = makeBox();
    this.group.add(this.box);
    this.reset();
    trimShadows(this.group, 0.12);
    ALL_TOYS.push(this);
  }

  reset() {
    this.hasShoulders = this.hasHead = this.inspected = this.packed = false;
    this.paint = 0;
    this.paintHex = PAINTS[paintCursor++ % PAINTS.length];
    this.mat.paint.value.set(this.paintHex);
    this.mat.active.value = 0;
    this.mat.level.value = -100;
    this.shoulders.visible = this.head.visible = false;
    this.inner.visible = true;
    this.box.visible = false;
    this.talking = false;
    this.laughing = false;
    this.blush = this.blushNow = 0;
    this.glance = null;
    this.glanceK = 0;
    this.talkLinger = 0;
    this.mouthW.value = 1;
    this.mouthW.vel = 0;
    this.mouthH.value = 0.5;
    this.mouthH.vel = 0;
    this.laughSquint.value = 0;
    this.laughSquint.vel = 0;
    this.laughBeat.value = 0;
    this.laughBeat.vel = 0;
    this.updateEyeExpression(0);
    this.dropY = 0;
    this.dropV = 0;
    this.inner.position.y = 0;
    this.inner.scale.set(1, 1, 1);
    this.group.rotation.set(0, 0, 0);
    this.group.scale.setScalar(1);
  }

  /** Jump straight to a later stage (to pre-fill the line on startup). */
  setStage(stage: number) {
    if (stage >= 1) { this.hasShoulders = this.hasHead = true; this.shoulders.visible = this.head.visible = true; }
    if (stage >= 2) this.paint = 1;
    if (stage >= 3) this.inspected = true;
    if (stage >= 4) this.pack();
  }

  showShoulders() { this.hasShoulders = true; this.shoulders.visible = true; this.squash.vel -= 1.5; }
  showHead() { this.hasHead = true; this.head.visible = true; this.squash.vel -= 1.5; this.antenna?.kick(new Vector3(0, 0, 1.5)); }

  drop(fromHeight: number) { this.dropY = fromHeight; this.dropV = 0; }

  /** Mouth shape for the next sound (width, height multipliers of the talking ellipse). */
  setViseme(v: string) {
    this.mouthTarget = VISEMES[v] ?? VISEMES.C;
    if (v === 'L') {
      this.mouthH.vel += 4.6;
      this.mouthW.vel += 2.2;
      this.laughBeat.vel += 5.5;
    } else if (v === 'H') {
      this.mouthH.vel += 2.2;
      this.laughBeat.vel += 2.8;
    }
  }

  private updateMouth(dt: number) {
    const m = this.shoulders.userData.mouth;
    if (!m) return;
    const active = this.talking || this.laughing;
    this.talkLinger = active ? 0.18 : Math.max(0, this.talkLinger - dt);
    const show = active || this.talkLinger > 0;
    m.talk.visible = show;
    m.rest.visible = !show;
    if (!show) {
      this.mouthW.value = 1;
      this.mouthW.vel = 0;
      this.mouthH.value = 0.5;
      this.mouthH.vel = 0;
      return;
    }
    const target = active ? this.mouthTarget : VISEMES.C;
    const w = Math.max(0.35, dt > 0 ? this.mouthW.update(target[0], dt) : this.mouthW.value);
    const h = Math.max(0.06, dt > 0 ? this.mouthH.update(target[1], dt) : this.mouthH.value);
    m.cavity.scale.set(w, h, 1);

    // Fit upper teeth and tongue along the inside chords of the scaled ellipse cavity.
    const a = m.rx * w;
    const b = m.ry * h;
    const teethSY = Math.min(1.15, Math.max(0.3, h * 1.15));
    const teethY = b - 0.022 * teethSY - 0.008;
    const yRatio = Math.min(0.92, Math.max(0, (teethY + 0.010 * teethSY) / (b + 0.008)));
    const teethMaxW = (a + 0.008) * Math.sqrt(Math.max(0.1, 1 - yRatio * yRatio));
    m.teeth.position.y = teethY;
    m.teeth.scale.set(Math.min(w * 0.95, teethMaxW / 0.10), teethSY, 1);
    m.teeth.visible = h > 0.32;

    const tongueSY = Math.min(1.45, Math.max(0.65, h * 0.92));
    const tongueY = -b + 0.032 * tongueSY + 0.002;
    const tongueRatio = Math.min(0.92, Math.abs(tongueY) / (b + 0.006));
    const tongueMaxW = (a + 0.004) * Math.sqrt(Math.max(0.15, 1 - tongueRatio * tongueRatio)) * 0.85;
    m.tongue.position.y = tongueY;
    m.tongue.scale.set(Math.min(w * 0.9, tongueMaxW / 0.075), tongueSY, 1);
    m.tongue.visible = h > 0.55;
  }

  private updateEyeExpression(dt: number) {
    const le = this.head.userData.laughEye as {
      group: Group;
      cheek: Object3D;
      arc: Object3D;
      brow: Object3D;
      tearL: Object3D;
      tearR: Object3D;
    } | undefined;
    if (!le) return;
    const sRaw = dt > 0 ? this.laughSquint.update(this.laughing ? 1 : 0, dt) : this.laughSquint.value;
    const beat = dt > 0 ? this.laughBeat.update(0, dt) : this.laughBeat.value;
    const s = clamp(sRaw, 0, 1.18);
    const active = this.laughing || s > 0.004 || Math.abs(this.laughSquint.vel) > 0.02;
    const eyes = this.head.userData.eyes as Group;
    const baseZ = (this.head.userData.eyeBaseZ as number | undefined) ?? eyes.position.z;
    if (!active) {
      le.group.visible = false;
      eyes.visible = true;
      eyes.scale.set(1, 1, 1);
      eyes.position.y = 0;
      eyes.position.z = baseZ;
      return;
    }
    const smooth = (a: number, b: number, x: number) => {
      const t = clamp((x - a) / (b - a), 0, 1);
      return t * t * (3 - 2 * t);
    };
    const pulse = clamp(beat * 0.14, -0.06, 0.16) * smooth(0.25, 0.85, s);

    // Squish the open iris/pupil and tuck it cleanly behind the rising cheek & "^" crescent.
    const squish = smooth(0, 0.55, s);
    const hide = smooth(0.35, 0.72, s);
    eyes.visible = hide < 0.99;
    eyes.scale.set(1 + squish * 0.12, Math.max(0.08, 1 - squish * 0.92), 1);
    eyes.position.y = squish * 0.012;
    eyes.position.z = baseZ - hide * 0.036;

    // Subtle look-at coupling so the squinting eye stays centered in the bezel.
    le.group.visible = true;
    le.group.position.x = this.eyeX * 0.35;

    // Rising painted lower cheek-lid.
    const cheekK = smooth(0, 0.88, s);
    le.cheek.visible = cheekK > 0.005;
    le.cheek.position.set(0, -0.105 * (1 - cheekK) + pulse * 0.012, -0.014 * (1 - cheekK));
    le.cheek.scale.set(0.68 + 0.32 * cheekK + pulse * 0.04, Math.max(0.01, cheekK * (1 + pulse * 0.08)), 1);

    // Bold dark-navy "^" happy-squint crescent.
    const arcK = smooth(0.14, 0.95, s);
    le.arc.visible = arcK > 0.005;
    le.arc.position.set(0, -0.072 * (1 - arcK) + pulse * 0.014, -0.016 * (1 - arcK));
    le.arc.scale.set(0.42 + 0.58 * arcK + pulse * 0.06, Math.max(0.01, arcK * (1 + pulse * 0.10)), 1);

    // Graphite brow emerging cleanly out of the upper bezel rim.
    const browK = smooth(0.08, 0.92, s);
    le.brow.visible = browK > 0.005;
    le.brow.position.set(0, 0.130 + 0.038 * browK + pulse * 0.014, 0.004 + 0.014 * browK);
    le.brow.scale.set(0.70 + 0.30 * browK + pulse * 0.05, Math.max(0.05, browK), 0.20 + 0.80 * browK);

    // Tiny glowing-cyan tears of joy jiggling at peak giggle.
    const tearK = smooth(0.45, 0.96, s);
    const tearS = tearK * (1 + pulse * 0.22);
    le.tearL.visible = le.tearR.visible = tearK > 0.01;
    le.tearL.scale.setScalar(Math.max(0.001, tearS));
    le.tearR.scale.setScalar(Math.max(0.001, tearS));
    le.tearL.rotation.z = -0.85 - pulse * 0.28;
    le.tearR.rotation.z = 0.85 + pulse * 0.28;
  }

  /** A little hop off the pallet (squash first, then up). */
  hop(strength = 1) {
    this.squash.vel -= 2.5 * strength;
    this.dropY = 0.001;
    this.dropV = 2.6 * strength;
  }

  /** Kick the squash spring (negative squashes first, then it wobbles back). */
  bounce(v = 1) { this.squash.vel -= v; }

  /** Eyes go wide for a moment. */
  surprise(strength = 1) { this.eyePop.vel += 6 * strength; }

  /** A poke: squash, wobble the antenna, glance away. */
  poke(dir = 1) {
    this.squash.vel -= 3.2;
    this.antenna?.kick(new Vector3(dir * 2.2, 0, 1.4));
    this.headYaw.vel += dir * 4;
  }

  pack() {
    this.packed = true;
    this.inner.visible = !app.christmas; // seen through the box window
    this.box.visible = true;
    syncBox(this.box);
  }

  update(dt: number) {
    // Hopper drop: gravity + a small bounce, then squash & stretch on a spring.
    if (this.dropY > 0 || this.dropV !== 0) {
      this.dropV -= 22 * dt;
      this.dropY += this.dropV * dt;
      if (this.dropY <= 0) {
        this.dropY = 0;
        this.squash.vel -= Math.min(6, -this.dropV * 0.9);
        this.dropV = this.dropV < -2.5 ? -this.dropV * 0.28 : 0;
      }
    }
    this.inner.position.y = this.dropY;
    const sq = this.squash.update(1, dt);
    this.inner.scale.set(1 + (1 - sq) * 0.5, sq, 1 + (1 - sq) * 0.5);

    this.updateMouth(dt);
    const bl = this.shoulders.userData.blush as { amount: { value: number }; meshes: Object3D[] } | undefined;
    if (bl) {
      this.blushNow = damp(this.blushNow, this.blush, this.blush > this.blushNow ? 7 : 3, dt);
      bl.amount.value = this.blushNow;
      for (const m of bl.meshes) m.visible = this.blushNow > 0.01;
    }
    this.head.scale.setScalar(1 + this.eyePop.update(0, dt) * 0.12);

    // Paint wipe level in world space.
    this.group.getWorldPosition(tmp);
    this.mat.level.value = this.paint >= 1 ? 100 : this.paint <= 0 ? -100 : tmp.y + this.paint * TOY.height;

    // Boxed robots stay visible through the window (and keep watching you), except under gift wrap.
    if (this.packed) this.inner.visible = !app.christmas;
    if (this.hasHead) {
      // Look-at: head yaws toward the cursor on a spring, eyes lead a little.
      const look = this.lookAt ?? app.cursor;
      const dx = look.x - tmp.x, dz = look.z - tmp.z;
      // Relative to the toy's own heading (it may sit on a turntable or a rotated pallet).
      this.group.getWorldQuaternion(tmpQ);
      const yaw0 = tmpE.setFromQuaternion(tmpQ, 'YXZ').y;
      const lim = (this.head.userData.yawLimit as number | undefined) ?? 0.7;
      const lookYaw = clamp(wrapAngle(Math.atan2(dx, dz) - yaw0), -0.9, 0.9);
      const want = clamp(lookYaw, -lim, lim);
      this.head.rotation.y = this.headYaw.update(want, dt);
      // Eyes cover whatever the head cannot (all of it, for a design whose head never turns).
      const eyes = this.head.userData.eyes as Group;
      this.eyeX += (clamp((lookYaw - this.head.rotation.y) * 0.12 + lookYaw * 0.04, -0.05, 0.05) - this.eyeX) * Math.min(1, dt * 12);
      eyes.position.x = this.eyeX;
      this.updateEyeExpression(dt);
      // An eye glance blends over the look-at (after the laugh squint has set its offsets).
      if (this.glance) this.lastGlance = this.glance;
      this.glanceK = damp(this.glanceK, this.glance ? 1 : 0, 9, dt);
      if (this.glanceK > 0.002) {
        eyes.position.x = lerp(eyes.position.x, this.lastGlance.x, this.glanceK);
        eyes.position.y += this.lastGlance.y * this.glanceK;
      }
      this.antenna?.update(dt);
    }
  }
}

export class ToyPool {
  private free: Toy[] = [];
  get(): Toy {
    const t = this.free.pop() ?? new Toy();
    t.reset();
    return t;
  }
  release(t: Toy) {
    t.group.removeFromParent();
    this.free.push(t);
  }
}

export const toyPool = new ToyPool();
