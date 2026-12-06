import {
  BufferGeometry,
  Group,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshPhysicalNodeMaterial,
  Object3D,
  Quaternion,
  Vector2,
  Vector3,
} from 'three/webgpu';
import { color, float, mix, positionLocal, smoothstep } from 'three/tsl';
import { mk, sphere } from '../core/geo';
import { SpringAngle, SpringScalar, clamp, damp, lerp, smooth, wrapAngle } from '../math/spring';

/*
 * "You": a faceless, designer-vinyl artist's mannequin (~1.70 m) that walks wherever it is sent.
 * - Feet stay planted on the floor; one at a time steps to where it will be needed (gait).
 * - Each leg is solved with two-bone IK from the hip socket to the planted ankle, knee forward.
 * - The hips drop when the stride is long, so the legs never overstretch (natural walk bob).
 * - Pelvis and chest counter-rotate, arms swing against the opposite leg, one arm can wave.
 * Local frame: +Z forward, +Y up, +X is the figure's left; group origin sits on the floor.
 */

const D = {
  ankleY: 0.072,
  thigh: 0.425,
  shin: 0.405,
  hipY: 0.874,
  hipX: 0.092,
  waistY: 0.125,
  shoulderY: 0.375,
  shoulderX: 0.17,
  upper: 0.285,
  fore: 0.255,
  headPivotY: 0.475,
};
const REACH = (D.thigh + D.shin) * 0.988;
// Standing hips: legs almost straight with a soft natural knee.
D.hipY = D.ankleY + REACH * 0.978;

const X_AXIS = new Vector3(1, 0, 0);
const Y_AXIS = new Vector3(0, 1, 0);
const Z_AXIS = new Vector3(0, 0, 1);

const v0 = new Vector3();
const v1 = new Vector3();
const v2 = new Vector3();
const v3 = new Vector3();
const v4 = new Vector3();
const v5 = new Vector3();
const v6 = new Vector3();

const oX = new Vector3();
const oY = new Vector3();
const oZ = new Vector3();
const oM = new Matrix4();
const oQ = new Quaternion();

type Foot = {
  side: 1 | -1;
  pos: Vector3;
  from: Vector3;
  yaw: number;
  fromYaw: number;
  t: number;
  dur: number;
  lift: number;
};

type Assets = {
  bodyMat: MeshPhysicalNodeMaterial;
  jointMat: MeshPhysicalNodeMaterial;
  shoeMat: MeshPhysicalNodeMaterial;
  pelvis: BufferGeometry;
  waist: BufferGeometry;
  torso: BufferGeometry;
  neck: BufferGeometry;
  head: BufferGeometry;
  ear: BufferGeometry;
  thigh: BufferGeometry;
  shin: BufferGeometry;
  upper: BufferGeometry;
  fore: BufferGeometry;
  handL: BufferGeometry;
  handR: BufferGeometry;
  footL: BufferGeometry;
  footR: BufferGeometry;
  hipBall: BufferGeometry;
  kneeBall: BufferGeometry;
  ankleBall: BufferGeometry;
  shoulderBall: BufferGeometry;
  elbowBall: BufferGeometry;
};

let cached: Assets | null = null;

/** Compute smooth vertex normals and average coincident seam/pole vertices. */
function weldNormals(geo: BufferGeometry): BufferGeometry {
  geo.computeVertexNormals();
  const pos = geo.attributes.position;
  const nrm = geo.attributes.normal;
  const groups = new Map<string, number[]>();
  for (let i = 0; i < pos.count; i++) {
    const key = `${Math.round(pos.getX(i) * 2e4)},${Math.round(pos.getY(i) * 2e4)},${Math.round(pos.getZ(i) * 2e4)}`;
    let list = groups.get(key);
    if (!list) {
      list = [];
      groups.set(key, list);
    }
    list.push(i);
  }
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    let nx = 0, ny = 0, nz = 0;
    for (const i of list) {
      nx += nrm.getX(i);
      ny += nrm.getY(i);
      nz += nrm.getZ(i);
    }
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    for (const i of list) nrm.setXYZ(i, nx, ny, nz);
  }
  nrm.needsUpdate = true;
  return geo;
}

/** Lathe profile (ordered bottom to top) with optional per-vertex sculpting. */
function buildProfile(
  pts: [number, number][],
  segs: number,
  sculpt?: (x: number, y: number, z: number, out: Vector3) => void,
): BufferGeometry {
  const g = new LatheGeometry(
    pts.map(([r, y]) => new Vector2(r, y)),
    segs,
  );
  if (sculpt) {
    const pos = g.attributes.position;
    const p = new Vector3();
    for (let i = 0; i < pos.count; i++) {
      sculpt(pos.getX(i), pos.getY(i), pos.getZ(i), p);
      pos.setXYZ(i, p.x, p.y, p.z);
    }
    pos.needsUpdate = true;
  }
  return weldNormals(g);
}

/** Tapered limb along Y: +Y is proximal (thicker), -Y is distal (slimmer). */
function buildLimb(
  len: number,
  insetBot: number,
  insetTop: number,
  profile: [number, number][],
  sculpt?: (t: number, x: number, y: number, z: number, out: Vector3) => void,
): BufferGeometry {
  const y0 = -len * 0.5 + insetBot;
  const y1 = len * 0.5 - insetTop;
  const pts: [number, number][] = profile.map(([t, r]) => [r, lerp(y0, y1, t)]);
  return buildProfile(
    pts,
    24,
    sculpt
      ? (x, y, z, out) => sculpt(clamp((y - y0) / (y1 - y0), 0, 1), x, y, z, out)
      : undefined,
  );
}

function buildHead(): BufferGeometry {
  const g = sphere(1, 32, 24);
  const pos = g.attributes.position;
  const rx = 0.077, ry = 0.114, rz = 0.088;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const low = clamp(-y, 0, 1);
    const up = clamp(y, 0, 1);
    const fwd = clamp(z, 0, 1);
    const back = clamp(-z, 0, 1);

    const sx =
      (1 + 0.045 * Math.sin(up * Math.PI)) *
      (1 - 0.35 * Math.pow(low, 1.35)) +
      0.025 * fwd * Math.exp(-(((y + 0.08) / 0.36) ** 2));

    const X = x * rx * sx;
    const Y =
      y * ry +
      0.109 +
      back * Math.pow(low, 1.4) * 0.018 -
      fwd * Math.pow(low, 1.4) * 0.004;
    let Z = z * rz;
    // Tuck lower occiput smoothly toward the neck; curve upper occiput gently back.
    Z += back * Math.pow(low, 1.2) * 0.034;
    Z -= back * Math.sin(up * Math.PI) * 0.011;
    // Integrated chin and subtle smooth facial plane facing +Z.
    Z += fwd * Math.pow(low, 1.1) * (1 - 0.35 * low) * 0.014;
    Z -= fwd * fwd * Math.exp(-(((y + 0.05) / 0.55) ** 2)) * 0.006;
    Z += fwd * fwd * fwd * Math.exp(-(((y - 0.02) / 0.42) ** 2)) * 0.0045;

    pos.setXYZ(i, X, Y, Z);
  }
  pos.needsUpdate = true;
  return weldNormals(g);
}

function buildNeck(): BufferGeometry {
  const pts: [number, number][] = [
    [0, 0],
    [0.036, 0.004],
    [0.052, 0.014],
    [0.042, 0.034],
    [0.0385, 0.06],
    [0.041, 0.088],
    [0.03, 0.098],
    [0, 0.102],
  ];
  return buildProfile(pts, 22, (x, y, z, out) => {
    out.set(x * 0.95, y, z * 1.04 + y * 0.07);
  });
}

function buildTorso(): BufferGeometry {
  const y0 = 0.02, y1 = 0.405;
  const ts = [0, 0.015, 0.04, 0.08, 0.16, 0.28, 0.42, 0.56, 0.7, 0.8, 0.88, 0.92, 0.955, 0.985, 1];
  const pts: [number, number][] = ts.map((t) => [t === 0 || t === 1 ? 0 : 1, lerp(y0, y1, t)]);
  return buildProfile(pts, 32, (x, y, z, out) => {
    const t = clamp((y - y0) / (y1 - y0), 0, 1);
    const r = Math.hypot(x, z);
    if (r < 1e-6) {
      out.set(0, y, 0);
      return;
    }
    const ux = x / r;
    const uz = z / r;
    const capBot = t < 0.08 ? Math.sin((t / 0.08) * Math.PI * 0.5) : 1;
    const capTop = t > 0.88 ? Math.sin(((1 - t) / 0.12) * Math.PI * 0.5) : 1;
    const cap = capBot * capTop;

    const wx = (0.102 + 0.056 * smooth(clamp((t - 0.06) / 0.72, 0, 1))) * cap;
    const wz = (0.075 + 0.024 * Math.sin(clamp((t - 0.04) / 0.88, 0, 1) * Math.PI)) * cap;
    // Slight sculptural squaring across the chest/back planes.
    const sq = 1 + 0.045 * smooth(clamp((t - 0.3) / 0.4, 0, 1)) * (ux * ux * uz * uz * 4);

    const X = ux * wx * sq;
    let Z = uz * wz * sq;
    // Subtle natural spinal posture + neutral chest & upper-back volume.
    Z += 0.005 * Math.sin((t - 0.15) * Math.PI * 1.4) * cap;
    Z += Math.max(0, uz) * Math.exp(-(((t - 0.66) / 0.2) ** 2)) * 0.013 * cap;
    Z -= Math.max(0, -uz) * Math.exp(-(((t - 0.74) / 0.22) ** 2)) * 0.008 * cap;

    out.set(X, y, Z);
  });
}

function buildWaist(): BufferGeometry {
  const y0 = -0.056, y1 = 0.056;
  const ts = [0, 0.06, 0.2, 0.5, 0.8, 0.94, 1];
  const pts: [number, number][] = ts.map((t) => [t === 0 || t === 1 ? 0 : 1, lerp(y0, y1, t)]);
  return buildProfile(pts, 26, (x, y, z, out) => {
    const t = clamp((y - y0) / (y1 - y0), 0, 1);
    const r = Math.hypot(x, z);
    if (r < 1e-6) {
      out.set(0, y, 0);
      return;
    }
    const cap = Math.sin(clamp(t / 0.08, 0, 1) * Math.PI * 0.5) * Math.sin(clamp((1 - t) / 0.08, 0, 1) * Math.PI * 0.5);
    const pinch = 1 - 0.06 * Math.sin(t * Math.PI);
    out.set((x / r) * 0.094 * pinch * cap, y, (z / r) * 0.071 * pinch * cap);
  });
}

function buildPelvis(): BufferGeometry {
  const y0 = -0.068, y1 = 0.098;
  const ts = [0, 0.04, 0.12, 0.24, 0.38, 0.52, 0.68, 0.82, 0.92, 0.97, 1];
  const pts: [number, number][] = ts.map((t) => [t === 0 || t === 1 ? 0 : 1, lerp(y0, y1, t)]);
  return buildProfile(pts, 30, (x, y, z, out) => {
    const t = clamp((y - y0) / (y1 - y0), 0, 1);
    const r = Math.hypot(x, z);
    if (r < 1e-6) {
      out.set(0, y, 0);
      return;
    }
    const ux = x / r;
    const uz = z / r;
    const capBot = t < 0.09 ? Math.sin((t / 0.09) * Math.PI * 0.5) : 1;
    const capTop = t > 0.91 ? Math.sin(((1 - t) / 0.09) * Math.PI * 0.5) : 1;
    const cap = capBot * capTop;

    // Angled hip-socket taper from narrow lower saddle up to iliac crest, then in to waist.
    const flare = smooth(clamp((t - 0.08) / 0.58, 0, 1));
    const waistIn = smooth(clamp((t - 0.68) / 0.26, 0, 1));
    const wx = (0.044 + 0.086 * flare - 0.024 * waistIn) * cap;
    const wz = (0.056 + 0.032 * Math.sin(clamp(t / 0.95, 0, 1) * Math.PI)) * cap;

    let Z = uz * wz;
    // Soft glute contour on the back, clean smooth front.
    Z -= Math.max(0, -uz) * Math.exp(-(((t - 0.48) / 0.24) ** 2)) * 0.011 * cap;
    out.set(ux * wx, y, Z);
  });
}

/** Sculpted mitten hand: wrist at y=0, fingertips at y=-0.14, palm faces -side*X, thumb on +Z. */
function buildHand(side: 1 | -1): BufferGeometry {
  const g = sphere(1, 22, 18);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const v = (1 - y) * 0.5; // 0 wrist -> 1 fingertips
    const rx = lerp(0.021, 0.0145, smooth(clamp(v * 1.4, 0, 1)));
    const rz = 0.023 + 0.013 * Math.sin(Math.pow(v, 0.72) * Math.PI);
    const xCurl = -side * Math.pow(v, 2.2) * 0.012;

    const thumb = Math.exp(-(((v - 0.43) / 0.145) ** 2)) * Math.pow(clamp(z, 0, 1), 2);
    const X = x * rx + xCurl - side * 0.008 * thumb;
    const Y = -v * 0.138 - 0.011 * thumb;
    const Z = z * rz + 0.022 * thumb;
    pos.setXYZ(i, X, Y, Z);
  }
  pos.needsUpdate = true;
  return weldNormals(g);
}

/** Sculpted minimalist shoe: ankle origin at (0,0,0), flat sole on y = -D.ankleY, toe along +Z. */
function buildFoot(side: 1 | -1): BufferGeometry {
  const g = sphere(1, 28, 20);
  const pos = g.attributes.position;
  const yMid = -0.048;
  const hDown = D.ankleY + yMid; // 0.024 -> bottom lands at -D.ankleY
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const s = (z + 1) * 0.5; // 0 heel -> 1 toe

    const Z = lerp(-0.068, 0.164, s);
    const rx =
      0.041 -
      0.004 * Math.exp(-(((s - 0.36) / 0.16) ** 2)) +
      0.011 * smooth(clamp((s - 0.34) / 0.4, 0, 1));
    const xOff = -side * 0.004 * Math.sin(s * Math.PI) * smooth(clamp((s - 0.45) / 0.45, 0, 1));
    const X = x * rx + xOff;

    let Y: number;
    if (y >= 0) {
      const hUp = 0.015 + 0.035 * Math.exp(-(((s - 0.25) / 0.24) ** 2));
      Y = yMid + y * hUp;
    } else {
      // C1-smooth flattened sole with gentle heel bevel and toe spring near z = ±1.
      const u = -y;
      const flat = 1 - Math.pow(1 - u, 2.2);
      Y = yMid - flat * hDown;
    }
    pos.setXYZ(i, X, Y, Z);
  }
  pos.needsUpdate = true;
  return weldNormals(g);
}

function getAssets(): Assets {
  if (cached) return cached;

  const bodyHex = 0xf3eee6;
  const jointHex = 0xc7bcb0;
  const soleHex = 0x8e877f;

  const bodyMat = new MeshPhysicalNodeMaterial({
    color: bodyHex,
    roughness: 0.36,
    metalness: 0,
    clearcoat: 0.55,
    clearcoatRoughness: 0.26,
  });
  const jointMat = new MeshPhysicalNodeMaterial({
    color: jointHex,
    roughness: 0.48,
    metalness: 0,
    clearcoat: 0.2,
    clearcoatRoughness: 0.4,
  });
  const shoeMat = new MeshPhysicalNodeMaterial({
    roughness: 0.36,
    metalness: 0,
    clearcoat: 0.45,
    clearcoatRoughness: 0.28,
  });
  const soleMask = smoothstep(float(-0.056), float(-0.052), positionLocal.y);
  shoeMat.colorNode = mix(color(soleHex), color(bodyHex), soleMask);
  shoeMat.roughnessNode = mix(float(0.74), float(0.36), soleMask);

  const thigh = buildLimb(
    D.thigh,
    0.018,
    0.018,
    [
      [0, 0], [0.025, 0.026], [0.07, 0.04], [0.22, 0.047],
      [0.48, 0.056], [0.74, 0.062], [0.88, 0.063], [0.955, 0.05], [0.985, 0.03], [1, 0],
    ],
    (t, x, y, z, out) => {
      const r = Math.hypot(x, z);
      const uz = r > 1e-6 ? z / r : 0;
      out.set(x * 0.96, y, z * 1.04 + Math.max(0, uz) * Math.sin(t * Math.PI) * 0.005);
    },
  );
  const shin = buildLimb(
    D.shin,
    0.014,
    0.018,
    [
      [0, 0], [0.025, 0.018], [0.07, 0.029], [0.22, 0.032],
      [0.48, 0.041], [0.68, 0.046], [0.84, 0.043], [0.93, 0.04], [0.98, 0.024], [1, 0],
    ],
    (t, x, y, z, out) => {
      const r = Math.hypot(x, z);
      const uz = r > 1e-6 ? z / r : 0;
      const calf = Math.max(0, -uz) * Math.exp(-(((t - 0.66) / 0.24) ** 2)) * 0.009;
      out.set(x * 0.95, y, z - calf);
    },
  );
  const upper = buildLimb(
    D.upper,
    0.014,
    0.018,
    [
      [0, 0], [0.03, 0.019], [0.08, 0.03], [0.3, 0.034],
      [0.66, 0.039], [0.86, 0.041], [0.95, 0.033], [0.985, 0.02], [1, 0],
    ],
    (_t, x, y, z, out) => out.set(x * 0.96, y, z * 1.04),
  );
  const fore = buildLimb(
    D.fore,
    0.006,
    0.014,
    [
      [0, 0], [0.03, 0.015], [0.08, 0.022], [0.3, 0.026],
      [0.65, 0.033], [0.84, 0.033], [0.94, 0.029], [0.985, 0.018], [1, 0],
    ],
    (t, x, y, z, out) => out.set(x * lerp(0.84, 0.98, t), y, z * lerp(1.08, 1.02, t)),
  );

  cached = {
    bodyMat,
    jointMat,
    shoeMat,
    pelvis: buildPelvis(),
    waist: buildWaist(),
    torso: buildTorso(),
    neck: buildNeck(),
    head: buildHead(),
    ear: sphere(0.021, 14, 10).scale(0.42, 1, 0.72),
    thigh,
    shin,
    upper,
    fore,
    handL: buildHand(1),
    handR: buildHand(-1),
    footL: buildFoot(1),
    footR: buildFoot(-1),
    hipBall: sphere(0.047, 18, 14),
    kneeBall: sphere(0.039, 18, 14),
    ankleBall: sphere(0.029, 16, 12),
    shoulderBall: sphere(0.041, 18, 14),
    elbowBall: sphere(0.03, 16, 12),
  };
  return cached;
}

/** Orient a constant-length segment (+Y proximal, -Y distal, +Z forward) from proximal to distal. */
function orientSegment(o: Object3D, proximal: Vector3, distal: Vector3, fwdHint: Vector3, twistY = 0) {
  o.position.addVectors(proximal, distal).multiplyScalar(0.5);
  oY.subVectors(proximal, distal);
  const len = oY.length();
  if (len < 1e-6) return;
  oY.divideScalar(len);
  if (Math.abs(oY.dot(fwdHint)) > 0.99) oX.crossVectors(oY, X_AXIS);
  else oX.crossVectors(oY, fwdHint);
  if (oX.lengthSq() < 1e-8) oX.set(1, 0, 0);
  else oX.normalize();
  oZ.crossVectors(oX, oY).normalize();
  oM.makeBasis(oX, oY, oZ);
  o.quaternion.setFromRotationMatrix(oM);
  if (twistY) {
    oQ.setFromAxisAngle(Y_AXIS, twistY);
    o.quaternion.multiply(oQ);
  }
}

export class Mannequin {
  group = new Group();
  pos = new Vector3();
  vel = new Vector3();
  /** Where to walk (null: stand still). */
  target: Vector3 | null = null;
  /** What to face when standing, and what the head turns to (both optional). */
  face: Vector3 | null = null;
  lookAt: Vector3 | null = null;
  speed = 1.25;
  /** 0..1: the left (+1) or right (-1) arm waves. */
  wave = 0;
  waveSide: 1 | -1 = 1;

  private yaw = new SpringAngle(1.4, 0.85);
  private feet: Foot[];
  private footLocal = [new Vector3(), new Vector3()];
  private lastStep: 1 | -1 = 1;
  private hipH = D.hipY;
  private pelvis = new Group();
  private torso = new Group();
  private headPivot = new Group();
  private headYaw = new SpringScalar(1.8, 0.8, 0);
  private headPitch = new SpringScalar(1.8, 0.8, 0);
  private lean = new SpringScalar(1.6, 0.72, 0);
  private waveSpring = new SpringScalar(2.4, 0.72, 0);
  private waveT = 0;
  private breathT = 0;
  private legs: { hipBall: Mesh; thigh: Mesh; kneeBall: Mesh; shin: Mesh; ankleBall: Mesh; foot: Mesh }[] = [];
  private arms: { shBall: Mesh; upper: Mesh; elbowBall: Mesh; fore: Mesh; hand: Mesh }[] = [];

  constructor(parent: Object3D) {
    const a = getAssets();
    parent.add(this.group);
    this.group.add(this.pelvis);

    // Pelvis + recessed waist joint.
    mk(a.pelvis, a.bodyMat, this.pelvis, 0, 0, 0);
    mk(a.waist, a.jointMat, this.pelvis, 0, D.waistY - 0.012, 0, false);

    // Upper torso + neck mounted on the waist.
    this.torso.position.set(0, D.waistY, 0);
    this.pelvis.add(this.torso);
    mk(a.torso, a.bodyMat, this.torso, 0, 0, 0);
    mk(a.neck, a.bodyMat, this.torso, 0, 0.39, 0.002);

    // Head + subtle stylized ears (no face, clear facing silhouette).
    this.headPivot.position.set(0, D.headPivotY, 0.008);
    this.torso.add(this.headPivot);
    mk(a.head, a.bodyMat, this.headPivot, 0, 0, 0);
    for (const s of [1, -1] as const) {
      const ear = mk(a.ear, a.bodyMat, this.headPivot, s * 0.075, 0.104, -0.012, false);
      ear.rotation.y = -s * 0.22;
    }

    // Limbs with visible warm-toned ball joints (total: 29 meshes).
    for (const s of [1, -1] as const) {
      this.legs.push({
        hipBall: mk(a.hipBall, a.jointMat, this.group, 0, 0, 0, false),
        thigh: mk(a.thigh, a.bodyMat, this.group),
        kneeBall: mk(a.kneeBall, a.jointMat, this.group, 0, 0, 0, false),
        shin: mk(a.shin, a.bodyMat, this.group),
        ankleBall: mk(a.ankleBall, a.jointMat, this.group, 0, 0, 0, false),
        foot: mk(s === 1 ? a.footL : a.footR, a.shoeMat, this.group),
      });
      this.arms.push({
        shBall: mk(a.shoulderBall, a.jointMat, this.torso, s * D.shoulderX, D.shoulderY, 0, false),
        upper: mk(a.upper, a.bodyMat, this.torso),
        elbowBall: mk(a.elbowBall, a.jointMat, this.torso, 0, 0, 0, false),
        fore: mk(a.fore, a.bodyMat, this.torso),
        hand: mk(s === 1 ? a.handL : a.handR, a.bodyMat, this.torso),
      });
    }

    this.feet = ([1, -1] as const).map((side) => ({
      side,
      pos: new Vector3(),
      from: new Vector3(),
      yaw: 0,
      fromYaw: 0,
      t: -1,
      dur: 0.3,
      lift: 0.06,
    }));
    this.teleport(new Vector3(), 0);
  }

  /** Jump to a spot, standing still, feet side by side. */
  teleport(p: Vector3, yaw: number) {
    this.pos.copy(p);
    this.vel.set(0, 0, 0);
    this.target = null;
    this.yaw.value = yaw;
    this.yaw.vel = 0;
    this.headYaw.value = this.headPitch.value = 0;
    this.headYaw.vel = this.headPitch.vel = 0;
    this.lean.value = this.lean.vel = 0;
    this.wave = 0;
    this.waveSpring.value = this.waveSpring.vel = 0;
    this.breathT = 0;
    for (const f of this.feet) {
      this.home(f, f.pos, 0);
      f.t = -1;
      f.yaw = yaw;
    }
    this.hipH = D.hipY;
    this.update(0);
  }

  get heading() { return this.yaw.value; }
  forward(out: Vector3) { return out.set(Math.sin(this.yaw.value), 0, Math.cos(this.yaw.value)); }
  /** The figure's own left, in world space. */
  left(out: Vector3) { return out.set(Math.cos(this.yaw.value), 0, -Math.sin(this.yaw.value)); }
  /** A point on the body in world space (e.g. the head, to look at). */
  headWorld(out: Vector3) { return this.headPivot.localToWorld(out.set(0, 0.11, 0)); }

  /** Where a foot wants to be `ahead` seconds from now. */
  private home(f: Foot, out: Vector3, ahead: number) {
    this.left(v0);
    return out
      .copy(this.pos)
      .addScaledVector(this.vel, ahead + 0.15)
      .addScaledVector(v0, f.side * D.hipX * 0.96)
      .setY(D.ankleY);
  }

  update(dt: number) {
    // --- Locomotion: walk toward the target, slowing to arrive.
    v2.set(0, 0, 0);
    if (this.target) {
      v2.subVectors(this.target, this.pos).setY(0);
      const dist = v2.length();
      if (dist < 0.03) this.target = null;
      else v2.multiplyScalar(Math.min(this.speed, dist * 2.2) / dist);
    }
    this.vel.x = damp(this.vel.x, v2.x, 5, dt);
    this.vel.z = damp(this.vel.z, v2.z, 5, dt);
    this.pos.addScaledVector(this.vel, dt);
    const spd = Math.hypot(this.vel.x, this.vel.z);
    let want = this.yaw.value;
    if (spd > 0.15) want = Math.atan2(this.vel.x, this.vel.z);
    else if (this.face) want = Math.atan2(this.face.x - this.pos.x, this.face.z - this.pos.z);
    this.yaw.update(want, dt);
    this.group.position.copy(this.pos);
    this.group.rotation.y = this.yaw.value;

    // --- Gait: one foot at a time steps to where it will be needed when it lands.
    let swinging: Foot | null = null;
    for (const f of this.feet) {
      if (f.t < 0) continue;
      f.t = Math.min(1, f.t + dt / f.dur);
      const to = this.home(f, v1, (1 - f.t) * f.dur);
      const k = smooth(f.t);
      f.pos.lerpVectors(f.from, to, k);
      f.pos.y = D.ankleY + Math.sin(Math.PI * f.t) * f.lift;
      f.yaw = f.fromYaw + wrapAngle(this.yaw.value - f.fromYaw) * k;
      if (f.t >= 1) f.t = -1;
      else if (f.t < 0.85) swinging = f;
    }
    if (!swinging) {
      const moving = spd > 0.08;
      let best: Foot | null = null;
      let bestErr = moving ? 0.08 : 0.04;
      for (const f of this.feet) {
        if (f.t >= 0) continue;
        let err = this.home(f, v1, 0).distanceTo(f.pos);
        if (Math.abs(wrapAngle(f.yaw - this.yaw.value)) > 0.45) err += 0.2;
        if (f.side === this.lastStep) err *= 0.7; // alternate
        if (err > bestErr) {
          best = f;
          bestErr = err;
        }
      }
      if (best) {
        best.t = 0;
        best.dur = clamp(0.36 - spd * 0.06, 0.27, 0.36);
        best.lift = 0.048 + spd * 0.03;
        best.from.copy(best.pos);
        best.fromYaw = best.yaw;
        this.lastStep = best.side;
      }
    }

    // --- Hips & Pelvis: lowered by leg reach, subtle hip twist and stance weight shift.
    let hip = D.hipY;
    const c = Math.cos(-this.yaw.value);
    const s = Math.sin(-this.yaw.value);
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      const dx = f.pos.x - this.pos.x;
      const dz = f.pos.z - this.pos.z;
      const p = this.footLocal[i].set(dx * c + dz * s, f.pos.y, -dx * s + dz * c);
      const h = Math.hypot(p.x - f.side * D.hipX, p.z);
      hip = Math.min(hip, p.y + Math.sqrt(Math.max(0, REACH * REACH - h * h)));
    }
    this.hipH = dt > 0 ? damp(this.hipH, hip, 18, dt) : hip;
    this.hipH = Math.min(this.hipH, hip + 0.01);

    const strideDiff = this.footLocal[0].z - this.footLocal[1].z;
    const pelvisYaw = clamp(-strideDiff * 0.22, -0.16, 0.16);
    const liftDiff = this.footLocal[0].y - this.footLocal[1].y;
    const pelvisRoll = clamp(strideDiff * 0.04 - liftDiff * 0.35, -0.05, 0.05);
    const pelvisSway = clamp(-liftDiff * 0.12, -0.008, 0.008);
    this.pelvis.position.set(pelvisSway, this.hipH, 0);
    this.pelvis.rotation.set(0, pelvisYaw, pelvisRoll, 'YXZ');

    // --- Legs: two-bone IK from hip socket to ankle, knee forward, heel-toe roll on swing.
    const rollAmp = clamp(spd / 0.6, 0.25, 1) * 0.32;
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      const leg = this.legs[i];
      const hipP = v1.set(f.side * D.hipX, 0, 0).applyQuaternion(this.pelvis.quaternion).add(this.pelvis.position);
      const ankle = this.footLocal[i];
      const d = v2.subVectors(ankle, hipP);
      let dist = d.length();
      d.divideScalar(dist || 1);
      dist = clamp(dist, 0.05, D.thigh + D.shin - 1e-3);
      const a = (D.thigh * D.thigh - D.shin * D.shin + dist * dist) / (2 * dist);
      const h = Math.sqrt(Math.max(0, D.thigh * D.thigh - a * a));
      const fy = wrapAngle(f.yaw - this.yaw.value);
      const fwd = v6.set(Math.sin(fy * 0.5), 0, Math.cos(fy * 0.5));
      const bend = v3.copy(fwd).addScaledVector(d, -d.dot(fwd)).normalize();
      const knee = v4.copy(hipP).addScaledVector(d, a).addScaledVector(bend, h);
      const end = v5.copy(hipP).addScaledVector(d, dist);

      leg.hipBall.position.copy(hipP);
      leg.kneeBall.position.copy(knee);
      leg.ankleBall.position.copy(end);
      orientSegment(leg.thigh, hipP, knee, bend);
      orientSegment(leg.shin, knee, end, bend);
      leg.foot.position.copy(end);
      const footPitch = f.t >= 0 ? Math.sin(Math.PI * 2 * f.t) * Math.sin(Math.PI * f.t) * rollAmp : 0;
      leg.foot.rotation.set(footPitch, fy, 0, 'YXZ');
    }

    // --- Upper Torso: leans into walk, counter-rotates shoulders, subtle idle breathing.
    this.breathT += dt;
    this.waveT += dt;
    const waveAmt = clamp(this.waveSpring.update(this.wave, dt || 1e-3), 0, 1.12);
    const wClamped = clamp(waveAmt, 0, 1);
    const breath = Math.sin(this.breathT * 1.9);
    const torsoYaw = -pelvisYaw * 1.55;
    const torsoPitch = this.lean.update(spd * 0.095, dt || 1e-3) - breath * 0.01;
    const torsoRoll = -pelvisRoll * 0.65 - this.waveSide * wClamped * 0.045;
    this.torso.position.set(0, D.waistY + breath * 0.0035, 0);
    this.torso.rotation.set(torsoPitch, torsoYaw, torsoRoll, 'YXZ');

    // --- Arms: swing opposite the legs with soft elbows; one arm raises to wave.
    for (let i = 0; i < 2; i++) {
      const side = (i === 0 ? 1 : -1) as 1 | -1;
      const arm = this.arms[i];
      const w = side === this.waveSide ? wClamped : 0;
      const idleBreath = breath * 0.014;
      const swing = clamp(this.footLocal[1 - i].z * 1.35, -0.6, 0.6) * (1 - w);
      const bend = 0.16 + Math.max(0, swing) * 0.42 + Math.abs(swing) * 0.12;
      const abd = lerp(0.09 + idleBreath, 1.66, w);
      const ez = w * (1.28 + Math.sin(this.waveT * 10.5) * 0.34);

      const sh = v1.set(side * D.shoulderX, D.shoulderY, 0);
      const du = v2
        .set(0, -1, 0)
        .applyAxisAngle(X_AXIS, -(swing + w * 0.22))
        .applyAxisAngle(Z_AXIS, side * abd);
      const elbow = v3.copy(sh).addScaledVector(du, D.upper);
      const df = v4
        .set(0, -1, 0)
        .applyAxisAngle(X_AXIS, -(swing + bend * (1 - w) + w * 0.22))
        .applyAxisAngle(Z_AXIS, side * (abd * lerp(0.75, 1, w) + ez));
      const wrist = v5.copy(elbow).addScaledVector(df, D.fore);

      const twistY = side * w * (Math.PI * 0.48);
      arm.elbowBall.position.copy(elbow);
      orientSegment(arm.upper, sh, elbow, Z_AXIS);
      orientSegment(arm.fore, elbow, wrist, Z_AXIS, twistY * 0.45);
      arm.hand.position.copy(wrist).addScaledVector(df, -0.008);
      arm.hand.quaternion.copy(arm.fore.quaternion);
      if (twistY) {
        oQ.setFromAxisAngle(Y_AXIS, twistY * 0.55);
        arm.hand.quaternion.multiply(oQ);
      }
    }

    // --- Head: turns and gently tilts toward what it looks at.
    let hy = 0, hp = 0;
    if (this.lookAt) {
      const dx = this.lookAt.x - this.pos.x;
      const dz = this.lookAt.z - this.pos.z;
      const headY = this.hipH + D.waistY + D.headPivotY + 0.11;
      hy = clamp(wrapAngle(Math.atan2(dx, dz) - this.yaw.value) - (pelvisYaw + torsoYaw) * 0.7, -1.1, 1.1);
      hp = clamp(Math.atan2(this.lookAt.y - headY, Math.hypot(dx, dz)), -0.6, 0.35);
    }
    const curYaw = this.headYaw.update(hy, dt || 1e-3);
    const curPitch = this.headPitch.update(hp, dt || 1e-3);
    this.headPivot.rotation.set(-curPitch, curYaw, -curYaw * 0.08 + this.waveSide * wClamped * 0.05, 'YXZ');
  }
}
