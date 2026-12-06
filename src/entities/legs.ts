import { Group, Material, Object3D, Vector3 } from 'three/webgpu';
import { cylX, mk, sphere, cyl } from '../core/geo';
import { M } from '../core/materials';
import { debug, DBG } from '../core/debug';
import { solveTwoBone } from '../math/ik';
import { heightAt } from '../world/terrain';

/*
 * Procedural legs shared by the spider and the centipede.
 *
 * Each foot stays planted in world space until it drifts too far from its "home" (a rest spot
 * attached to the body, projected on the ground and pushed ahead by the body velocity).
 * A leg may only lift if all its neighbours are planted: that one rule produces the gait.
 * The leg pose itself is coxa yaw + analytic two-bone IK (knee up).
 */

export interface LegOwner {
  obj: Object3D;
  vel: Vector3;
  yaw: number;
  yawRate: number;
}

export type LegStyle = {
  femurR: number;
  tibiaR: number;
  shell: Material;
  joint: Material;
  tip: Material;
  coxa: number;
};

const local = new Vector3();
const tmp = new Vector3();
const a = new Vector3();
const b = new Vector3();

export class Leg {
  root = new Group();
  femurPivot = new Group();
  kneePivot = new Group();
  foot = new Vector3();
  /** Foot height ignoring the step arc (used to level the body). */
  groundY = 0;
  from = new Vector3();
  to = new Vector3();
  target = new Vector3();
  home = new Vector3();
  t = 1;
  dur = 0.22;
  lift = 0.3;
  error = 0;
  idle = 0;
  neighbors: Leg[] = [];
  onLand?: (p: Vector3) => void;

  constructor(
    public owner: LegOwner,
    public hipLocal: Vector3,
    public homeLocal: Vector3,
    public L1: number,
    public L2: number,
    public style: LegStyle,
  ) {
    const { coxa } = style;
    owner.obj.add(this.root);
    this.root.position.copy(hipLocal);
    mk(sphere(style.femurR * 1.6, 16, 12), style.joint, this.root);
    mk(cylX(coxa, style.femurR * 1.2), style.joint, this.root);
    this.femurPivot.position.x = coxa;
    this.root.add(this.femurPivot);
    mk(cylX(L1, style.femurR, style.femurR * 0.85), style.shell, this.femurPivot);
    this.kneePivot.position.x = L1;
    this.femurPivot.add(this.kneePivot);
    mk(sphere(style.femurR * 1.25, 16, 12), style.joint, this.kneePivot);
    mk(cylX(L2 - style.tibiaR, style.tibiaR, style.tibiaR * 0.45), style.shell, this.kneePivot);
    mk(sphere(style.tibiaR * 1.1, 14, 10), style.tip, this.kneePivot, L2 - style.tibiaR * 0.8, 0, 0);
    mk(cyl(style.femurR * 0.9, style.femurR * 0.9, 0.02, 16).rotateZ(Math.PI / 2), style.tip, this.kneePivot, 0.04, 0, 0, false);
  }

  get planted() { return this.t >= 1; }

  /** Snap the foot to its home (spawn). */
  plant() {
    this.computeHome(0);
    this.foot.copy(this.home);
    this.groundY = this.foot.y;
    this.t = 1;
  }

  computeHome(lead: number) {
    const o = this.owner;
    const yaw = o.yaw + o.yawRate * lead;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const lx = this.homeLocal.x, lz = this.homeLocal.z;
    const p = o.obj.position;
    this.home.set(p.x + c * lx + s * lz, 0, p.z - s * lx + c * lz);
    this.home.addScaledVector(o.vel, lead);
    this.home.y = heightAt(this.home.x, this.home.z);
  }

  startStep() {
    this.from.copy(this.foot);
    this.to.copy(this.target);
    this.t = 0;
    // Clear whatever lies between the two footholds.
    let maxH = 0;
    for (let i = 1; i < 6; i++) {
      a.lerpVectors(this.from, this.to, i / 6);
      maxH = Math.max(maxH, heightAt(a.x, a.z));
    }
    const base = Math.max(this.from.y, this.to.y);
    this.lift = this.baseLift + Math.max(0, maxH - base);
  }
  baseLift = 0.28;

  updateStep(dt: number) {
    if (this.t >= 1) return;
    if (this.t < 0.75) this.to.lerp(this.target, 0.25); // keep chasing a moving home
    this.t = Math.min(1, this.t + dt / this.dur);
    const t = this.t;
    const s = t * t * (3 - 2 * t);
    this.foot.lerpVectors(this.from, this.to, s);
    this.groundY = this.foot.y;
    this.foot.y += Math.sin(Math.PI * t) * this.lift;
    this.foot.y = Math.max(this.foot.y, heightAt(this.foot.x, this.foot.z));
    if (this.t >= 1) {
      this.foot.copy(this.to);
      this.groundY = this.foot.y;
      this.idle = 0;
      this.onLand?.(this.foot);
    }
  }

  /** IK pose in the owner's local space. Owner matrixWorld must be current. */
  pose() {
    local.copy(this.foot);
    this.owner.obj.worldToLocal(local);
    const dx = local.x - this.hipLocal.x;
    const dy = local.y - this.hipLocal.y;
    const dz = local.z - this.hipLocal.z;
    this.root.rotation.y = Math.atan2(-dz, dx);
    const { a1, a2 } = solveTwoBone(this.L1, this.L2, Math.hypot(dx, dz) - this.style.coxa, dy, true);
    this.femurPivot.rotation.z = a1;
    this.kneePivot.rotation.z = a2;
  }

  drawDebug() {
    if (!debug.on) return;
    this.root.getWorldPosition(a);
    this.kneePivot.getWorldPosition(b);
    this.femurPivot.getWorldPosition(tmp);
    debug.line(a, tmp, DBG.bone);
    debug.line(tmp, b, DBG.bone);
    debug.line(b, this.foot, DBG.bone);
    debug.point(tmp, DBG.joint, 0.035);
    debug.point(b, DBG.joint, 0.04);
    debug.point(this.foot, this.planted ? DBG.foot : DBG.target, 0.06);
    a.copy(this.home); a.y += 0.02;
    debug.circle(a, 0.12, DBG.home, 14);
    if (!this.planted) {
      debug.point(this.to, DBG.target, 0.05);
      debug.line(this.foot, this.to, DBG.target);
    }
  }
}

export type GaitOptions = {
  threshold: number;
  lead: number;
  maxSteps: number;
  /** Re-centre feet once the body stops. */
  tidy?: number;
};

/** Runs the stepping rules over a set of legs. */
export function updateGait(legs: Leg[], dt: number, opt: GaitOptions) {
  let stepping = 0;
  for (const leg of legs) {
    leg.computeHome(opt.lead);
    leg.target.copy(leg.home);
    leg.error = Math.hypot(leg.foot.x - leg.target.x, leg.foot.z - leg.target.z);
    if (!leg.planted) stepping++;
    else leg.idle += dt;
  }
  const order = legs.filter((l) => l.planted).sort((x, y) => y.error - x.error);
  for (const leg of order) {
    const speed = Math.hypot(leg.owner.vel.x, leg.owner.vel.z) + Math.abs(leg.owner.yawRate) * 0.6;
    const forced = leg.error > opt.threshold * 2.2;
    const wants = leg.error > opt.threshold || (opt.tidy !== undefined && speed < 0.05 && leg.error > opt.tidy && leg.idle > 0.35);
    if (!wants) continue;
    if (!forced && stepping >= opt.maxSteps) continue;
    if (!forced && leg.neighbors.some((n) => !n.planted)) continue;
    leg.startStep();
    stepping++;
  }
  for (const leg of legs) leg.updateStep(dt);
}
