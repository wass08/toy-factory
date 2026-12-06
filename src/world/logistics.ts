import { Euler, Group, Quaternion, Vector3 } from 'three/webgpu';
import { box, cylZ, mk, rbox } from '../core/geo';
import { M } from '../core/materials';
import { debug, DBG } from '../core/debug';
import { SpringAngle, SpringScalar, smooth, wrapAngle } from '../math/spring';
import { Centipede, LANE, Segment } from '../entities/centipede';
import { BAY, OutputStation } from './stations';
import { Conveyor, ConveyorItem } from './conveyor';
import { HALL, MEZZ } from './terrain';
import { Toy, toyPool } from './toy';

/*
 * Every packed box: line → outfeed conveyor (queues up while the centipede is away) → kicked onto
 * a passing empty segment at the loading bay → up the stairs → side-transferred onto the outbound
 * conveyor on the mezzanine → through the strip curtain into the wall hatch.
 */

const tmp = new Vector3();
const q = new Quaternion();
const eul = new Euler(0, 0, 0, 'YXZ');

type Flight = { toy: Toy; from: Vector3; to: () => Vector3; t: number; dur: number; h: number; yaw0: number; yaw1: () => number; done: () => void };

/** Hatch in the right wall at mezzanine level. */
export const HATCH = { z: -8.6, y0: MEZZ.h + 0.55, h: 1.95, w: 1.5 };
const OUT_Y = MEZZ.h + 0.95;
const OUT_X0 = 17.6;

export class Logistics {
  group = new Group();
  flights: Flight[] = [];
  outbound: Conveyor;
  private strips: { pivot: Group; spring: SpringAngle; z: number }[] = [];
  private kicker = new Group();
  private kick = new SpringScalar(5, 0.55, 0);
  shipped = 0;

  constructor(private out: OutputStation, private centi: Centipede) {
    const g = this.group;
    this.outbound = new Conveyor([new Vector3(OUT_X0, OUT_Y, HATCH.z), new Vector3(HALL.x1 + 1.6, OUT_Y, HATCH.z)], {
      speed: centi.speed,
      gap: 1.02,
      hold: false,
      legsUntil: HALL.x1 - OUT_X0 - 0.3,
    });
    this.outbound.onExit = (toy) => { toyPool.release(toy); this.shipped++; };
    g.add(this.outbound.group);

    // Strip curtain in the hatch opening (pivots along the top edge).
    const n = 6;
    for (let i = 0; i < n; i++) {
      const z = HATCH.z - HATCH.w / 2 + (i + 0.5) * (HATCH.w / n);
      const pivot = new Group();
      pivot.position.set(HALL.x1 - 0.08, HATCH.y0 + HATCH.h - 0.05, z);
      g.add(pivot);
      mk(box(0.02, HATCH.h - 0.1, HATCH.w / n - 0.02), M.cyan, pivot, 0, -(HATCH.h - 0.1) / 2, 0, false);
      this.strips.push({ pivot, spring: new SpringAngle(1.4, 0.15), z });
    }

    // Kicker at the loading bay: pushes the front box towards the lane.
    g.add(this.kicker);
    this.kicker.position.set(BAY.x - 0.45, 0.95, BAY.z - 0.95);
    mk(rbox(0.5, 0.5, 0.5, 0.06), M.white, g, BAY.x - 0.45, 0.6, BAY.z - 1.25);
    mk(box(0.52, 0.06, 0.52), M.glowLime, g, BAY.x - 0.45, 0.82, BAY.z - 1.25, false);
    mk(rbox(0.8, 0.6, 0.07, 0.03), M.yellow, this.kicker, 0, 0.35, 0);
    mk(cylZ(0.5, 0.05), M.steel, this.kicker, 0, 0.35, -0.25);
  }

  /** Pre-load a few boxes so the very first frame shows the whole flow. */
  prefill(make: () => Toy) {
    for (const s of [this.out.buffer.length - 0.46, this.out.buffer.length - 1.6]) this.out.buffer.add(make(), s);
    this.centi.segs.forEach((seg, i) => {
      if (i % 2 || i > 8) return;
      const toy = make();
      seg.cargo = toy;
      seg.anchor.add(toy.group);
      toy.group.position.set(0, 0, 0);
      toy.group.rotation.set(0, Math.PI / 2, 0);
    });
    this.outbound.add(make(), 4.2);
  }

  private worldYaw(toy: Toy) {
    toy.group.getWorldQuaternion(q);
    return eul.setFromQuaternion(q, 'YXZ').y;
  }

  private fly(toy: Toy, to: () => Vector3, dur: number, h: number, yaw1: () => number, done: () => void) {
    const yaw0 = this.worldYaw(toy);
    toy.group.getWorldPosition(tmp);
    this.group.add(toy.group);
    toy.group.position.copy(tmp);
    toy.group.rotation.set(0, yaw0, 0);
    this.flights.push({ toy, from: tmp.clone(), to, t: 0, dur, h, yaw0, yaw1, done });
  }

  update(dt: number) {
    const buffer = this.out.buffer;
    // Load: the front box at the bay goes to the next empty segment walking past.
    const front = buffer.front();
    if (front) {
      const bx = front.toy.group.position.x;
      let best: Segment | null = null;
      for (const s of this.centi.segs) {
        if (s.cargo || s.incoming) continue;
        const p = s.obj.position;
        // Segments walk towards +X here; take one that is just arriving.
        if (Math.abs(p.z - LANE.innerZ) < 0.5 && p.x < bx - 0.1 && p.x > bx - 1.3 && p.y < 1.2) { best = s; break; }
      }
      if (best) {
        const seg = best;
        const toy = front.toy;
        seg.incoming = true;
        buffer.remove(front);
        this.kick.vel += 9;
        this.fly(toy, () => seg.anchor.getWorldPosition(tmp), 0.5, 0.75, () => seg.yaw + Math.PI / 2, () => {
          seg.incoming = false;
          seg.cargo = toy;
          seg.anchor.add(toy.group);
          toy.group.position.set(0, 0, 0);
          toy.group.rotation.set(0, Math.PI / 2, 0);
        });
      }
    }
    // Unload: on the mezzanine, side-transfer each box onto the outbound conveyor beside it.
    for (const s of this.centi.segs) {
      if (!s.cargo) continue;
      const p = s.obj.position;
      if (p.y < MEZZ.h + 0.3 || p.z > LANE.mezzZ + 1.1 || p.x < 18.4 || p.x > 23.4) continue;
      const land = p.x + 0.75 - OUT_X0;
      if (!this.outbound.freeAt(land)) continue;
      const toy = s.cargo;
      s.cargo = null;
      const item: ConveyorItem = this.outbound.add(toy, land, true);
      this.fly(toy, () => this.outbound.pointAt(item.s, tmp), 0.55, 0.6, () => Math.PI / 2, () => this.outbound.land(item));
    }
    // Flights: a ballistic-looking hop towards a (possibly moving) target.
    for (let i = this.flights.length - 1; i >= 0; i--) {
      const f = this.flights[i];
      f.t = Math.min(1, f.t + dt / f.dur);
      const e = smooth(f.t);
      f.toy.group.position.lerpVectors(f.from, f.to(), e);
      f.toy.group.position.y += Math.sin(Math.PI * f.t) * f.h;
      f.toy.group.rotation.y = f.yaw0 + wrapAngle(f.yaw1() - f.yaw0) * e;
      if (debug.on) debug.line(f.from, f.toy.group.position, DBG.target);
      if (f.t >= 1) { this.flights.splice(i, 1); f.done(); }
    }
    this.outbound.update(dt);
    // Boxes brushing through the hatch push the strips.
    for (const it of this.outbound.items) {
      const x = it.toy.group.position.x;
      if (!it.flying && x > HALL.x1 - 0.7 && x < HALL.x1 + 0.6) {
        for (const st of this.strips) if (Math.abs(st.z - it.toy.group.position.z) < 0.7) st.spring.vel += dt * 26;
      }
    }
    for (const st of this.strips) st.pivot.rotation.z = st.spring.update(0, dt);
    this.kicker.position.z = BAY.z - 0.95 + Math.max(0, this.kick.update(0, dt)) * 0.55;
  }
}
