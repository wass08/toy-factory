import { Group, Object3D, Vector3 } from 'three/webgpu';
import { SpringAngle, clamp } from '../math/spring';
import { debug, DBG } from '../core/debug';

const local = new Vector3();
const wp = new Vector3();

/**
 * Look-at with spring damping. Yaw and pitch each chase the exact look angles through their
 * own damped spring, so heads overshoot / lag with personality (frequency + damping ratio).
 * Forward is +Z in the head's frame.
 */
export class LookHead {
  yawPivot = new Group();
  pitchPivot = new Group();
  target = new Vector3();
  yaw: SpringAngle;
  pitch: SpringAngle;
  eyes: Object3D[] = [];
  private blinkT = 2 + Math.random() * 3;
  private blink = 0;

  constructor(
    parent: Object3D,
    opts: { frequency?: number; zeta?: number; yawLimit?: number; pitchMin?: number; pitchMax?: number } = {},
  ) {
    this.yaw = new SpringAngle(opts.frequency ?? 1.8, opts.zeta ?? 0.5);
    this.pitch = new SpringAngle((opts.frequency ?? 1.8) * 1.2, opts.zeta ?? 0.5);
    this.yawLimit = opts.yawLimit ?? Math.PI;
    this.pitchMin = opts.pitchMin ?? -0.9;
    this.pitchMax = opts.pitchMax ?? 1.2;
    parent.add(this.yawPivot);
    this.yawPivot.add(this.pitchPivot);
  }
  yawLimit: number;
  pitchMin: number;
  pitchMax: number;
  /** Multiplies the look angles before the limits clamp them (a demo aid: makes the limits easy to hit). */
  turnScale = 1;
  /** Skip the springs and snap straight to the angle. */
  instant = false;

  update(dt: number) {
    const parent = this.yawPivot.parent!;
    parent.updateWorldMatrix(true, false);
    local.copy(this.target);
    parent.worldToLocal(local);
    local.sub(this.yawPivot.position);
    const k = this.turnScale;
    const wantYaw = clamp(Math.atan2(local.x, local.z) * k, -this.yawLimit, this.yawLimit);
    const wantPitch = clamp(Math.atan2(-(local.y - this.pitchPivot.position.y), Math.hypot(local.x, local.z)) * k, this.pitchMin, this.pitchMax);
    if (this.instant) {
      this.yaw.value = wantYaw; this.yaw.vel = 0;
      this.pitch.value = wantPitch; this.pitch.vel = 0;
    }
    this.yawPivot.rotation.y = this.instant ? wantYaw : this.yaw.update(wantYaw, dt);
    this.pitchPivot.rotation.x = this.instant ? wantPitch : this.pitch.update(wantPitch, dt);

    // Blink: squash the eyes for a few frames now and then.
    this.blinkT -= dt;
    if (this.blinkT <= 0) { this.blink = 1; this.blinkT = 2.5 + Math.random() * 4; }
    this.blink = Math.max(0, this.blink - dt * 7);
    const sy = 1 - Math.sin(this.blink * Math.PI) * 0.9;
    for (const e of this.eyes) e.scale.y = (e.userData.sy ?? 1) * sy;

    if (debug.on) {
      this.pitchPivot.getWorldPosition(wp);
      debug.line(wp, this.target, DBG.look);
      debug.point(this.target, DBG.look, 0.05);
    }
  }
}
