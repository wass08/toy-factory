import { Material, Mesh, Object3D, Vector3 } from 'three/webgpu';
import { UNIT_CYL, segment, sphere } from '../core/geo';
import { M } from '../core/materials';
import { TAU } from '../math/spring';

const up = new Vector3();
const acc = new Vector3();
const base = new Vector3();
const rest = new Vector3();
const lb = new Vector3();
const lt = new Vector3();
const BALL = sphere(1, 16, 12);

/**
 * Springy antenna: the tip is a point mass pulled toward its rest position by a damped spring,
 * then held at a fixed length from the base. Parent motion makes it wobble.
 */
export class Antenna {
  tip = new Vector3();
  vel = new Vector3();
  rod: Mesh;
  ball: Mesh;
  private ready = false;

  constructor(
    public parent: Object3D,
    public localBase: Vector3,
    public length: number,
    opts: { frequency?: number; zeta?: number; ball?: Material; radius?: number; ballRadius?: number; localDir?: Vector3 } = {},
  ) {
    this.frequency = opts.frequency ?? 2.4;
    this.zeta = opts.zeta ?? 0.18;
    this.radius = opts.radius ?? 0.012;
    this.localDir = opts.localDir ?? new Vector3(0, 1, 0);
    this.rod = new Mesh(UNIT_CYL, M.graphite);
    this.ball = new Mesh(BALL, opts.ball ?? M.glowPink);
    this.ball.scale.setScalar(opts.ballRadius ?? 0.04);
    this.rod.castShadow = this.ball.castShadow = true;
    parent.add(this.rod, this.ball);
  }
  frequency: number;
  zeta: number;
  radius: number;
  localDir: Vector3;

  update(dt: number) {
    this.parent.updateWorldMatrix(true, false);
    base.copy(this.localBase).applyMatrix4(this.parent.matrixWorld);
    up.copy(this.localDir).transformDirection(this.parent.matrixWorld);
    rest.copy(base).addScaledVector(up, this.length);
    if (!this.ready || dt > 0.2) {
      this.tip.copy(rest);
      this.vel.set(0, 0, 0);
      this.ready = true;
    }
    const w = TAU * this.frequency;
    acc.subVectors(rest, this.tip).multiplyScalar(w * w).addScaledVector(this.vel, -2 * this.zeta * w);
    acc.y -= 2.0;
    this.vel.addScaledVector(acc, dt);
    this.tip.addScaledVector(this.vel, dt);
    acc.subVectors(this.tip, base).setLength(this.length);
    this.tip.copy(base).add(acc);

    lb.copy(base);
    lt.copy(this.tip);
    this.parent.worldToLocal(lb);
    this.parent.worldToLocal(lt);
    segment(this.rod, lb, lt, this.radius);
    this.ball.position.copy(lt);
  }

  kick(v: Vector3) { this.vel.add(v); }
}
