import { Vector3 } from 'three/webgpu';

export const TAU = Math.PI * 2;

export function wrapAngle(a: number) {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
}

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (t: number) => t * t * (3 - 2 * t);
export const smoother = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
/** Frame-rate independent exponential approach. */
export const damp = (a: number, b: number, lambda: number, dt: number) => lerp(a, b, 1 - Math.exp(-lambda * dt));
export const range01 = (t: number, a: number, b: number) => clamp((t - a) / (b - a), 0, 1);

/**
 * Damped spring on an angle, parameterised by natural frequency (Hz) and damping ratio.
 * zeta < 1 overshoots (bouncy), 1 is critical, > 1 is sluggish.
 */
export class SpringAngle {
  value = 0;
  vel = 0;
  constructor(public frequency = 2, public zeta = 0.6) {}
  update(target: number, dt: number) {
    const w = TAU * this.frequency;
    const diff = wrapAngle(target - this.value);
    this.vel += (diff * w * w - this.vel * 2 * this.zeta * w) * dt;
    this.value += this.vel * dt;
    return this.value;
  }
}

export class SpringScalar {
  value = 0;
  vel = 0;
  constructor(public frequency = 2, public zeta = 0.6, init = 0) { this.value = init; }
  update(target: number, dt: number) {
    const w = TAU * this.frequency;
    this.vel += ((target - this.value) * w * w - this.vel * 2 * this.zeta * w) * dt;
    this.value += this.vel * dt;
    return this.value;
  }
}

const tmp = new Vector3();
export class SpringV3 {
  pos = new Vector3();
  vel = new Vector3();
  constructor(public frequency = 2, public zeta = 0.6) {}
  update(target: Vector3, dt: number) {
    const w = TAU * this.frequency;
    tmp.subVectors(target, this.pos).multiplyScalar(w * w).addScaledVector(this.vel, -2 * this.zeta * w);
    this.vel.addScaledVector(tmp, dt);
    this.pos.addScaledVector(this.vel, dt);
    return this.pos;
  }
  snap(p: Vector3) { this.pos.copy(p); this.vel.set(0, 0, 0); }
}
