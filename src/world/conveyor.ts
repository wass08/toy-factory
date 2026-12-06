import { Group, Material, Vector3 } from 'three/webgpu';
import { box, cyl, mk, rbox } from '../core/geo';
import { M } from '../core/materials';
import { bake } from '../core/bake';
import { Path, roundedPath } from './path';
import { heightAt } from './terrain';
import type { Toy } from './toy';

/*
 * Roller conveyor along a rounded polyline. Boxes advance at `speed` and keep at least `gap`
 * metres between them (an accumulating conveyor), so a slow consumer builds a visible queue
 * instead of boxes overlapping.
 */

export type ConveyorItem = { toy: Toy; s: number; flying: boolean };

const tmp = new Vector3();
const tan = new Vector3();
const UP = new Vector3(0, 1, 0);

export type ConveyorOptions = {
  radius?: number;
  speed: number;
  gap: number;
  /** Hold boxes at the end (true) or let them run off it (false → onExit). */
  hold: boolean;
  width?: number;
  rail?: Material;
  /** Skip support legs from this distance on (e.g. where the conveyor runs through a wall). */
  legsUntil?: number;
};

export class Conveyor {
  group = new Group();
  path: Path;
  items: ConveyorItem[] = [];
  onExit?: (toy: Toy) => void;
  readonly endPad = 0.46;

  constructor(corners: Vector3[], public opt: ConveyorOptions) {
    this.path = new Path(roundedPath(corners, opt.radius ?? 1.4, false, 0.08), false);
    this.build();
  }

  get length() { return this.path.length; }
  pointAt(s: number, out: Vector3) { return this.path.pointAt(s, out); }

  /** True when no box (riding or landing) is within `gap` of `s`. */
  freeAt(s: number) {
    return this.items.every((it) => Math.abs(it.s - s) >= this.opt.gap);
  }

  add(toy: Toy, s: number, flying = false) {
    const it: ConveyorItem = { toy, s, flying };
    if (!flying) this.group.add(toy.group);
    this.items.push(it);
    this.items.sort((a, b) => b.s - a.s);
    if (!flying) this.place(it);
    return it;
  }

  land(it: ConveyorItem) {
    it.flying = false;
    this.group.add(it.toy.group);
    this.place(it);
  }

  remove(it: ConveyorItem) {
    this.items.splice(this.items.indexOf(it), 1);
  }

  /** The front box once it has come to rest against the end stop. */
  front(): ConveyorItem | null {
    const it = this.items[0];
    if (!it || it.flying || !this.opt.hold) return null;
    return it.s >= this.length - this.endPad - 0.02 ? it : null;
  }

  update(dt: number) {
    const { speed, gap, hold } = this.opt;
    let limit = hold ? this.length - this.endPad : Infinity;
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      it.s = Math.min(it.s + speed * dt, limit);
      limit = it.s - gap;
    }
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      if (!hold && it.s >= this.length) {
        this.items.splice(i, 1);
        this.onExit?.(it.toy);
        continue;
      }
      if (!it.flying) this.place(it);
    }
  }

  /** Box origin (bottom centre) on the rollers, local +Z along the direction of travel. */
  place(it: ConveyorItem) {
    const g = it.toy.group;
    this.path.pointAt(it.s, g.position);
    this.path.tangentAt(it.s, tan);
    g.rotation.order = 'YXZ';
    g.rotation.set(-Math.asin(Math.max(-1, Math.min(1, tan.y))), Math.atan2(tan.x, tan.z), 0);
  }

  private build() {
    const g = new Group();
    this.group.add(g);
    const w = this.opt.width ?? 1.1;
    const L = this.length;
    const side = new Vector3();
    const rail = this.opt.rail ?? M.white;
    // Rollers
    for (let s = 0.12; s < L; s += 0.24) {
      this.path.pointAt(s, tmp);
      this.path.tangentAt(s, tan);
      const r = mk(cyl(0.045, 0.045, w - 0.08, 12), M.steel, g, tmp.x, tmp.y - 0.05, tmp.z, false);
      r.quaternion.setFromUnitVectors(UP, side.crossVectors(tan, UP).normalize());
    }
    // Side rails: short straight pieces that follow the curve.
    const step = 0.3;
    for (let s = 0; s < L - 1e-3; s += step) {
      const s1 = Math.min(L, s + step);
      const a = this.path.pointAt(s, new Vector3());
      const b = this.path.pointAt(s1, new Vector3());
      const mid = a.clone().add(b).multiplyScalar(0.5);
      tan.subVectors(b, a);
      const len = tan.length();
      tan.normalize();
      side.crossVectors(tan, UP).normalize();
      for (const sx of [-1, 1]) {
        const m = mk(box(0.07, 0.16, len + 0.02), rail, g, mid.x + side.x * sx * (w / 2), mid.y - 0.02, mid.z + side.z * sx * (w / 2));
        m.rotation.order = 'YXZ';
        m.rotation.set(-Math.asin(tan.y), Math.atan2(tan.x, tan.z), 0);
      }
    }
    // Support legs down to whatever floor is underneath.
    const legsUntil = this.opt.legsUntil ?? L;
    for (let s = 0.4; s < Math.min(L, legsUntil); s += 1.8) {
      this.path.pointAt(s, tmp);
      this.path.tangentAt(s, tan);
      side.crossVectors(tan, UP).normalize();
      for (const sx of [-1, 1]) {
        const x = tmp.x + side.x * sx * (w / 2 - 0.08), z = tmp.z + side.z * sx * (w / 2 - 0.08);
        const fy = heightAt(x, z);
        const h = tmp.y - 0.12 - fy;
        if (h > 0.05) mk(box(0.08, h, 0.08), M.graphite, g, x, fy + h / 2, z);
      }
    }
    // End stop on holding conveyors.
    if (this.opt.hold) {
      this.path.pointAt(L, tmp);
      this.path.tangentAt(L, tan);
      const stop = mk(rbox(w + 0.1, 0.24, 0.1, 0.03), M.yellow, g, tmp.x + tan.x * 0.05, tmp.y + 0.06, tmp.z + tan.z * 0.05);
      stop.rotation.y = Math.atan2(tan.x, tan.z);
    }
    bake(g);
  }
}
