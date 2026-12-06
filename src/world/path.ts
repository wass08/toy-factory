import { Vector3 } from 'three/webgpu';

/*
 * Arc-length parameterised polylines with rounded corners. Used by the conveyors and by the
 * centipede's walking loop, so "distance along the path" means metres everywhere.
 */

const qa = new Vector3();
const qb = new Vector3();

/** Polyline through `corners`, each corner rounded with a quadratic Bézier of roughly `radius`. */
export function roundedPath(corners: Vector3[], radius: number, closed: boolean, step = 0.1): Vector3[] {
  const n = corners.length;
  const out: Vector3[] = [];
  const get = (i: number) => corners[(i + n) % n];
  const pushLine = (a: Vector3, b: Vector3) => {
    const len = a.distanceTo(b);
    const k = Math.max(1, Math.ceil(len / step));
    for (let i = out.length ? 1 : 0; i <= k; i++) out.push(new Vector3().lerpVectors(a, b, i / k));
  };
  const corner = (i: number) => {
    const a = get(i - 1), b = get(i), c = get(i + 1);
    const inLen = Math.hypot(b.x - a.x, b.z - a.z), outLen = Math.hypot(c.x - b.x, c.z - b.z);
    const d = Math.min(radius, inLen * 0.5, outLen * 0.5);
    const s = new Vector3().lerpVectors(b, a, d / Math.max(a.distanceTo(b), 1e-6));
    const e = new Vector3().lerpVectors(b, c, d / Math.max(b.distanceTo(c), 1e-6));
    return { s, b, e };
  };
  const pushCurve = (s: Vector3, b: Vector3, e: Vector3) => {
    const k = Math.max(4, Math.ceil((s.distanceTo(b) + b.distanceTo(e)) / step));
    for (let i = 1; i <= k; i++) {
      const t = i / k;
      qa.lerpVectors(s, b, t);
      qb.lerpVectors(b, e, t);
      out.push(new Vector3().lerpVectors(qa, qb, t));
    }
  };

  if (closed) {
    const cs = corners.map((_, i) => corner(i));
    let prev = cs[0].e;
    for (let i = 1; i <= n; i++) {
      const c = cs[i % n];
      pushLine(prev, c.s);
      pushCurve(c.s, c.b, c.e);
      prev = c.e;
    }
  } else {
    let prev = corners[0];
    for (let i = 1; i < n - 1; i++) {
      const c = corner(i);
      pushLine(prev, c.s);
      pushCurve(c.s, c.b, c.e);
      prev = c.e;
    }
    pushLine(prev, corners[n - 1]);
  }
  return out;
}

export class Path {
  readonly cum: number[] = [0];
  readonly length: number;
  constructor(public pts: Vector3[], public closed: boolean) {
    for (let i = 1; i < pts.length; i++) this.cum.push(this.cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
    this.length = this.cum[this.cum.length - 1];
  }

  pointAt(d: number, out: Vector3) {
    const L = this.length;
    d = this.closed ? ((d % L) + L) % L : Math.min(Math.max(d, 0), L);
    let lo = 0, hi = this.cum.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.cum[mid] <= d) lo = mid; else hi = mid;
    }
    const seg = this.cum[hi] - this.cum[lo];
    return out.lerpVectors(this.pts[lo], this.pts[hi], seg > 0 ? (d - this.cum[lo]) / seg : 0);
  }

  tangentAt(d: number, out: Vector3) {
    this.pointAt(d + 0.08, out);
    return out.sub(this.pointAt(d - 0.08, qa)).normalize();
  }
}
