import { Group, MeshStandardNodeMaterial } from 'three/webgpu';
import { color, fract, mix, positionWorld, smoothstep, uniform, float } from 'three/tsl';
import { box, cyl, mk, rbox } from '../core/geo';
import { M } from '../core/materials';
import { C } from '../core/palette';
import { smoother } from '../math/spring';
import { Toy, toyPool } from './toy';
import { bake } from '../core/bake';

/*
 * Indexed ("stop-and-go") conveyor: every CYCLE the belt advances one pitch P, then dwells
 * so every station can work on the pallet in front of it. Stations live at slot * P.
 */
export const P = 2.0;
export const BELT_Y = 1.0;
export const PALLET_H = 0.12;
export const TOP_Y = BELT_Y + PALLET_H;
export const MOVE = 1.3;
export const DWELL = 4.2;
export const CYCLE = MOVE + DWELL;
export const SLOT = { hopper: -5, pick: -3, paint: -1, inspect: 1, pack: 3, out: 5 } as const;
/** 13 visible slots (-6..6) plus one spare that is always hidden inside the end housings. */
export const COUNT = 14;
const LEN = COUNT * P;
const WRAP = 7 * P;
const XMIN = WRAP - LEN;
export const BELT_HALF = 6.7 * P;
export const HOUSING = { inner: 6.45 * P, width: 2.0 };

export class Pallet {
  group = new Group();
  toy: Toy | null = null;
  x = 0;
  constructor(public index: number) {
    mk(rbox(1.34, PALLET_H, 1.22, 0.035), M.steel, this.group, 0, PALLET_H / 2, 0);
    mk(rbox(1.0, 0.012, 0.9, 0.02), M.panel, this.group, 0, PALLET_H + 0.001, 0, false);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      mk(box(0.14, 0.02, 0.14), M.glowCyan, this.group, sx * 0.55, PALLET_H + 0.004, sz * 0.49, false);
    }
  }
  setToy(t: Toy | null) {
    if (this.toy && this.toy !== t) toyPool.release(this.toy);
    this.toy = t;
    if (t) {
      t.group.position.set(0, PALLET_H, 0);
      t.group.rotation.set(0, 0, 0);
      this.group.add(t.group);
    }
  }
  /** Hand the toy over to someone else without recycling it. */
  takeToy() {
    const t = this.toy;
    this.toy = null;
    return t;
  }
}

type DwellListener = (cycle: number) => void;

export class Line {
  group = new Group();
  pallets: Pallet[] = [];
  beltOffset = uniform(0);
  time = MOVE + 0.01;
  cycle = 0;
  dwellT = -1;
  moving = false;
  private lastCycle = -1;
  private listeners: DwellListener[] = [];

  constructor() {
    this.buildStructure();
    for (let i = 0; i < COUNT; i++) {
      const p = new Pallet(i);
      this.pallets.push(p);
      this.group.add(p.group);
    }
    this.place(0);
  }

  onDwell(fn: DwellListener) { this.listeners.push(fn); }

  slotX(slot: number) { return slot * P; }

  palletAt(slot: number): Pallet | undefined {
    const x = slot * P;
    return this.pallets.find((p) => Math.abs(p.x - x) < 0.05);
  }

  /** Dwell time remaining at the current stop (0 while moving). */
  get dwellLeft() { return this.moving ? 0 : DWELL - this.dwellT; }

  private place(offset: number) {
    for (const p of this.pallets) {
      const raw = (p.index - 6) * P + offset;
      const x = ((((raw - XMIN) % LEN) + LEN) % LEN) + XMIN;
      if (x < p.x - 1) p.setToy(null); // wrapped through the housings → recycle
      p.x = x;
      p.group.position.set(x, BELT_Y, 0);
    }
  }

  update(dt: number) {
    this.time += dt;
    const c = Math.floor(this.time / CYCLE);
    const ph = this.time - c * CYCLE;
    this.moving = ph < MOVE;
    const offset = (c + (this.moving ? smoother(ph / MOVE) : 1)) * P;
    this.cycle = c;
    this.dwellT = this.moving ? -1 : ph - MOVE;
    this.place(offset);
    this.beltOffset.value = offset;
    if (!this.moving && c !== this.lastCycle) {
      this.lastCycle = c;
      for (const fn of this.listeners) fn(c);
    }
  }

  private buildStructure() {
    const g = new Group();
    this.group.add(g);
    const L = BELT_HALF * 2;
    // Belt surface: ribbed rubber that scrolls with the pallets (TSL, world space).
    const belt = new MeshStandardNodeMaterial({ roughness: 0.8 });
    const u = fract(positionWorld.x.sub(this.beltOffset).mul(3.2));
    const rib = smoothstep(0.82, 0.9, u).mul(float(1).sub(smoothstep(0.94, 1.0, u)));
    belt.colorNode = mix(color(C.rubber), color(0x434c62), rib);
    mk(box(L, 0.06, 1.6), belt, g, 0, BELT_Y - 0.03, 0);
    // Rails + LED strips
    for (const z of [-0.9, 0.9]) {
      mk(rbox(L, 0.2, 0.14, 0.04), M.white, g, 0, BELT_Y - 0.02, z);
      mk(box(L, 0.035, 0.02), M.glowCyan, g, 0, BELT_Y - 0.04, z + Math.sign(z) * 0.075, false);
    }
    // Body skirt + legs
    mk(rbox(L, 0.38, 1.7, 0.06), M.panel, g, 0, BELT_Y - 0.3, 0);
    for (let x = -BELT_HALF + 0.6; x <= BELT_HALF - 0.5; x += P) {
      for (const z of [-0.62, 0.62]) {
        mk(box(0.14, BELT_Y - 0.45, 0.14), M.graphite, g, x, (BELT_Y - 0.45) / 2, z);
        mk(cyl(0.13, 0.15, 0.05, 16), M.graphite, g, x, 0.025, z);
      }
    }
    // End housings that hide the pallet return.
    for (const s of [-1, 1]) {
      const W = HOUSING.width;
      const hx = s * (HOUSING.inner + W / 2);
      mk(rbox(W, 2.2, 2.4, 0.12), M.white, g, hx, 1.1, 0);
      mk(box(0.02, 0.5, 1.5), M.ink, g, hx - s * (W / 2 + 0.01), BELT_Y + 0.22, 0, false);
      mk(rbox(W + 0.02, 0.18, 2.42, 0.05), s < 0 ? M.glowLime : M.glowOrange, g, hx, 1.75, 0, false);
      mk(rbox(W - 0.3, 0.12, 2.0, 0.05), M.graphite, g, hx, 2.26, 0);
    }
    bake(g);
  }
}

export function populateLine(line: Line) {
  // Pre-fill so the very first frame already reads as a working line.
  // (The hopper slot itself is filled by the first dwell event.)
  for (let s = SLOT.hopper + 1; s <= 6; s++) {
    const p = line.palletAt(s);
    if (!p) continue;
    const t = toyPool.get();
    const stage = s <= SLOT.pick ? 0 : s <= SLOT.paint ? 1 : s <= SLOT.inspect ? 2 : s <= SLOT.pack ? 3 : 4;
    t.setStage(stage);
    p.setToy(t);
  }
}
