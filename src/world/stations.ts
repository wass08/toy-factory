import { AdditiveBlending, Box3, Color, ConeGeometry, DoubleSide, Group, InstancedMesh, Matrix4, Mesh, MeshBasicNodeMaterial, MeshStandardNodeMaterial, Object3D, Quaternion, Vector3 } from 'three/webgpu';
import { color, float, fract, mix, positionWorld, smoothstep, time, uniform, uv, sin } from 'three/tsl';
import { box, cyl, cylX, cylZ, mk, rbox, sphere, UNIT_CYL, segment } from '../core/geo';
import { M, glow, shell } from '../core/materials';
import { C } from '../core/palette';
import { app, themeU } from '../core/state';
import { debug, DBG } from '../core/debug';
import { solveFabrik, solveTwoBone } from '../math/ik';
import { SpringScalar, SpringV3, clamp, damp, lerp, range01, smooth } from '../math/spring';
import { Line, SLOT, TOP_Y, BELT_Y, P, CYCLE, MOVE } from './line';
import { HALL } from './terrain';
import { TOY, Toy, makeBox, makeHead, makeShoulders, syncBox, toyPool } from './toy';
import { LookHead } from '../entities/lookHead';
import { Antenna } from '../physics/antenna';
import { Conveyor } from './conveyor';

const tmp = new Vector3();
const tmp2 = new Vector3();
const tmp3 = new Vector3();

// =====================================================================================
// 01 · Drop — raw toy bodies fall from the floor above onto the pallet
// =====================================================================================
export class Hopper {
  group = new Group();
  private flap = new Group();
  private flapT = 0;
  private pulse: Mesh;
  constructor(private line: Line) {
    const x = line.slotX(SLOT.hopper);
    this.group.position.set(x, 0, 0);
    const g = this.group;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) mk(box(0.12, 3.9, 0.12), M.graphite, g, sx * 0.95, 1.95, sz * 1.15);
    mk(rbox(2.1, 0.16, 2.5, 0.05), M.white, g, 0, 3.9, 0);
    // Funnel (open cone) with a vibrant band and a jumble of raw bodies inside.
    mk(cyl(1.05, 0.4, 1.2, 40), M.white, g, 0, 3.6, 0);
    mk(cyl(1.07, 1.07, 0.16, 40), M.glowLime, g, 0, 4.15, 0, false);
    mk(cyl(0.96, 0.96, 0.02, 40), M.graphite, g, 0, 4.2, 0, false);
    const raw = new MeshStandardNodeMaterial({ color: 0xf6f7f9, roughness: 0.3 });
    for (let i = 0; i < 6; i++) {
      const b = mk(rbox(0.62, 0.46, 0.5, 0.11, 2), raw, g, Math.cos(i * 2.1) * 0.45, 4.3 + (i % 2) * 0.12, Math.sin(i * 2.1) * 0.45);
      b.rotation.set(i * 0.7, i * 1.3, i * 0.4);
    }
    mk(cyl(0.42, 0.42, 0.5, 24), M.panel, g, 0, 2.75, 0);
    // Feed tube from the floor above: bodies arrive through the roof, not out of thin air.
    const top = HALL.h;
    mk(cyl(0.34, 0.34, top - 4.7, 32), M.white, g, 0, (top + 4.7) / 2, 0);
    for (let y = 6.2; y < top - 0.5; y += 1.8) mk(cyl(0.38, 0.38, 0.1, 32), M.graphite, g, 0, y, 0);
    mk(cyl(0.46, 0.46, 0.14, 32), M.graphite, g, 0, top - 0.07, 0);
    mk(cyl(0.4, 0.3, 0.3, 32), M.graphite, g, 0, 4.75, 0);
    this.pulse = mk(cyl(0.37, 0.37, 0.22, 32), M.glowLime, g, 0, top, 0, false);
    this.flap.position.set(0, 2.5, -0.42);
    g.add(this.flap);
    mk(box(0.8, 0.04, 0.84), M.graphite, this.flap, 0, 0, 0.42);
    line.onDwell(() => {
      const p = line.palletAt(SLOT.hopper);
      if (!p) return;
      const t = toyPool.get();
      p.setToy(t);
      t.drop(1.25);
      this.flapT = 0.5;
    });
  }
  update(dt: number) {
    this.flapT = Math.max(0, this.flapT - dt);
    this.flap.rotation.x = damp(this.flap.rotation.x, this.flapT > 0 ? 1.4 : 0, 12, dt);
    // A glowing ring rides down the feed tube while the belt indexes: the next body is coming.
    const ph = ((this.line.time % CYCLE) + CYCLE) % CYCLE;
    const u = ph < MOVE ? smooth(ph / MOVE) : 1;
    this.pulse.position.y = lerp(HALL.h - 0.3, 4.95, u);
    this.pulse.visible = ph < MOVE;
  }
}

// =====================================================================================
// 02 · Two-bone IK pick & place
// =====================================================================================

/** Grip point (top centre of the part's bounds, relative to its origin) and the lift that rests its bottom on a belt. */
function partGrab(make: () => Group) {
  const box = new Box3().setFromObject(make());
  const c = box.getCenter(new Vector3());
  return { at: new Vector3(c.x, box.max.y + 0.02, c.z), lift: -box.min.y + 0.005 };
}

/** Small belt that queues parts toward a pickup stop. */
class Feeder {
  group = new Group();
  parts: { obj: Group; s: number }[] = [];
  offset = uniform(0);
  private spawnT = 0;
  constructor(public start: Vector3, public end: Vector3, public make: () => Group, accent: Mesh['material'], public lift = 0) {
    const len = start.distanceTo(end);
    this.len = len;
    const mid = tmp.addVectors(start, end).multiplyScalar(0.5);
    this.group.position.set(mid.x, 0, mid.z);
    this.group.rotation.y = Math.atan2(end.x - start.x, end.z - start.z);
    const g = this.group;
    const belt = new MeshStandardNodeMaterial({ roughness: 0.8 });
    // Ribs in belt-local space would need local coords; world Z works since feeders run along Z.
    const dirZ = Math.sign(end.z - start.z);
    const u = fract(positionWorld.z.mul(dirZ).sub(this.offset).mul(3.4));
    belt.colorNode = mix(color(C.rubber), color(0x434c62), smoothstep(0.85, 0.92, u));
    mk(box(0.7, 0.05, len), belt, g, 0, start.y - 0.025, 0);
    for (const sx of [-1, 1]) {
      mk(rbox(0.1, 0.16, len, 0.03), M.white, g, sx * 0.4, start.y - 0.02, 0);
      mk(box(0.02, 0.03, len), accent as any, g, sx * 0.46, start.y - 0.04, 0, false);
    }
    mk(rbox(0.9, 0.3, len, 0.05), M.panel, g, 0, start.y - 0.26, 0);
    for (const s of [-len / 2 + 0.3, len / 2 - 0.3]) for (const sx of [-1, 1]) mk(box(0.1, start.y - 0.4, 0.1), M.graphite, g, sx * 0.3, (start.y - 0.4) / 2, s);
    // Spawn hatch at the far end and a yellow end-stop.
    mk(rbox(1.0, 0.9, 0.7, 0.08), M.white, g, 0, start.y + 0.25, -len / 2 - 0.2);
    mk(box(0.6, 0.35, 0.02), M.ink, g, 0, start.y + 0.17, -len / 2 + 0.16, false);
    mk(rbox(0.9, 0.2, 0.12, 0.04), M.yellow, g, 0, start.y + 0.05, len / 2 + 0.02);
  }

  /** Start with a full queue so the very first cycle already has parts. */
  prefill(parent: Object3D) {
    for (let i = 0; i < 3; i++) {
      const obj = this.make();
      parent.add(obj);
      this.parts.push({ obj, s: this.len - 0.35 - i * this.spacing });
    }
    this.update(0);
  }
  len: number;
  private spacing = 0.78;

  ready() { return this.parts.length > 0 && this.parts[0].s >= this.len - 0.35 - 1e-3; }
  pickPoint(out: Vector3) {
    out.lerpVectors(this.start, this.end, (this.len - 0.35) / this.len);
    out.y += this.lift;
    return out;
  }
  take() { return this.parts.shift()!.obj; }

  update(dt: number) {
    this.offset.value = (this.offset.value as number) + dt * 0.7;
    const stop = this.len - 0.35;
    this.parts.forEach((p, i) => {
      p.s = Math.min(p.s + dt * 0.7, stop - i * this.spacing);
      tmp.lerpVectors(this.start, this.end, p.s / this.len);
      tmp.y += this.lift;
      p.obj.position.copy(tmp);
      p.obj.scale.setScalar(Math.min(1, p.s / 0.3 + 0.05));
    });
    this.spawnT -= dt;
    const last = this.parts[this.parts.length - 1];
    if (this.parts.length < 4 && (!last || last.s > this.spacing) && this.spawnT <= 0) {
      const obj = this.make();
      obj.position.copy(this.start);
      this.group.parent!.add(obj);
      this.parts.push({ obj, s: 0 });
      this.spawnT = 0.4;
    }
  }
}

type WP = { to: () => Vector3; dur: number; grip?: number; arc?: number; done?: () => void };

/** Industrial arm: base yaw + two-bone IK (shoulder/elbow) + wrist kept vertical. */
export class IKArm {
  group = new Group();
  turret = new Group();
  shoulder = new Group();
  elbow = new Group();
  wrist = new Group();
  fingers: Mesh[] = [];
  tip = new Vector3();
  grip = 0;
  held: Group | null = null;
  heldOffset = new Vector3();
  private queue: WP[] = [];
  private cur: WP | null = null;
  private t = 0;
  private from = new Vector3();
  private fromGrip = 0;
  readonly shoulderY = 1.45;
  /** Elbow above (true) or below the shoulder→wrist line. */
  bendUp = true;
  readonly G = 0.42;
  lookHead: LookHead;

  constructor(public base: Vector3, public L1: number, public L2: number, accent: keyof typeof M, glowAccent: keyof typeof M) {
    const g = this.group;
    g.position.copy(base);
    mk(cyl(0.5, 0.56, 0.12, 32), M.graphite, g, 0, 0.06, 0);
    mk(cyl(0.34, 0.4, 0.95, 32), M.white, g, 0, 0.6, 0);
    mk(cyl(0.35, 0.35, 0.08, 32), M[glowAccent], g, 0, 0.9, 0, false);
    g.add(this.turret);
    this.turret.position.y = 1.08;
    mk(cyl(0.32, 0.34, 0.24, 32), M.graphite, this.turret, 0, 0, 0);
    mk(rbox(0.36, 0.36, 0.42, 0.08), M.white, this.turret, 0, 0.26, 0);
    this.shoulder.position.y = this.shoulderY - 1.08;
    this.turret.add(this.shoulder);
    mk(cylZ(0.56, 0.17), M.graphite, this.shoulder);
    mk(cylZ(0.58, 0.09), M[glowAccent], this.shoulder, 0, 0, 0);
    mk(rbox(L1, 0.24, 0.26, 0.09), M.white, this.shoulder, L1 / 2, 0, 0);
    mk(box(L1 * 0.7, 0.05, 0.27), M[accent], this.shoulder, L1 / 2, 0.06, 0, false);
    this.elbow.position.x = L1;
    this.shoulder.add(this.elbow);
    mk(cylZ(0.42, 0.14), M.graphite, this.elbow);
    mk(rbox(L2, 0.18, 0.2, 0.07), M.white, this.elbow, L2 / 2, 0, 0);
    mk(box(L2 * 0.5, 0.04, 0.21), M[accent], this.elbow, L2 / 2, 0.05, 0, false);
    this.wrist.position.x = L2;
    this.elbow.add(this.wrist);
    mk(cylZ(0.26, 0.1), M.graphite, this.wrist);
    // Gripper hangs along the wrist's +X (pointing down when solved).
    mk(cylX(0.2, 0.08), M.steel, this.wrist);
    mk(rbox(0.12, 0.3, 0.34, 0.03), M.white, this.wrist, 0.24, 0, 0);
    for (const s of [-1, 1]) {
      const f = mk(rbox(0.18, 0.06, 0.04, 0.015), M.graphite, this.wrist, 0.37, 0, s * 0.14);
      this.fingers.push(f);
    }
    // Little sensor head on the forearm: looks where the gripper goes.
    const pod = new Group();
    pod.position.set(L2 * 0.5, 0.18, 0);
    this.elbow.add(pod);
    this.lookHead = new LookHead(pod, { frequency: 2.4, zeta: 0.55, yawLimit: 1.4 });
    mk(sphere(0.09, 20, 14), M.white, this.lookHead.pitchPivot);
    const e = mk(sphere(0.035, 12, 10), M.eye, this.lookHead.pitchPivot, 0, 0.0, 0.08, false);
    this.lookHead.eyes.push(e);
    this.tip.set(base.x, 2.4, base.z);
  }

  get busy() { return this.cur !== null || this.queue.length > 0; }
  go(...wps: WP[]) { this.queue.push(...wps); }

  update(dt: number) {
    if (!this.cur && this.queue.length) {
      this.cur = this.queue.shift()!;
      this.from.copy(this.tip);
      this.fromGrip = this.grip;
      this.t = 0;
    }
    if (this.cur) {
      const w = this.cur;
      this.t = Math.min(1, this.t + dt / w.dur);
      const s = smooth(this.t);
      this.tip.lerpVectors(this.from, w.to(), s);
      if (w.arc) this.tip.y += Math.sin(Math.PI * s) * w.arc;
      if (w.grip !== undefined) this.grip = lerp(this.fromGrip, w.grip, s);
      if (this.t >= 1) { this.cur = null; w.done?.(); }
    }
    this.solve();
    this.lookHead.target.copy(this.tip);
    this.lookHead.update(dt);
  }

  solve() {
    const b = this.base;
    const dx = this.tip.x - b.x, dz = this.tip.z - b.z;
    this.turret.rotation.y = Math.atan2(-dz, dx);
    const wristY = this.tip.y + this.G;
    const { a1, a2 } = solveTwoBone(this.L1, this.L2, Math.hypot(dx, dz), wristY - (b.y + this.shoulderY), this.bendUp);
    this.shoulder.rotation.z = a1;
    this.elbow.rotation.z = a2;
    this.wrist.rotation.z = -Math.PI / 2 - a1 - a2;
    const open = 0.14 - this.grip * 0.05;
    this.fingers[0].position.z = -open;
    this.fingers[1].position.z = open;
    if (this.held) {
      // Keep the carried part world-aligned so it lands square on the toy.
      this.group.updateWorldMatrix(true, true);
      this.held.position.copy(this.tip).add(this.heldOffset);
      this.held.rotation.set(0, 0, 0);
      this.held.scale.setScalar(1);
    }
    if (debug.on) {
      this.shoulder.getWorldPosition(tmp);
      this.elbow.getWorldPosition(tmp2);
      this.wrist.getWorldPosition(tmp3);
      debug.line(tmp, tmp2, DBG.bone);
      debug.line(tmp2, tmp3, DBG.bone);
      debug.line(tmp3, this.tip, DBG.bone);
      debug.point(tmp, DBG.joint, 0.05);
      debug.point(tmp2, DBG.joint, 0.05);
      debug.point(tmp3, DBG.joint, 0.05);
      debug.point(this.tip, DBG.target, 0.07);
      tmp.set(this.base.x, this.base.y + this.shoulderY, this.base.z);
      debug.circle(tmp, this.L1 + this.L2, DBG.home, 40);
    }
  }
}

export class PickStation {
  group = new Group();
  front: IKArm;
  back: IKArm;
  shoulderFeed: Feeder;
  headFeed: Feeder;
  private x: number;
  private shoulderGrab: { at: Vector3; lift: number };
  private headGrab: { at: Vector3; lift: number };

  constructor(private line: Line) {
    this.x = line.slotX(SLOT.pick);
    const x = this.x;
    this.front = new IKArm(new Vector3(x, 0, 2.15), 1.45, 1.35, 'pink', 'glowPink');
    this.back = new IKArm(new Vector3(x, 0, -2.15), 1.45, 1.35, 'cyan', 'glowCyan');
    // Parts may be modelled away from their attach origin (a mouth on the front of the W…):
    // measure each one so it rests on the feeder by its real bottom and is gripped at its top.
    this.shoulderGrab = partGrab(makeShoulders);
    this.headGrab = partGrab(makeHead);
    this.shoulderFeed = new Feeder(new Vector3(x - 1.75, 1.0, 4.7), new Vector3(x - 1.75, 1.0, 1.75), () => makeShoulders(), M.glowPink, this.shoulderGrab.lift);
    this.headFeed = new Feeder(new Vector3(x + 1.75, 1.0, -4.7), new Vector3(x + 1.75, 1.0, -1.75), () => makeHead(), M.glowCyan, this.headGrab.lift);
    this.group.add(this.front.group, this.back.group, this.shoulderFeed.group, this.headFeed.group);
    this.shoulderFeed.prefill(this.group);
    this.headFeed.prefill(this.group);
    // Arms start already holding a part, hovering, ready for the first dwell.
    for (const [arm, make, grab] of [[this.front, makeShoulders, this.shoulderGrab], [this.back, makeHead, this.headGrab]] as const) {
      const part = make();
      this.group.add(part);
      arm.held = part;
      arm.heldOffset.copy(grab.at).negate();
      arm.grip = 1;
      arm.tip.copy(this.hoverFor(arm, arm === this.front ? this.shoulderFeed : this.headFeed));
      arm.solve();
    }
  }

  private hoverFor(arm: IKArm, feed: Feeder) {
    return new Vector3(lerp(arm.base.x, this.x, 0.5) + (feed.end.x - this.x) * 0.4, 2.55, arm.base.z * 0.62);
  }

  private toyAt() {
    if (this.line.moving) return null;
    return this.line.palletAt(SLOT.pick)?.toy ?? null;
  }

  private runArm(arm: IKArm, feed: Feeder, partY: number, grab: { at: Vector3 }, needs: (t: Toy) => boolean, attach: (t: Toy) => void, canStart: (t: Toy) => boolean) {
    // grab.at: where the gripper holds the part, relative to the part's origin (top centre).
    const hover = this.hoverFor(arm, feed);
    if (!arm.busy && !arm.held && feed.ready()) {
      const pick = feed.pickPoint(new Vector3()).add(grab.at);
      const above = pick.clone(); above.y += 0.7;
      const at = pick.clone();
      arm.go(
        { to: () => above, dur: 0.6, grip: 0, arc: 0.2 },
        { to: () => at, dur: 0.3 },
        {
          to: () => at, dur: 0.16, grip: 1, done: () => {
            const part = feed.take();
            arm.held = part;
            arm.heldOffset.copy(grab.at).negate();
          },
        },
        { to: () => above, dur: 0.3 },
        { to: () => hover, dur: 0.55 },
      );
    }
    const toy = this.toyAt();
    if (toy && arm.held && !arm.busy && needs(toy) && canStart(toy) && this.line.dwellLeft > 1.5) {
      const place = new Vector3(this.x, TOP_Y + partY, 0).add(grab.at);
      const above = place.clone(); above.y += 0.6;
      arm.go(
        { to: () => above, dur: 0.55, arc: 0.15 },
        { to: () => place, dur: 0.3 },
        {
          to: () => place, dur: 0.14, grip: 0, done: () => {
            arm.held?.removeFromParent();
            arm.held = null;
            const t = this.toyAt();
            if (t) attach(t);
          },
        },
        { to: () => above, dur: 0.28 },
      );
    }
  }

  update(dt: number) {
    this.shoulderFeed.update(dt);
    this.headFeed.update(dt);
    this.runArm(this.front, this.shoulderFeed, TOY.shouldersY, this.shoulderGrab, (t) => !t.hasShoulders, (t) => t.showShoulders(), () => true);
    this.runArm(this.back, this.headFeed, TOY.headY, this.headGrab, (t) => !t.hasHead, (t) => t.showHead(), (t) => t.hasShoulders);
    this.front.update(dt);
    this.back.update(dt);
    if (this.front.held && !this.front.held.parent) this.group.add(this.front.held);
    if (this.back.held && !this.back.held.parent) this.group.add(this.back.held);
  }
}

// =====================================================================================
// 03 · FABRIK spray-paint snake arm
// =====================================================================================
class Spray {
  mesh: InstancedMesh;
  items: { p: Vector3; v: Vector3; life: number }[] = [];
  private m = new Matrix4();
  private q = new Quaternion();
  private s = new Vector3();
  private i = 0;
  col = uniform(new Color(C.pink));
  constructor(parent: Object3D, n = 120) {
    const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    mat.colorNode = this.col;
    this.mesh = new InstancedMesh(sphere(1, 8, 6), mat, n);
    this.mesh.frustumCulled = false;
    for (let k = 0; k < n; k++) this.items.push({ p: new Vector3(), v: new Vector3(), life: 0 });
    parent.add(this.mesh);
  }
  emit(p: Vector3, dir: Vector3, count: number) {
    for (let k = 0; k < count; k++) {
      const it = this.items[this.i++ % this.items.length];
      it.p.copy(p);
      it.v.copy(dir).multiplyScalar(2.2 + Math.random()).add(tmp.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(0.9));
      it.life = 0.28 + Math.random() * 0.1;
    }
  }
  update(dt: number) {
    let n = 0;
    for (const it of this.items) {
      if (it.life <= 0) continue;
      it.life -= dt;
      it.p.addScaledVector(it.v, dt);
      this.s.setScalar(0.025 + (0.35 - it.life) * 0.08);
      this.m.compose(it.p, this.q, this.s);
      this.mesh.setMatrixAt(n++, this.m);
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

export class PaintStation {
  group = new Group();
  joints: Vector3[] = [];
  lengths: number[] = [];
  links: Mesh[] = [];
  balls: Mesh[] = [];
  nozzle = new Group();
  target = new Vector3();
  aim = new Vector3(0, -1, 0);
  private base: Vector3;
  private spray: Spray;
  private x: number;
  private idlePhase = 0;
  readonly N = 15; // links

  constructor(private line: Line) {
    this.x = line.slotX(SLOT.paint);
    this.base = new Vector3(this.x - 0.2, 1.15, -2.55);
    const g = this.group;
    // Pedestal
    mk(cyl(0.55, 0.62, 0.14, 32), M.graphite, g, this.base.x, 0.07, this.base.z);
    mk(rbox(0.9, 1.0, 0.9, 0.12), M.white, g, this.base.x, 0.6, this.base.z);
    mk(rbox(0.92, 0.12, 0.92, 0.05), M.glowViolet, g, this.base.x, 0.85, this.base.z, false);
    mk(cyl(0.3, 0.34, 0.12, 24), M.graphite, g, this.base.x, 1.12, this.base.z);
    // Paint tanks on the pedestal side
    for (let i = 0; i < 3; i++) {
      const col = [M.pink, M.cyan, M.lime][i];
      mk(cyl(0.12, 0.12, 0.5, 18), col, g, this.base.x - 0.75, 0.3, this.base.z - 0.25 + i * 0.25);
    }

    for (let i = 0; i <= this.N; i++) this.joints.push(new Vector3(this.base.x, this.base.y + i * 0.4, this.base.z));
    for (let i = 0; i < this.N; i++) {
      const len = i === 0 ? 0.5 : 0.4;
      this.lengths.push(len);
      const r = lerp(0.12, 0.06, i / this.N);
      const link = mk(UNIT_CYL, i % 2 ? M.white : M.panel, g);
      link.userData.r = r;
      this.links.push(link);
      // Joint balls in a vibrant pink → violet gradient.
      const col = new Color(C.pink).lerp(new Color(C.violet), i / this.N);
      const jm = new MeshStandardNodeMaterial({ color: col, roughness: 0.3 });
      jm.emissiveNode = color(col).mul(mix(float(0.25), float(1.4), themeU));
      this.balls.push(mk(sphere(r * 1.25, 18, 12), jm, g));
    }
    for (let i = 1; i <= this.N; i++) this.joints[i].set(this.base.x, this.base.y + 0.5 + (i - 1) * 0.35, this.base.z + (i - 1) * 0.05);
    // Nozzle
    g.add(this.nozzle);
    mk(cyl(0.05, 0.09, 0.24, 18).rotateX(Math.PI / 2), M.graphite, this.nozzle, 0, 0, 0.1);
    mk(cyl(0.06, 0.06, 0.04, 18).rotateX(Math.PI / 2), M.glowViolet, this.nozzle, 0, 0, 0.2, false);
    this.spray = new Spray(g);
    this.target.set(this.base.x + 0.8, 3.2, this.base.z + 1.4);
  }

  private want = new Vector3();
  private path = new Vector3();
  private aimTo = new Vector3();

  private idle(dt: number) {
    this.idlePhase += dt;
    const ph = this.idlePhase;
    this.want.set(this.base.x + 0.9 + Math.sin(ph * 0.7) * 0.8, 3.3 + Math.sin(ph * 1.1) * 0.35, this.base.z + 1.3 + Math.cos(ph * 0.5) * 0.4);
    this.aim.lerp(this.aimTo.set(Math.sin(ph * 0.6) * 0.4, -0.5, 0.8).normalize(), 1 - Math.exp(-dt * 3)).normalize();
    // Curious: lean toward the cursor when it comes close.
    if (app.cursor.distanceTo(this.want) < 5) this.want.lerp(this.aimTo.copy(app.cursor).setY(Math.max(2.4, app.cursor.y + 1.6)), 0.25);
  }

  update(dt: number) {
    const line = this.line;
    const toy = !line.moving ? line.palletAt(SLOT.paint)?.toy : null;
    let painting = false;
    if (toy && toy.hasHead && toy.paint < 1) {
      const t = line.dwellT;
      const u = range01(t, 0.6, 3.4);
      // Zig-zag sweep around the front of the toy while rising: paints bottom → top.
      const sweep = Math.sin(u * Math.PI * 3.0) * 1.9;
      const h = lerp(0.12, 1.12, u);
      const R = 0.95;
      this.path.set(this.x + Math.sin(sweep) * R, TOP_Y + h + 0.15, Math.cos(sweep) * R);
      if (t < 0.6) {
        this.idle(dt);
        this.want.lerp(this.path, smooth(t / 0.6));
      } else {
        this.want.copy(this.path);
        painting = t < 3.4;
      }
      this.aimTo.set(this.x, TOP_Y + h, 0).sub(this.want).normalize();
      this.aim.lerp(this.aimTo, 1 - Math.exp(-dt * 10)).normalize();
      if (painting) {
        toy.paint = u;
        toy.mat.active.value = 1;
        (this.spray.col.value as Color).set(toy.paintHex);
      }
      if (t >= 3.4) { toy.paint = 1; toy.mat.active.value = 0; }
    } else {
      if (toy && toy.paint >= 1) toy.mat.active.value = 0;
      this.idle(dt);
    }
    this.target.lerp(this.want, 1 - Math.exp(-dt * (painting ? 14 : 4)));
    this.solve();
    if (painting) this.spray.emit(this.joints[this.N], this.aim, 3);
    this.spray.update(dt);
  }

  private solve() {
    const J = this.joints, N = this.N;
    J[0].copy(this.base);
    J[1].copy(this.base).setY(this.base.y + this.lengths[0]);
    // Soft "pole": nudge the middle joints upward so the chain arches over the toy.
    for (let i = 2; i < N; i++) J[i].y += 0.03 * Math.sin((Math.PI * (i - 1)) / (N - 1));
    // The last link points along `aim`, so solve the rest of the chain to the wrist.
    const wrist = tmp.copy(this.target).addScaledVector(this.aim, -this.lengths[N - 1]);
    solveFabrik(J.slice(1, N), this.lengths.slice(1, N - 1), wrist, 16);
    J[N].copy(J[N - 1]).addScaledVector(this.aim, this.lengths[N - 1]);
    for (let i = 0; i < N; i++) {
      segment(this.links[i], J[i], J[i + 1], this.links[i].userData.r);
      this.balls[i].position.copy(J[i + 1]);
    }
    this.balls[N - 1].visible = false; // the nozzle sits there
    this.nozzle.position.copy(J[N]);
    this.nozzle.lookAt(tmp2.copy(J[N]).add(this.aim));
    if (debug.on) {
      debug.polyline(J, DBG.chain);
      for (const j of J) debug.point(j, DBG.joint, 0.045);
      debug.point(this.target, DBG.target, 0.08);
      debug.point(wrist, DBG.home, 0.05);
    }
  }
}

// =====================================================================================
// 04 · Inspection — spring-damped look-at scanner
// =====================================================================================
export class InspectStation {
  group = new Group();
  head: LookHead;
  private x: number;
  private beam: Mesh;
  private beamOp = uniform(0);
  private status = uniform(new Color(C.cyan));
  private passT = 0;
  private antenna: Antenna;
  constructor(private line: Line) {
    this.x = line.slotX(SLOT.inspect);
    const g = this.group;
    g.position.set(this.x, 0, 0);
    for (const z of [-1.35, 1.35]) {
      mk(rbox(0.3, 4.4, 0.3, 0.06), M.white, g, 0, 2.2, z);
      mk(cyl(0.3, 0.34, 0.1, 24), M.graphite, g, 0, 0.05, z);
    }
    mk(rbox(0.42, 0.36, 3.1, 0.08), M.white, g, 0, 4.45, 0);
    mk(box(0.44, 0.06, 3.12), M.glowYellow, g, 0, 4.3, 0, false);
    mk(cyl(0.07, 0.07, 1.0, 16), M.steel, g, 0, 3.8, 0.0);
    const mount = new Group();
    mount.position.set(0, 3.3, 0);
    g.add(mount);
    mk(cyl(0.2, 0.22, 0.14, 24), M.graphite, mount, 0, 0.0, 0);
    this.head = new LookHead(mount, { frequency: 1.4, zeta: 0.42, pitchMax: 1.35 });
    this.head.yawPivot.position.y = -0.12;
    this.head.pitchPivot.position.y = -0.32;
    const hp = this.head.pitchPivot;
    mk(rbox(0.12, 0.28, 0.12, 0.04), M.graphite, this.head.yawPivot, 0, -0.14, 0);
    mk(rbox(0.82, 0.56, 0.66, 0.2, 3), shell(), hp, 0, 0, 0);
    mk(rbox(0.6, 0.36, 0.06, 0.1, 2), M.ink, hp, 0, 0.02, 0.32);
    const lens = mk(cyl(0.13, 0.13, 0.05, 32).rotateX(Math.PI / 2), M.eye, hp, 0, 0.02, 0.36, false);
    lens.userData.sy = 1;
    this.head.eyes.push(lens);
    mk(cyl(0.17, 0.17, 0.03, 32).rotateX(Math.PI / 2), M.graphite, hp, 0, 0.02, 0.345);
    for (const s of [-1, 1]) mk(cyl(0.1, 0.1, 0.08, 20).rotateZ(Math.PI / 2), M.yellow, hp, s * 0.44, 0, 0);
    this.antenna = new Antenna(hp, new Vector3(0.2, 0.28, -0.1), 0.36, { ball: M.glowYellow, frequency: 1.8 });
    // Status light
    const sm = new MeshStandardNodeMaterial({ roughness: 0.3, color: 0xffffff });
    sm.emissiveNode = this.status.mul(mix(float(1.2), float(2.6), themeU));
    mk(sphere(0.12), sm, g, 0, 4.72, 1.2);
    mk(cyl(0.1, 0.12, 0.08, 16), M.graphite, g, 0, 4.64, 1.2);
    // Scan beam: a cone from the lens with moving TSL scanlines.
    const bm = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide });
    const lines = smoothstep(0.35, 0.5, sin(uv().y.mul(40).sub(time.mul(14))).mul(0.5).add(0.5));
    bm.colorNode = mix(color(C.red), color(C.yellow), uv().y);
    bm.opacityNode = this.beamOp.mul(lines.mul(0.6).add(0.15));
    const cone = new ConeGeometry(0.5, 1, 32, 1, true);
    cone.translate(0, -0.5, 0);
    cone.rotateX(-Math.PI / 2);
    this.beam = new Mesh(cone, bm);
    this.beam.position.set(0, 0.02, 0.36);
    hp.add(this.beam);
  }

  update(dt: number) {
    const toy = !this.line.moving ? this.line.palletAt(SLOT.inspect)?.toy : null;
    const t = this.line.dwellT;
    const scanning = !!toy && !toy.inspected && t > 0.25 && t < 2.8;
    if (toy && !toy.inspected && t > 0.1 && t < 3.0) {
      // Scan path: sweep the toy top to bottom.
      const u = range01(t, 0.3, 2.7);
      this.head.target.set(this.x + Math.sin(u * Math.PI * 4) * 0.35, TOP_Y + lerp(1.1, 0.15, u), 0.2);
      if (t > 2.8 && !toy.inspected) { toy.inspected = true; this.passT = 1.2; }
    } else {
      this.head.target.copy(app.cursor);
    }
    if (toy && !toy.inspected && t >= 2.8) { toy.inspected = true; this.passT = 1.2; }
    this.head.update(dt);
    this.antenna.update(dt);
    this.beamOp.value = damp(this.beamOp.value as number, scanning ? 1 : 0, 12, dt);
    this.beam.visible = (this.beamOp.value as number) > 0.01;
    if (this.beam.visible) {
      this.head.pitchPivot.getWorldPosition(tmp);
      const d = Math.max(0.3, tmp.distanceTo(this.head.target) - 0.3);
      this.beam.scale.set(0.5 + Math.sin(app.time * 3) * 0.1, 0.12, d);
    }
    this.passT = Math.max(0, this.passT - dt);
    const st = this.status.value as Color;
    if (this.passT > 0) st.set(C.green);
    else if (scanning) st.set(Math.sin(app.time * 18) > 0 ? C.yellow : C.orange);
    else st.set(C.cyan);
  }
}

// =====================================================================================
// 05 · Packing — box hung on a spring pendulum, lowered over the toy
// =====================================================================================
export class PackStation {
  group = new Group();
  trolley = new Group();
  hanging: Group;
  head: LookHead;
  antlers = new Group();
  private x: number;
  private spring = new SpringV3(1.25, 0.32);
  private hook = new Vector3();
  private trolleyZ = -2.3;
  private hookY = 3.15;
  private cable: Mesh;
  private boxScale = new SpringScalar(2.6, 0.35, 1);
  private hasBox = true;
  readonly magZ = -2.3;
  readonly beamY = 4.35;

  constructor(private line: Line) {
    this.x = line.slotX(SLOT.pack);
    const g = this.group;
    g.position.set(this.x, 0, 0);
    for (const z of [-3.0, 1.4]) for (const sx of [-1, 1]) {
      mk(rbox(0.24, this.beamY, 0.24, 0.05), M.white, g, sx * 0.9, this.beamY / 2, z);
      mk(cyl(0.22, 0.26, 0.08, 20), M.graphite, g, sx * 0.9, 0.04, z);
    }
    for (const sx of [-1, 1]) {
      mk(rbox(0.26, 0.3, 4.7, 0.06), M.white, g, sx * 0.9, this.beamY + 0.1, -0.8);
      mk(box(0.28, 0.05, 4.72), M.glowOrange, g, sx * 0.9, this.beamY - 0.06, -0.8, false);
    }
    mk(rbox(2.06, 0.22, 0.26, 0.05), M.white, g, 0, this.beamY + 0.1, 1.4);
    mk(rbox(2.06, 0.22, 0.26, 0.05), M.white, g, 0, this.beamY + 0.1, -3.0);
    // Box magazine (stack of flat-packed boxes) behind the line
    mk(rbox(1.5, 0.8, 1.3, 0.06), M.panel, g, 0, 0.4, this.magZ);
    for (let i = 0; i < 6; i++) mk(box(1.1, 0.06, 0.95), i % 2 ? M.white : M.panel, g, 0, 0.83 + i * 0.065, this.magZ);
    // Trolley riding the beams
    g.add(this.trolley);
    mk(rbox(2.0, 0.22, 0.6, 0.06), M.graphite, this.trolley, 0, 0, 0);
    mk(rbox(0.5, 0.3, 0.5, 0.08), M.white, this.trolley, 0, -0.22, 0);
    mk(cylZ(0.52, 0.12), M.glowOrange, this.trolley, 0, -0.22, 0);
    this.cable = mk(UNIT_CYL, M.graphite, g);
    this.hanging = makeBox();
    g.add(this.hanging);
    this.spring.snap(tmp.set(0, this.hookY - TOY.box.h, this.magZ));

    // Packer bot on top of the front beam (the one that gets antlers at Christmas).
    const perch = new Group();
    perch.position.set(0.0, this.beamY + 0.25, 1.4);
    g.add(perch);
    mk(cyl(0.18, 0.22, 0.1, 20), M.graphite, perch);
    this.head = new LookHead(perch, { frequency: 2.6, zeta: 0.35, pitchMin: -0.6, pitchMax: 1.0 });
    this.head.pitchPivot.position.y = 0.28;
    const hp = this.head.pitchPivot;
    mk(sphere(0.26, 28, 20), shell(), hp).scale.set(1.1, 0.9, 1);
    mk(rbox(0.38, 0.16, 0.08, 0.06), M.ink, hp, 0, 0.02, 0.22);
    for (const s of [-1, 1]) {
      const e = mk(sphere(0.04, 12, 10), M.eye, hp, s * 0.09, 0.03, 0.26, false);
      this.head.eyes.push(e);
    }
    hp.add(this.antlers);
    this.antlers.visible = false;
  }

  update(dt: number) {
    const line = this.line;
    const p = !line.moving ? line.palletAt(SLOT.pack) : undefined;
    const toy = p?.toy;
    const t = line.dwellT;
    const work = !!toy && !toy.packed && toy.paint >= 1;
    const low = TOP_Y; // box bottom when packed
    let wantZ = this.magZ, wantHook = 3.15, stiff = false;
    if (work && this.hasBox) {
      wantZ = t < 1.0 ? lerp(this.magZ, 0, smooth(range01(t, 0, 1.0))) : 0;
      wantHook = t < 1.0 ? 3.15 : lerp(3.15, low + TOY.box.h + 0.02, smooth(range01(t, 1.0, 1.9)));
      stiff = t > 1.5;
      if (t >= 1.95) {
        toy.pack();
        toy.box.scale.set(1.04, 0.92, 1.04);
        this.hasBox = false;
        this.hanging.visible = false;
      }
    } else if (!this.hasBox && toy?.packed && t < 2.9) {
      wantZ = 0;
      wantHook = lerp(low + TOY.box.h, 3.15, smooth(range01(t, 2.0, 2.9)));
    } else if (!this.hasBox) {
      wantZ = this.magZ;
      if (Math.abs(this.trolleyZ - this.magZ) < 0.05) {
        this.hasBox = true;
        this.hanging.visible = true;
        syncBox(this.hanging);
        this.boxScale.value = 0.2;
        this.spring.snap(tmp.set(0, 3.15 - TOY.box.h, this.magZ));
      }
    }
    this.trolleyZ = damp(this.trolleyZ, wantZ, work ? 30 : 4, dt);
    this.hookY = damp(this.hookY, wantHook, 30, dt);
    this.trolley.position.set(0, this.beamY - 0.1, this.trolleyZ);
    this.hook.set(0, this.hookY - TOY.box.h, this.trolleyZ);
    // Spring pendulum: the box lags behind the trolley and swings.
    if (stiff) { this.spring.frequency = 4; this.spring.zeta = 1; } else { this.spring.frequency = 1.25; this.spring.zeta = 0.32; }
    const sp = this.spring.update(this.hook, dt);
    this.hanging.position.copy(sp);
    this.hanging.rotation.x = clamp((sp.z - this.hook.z) * -0.9, -0.5, 0.5);
    const sc = this.boxScale.update(1, dt);
    this.hanging.scale.setScalar(sc);
    segment(this.cable, tmp.set(0, this.beamY - 0.4, this.trolleyZ), tmp2.set(sp.x, sp.y + TOY.box.h, sp.z), 0.02);
    this.cable.visible = this.hasBox || this.hookY < 3.1;
    // Squash recovery on the packed box
    if (toy?.packed) toy.box.scale.lerp(tmp.set(1, 1, 1), 1 - Math.exp(-dt * 10));

    this.head.target.copy(work || !this.hasBox ? this.hanging.getWorldPosition(tmp3) : app.cursor);
    this.head.update(dt);
    if (debug.on) {
      this.group.localToWorld(tmp.copy(this.hook));
      this.group.localToWorld(tmp2.copy(sp));
      debug.point(tmp, DBG.target, 0.07);
      debug.line(tmp, tmp2, DBG.rope);
      debug.point(tmp2, DBG.joint, 0.06);
    }
  }
}

// =====================================================================================
// Output — push the box onto a roller ramp, queue it for the centipede
// =====================================================================================
/** Where the outfeed conveyor ends: the centipede's loading bay. */
export const BAY = { x: 15.0, z: 3.9 };

export class OutputStation {
  group = new Group();
  /** Accumulating conveyor from the line to the loading bay. */
  buffer: Conveyor;
  private pusher = new Group();
  private pushing: Toy | null = null;
  private x: number;

  constructor(private line: Line) {
    this.x = line.slotX(SLOT.out);
    const x = this.x;
    const g = this.group;
    // Pusher behind the belt
    mk(rbox(1.2, 0.8, 0.9, 0.08), M.white, g, x, 0.95, -1.5);
    mk(box(1.22, 0.1, 0.92), M.glowLime, g, x, 1.2, -1.5, false);
    g.add(this.pusher);
    this.pusher.position.set(x, TOP_Y + 0.45, -1.0);
    mk(rbox(1.0, 0.7, 0.08, 0.03), M.yellow, this.pusher, 0, 0, 0);
    mk(cylZ(0.8, 0.06), M.steel, this.pusher, 0, 0, -0.4);
    // Gravity section off the belt, then a long powered run to the bay.
    this.buffer = new Conveyor(
      [new Vector3(x, TOP_Y, 0.95), new Vector3(x, 0.95, 2.2), new Vector3(x, 0.95, BAY.z), new Vector3(BAY.x, 0.95, BAY.z)],
      { radius: 1.0, speed: 1.8, gap: 1.06, hold: true },
    );
    g.add(this.buffer.group);
  }

  update(dt: number) {
    const line = this.line;
    const t = line.dwellT;
    const p = !line.moving ? line.palletAt(SLOT.out) : undefined;
    // Every packed box leaves the line (unless the buffer is backed up all the way).
    if (p?.toy?.packed && !this.pushing && t > 0.15 && t < 0.4 && this.buffer.freeAt(0.12)) {
      this.pushing = p.takeToy();
      const toy = this.pushing!;
      toy.group.getWorldPosition(tmp);
      this.group.add(toy.group);
      toy.group.position.copy(tmp);
    }
    if (this.pushing) {
      const u = range01(t, 0.4, 1.0);
      const pz = lerp(-1.0, 0.65, smooth(u));
      this.pusher.position.z = pz;
      this.pushing.group.position.z = Math.max(this.pushing.group.position.z, pz + 0.04 + TOY.box.d / 2);
      if (u >= 1) {
        this.buffer.add(this.pushing, this.pushing.group.position.z - 0.95);
        this.pushing = null;
      }
    } else {
      this.pusher.position.z = damp(this.pusher.position.z, -1.0, 6, dt);
    }
    this.buffer.update(dt);
  }
}

export { P, BELT_Y };
