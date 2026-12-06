import { InstancedMesh, Material, Matrix4, Object3D, Vector3 } from 'three/webgpu';
import { UNIT_CYL, segment } from '../core/geo';

const tmp = new Vector3();
const STEP = 1 / 120;

/**
 * Verlet rope: points remember where they were, velocity is implied by (pos - prev).
 * Distance constraints are relaxed a few times per step. Any point can be pinned.
 */
export class Rope {
  pos: Vector3[] = [];
  prev: Vector3[] = [];
  pinned: boolean[] = [];
  gravity = new Vector3(0, -9.8, 0);
  damping = 0.99;
  iterations = 14;
  /** Optional collision: push the point out, return true when in contact (applies friction). */
  collide?: (p: Vector3) => boolean;
  friction = 0.4;
  /** 0..1: resist folding (keeps slack rope on the floor from zig-zagging). */
  bend = 0;
  private acc = 0;

  constructor(a: Vector3, b: Vector3, public count: number, public rest: number) {
    for (let i = 0; i < count; i++) {
      const p = new Vector3().lerpVectors(a, b, i / (count - 1));
      this.pos.push(p);
      this.prev.push(p.clone());
      this.pinned.push(false);
    }
  }

  pin(i: number, p?: Vector3) {
    this.pinned[i] = true;
    if (p) { this.pos[i].copy(p); this.prev[i].copy(p); }
  }

  /** Move a pinned point (keeps prev in sync so it does not inject energy). */
  moveTo(i: number, p: Vector3) {
    this.prev[i].copy(this.pos[i]);
    this.pos[i].copy(p);
  }

  impulse(i: number, v: Vector3) {
    if (!this.pinned[i]) this.prev[i].addScaledVector(v, -STEP);
  }

  update(dt: number) {
    this.acc = Math.min(this.acc + dt, 0.1);
    while (this.acc >= STEP) {
      this.step(STEP);
      this.acc -= STEP;
    }
  }

  private step(dt: number) {
    const { pos, prev, pinned } = this;
    const n = pos.length;
    for (let i = 0; i < n; i++) {
      if (pinned[i]) continue;
      tmp.subVectors(pos[i], prev[i]).multiplyScalar(this.damping);
      prev[i].copy(pos[i]);
      pos[i].add(tmp).addScaledVector(this.gravity, dt * dt);
    }
    for (let k = 0; k < this.iterations; k++) {
      for (let i = 0; i < n - 1; i++) {
        const a = pos[i], b = pos[i + 1];
        tmp.subVectors(b, a);
        const len = tmp.length() || 1e-6;
        const diff = (len - this.rest) / len;
        const wa = pinned[i] ? 0 : pinned[i + 1] ? 1 : 0.5;
        const wb = pinned[i + 1] ? 0 : pinned[i] ? 1 : 0.5;
        a.addScaledVector(tmp, diff * wa);
        b.addScaledVector(tmp, -diff * wb);
      }
      if (this.bend > 0) {
        const min = this.rest * 1.75;
        for (let i = 0; i < n - 2; i++) {
          const a = pos[i], b = pos[i + 2];
          tmp.subVectors(b, a);
          const len = tmp.length() || 1e-6;
          if (len >= min) continue;
          const diff = ((len - min) / len) * 0.5 * this.bend;
          if (!pinned[i]) a.addScaledVector(tmp, diff);
          if (!pinned[i + 2]) b.addScaledVector(tmp, -diff);
        }
      }
      if (this.collide) {
        for (let i = 0; i < n; i++) {
          if (pinned[i] || !this.collide(pos[i])) continue;
          // Ground friction: bleed horizontal velocity.
          prev[i].x += (pos[i].x - prev[i].x) * this.friction;
          prev[i].z += (pos[i].z - prev[i].z) * this.friction;
        }
      }
    }
  }
}

/** Renders a rope as one instanced cylinder per segment (rigid parts, no skinning). */
export class RopeView {
  mesh: InstancedMesh;
  private dummy = new Object3D();
  private m = new Matrix4();
  constructor(public rope: Rope, public radius: number, mat: Material, parent: Object3D) {
    this.mesh = new InstancedMesh(UNIT_CYL, mat, rope.count - 1);
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;
    parent.add(this.mesh);
  }
  update() {
    const { pos } = this.rope;
    for (let i = 0; i < pos.length - 1; i++) {
      segment(this.dummy, pos[i], pos[i + 1], this.radius);
      // Slight overlap hides gaps at bends.
      this.dummy.scale.y += this.radius * 1.5;
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.m.copy(this.dummy.matrix));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
