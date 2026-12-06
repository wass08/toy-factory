import { ExtrudeGeometry, Group, MeshStandardNodeMaterial, Shape, Vector3 } from 'three/webgpu';
import { color, fract, mix, positionWorld, step } from 'three/tsl';
import { box, cylZ, mk, rbox, cyl } from '../core/geo';
import { M } from '../core/materials';
import { bake } from '../core/bake';

/**
 * Walkable floor described analytically (mezzanine, stairs, ramp, pipes), so every walker can
 * query ground height cheaply and a technique page can reuse the exact same function.
 */
type Box = { kind: 'box'; x0: number; x1: number; z0: number; z1: number; h: number; trim?: keyof typeof M; hidden?: boolean };
type Ramp = { kind: 'ramp'; axis: 'x' | 'z'; x0: number; x1: number; z0: number; z1: number; h0: number; h1: number; mat?: keyof typeof M };
type Pipe = { kind: 'pipe'; axis: 'x' | 'z'; c: number; a0: number; a1: number; r: number; mat: keyof typeof M };
export type Prim = Box | Ramp | Pipe;

/** Extra walkable obstacles a page can add (the lab's gait demo). */
export const EXTRA: Prim[] = [];

/** The hall (closed on all sides; the main camera stands inside near the front wall), roof at `h`. */
export const HALL = { x0: -17, x1: 27, z0: -9.5, z1: 37, h: 12.5 };
/** Shipping mezzanine in the back-right corner (drawn by the factory, walkable here). */
export const MEZZ = { x0: 15.1, x1: HALL.x1, z0: HALL.z0, z1: -4.0, h: 2.4 };
/** Stairs up to the mezzanine (climbing towards -Z) and a ramp back down (towards +Z). */
export const STAIRS = { x0: 15.3, x1: 18.7, steps: 11 };
export const RAMP = { x0: 22.2, x1: 26.0, z1: 3.5 };

const RUN = 0.4545;
const stairs: Box[] = Array.from({ length: STAIRS.steps }, (_, k) => ({
  kind: 'box' as const,
  x0: STAIRS.x0, x1: STAIRS.x1,
  z1: MEZZ.z1 + (STAIRS.steps - k) * RUN, z0: MEZZ.z1 + (STAIRS.steps - k - 1) * RUN,
  h: ((k + 1) * MEZZ.h) / STAIRS.steps,
  trim: 'steel' as const,
}));

export const PRIMS: Prim[] = [
  { kind: 'box', ...MEZZ, h: MEZZ.h, hidden: true },
  ...stairs,
  { kind: 'ramp', axis: 'z', x0: RAMP.x0, x1: RAMP.x1, z0: MEZZ.z1, z1: RAMP.z1, h0: MEZZ.h, h1: 0, mat: 'panel' },
];

/** Charcoal-navy anti-slip deck with fine transverse grooves (world space). */
let deck: MeshStandardNodeMaterial | null = null;
function rampDeck() {
  if (deck) return deck;
  deck = new MeshStandardNodeMaterial({ roughness: 0.72 });
  const groove = step(0.8, fract(positionWorld.z.mul(5.0)));
  deck.colorNode = mix(color(0x4a5468), color(0x394151), groove);
  return deck;
}

export function heightAt(x: number, z: number) {
  return Math.max(heightIn(PRIMS, x, z), EXTRA.length ? heightIn(EXTRA, x, z) : 0);
}

function heightIn(prims: Prim[], x: number, z: number) {
  let h = 0;
  for (const p of prims) {
    if (p.kind === 'box') {
      if (x >= p.x0 && x <= p.x1 && z >= p.z0 && z <= p.z1) h = Math.max(h, p.h);
    } else if (p.kind === 'ramp') {
      if (x >= p.x0 && x <= p.x1 && z >= p.z0 && z <= p.z1) {
        const t = p.axis === 'x' ? (x - p.x0) / (p.x1 - p.x0) : (z - p.z0) / (p.z1 - p.z0);
        h = Math.max(h, p.h0 + (p.h1 - p.h0) * t);
      }
    } else {
      const along = p.axis === 'x' ? x : z;
      const across = p.axis === 'x' ? z - p.c : x - p.c;
      if (along >= p.a0 && along <= p.a1 && Math.abs(across) < p.r) {
        h = Math.max(h, p.r + Math.sqrt(p.r * p.r - across * across));
      }
    }
  }
  return h;
}

export function groundNormal(x: number, z: number, out: Vector3) {
  const e = 0.08;
  return out.set(heightAt(x - e, z) - heightAt(x + e, z), 2 * e, heightAt(x, z - e) - heightAt(x, z + e)).normalize();
}

export function buildTerrain(prims: Prim[] = PRIMS): Group {
  const g = new Group();
  for (const p of prims) {
    if (p.kind === 'box') {
      if (p.hidden) continue;
      const w = p.x1 - p.x0, d = p.z1 - p.z0;
      mk(rbox(w, p.h, d, 0.04), M.white, g, (p.x0 + p.x1) / 2, p.h / 2, (p.z0 + p.z1) / 2);
      // Vibrant trim along the top edge reads the height at a glance.
      // (sits just under the top face so only the sides show)
      mk(box(w + 0.03, 0.05, d + 0.03), M[p.trim ?? 'glowCyan'], g, (p.x0 + p.x1) / 2, p.h - 0.06, (p.z0 + p.z1) / 2, false);
    } else if (p.kind === 'ramp') {
      const len = p.axis === 'x' ? p.x1 - p.x0 : p.z1 - p.z0;
      const width = p.axis === 'x' ? p.z1 - p.z0 : p.x1 - p.x0;
      const s = new Shape();
      s.moveTo(0, 0);
      s.lineTo(len, 0);
      s.lineTo(len, p.h1);
      s.lineTo(0, p.h0);
      s.lineTo(0, 0);
      const geo = new ExtrudeGeometry(s, { depth: width, bevelEnabled: false });
      const m = mk(geo, p.mat ? rampDeck() : M.hazard, g);
      if (p.axis === 'x') {
        m.position.set(p.x0, 0, p.z0);
      } else {
        // Shape runs along local X; rotate so it climbs along +Z.
        // (extrusion then runs toward -X, so start from x1).
        m.rotation.y = -Math.PI / 2;
        m.position.set(p.x1, 0, p.z0);
      }
      if (p.mat && p.axis === 'z') {
        // Steel anti-slip treads across the deck, following the slope.
        const slope = Math.atan2(p.h1 - p.h0, len);
        for (let d = 0.35; d < len - 0.2; d += 0.6) {
          const t = d / len;
          const tread = mk(box(width - 0.55, 0.03, 0.07), M.steel, g, (p.x0 + p.x1) / 2, p.h0 + (p.h1 - p.h0) * t + 0.012, p.z0 + d, false);
          tread.rotation.x = -slope;
        }
      }
      if (p.mat) {
        // Hazard curbs along both edges of a painted ramp.
        const slope = Math.atan2(p.h1 - p.h0, len);
        const hyp = Math.hypot(len, p.h1 - p.h0);
        for (const e of [0, 1]) {
          const curb = mk(box(0.22, 0.14, hyp), M.hazard, g);
          if (p.axis === 'z') {
            curb.position.set(e ? p.x1 - 0.11 : p.x0 + 0.11, (p.h0 + p.h1) / 2 + 0.07, (p.z0 + p.z1) / 2);
            curb.rotation.x = -slope;
          } else {
            curb.position.set((p.x0 + p.x1) / 2, (p.h0 + p.h1) / 2 + 0.07, e ? p.z1 - 0.11 : p.z0 + 0.11);
            curb.rotation.set(0, Math.PI / 2, 0);
            curb.rotateX(-slope);
          }
        }
      }
    } else {
      const len = p.a1 - p.a0;
      const pipe = new Group();
      mk(cylZ(len, p.r, 28), M[p.mat], pipe);
      for (let s = 0; s <= len + 1e-3; s += Math.max(1.6, len / 5)) {
        mk(cylZ(0.08, p.r + 0.04, 28), M.graphite, pipe, 0, 0, -len / 2 + s);
      }
      mk(cyl(p.r * 0.7, p.r * 0.7, 0.04, 24).rotateX(Math.PI / 2), M.graphite, pipe, 0, 0, -len / 2 - 0.02);
      mk(cyl(p.r * 0.7, p.r * 0.7, 0.04, 24).rotateX(Math.PI / 2), M.graphite, pipe, 0, 0, len / 2 + 0.02);
      const mid = (p.a0 + p.a1) / 2;
      if (p.axis === 'x') {
        pipe.rotation.y = Math.PI / 2;
        pipe.position.set(mid, p.r, p.c);
      } else {
        pipe.position.set(p.c, p.r, mid);
      }
      g.add(pipe);
    }
  }
  return bake(g);
}
