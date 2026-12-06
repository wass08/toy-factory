import { Group, Mesh, MeshBasicNodeMaterial, PlaneGeometry, Vector3 } from 'three/webgpu';
import { color, float, smoothstep, uv } from 'three/tsl';
import { cyl, mk, rbox, sphere, box } from '../core/geo';
import { M, shell } from '../core/materials';
import { app } from '../core/state';
import { debug, DBG } from '../core/debug';
import { Leg, LegOwner, updateGait } from './legs';
import { damp, wrapAngle } from '../math/spring';
import { heightAt } from '../world/terrain';
import { Antenna } from '../physics/antenna';
import { LookHead } from './lookHead';
import type { Toy } from '../world/toy';
import { Path, roundedPath } from '../world/path';
import { RAMP, STAIRS } from '../world/terrain';

/*
 * Cargo centipede: the head follows a closed path, every segment keeps a fixed distance to the
 * one ahead (follow-the-leader chain constraint), and each segment steps with the shared leg
 * system (legs.ts): stairs, ramp and pipes are all just heightAt() to it.
 */

const RIDE = 0.68;
const SPACING = 1.22;
const tmp = new Vector3();
const tmp2 = new Vector3();
const tmp3 = new Vector3();
/** Max bend between neighbouring segments in lab (goal) mode, radians. */
const MAX_BEND = 0.5;

/**
 * Past the loading bay, up the stairs, along the mezzanine past the shipping hatch, down the ramp,
 * then back along the front of the whole line (cable bridge, pipes) and a U-turn.
 */
const SX = (STAIRS.x0 + STAIRS.x1) / 2, RX = (RAMP.x0 + RAMP.x1) / 2;
export const LANE = { mezzZ: -6.6, innerZ: 6.0, frontZ: 10.5, turnX: 0 };
export const LOOP = new Path(
  roundedPath(
    [
      new Vector3(SX, 0, LANE.innerZ), new Vector3(SX, 0, LANE.mezzZ), new Vector3(RX, 0, LANE.mezzZ),
      new Vector3(RX, 0, LANE.frontZ), new Vector3(LANE.turnX, 0, LANE.frontZ), new Vector3(LANE.turnX, 0, LANE.innerZ),
    ],
    2.4,
    true,
    0.1,
  ),
  true,
);

/** Soft dark contact shadow that sits on the ground under a body (grounds it in the shade). */
const blobMat = (() => {
  const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const d = uv().sub(0.5).length().mul(2);
  m.colorNode = color(0x1e2638);
  m.opacityNode = float(1).sub(smoothstep(0.15, 1.0, d)).mul(0.42);
  return m;
})();
const blobGeo = new PlaneGeometry(1.5, 1.25).rotateX(-Math.PI / 2);

export class Segment implements LegOwner {
  obj = new Group();
  vel = new Vector3();
  yaw = 0;
  yawRate = 0;
  legs: Leg[] = [];
  cargo: Toy | null = null;
  incoming = false;
  anchor = new Group();
  prev = new Vector3();
  y = RIDE;
  blob = new Mesh(blobGeo, blobMat);
}

export class Centipede {
  group = new Group();
  head = new Segment();
  segs: Segment[] = [];
  legs: Leg[] = [];
  look: LookHead;
  nose: Mesh;
  antlers = new Group();
  private u = 8.5; // start with the head near the top of the stairs
  private len: number;
  speed = 2.1;
  /** Foot drift (m) before a leg steps. */
  threshold = 0.4;
  /** Walk to this point instead of following the factory loop (lab mode). */
  goal: Vector3 | null = null;
  /** Max heading change (rad/s) when steering towards the goal. */
  turnRate = 2.2;
  private antennas: Antenna[] = [];

  set stepTime(t: number) { for (const l of this.legs) l.dur = t; }

  constructor(parent: Group, count = 18, opts: { goal?: Vector3 } = {}) {
    this.goal = opts.goal ?? null;
    parent.add(this.group);
    this.len = LOOP.length;
    // Head
    const h = this.head.obj;
    this.group.add(h);
    mk(sphere(0.52, 36, 26), shell(), h, 0, 0.08, 0).scale.set(1.12, 0.82, 1.0);
    mk(cyl(0.5, 0.5, 0.08, 36), M.glowLime, h, -0.08, 0.02, 0, false).scale.set(1.12, 1, 1.0);
    // Forklift mandibles
    for (const s of [-1, 1]) mk(rbox(0.5, 0.05, 0.08, 0.02), M.graphite, h, 0.55, -0.18, s * 0.22);
    // LookHead looks down its +Z; this mount turns that to face the head's +X.
    const mount = new Group();
    mount.position.set(0.36, 0.16, 0);
    mount.rotation.y = Math.PI / 2;
    h.add(mount);
    this.look = new LookHead(mount, { frequency: 2.0, zeta: 0.5, yawLimit: 1.0, pitchMin: -0.5, pitchMax: 0.5 });
    const lp = this.look.pitchPivot;
    mk(rbox(0.56, 0.28, 0.12, 0.06), M.ink, lp, 0, 0, 0.16);
    for (const s of [-1, 1]) {
      const e = mk(sphere(0.07, 14, 10), M.eye, lp, s * 0.13, 0.03, 0.23, false);
      this.look.eyes.push(e);
    }
    this.nose = mk(sphere(0.1, 16, 12), M.glowRed, h, 0.6, 0.02, 0, false);
    this.nose.visible = false;
    h.add(this.antlers);
    this.antlers.visible = false;
    this.antennas.push(new Antenna(h, new Vector3(0.1, 0.32, 0.18), 0.5, { ball: M.glowYellow, frequency: 1.6, zeta: 0.12 }));
    this.antennas.push(new Antenna(h, new Vector3(0.1, 0.32, -0.18), 0.5, { ball: M.glowYellow, frequency: 1.7, zeta: 0.12 }));

    const style = { femurR: 0.06, tibiaR: 0.048, shell: M.white, joint: M.graphite, tip: M.yellow, coxa: 0.1 };
    const accents = [M.glowCyan, M.glowYellow];
    for (let i = 0; i < count; i++) {
      const s = new Segment();
      this.segs.push(s);
      this.group.add(s.obj);
      const o = s.obj;
      mk(rbox(1.0, 0.46, 0.82, 0.2, 3), shell(), o, 0, 0, 0);
      mk(box(1.02, 0.07, 0.84), accents[i % 2], o, 0, -0.06, 0, false);
      mk(rbox(0.76, 0.04, 0.6, 0.02), M.panel, o, 0, 0.235, 0);
      mk(sphere(0.12, 16, 12), M.graphite, o, -0.62, 0, 0);
      s.anchor.position.set(0, 0.255, 0);
      o.add(s.anchor);
      for (const side of [1, -1]) {
        const leg = new Leg(s, new Vector3(0, -0.06, 0.42 * side), new Vector3(0.05, 0, 1.3 * side), 0.66, 0.84, style);
        leg.dur = 0.18;
        leg.baseLift = 0.24;
        s.legs.push(leg);
        this.legs.push(leg);
      }
    }
    // Wave gait: a leg waits for the opposite leg and the same-side legs next to it.
    this.segs.forEach((s, i) => {
      const [l, r] = s.legs;
      l.neighbors.push(r); r.neighbors.push(l);
      for (const j of [i - 1, i + 1]) {
        const n = this.segs[j];
        if (!n) continue;
        l.neighbors.push(n.legs[0]);
        r.neighbors.push(n.legs[1]);
      }
    });

    // Lay the body along the path.
    for (const s of [this.head, ...this.segs]) { s.blob.renderOrder = 1; this.group.add(s.blob); }
    this.place(0, true);
    for (const s of [this.head, ...this.segs]) {
      s.y = heightAt(s.obj.position.x, s.obj.position.z) + RIDE;
      s.obj.position.y = s.y;
    }
    for (const l of this.legs) l.plant();
  }

  private pointAt(dist: number, out: Vector3) {
    return LOOP.pointAt(dist, out);
  }

  /** Lab mode: steer the head towards the goal (turn-rate limited) and slow down on arrival. */
  private steer(dt: number, init: boolean) {
    const head = this.head;
    head.prev.copy(head.obj.position);
    if (init) { head.obj.position.set(0, 0, 0); return 0; }
    const g = this.goal!;
    const p = head.obj.position;
    const dx = g.x - p.x, dz = g.z - p.z;
    const dist = Math.hypot(dx, dz);
    let yaw = head.yaw;
    const diff = dist > 0.3 ? wrapAngle(Math.atan2(-dz, dx) - yaw) : 0;
    // Slow down for sharp turns (a target behind it means turning first, not charging ahead),
    // and arrive gently.
    const v = this.speed * Math.min(1, Math.max(0, (dist - 1.1) / 1.4)) * Math.max(0.2, Math.cos(diff) * 0.8 + 0.2);
    // The faster it walks, the wider its turning circle (no spinning on the spot at full speed).
    const rate = Math.min(this.turnRate, 0.9 + v / 1.6);
    yaw += Math.max(-rate * dt, Math.min(rate * dt, diff));
    p.x += Math.cos(yaw) * v * dt;
    p.z -= Math.sin(yaw) * v * dt;
    return yaw;
  }

  private place(dt: number, init = false) {
    const head = this.head;
    let yaw: number;
    if (this.goal) {
      yaw = this.steer(dt, init);
    } else {
      const hp = this.pointAt(this.u, tmp);
      const ahead = this.pointAt(this.u + 0.3, tmp2);
      head.prev.copy(head.obj.position);
      head.obj.position.set(hp.x, 0, hp.z);
      yaw = Math.atan2(-(ahead.z - hp.z), ahead.x - hp.x);
    }
    head.yawRate = init ? 0 : wrapAngle(yaw - head.yaw) / Math.max(dt, 1e-4);
    head.yaw = yaw;
    let lead = head.obj.position;
    const leadFwd = tmp3.set(Math.cos(yaw), 0, -Math.sin(yaw));
    for (let i = 0; i < this.segs.length; i++) {
      const s = this.segs[i];
      s.prev.copy(s.obj.position);
      const spacing = i === 0 ? SPACING * 0.95 : SPACING;
      if (init && this.goal) {
        s.obj.position.set(-(spacing * 0.95 + i * SPACING), 0, 0);
      } else if (init) {
        this.pointAt(this.u - spacing * 0.95 - i * SPACING, s.obj.position);
      } else if (this.goal) {
        // Chain constraint: stay exactly `spacing` behind the segment ahead...
        tmp.subVectors(s.obj.position, lead).setY(0);
        if (tmp.lengthSq() < 1e-8) tmp.set(-leadFwd.x, 0, -leadFwd.z);
        tmp.normalize();
        // ...with a joint limit: never bend more than MAX_BEND away from straight behind the
        // segment ahead, so the body can curve but never fold back into a knot.
        const bx = -leadFwd.x, bz = -leadFwd.z;
        const ang = Math.atan2(bx * tmp.z - bz * tmp.x, bx * tmp.x + bz * tmp.z);
        if (Math.abs(ang) > MAX_BEND) {
          const a = Math.sign(ang) * MAX_BEND, c = Math.cos(a), sn = Math.sin(a);
          tmp.set(bx * c - bz * sn, 0, bx * sn + bz * c);
        }
        s.obj.position.set(lead.x + tmp.x * spacing, 0, lead.z + tmp.z * spacing);
        leadFwd.set(-tmp.x, 0, -tmp.z);
      } else {
        // A follow-the-leader chain cuts corners more and more towards the tail. A soft pull to
        // where this segment "should" be on the path keeps a long body on its lane...
        this.pointAt(this.u - spacing * 0.95 - i * SPACING, tmp2);
        const k = 1 - Math.exp(-dt * 5);
        s.obj.position.x += (tmp2.x - s.obj.position.x) * k;
        s.obj.position.z += (tmp2.z - s.obj.position.z) * k;
        // ...then the chain constraint: stay exactly `spacing` behind the segment ahead.
        tmp.subVectors(s.obj.position, lead).setY(0);
        if (tmp.lengthSq() < 1e-8) tmp.set(-1, 0, 0);
        tmp.setLength(spacing);
        s.obj.position.set(lead.x + tmp.x, 0, lead.z + tmp.z);
      }
      const fy = Math.atan2(-(lead.z - s.obj.position.z), lead.x - s.obj.position.x);
      s.yawRate = init ? 0 : damp(s.yawRate, wrapAngle(fy - s.yaw) / Math.max(dt, 1e-4), 10, dt);
      s.yaw = fy;
      lead = s.obj.position;
    }
    for (const s of [head, ...this.segs]) {
      if (init) s.vel.set(0, 0, 0);
      else s.vel.subVectors(s.obj.position, s.prev).divideScalar(Math.max(dt, 1e-4)).setY(0);
    }
  }

  update(dt: number) {
    if (!this.goal) this.u += this.speed * dt;
    this.place(dt);
    updateGait(this.legs, dt, { threshold: this.threshold, lead: 0.12, maxSteps: 99, tidy: this.goal ? 0.12 : undefined });

    // Heights: each segment rides above its own two feet, the head above the ground.
    const head = this.head;
    head.y = damp(head.y, heightAt(head.obj.position.x, head.obj.position.z) + RIDE + 0.12, 8, dt);
    head.obj.position.y = head.y;
    head.obj.rotation.set(0, head.yaw, 0);
    let prevY = head.y;
    let prevP = head.obj.position;
    for (const s of this.segs) {
      let avg = 0;
      let lifted = 0;
      for (const l of s.legs) { avg += l.groundY; if (!l.planted) lifted += Math.sin(Math.PI * l.t); }
      avg /= s.legs.length;
      s.y = damp(s.y, Math.max(avg, heightAt(s.obj.position.x, s.obj.position.z)) + RIDE + lifted * 0.02, 10, dt);
      s.obj.position.y = s.y;
      const pitch = Math.atan2(prevY - s.y, Math.hypot(prevP.x - s.obj.position.x, prevP.z - s.obj.position.z));
      s.obj.rotation.order = 'YZX';
      s.obj.rotation.set(0, s.yaw, pitch);
      prevY = s.y;
      prevP = s.obj.position;
    }
    for (const s of [head, ...this.segs]) {
      const p = s.obj.position;
      s.blob.position.set(p.x, heightAt(p.x, p.z) + 0.012, p.z);
      s.blob.rotation.y = s.yaw;
    }
    this.group.updateMatrixWorld(true);
    for (const l of this.legs) l.pose();

    // Head looks where it is going, glancing at the cursor when close.
    head.obj.localToWorld(this.look.target.set(3, -0.3, 0));
    if (app.cursor.distanceTo(head.obj.position) < 6) this.look.target.lerp(app.cursor, 0.7);
    this.look.update(dt);
    for (const a of this.antennas) a.update(dt);

    if (debug.on) {
      let a = head.obj.position;
      for (const s of this.segs) {
        debug.line(a, s.obj.position, DBG.chain);
        debug.point(s.obj.position, DBG.joint, 0.07);
        a = s.obj.position;
      }
      for (const l of this.legs) l.drawDebug();
    }
  }
}
