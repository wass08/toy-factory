import { Group, Material, Mesh, MeshStandardNodeMaterial, PlaneGeometry, SpotLight, Vector3 } from 'three/webgpu';
import { color, float, fract, fwidth, max, min, mix, mx_fractal_noise_float, mx_noise_float, positionWorld, positionLocal, smoothstep } from 'three/tsl';
import { box, cyl, cylZ, mk, rbox, segment, sphere, UNIT_CYL } from '../core/geo';
import { M, glow, plastic, shell } from '../core/materials';
import { C } from '../core/palette';
import { app, themeU } from '../core/state';
import { Sign, SignSpec, wallTitleMaterial } from '../core/labels';
import { debug, DBG } from '../core/debug';
import { Rope, RopeView } from '../physics/verlet';
import { LookHead } from '../entities/lookHead';
import { SLOT, P } from './line';
import { HALL, MEZZ, RAMP, STAIRS, heightAt } from './terrain';
import { HATCH } from './logistics';
import { bake } from '../core/bake';
import { TECH, TechId } from '../core/techniques';

const tmp = new Vector3();

const sign = (id: TechId, accent: number) => ({ num: TECH[id].num, title: TECH[id].name, sub: TECH[id].tech, accent });
export const SIGNS: Record<string, SignSpec> = {
  drop: sign('spring', C.pink),
  ik: sign('twobone', C.cyan),
  fabrik: sign('fabrik', C.violet),
  look: sign('lookat', C.yellow),
  springs: sign('rope', C.orange),
  gift: { num: '05', title: 'Gift Wrap', sub: 'verlet rope · ho ho ho', accent: 0xe3122e },
  chain: sign('gait', C.lime),
};

/**
 * Polished concrete: mid-value warm grey with soft mottling and saw-cut joints every 4 m,
 * so every white machine stands out against it.
 */
export function floorMaterial() {
  const m = new MeshStandardNodeMaterial({ roughness: 0.42 });
  const wp = positionWorld.xz;
  const mottle = mx_fractal_noise_float(wp.mul(0.22), 3, 2.0, 0.5).mul(0.5).add(0.5);
  const fine = mx_noise_float(wp.mul(3.1)).mul(0.5).add(0.5);
  const p = wp.div(4.0);
  const f = fract(p);
  const d = min(f, f.oneMinus());
  const w = fwidth(p).mul(1.2);
  const lx = float(1).sub(smoothstep(w.x.mul(0.5), w.x.add(0.004), d.x));
  const lz = float(1).sub(smoothstep(w.y.mul(0.5), w.y.add(0.004), d.y));
  const joint = max(lx, lz);
  const base = mix(color(C.floor), color(C.floorLight), mottle).mul(fine.mul(0.06).add(0.97));
  m.colorNode = mix(base, color(C.floorLine), joint.mul(0.35));
  m.roughnessNode = mix(float(0.26), float(0.46), mottle);
  return m;
}

/** Painted floor lines (vibrant, glow at night). */
function stripe(parent: Group, x0: number, z0: number, x1: number, z1: number, mat: Material, w = 0.09) {
  const len = Math.hypot(x1 - x0, z1 - z0);
  const m = mk(box(len, 0.01, w), mat, parent, (x0 + x1) / 2, 0.006, (z0 + z1) / 2, false);
  m.rotation.y = -Math.atan2(z1 - z0, x1 - x0);
  return m;
}

/** Straight rod between two points (static, gets baked). */
function rod(parent: Group, mat: Material, a: Vector3, b: Vector3, r: number, shadow = false) {
  const m = mk(UNIT_CYL, mat, parent, 0, 0, 0, shadow);
  segment(m, a, b, r);
  return m;
}

/** One daylight glass for windows and skylights: same warm light source, dark navy at night. */
function daylightGlass() {
  const m = new MeshStandardNodeMaterial({ roughness: 0.3 });
  m.colorNode = mix(color(0xfff4e2), color(0x0c1430), themeU);
  m.emissiveNode = mix(color(0xfff0d8).mul(0.95), color(0x1a2850).mul(0.4), themeU);
  return m;
}

const MAT = {
  wall: plastic(C.wall, 0.85),
  wallLow: plastic(C.wallLow, 0.8),
  ceiling: plastic(C.ceiling, 0.9),
  beam: plastic(C.beam, 0.7, 0.2),
  structure: plastic(C.structure, 0.5, 0.3),
  rackBeam: plastic(0x8d8478, 0.6),
  band: plastic(0xd9a7bb, 0.5),
  rail: plastic(0xb59c58, 0.6),
  stock: plastic(0xcdc9c2, 0.6),
  cone: plastic(0xcf6f3e, 0.6),
  cable: plastic(C.graphite, 0.6),
};

class Lamp {
  rope: Rope;
  view: RopeView;
  shade = new Group();
  light: SpotLight;
  constructor(parent: Group, public anchor: Vector3, segs = 4, rest = 0.25) {
    const end = anchor.clone(); end.y -= segs * rest;
    this.rope = new Rope(anchor, end, segs + 1, rest);
    this.rope.pin(0, anchor);
    this.rope.damping = 0.99; // settles after a few swings instead of ringing
    this.view = new RopeView(this.rope, 0.012, MAT.cable, parent);
    this.view.mesh.castShadow = false;
    parent.add(this.shade);
    const outer = mk(cyl(0.14, 0.55, 0.48, 40), M.white, this.shade, 0, -0.24, 0);
    outer.castShadow = true;
    mk(cyl(0.53, 0.53, 0.04, 40), M.glowOrange, this.shade, 0, -0.47, 0, false);
    mk(cyl(0.09, 0.09, 0.12, 20), M.graphite, this.shade, 0, 0.04, 0);
    const bulb = new MeshStandardNodeMaterial({ color: 0xffffff });
    bulb.emissiveNode = color(0xffe2b8).mul(mix(float(0.5), float(2.4), themeU));
    mk(sphere(0.15, 24, 16), bulb, this.shade, 0, -0.42, 0, false);
    // Defined warm cone with a soft edge: a readable pool on the line without a hard white disc.
    this.light = new SpotLight(0xffd2a0, 0, 16, 0.44, 0.42, 1.4);
    this.light.position.set(0, -0.4, 0);
    this.light.target.position.set(0, -5, 1.3); // lean towards the camera: pool on the line, not behind it
    this.shade.add(this.light, this.light.target);
  }
  update(dt: number) {
    this.rope.update(dt);
    this.view.update();
    const n = this.rope.pos.length;
    const a = this.rope.pos[n - 2], b = this.rope.pos[n - 1];
    this.shade.position.copy(b);
    tmp.subVectors(a, b).normalize();
    this.shade.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), tmp);
    this.light.intensity = 40 - app.theme * 13; // warm pools on the line by day, too
  }
}

/** Direction towards the sun (unnormalised). app.ts places the directional light along it. */
export const SUN = new Vector3(13, 21, -21);

/** Skylight openings in the roof (x centres, z centres, size). The sun comes in through these. */
export const SKYLIGHTS = { cols: [-6.0, 1.9, 9.9, 17.9], rows: [-7.7, -2.9], w: 4.2, d: 2.6 };

/** Lighting rig over the line (low enough that nothing hangs in front of the wall title). */
const RIG = { x0: -15.4, x1: 15.4, z: -1.3, yTop: 8.75, yBot: 8.35 };

export class Factory {
  group = new Group();
  lamps: Lamp[] = [];
  watchers: LookHead[] = [];
  signs: Record<string, Sign> = {};

  constructor() {
    // Static parts go in `g` and get merged at the end; moving parts go straight in this.group.
    const g = new Group();
    this.group.add(g);
    const floor = new Mesh(new PlaneGeometry(140, 140).rotateX(-Math.PI / 2), floorMaterial());
    floor.receiveShadow = true;
    this.group.add(floor);

    this.buildHall(g);
    this.buildMezzanine(g);
    this.buildRig(g);
    this.buildRacks(g);
    this.buildFloorProps(g);

    // --- Floor markings -----------------------------------------------------------
    stripe(g, HALL.x0 + 1.6, -3.6, 14.9, -3.6, M.glowCyan, 0.07);
    // Loading bay box (where boxes wait for the centipede)
    const bx0 = 13.3, bx1 = 15.65, bz0 = 3.1, bz1 = 4.7;
    for (const [a, b, c, d] of [[bx0, bz0, bx1, bz0], [bx0, bz1, bx1, bz1], [bx0, bz0, bx0, bz1], [bx1, bz0, bx1, bz1]]) stripe(g, a, b, c, d, M.hazard, 0.14);

    // --- Station signs under the rig ------------------------------------------------
    const hang = (key: string, x: number, w = 3.0) => {
      const s = new Sign(SIGNS[key], w);
      const h = w * (300 / 1024);
      s.position.set(x, RIG.yBot - 0.28 - h / 2, RIG.z - 0.12);
      this.group.add(s);
      for (const sx of [-1, 1]) mk(cyl(0.012, 0.012, 0.3, 6), MAT.cable, g, x + sx * (w / 2 - 0.3), RIG.yBot - 0.14, RIG.z - 0.12, false);
      this.signs[key] = s;
      return s;
    };
    hang('drop', SLOT.hopper * P - 2.75, 2.6);
    hang('ik', SLOT.pick * P);
    hang('fabrik', SLOT.paint * P);
    hang('look', SLOT.inspect * P);
    hang('springs', SLOT.pack * P);
    hang('chain', 12.3);

    // --- Pendant lamps on short Verlet cords, between the signs -----------------------
    for (const x of [-8, -4, 0, 4, 8]) {
      this.lamps.push(new Lamp(this.group, new Vector3(x, RIG.yBot - 0.05, RIG.z + 0.22)));
    }

    // --- Wall watcher bots: same look-at, different spring personalities ------------
    const personalities: [number, number][] = [[0.9, 0.9], [2.6, 0.18], [1.6, 0.5], [3.4, 0.35], [1.2, 1.4]];
    personalities.forEach(([f, z], i) => {
      const x = -15.0 + i * 7.15;
      const mount = new Group();
      mount.position.set(x, 4.0, HALL.z0 + 0.2);
      this.group.add(mount);
      mk(rbox(0.5, 0.5, 0.2, 0.06), M.white, mount, 0, 0, 0);
      mk(cylZ(0.3, 0.08), M.graphite, mount, 0, 0, 0.2);
      const head = new LookHead(mount, { frequency: f, zeta: z, yawLimit: 1.3, pitchMin: -0.4, pitchMax: 1.2 });
      head.yawPivot.position.z = 0.42;
      const hp = head.pitchPivot;
      mk(sphere(0.3, 28, 20), shell(), hp);
      mk(cyl(0.2, 0.2, 0.06, 28).rotateX(Math.PI / 2), M.ink, hp, 0, 0, 0.27);
      const e = mk(sphere(0.07, 14, 10), [M.eye, M.eyePink][i % 2], hp, 0, 0, 0.3, false);
      e.scale.set(1, 1, 0.5);
      e.userData.sy = 1;
      head.eyes.push(e);
      mk(cyl(0.3, 0.3, 0.04, 28), [M.glowCyan, M.glowPink, M.glowLime, M.glowYellow, M.glowViolet][i], hp, 0, 0.02, 0, false);
      this.watchers.push(head);
    });
    bake(g);
  }

  // ===================================================================================
  // Walls, roof, trusses
  // ===================================================================================
  private buildHall(g: Group) {
    const { x0, x1, z0, z1, h } = HALL;
    const W = x1 - x0, D = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const T = 0.4;
    const noShadow = (m: Mesh) => { m.castShadow = false; return m; };

    // Back wall with real window openings: the sun sits behind this wall, so the windows throw
    // slanted warm patches across the floor (the glass and frames are what you see).
    const WIN = { y0: 5.0, y1: 7.5, w: 4.4, xs: [0, 1, 2, 3, 4, 5].map((i) => -13.2 + i * 5.2) };
    const wallPiece = (xa: number, xb: number, ya: number, yb: number) => {
      if (xb - xa > 1e-3 && yb - ya > 1e-3) mk(box(xb - xa, yb - ya, T), MAT.wall, g, (xa + xb) / 2, (ya + yb) / 2, z0 - T / 2);
    };
    wallPiece(x0 - T, x1 + T, 0, WIN.y0);
    wallPiece(x0 - T, x1 + T, WIN.y1, h);
    let wx = x0 - T;
    for (const x of WIN.xs) { wallPiece(wx, x - WIN.w / 2, WIN.y0, WIN.y1); wx = x + WIN.w / 2; }
    wallPiece(wx, x1 + T, WIN.y0, WIN.y1);
    noShadow(mk(box(W, 1.3, 0.06), MAT.wallLow, g, cx, 0.65, z0 + 0.03));
    mk(box(W, 0.08, 0.1), M.glowCyan, g, cx, 1.34, z0 + 0.06, false);
    const glass = daylightGlass();
    const wy = (WIN.y0 + WIN.y1) / 2, wh = WIN.y1 - WIN.y0;
    for (const x of WIN.xs) {
      mk(box(WIN.w, wh, 0.04), glass, g, x, wy, z0 - T - 0.02, false);
      // Mullions cast shadows, so each patch on the floor carries the window's cross.
      mk(box(0.09, wh, 0.1), M.graphite, g, x, wy, z0 - 0.05);
      mk(box(WIN.w, 0.09, 0.1), M.graphite, g, x, wy, z0 - 0.05);
      mk(rbox(4.6, 0.14, 0.24, 0.04), MAT.structure, g, x, WIN.y0 - 0.07, z0 + 0.1, false);
    }
    // Pilasters between the windows (stop under the title).
    for (let i = 0; i <= 6; i++) {
      const x = -15.8 + i * 5.2;
      mk(box(0.5, 8.6, 0.32), MAT.structure, g, x, 4.3, z0 + 0.16, false);
    }
    const title = wallTitleMaterial('WAWA INDUSTRIES', 'toy factory · procedural animation');
    const tw = 17;
    const tm = new Mesh(new PlaneGeometry(tw, tw / title.aspect), title.mat);
    tm.position.set(6.5, 10.6, z0 + 0.03);
    g.add(tm);

    // Side walls (the right one has the shipping hatch at mezzanine level).
    mk(box(T, h, D), MAT.wall, g, x0 - T / 2, h / 2, cz);
    noShadow(mk(box(0.06, 1.3, D), MAT.wallLow, g, x0 + 0.03, 0.65, cz));
    const hz0 = HATCH.z - HATCH.w / 2, hz1 = HATCH.z + HATCH.w / 2, hy0 = HATCH.y0, hy1 = HATCH.y0 + HATCH.h;
    const rx = x1 + T / 2;
    mk(box(T, h, hz0 - z0), MAT.wall, g, rx, h / 2, (z0 + hz0) / 2);
    mk(box(T, h, z1 - hz1), MAT.wall, g, rx, h / 2, (hz1 + z1) / 2);
    noShadow(mk(box(T, hy0, hz1 - hz0), MAT.wall, g, rx, hy0 / 2, HATCH.z));
    mk(box(T, h - hy1, hz1 - hz0), MAT.wall, g, rx, (hy1 + h) / 2, HATCH.z);
    noShadow(mk(box(0.06, 1.3, z1 - MEZZ.z1), MAT.wallLow, g, x1 - 0.03, 0.65, (MEZZ.z1 + z1) / 2));
    // Hatch frame + a dark tunnel behind it (boxes vanish into the next building).
    for (const z of [hz0 - 0.1, hz1 + 0.1]) mk(box(0.16, HATCH.h + 0.2, 0.2), M.hazard, g, x1 - 0.06, (hy0 + hy1) / 2 + 0.1, z);
    mk(box(0.16, 0.24, HATCH.w + 0.4), M.hazard, g, x1 - 0.06, hy1 + 0.12, HATCH.z);
    mk(box(0.16, 0.08, HATCH.w + 0.4), M.glowLime, g, x1 - 0.06, hy1 + 0.3, HATCH.z, false);
    const tunnel = (w: number, hh: number, d: number, x: number, y: number, z: number) => noShadow(mk(box(w, hh, d), M.ink, g, x, y, z));
    tunnel(3, 0.1, HATCH.w + 0.2, x1 + 1.7, hy0 - 0.05, HATCH.z);
    tunnel(3, 0.1, HATCH.w + 0.2, x1 + 1.7, hy1 + 0.05, HATCH.z);
    tunnel(3, HATCH.h, 0.1, x1 + 1.7, (hy0 + hy1) / 2, hz0 - 0.05);
    tunnel(3, HATCH.h, 0.1, x1 + 1.7, (hy0 + hy1) / 2, hz1 + 0.05);
    tunnel(0.1, HATCH.h, HATCH.w, x1 + 3.1, (hy0 + hy1) / 2, HATCH.z);

    // Side-wall pilasters and air ducts.
    for (let z = z0 + 3.2; z < z1 - 1; z += 5.6) {
      mk(box(0.32, h, 0.5), MAT.structure, g, x0 + 0.16, h / 2, z, false);
      if (z > MEZZ.z1 + 0.5 || z < hz0 - 0.4) mk(box(0.32, h, 0.5), MAT.structure, g, x1 - 0.16, h / 2, z, false);
    }
    for (const x of [x0 + 0.75, x1 - 0.75]) {
      mk(cylZ(D, 0.42, 28), MAT.ceiling, g, x, 10.6, cz, false);
      for (let z = z0 + 1.5; z < z1; z += 3.6) {
        mk(cylZ(0.12, 0.46, 28), MAT.structure, g, x, 10.6, z, false);
        mk(box(0.05, 1.5, 0.05), MAT.cable, g, x, 11.75, z, false);
      }
    }

    // Roof: a slab with real skylight openings. It casts the sun's shadow, so the sun only
    // reaches the floor as warm patches under the skylights. A few deep beams, no lattice.
    const sk = SKYLIGHTS;
    const rows = sk.rows.map((z) => [z - sk.d / 2, z + sk.d / 2]).sort((a, b) => a[0] - b[0]);
    const slab = (xa: number, xb: number, za: number, zb: number) => {
      if (xb - xa > 1e-3 && zb - za > 1e-3) mk(box(xb - xa, 0.3, zb - za), MAT.ceiling, g, (xa + xb) / 2, h + 0.15, (za + zb) / 2);
    };
    let zc = z0 - T;
    for (const [za, zb] of rows) {
      slab(x0 - T, x1 + T, zc, za);
      let xc = x0 - T;
      for (const x of sk.cols) { slab(xc, x - sk.w / 2, za, zb); xc = x + sk.w / 2; }
      slab(xc, x1 + T, za, zb);
      zc = zb;
    }
    slab(x0 - T, x1 + T, zc, z1 + T);
    for (const z of sk.rows) for (const x of sk.cols) {
      mk(box(sk.w, 0.04, sk.d), glass, g, x, h + 0.32, z, false);
      for (const sz of [-1, 1]) mk(box(sk.w + 0.3, 0.32, 0.15), MAT.beam, g, x, h - 0.01, z + sz * (sk.d / 2 + 0.07), false);
      for (const sx of [-1, 1]) mk(box(0.15, 0.32, sk.d), MAT.beam, g, x + sx * (sk.w / 2 + 0.07), h - 0.01, z, false);
    }
    for (const z of [-5.7, 0.2, 6.1, 12, 18, 24, 30, 36]) {
      mk(box(W, 0.85, 0.32), MAT.beam, g, cx, h - 0.42, z, false);
      mk(box(W, 0.07, 0.6), MAT.beam, g, cx, h - 0.85, z, false);
    }

    // Front wall behind the camera: closes the hall, with a big roll-up door.
    mk(box(W + 2 * T, h, T), MAT.wall, g, cx, h / 2, z1 + T / 2);
    noShadow(mk(box(W, 1.3, 0.06), MAT.wallLow, g, cx, 0.65, z1 - 0.03));
    const dw = 6.5, dh = 5.6, dx = 5;
    for (let x = x0 + 3.2; x < x1 - 1; x += 5.6) {
      if (Math.abs(x - dx) < dw / 2 + 0.6) continue;
      mk(box(0.5, h, 0.32), MAT.structure, g, x, h / 2, z1 - 0.16, false);
    }
    for (let y = 0.2; y < dh; y += 0.28) mk(box(dw, 0.22, 0.08), MAT.structure, g, dx, y + 0.11, z1 - 0.06, false);
    for (const sx of [-1, 1]) mk(box(0.3, dh + 0.3, 0.3), M.hazard, g, dx + sx * (dw / 2 + 0.15), (dh + 0.3) / 2, z1 - 0.15, false);
    mk(box(dw + 0.6, 0.6, 0.5), MAT.structure, g, dx, dh + 0.3, z1 - 0.25, false);
  }

  // ===================================================================================
  // Shipping mezzanine
  // ===================================================================================
  private buildMezzanine(g: Group) {
    const { x0, x1, z0, z1, h } = MEZZ;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const slab = mk(box(x1 - x0, 0.32, z1 - z0), floorMaterial(), g, cx, h - 0.16, cz, false);
    slab.receiveShadow = true;
    mk(box(x1 - x0, 0.32, 0.06), M.hazard, g, cx, h - 0.16, z1 + 0.03, false);
    mk(box(0.06, 0.32, z1 - z0), M.hazard, g, x0 - 0.03, h - 0.16, cz, false);
    mk(box(x1 - x0, 0.06, 0.06), M.glowCyan, g, cx, h - 0.35, z1 + 0.02, false);
    for (const x of [STAIRS.x1 + 0.4, RAMP.x0 - 0.4]) for (const z of [z1 - 0.3, z0 + 1.6]) {
      mk(box(0.3, h - 0.32, 0.3), M.graphite, g, x, (h - 0.32) / 2, z);
    }
    // Safety rails: front edge between the stair head and the ramp, and the open left edge.
    const rail = (a: Vector3, b: Vector3) => {
      const len = a.distanceTo(b);
      const n = Math.max(1, Math.round(len / 0.9));
      for (let i = 0; i <= n; i++) {
        const p = new Vector3().lerpVectors(a, b, i / n);
        mk(box(0.06, 1.05, 0.06), MAT.rail, g, p.x, h + 0.525, p.z);
      }
      for (const y of [h + 1.05, h + 0.55]) rod(g, MAT.rail, new Vector3(a.x, y, a.z), new Vector3(b.x, y, b.z), 0.03, true);
    };
    rail(new Vector3(STAIRS.x1 + 0.08, 0, z1 - 0.1), new Vector3(RAMP.x0 - 0.08, 0, z1 - 0.1));
    rail(new Vector3(x0 + 0.08, 0, z0 + 0.1), new Vector3(x0 + 0.08, 0, z1 - 0.1));
    // Storage under the mezzanine
    for (let i = 0; i < 5; i++) {
      const x = 19.4 + i * 1.25;
      for (let k = 0; k < (i % 2 ? 2 : 1); k++) {
        mk(rbox(1.0, 0.8, 0.85, 0.03), M.white, g, x, 0.4 + k * 0.82, z0 + 0.7);
        mk(box(1.01, 0.12, 0.86), MAT.band, g, x, 0.62 + k * 0.82, z0 + 0.7, false);
      }
    }
    // Shipping sign on the back wall above the outbound conveyor.
    const ship = new Sign({ num: '→', title: 'Shipping', sub: 'to the dispatch hall', accent: C.green }, 3.4);
    ship.position.set(21.8, 6.2, z0 + 0.06);
    g.add(ship);
    // Stair side panels (glowing stringer line)
    const run = (h / STAIRS.steps) / 0.4545;
    for (const x of [STAIRS.x0 - 0.02, STAIRS.x1 + 0.02]) {
      const len = Math.hypot(STAIRS.steps * 0.4545, h);
      const m = mk(box(0.04, 0.06, len), MAT.structure, g, x, h / 2 + 0.12, z1 + (STAIRS.steps * 0.4545) / 2, false);
      m.rotation.x = Math.atan(run);
    }
  }

  // ===================================================================================
  // Lighting rig over the line
  // ===================================================================================
  private buildRig(g: Group) {
    const { x0, x1, z, yTop, yBot } = RIG;
    const L = x1 - x0, cx = (x0 + x1) / 2;
    mk(box(L, yTop - yBot, 0.36), MAT.beam, g, cx, (yTop + yBot) / 2, z, false);
    mk(box(L, 0.05, 0.4), MAT.structure, g, cx, yBot, z, false);
    // Only three hangers, all clear of the wall title in the main shot.
    for (const x of [-14.2, -3.6, 14.6]) {
      rod(g, MAT.cable, new Vector3(x, yTop, z), new Vector3(x, HALL.h, z), 0.014);
      mk(box(0.3, 0.06, 0.3), MAT.structure, g, x, HALL.h - 0.03, z, false);
    }
  }

  // ===================================================================================
  // Pallet racks along the left wall
  // ===================================================================================
  private buildRacks(g: Group) {
    const x0 = HALL.x0 + 0.15, x1 = x0 + 1.15;
    const zs = [-8.4, -5.6, -2.8, 4.6, 7.4, 10.2, 13.0];
    const levels = [0.15, 1.45, 2.75, 4.05];
    const totes = [0xc7aab8, 0xa9c2cc, 0xb9c4a6, 0xd2c39f, 0xb4adc8].map((c) => plastic(c, 0.6));
    for (const z of zs) for (const x of [x0 + 0.05, x1 - 0.05]) mk(box(0.1, 4.6, 0.1), M.graphite, g, x, 2.3, z);
    for (let b = 0; b < zs.length - 1; b++) {
      const za = zs[b], zb = zs[b + 1];
      if (zb - za > 3) continue; // gap for the walkway
      const zc = (za + zb) / 2, len = zb - za;
      levels.forEach((y, li) => {
        for (const x of [x0 + 0.05, x1 - 0.05]) mk(box(0.08, 0.14, len), MAT.rackBeam, g, x, y, zc);
        if (li === levels.length - 1) return;
        for (let k = 0; k < 3; k++) {
          const z = za + 0.5 + k * 0.9;
          const pick = (b * 7 + li * 3 + k) % 5;
          if (pick < 2) {
            mk(rbox(0.9, 0.95, 0.8, 0.03), MAT.stock, g, (x0 + x1) / 2, y + 0.55, z);
            mk(box(0.91, 0.12, 0.81), MAT.band, g, (x0 + x1) / 2, y + 0.82, z, false);
          } else {
            mk(rbox(0.85, 0.5, 0.7, 0.06), totes[(b + li + k) % totes.length], g, (x0 + x1) / 2, y + 0.33, z);
          }
        }
      });
    }
  }

  // ===================================================================================
  // Floor: the usual clutter of a working floor (all clear of the centipede's route)
  // ===================================================================================
  private buildFloorProps(g: Group) {
    // Parked pallet stack with flat-packed boxes, left of the U-turn.
    const pallet = (x: number, z: number, y: number) => {
      mk(box(1.2, 0.05, 1.0), M.graphite, g, x, y + 0.13, z);
      for (const dz of [-0.4, 0, 0.4]) mk(box(1.2, 0.1, 0.16), M.graphite, g, x, y + 0.05, z + dz);
      return y + 0.155;
    };
    let y = pallet(-8.2, 9.2, 0);
    for (let i = 0; i < 6; i++) mk(box(1.1, 0.06, 0.92), i % 2 ? M.white : M.panel, g, -8.2, y + 0.03 + i * 0.065, 9.2);
    y = pallet(-9.6, 9.3, 0);
    y = pallet(-9.6, 9.3, y);
    y = pallet(-9.6, 9.3, y);
    // Pallet jack parked next to it.
    const jx = -6.6, jz = 9.6;
    for (const dz of [-0.22, 0.22]) mk(box(1.15, 0.07, 0.16), M.graphite, g, jx - 0.2, 0.08, jz + dz);
    mk(rbox(0.36, 0.42, 0.62, 0.05), M.orange, g, jx + 0.48, 0.26, jz);
    const handle = mk(cyl(0.025, 0.025, 1.0, 10), M.graphite, g, jx + 0.78, 0.82, jz);
    handle.rotation.z = -0.45;
    mk(rbox(0.08, 0.06, 0.4, 0.02), M.graphite, g, jx + 1.0, 1.27, jz);
    // Traffic cones marking the U-turn.
    for (const [x, z] of [[-4.6, 8.3], [-4.4, 11.4], [-3.2, 13.0]]) {
      mk(box(0.42, 0.04, 0.42), M.graphite, g, x, 0.02, z);
      mk(cyl(0.035, 0.17, 0.62, 18), MAT.cone, g, x, 0.33, z);
      mk(cyl(0.085, 0.11, 0.1, 18), M.white, g, x, 0.36, z, false);
    }
    // Floor drains along the front lane (flat: the centipede just walks over them).
    for (const x of [4, 12]) {
      mk(box(0.9, 0.012, 0.9), M.graphite, g, x, 0.006, 10.5, false);
      for (let k = -3; k <= 3; k++) mk(box(0.06, 0.016, 0.8), M.steel, g, x + k * 0.11, 0.009, 10.5, false);
    }
  }

  /** Swipe the cursor through a lamp to set it swinging. */
  poke(rayOrigin: Vector3, rayDir: Vector3, pointerVel: Vector3) {
    for (const l of this.lamps) {
      const n = l.rope.pos.length;
      const p = l.rope.pos[n - 1];
      tmp.subVectors(p, rayOrigin);
      const t = tmp.dot(rayDir);
      tmp.addScaledVector(rayDir, -t);
      // A gentle nudge, not a whack: the lamp should sway and settle.
      if (tmp.length() < 0.7) l.rope.impulse(n - 1, tmp.copy(pointerVel).multiplyScalar(0.3).clampLength(0, 2.2));
    }
  }

  update(dt: number) {
    for (const l of this.lamps) {
      // A little ambient draft keeps them alive.
      l.rope.impulse(l.rope.pos.length - 1, tmp.set(Math.sin(app.time * 0.7 + l.anchor.x) * 0.015, 0, Math.cos(app.time * 0.5 + l.anchor.x) * 0.015));
      l.update(dt);
      if (debug.on) {
        debug.polyline(l.rope.pos, DBG.rope);
        for (const p of l.rope.pos) debug.point(p, DBG.rope, 0.03);
      }
    }
    for (const w of this.watchers) {
      w.target.copy(app.cursor);
      w.update(dt);
    }
  }
}

