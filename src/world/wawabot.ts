/*
 * Wawabot, designed by agy (Gemini), pass 4: chunky, cubic bevelled vinyl letter "W" on off-road wheels.
 * Three factory assembly parts:
 *   1. buildBody     — complete solid-W body (straight strokes, flat faces, generous vinyl bevels,
 *                      lower middle peak, open bottom arch) + 3D chevron-treaded off-road wheels
 *   2. makeShoulders — snap-on dark-navy grin with 7 sculpted white teeth (4 upper, 3 lower)
 *   3. makeHead      — snap-on cyclops eye in the upper-center bridge (graphite bezel, domed white
 *                      eyeball, tracking glowing-cyan iris + navy pupil + catchlight; no antenna)
 */
import {
  CircleGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  MeshBasicNodeMaterial,
  Group,
  LatheGeometry,
  Material,
  Shape,
  TorusGeometry,
  Vector2,
} from 'three/webgpu';
import { color, distance, float, smoothstep as tslSmoothstep, uniform, uv, vec2 } from 'three/tsl';
import { mk, sphere } from '../core/geo';
import { M, glow, plastic } from '../core/materials';
import { C } from '../core/palette';

const SHOULDERS_Y = 0.65;
const HEAD_Y = 0.72;

// Solid cubic-vinyl W extrusion (total Z depth = 0.360 -> [-0.180, +0.180]).
const BEVEL_XY = 0.026;
const BEVEL_Z = 0.044;
const EXTRUDE_DEPTH = 0.272;
const FRONT_Z = EXTRUDE_DEPTH / 2 + BEVEL_Z; // 0.180

const WHEEL_X = 0.384;
const WHEEL_BASE_R = 0.167;
const WHEEL_LUG_H = 0.011;
const WHEEL_Y = WHEEL_BASE_R + WHEEL_LUG_H; // 0.178 -> tyre bottoms rest at y = 0

const EYE_WORLD_Y = 0.720;
const EYE_LOCAL_Y = EYE_WORLD_Y - HEAD_Y; // 0

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** Lathe helper from [radius, y] pairs (bottom-to-top for outward normals). */
function lathe(pts: [number, number][], segs = 32): LatheGeometry {
  return new LatheGeometry(pts.map(([r, y]) => new Vector2(r, y)), segs);
}

/** Closed CCW polygon with exact circular corner fillets [x, y, radius]. */
function roundedPoly(pts: [number, number, number][]): Shape {
  const s = new Shape();
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const [px, py] = pts[(i - 1 + n) % n];
    const [cx, cy, r] = pts[i];
    const [nx, ny] = pts[(i + 1) % n];
    const ax = px - cx, ay = py - cy;
    const bx = nx - cx, by = ny - cy;
    const al = Math.hypot(ax, ay), bl = Math.hypot(bx, by);
    const ux = ax / al, uy = ay / al;
    const vx = bx / bl, vy = by / bl;
    const dot = Math.max(-1, Math.min(1, ux * vx + uy * vy));
    const half = Math.acos(dot) / 2;
    const t = Math.min(r / Math.tan(half), al * 0.48, bl * 0.48);
    const rad = t * Math.tan(half);
    const e1x = cx + ux * t, e1y = cy + uy * t;
    const e2x = cx + vx * t, e2y = cy + vy * t;
    let mx = ux + vx, my = uy + vy;
    const ml = Math.hypot(mx, my);
    mx /= ml;
    my /= ml;
    const dist = rad / Math.sin(half);
    const ox = cx + mx * dist, oy = cy + my * dist;
    const a1 = Math.atan2(e1y - oy, e1x - ox);
    const a2 = Math.atan2(e2y - oy, e2x - ox);
    const cw = ux * vy - uy * vx > 0;
    if (i === 0) s.moveTo(e1x, e1y);
    else s.lineTo(e1x, e1y);
    s.absarc(ox, oy, rad, a1, a2, cw);
  }
  s.closePath();
  return s;
}

/** Complete solid-W body shell (final bounds: x ±0.450, y 0.100..1.040, z ±0.180). */
function makeBodyShellGeo(): ExtrudeGeometry {
  // Every concave corner radius exceeds BEVEL_XY (0.026) so the bevel stays crisp and fold-free.
  const shape = roundedPoly([
    [0.000, 0.382, 0.040],  // bottom center arch apex (concave)
    [0.112, 0.126, 0.032],  // right foot bottom-inner
    [0.252, 0.126, 0.032],  // right foot bottom-outer
    [0.274, 0.380, 0.044],  // right wheel-well tuck (concave)
    [0.334, 0.436, 0.044],  // right shoulder overhang above tyre
    [0.424, 1.014, 0.034],  // right outer top tip
    [0.302, 1.014, 0.030],  // right outer tip inner corner
    [0.204, 0.565, 0.038],  // right upper V-notch valley (concave)
    [0.112, 0.944, 0.032],  // center peak top-right (0.070 lower than outer tips)
    [-0.112, 0.944, 0.032], // center peak top-left
    [-0.204, 0.565, 0.038], // left upper V-notch valley (concave)
    [-0.302, 1.014, 0.030], // left outer tip inner corner
    [-0.424, 1.014, 0.034], // left outer top tip
    [-0.334, 0.436, 0.044], // left shoulder overhang above tyre
    [-0.274, 0.380, 0.044], // left wheel-well tuck (concave)
    [-0.252, 0.126, 0.032], // left foot bottom-outer
    [-0.112, 0.126, 0.032], // left foot bottom-inner
  ]);

  const g = new ExtrudeGeometry(shape, {
    depth: EXTRUDE_DEPTH,
    bevelEnabled: true,
    bevelSize: BEVEL_XY,
    bevelThickness: BEVEL_Z,
    bevelSegments: 7,
    curveSegments: 16,
  });
  g.translate(0, 0, -EXTRUDE_DEPTH / 2);
  g.computeVertexNormals();
  return g;
}

/** Single-mesh chunky off-road tyre with staggered 3D chevron treads. */
function makeOffroadWheelGeo(): LatheGeometry {
  const pts: [number, number][] = [
    [0.001, -0.048],
    [0.088, -0.048],
    [0.096, -0.068],
    [0.122, -0.070],
    [0.152, -0.064],
    [0.164, -0.052],
  ];
  for (let k = -6; k <= 6; k++) pts.push([WHEEL_BASE_R, k * 0.008]);
  pts.push(
    [0.164, 0.052],
    [0.152, 0.064],
    [0.122, 0.070],
    [0.096, 0.068],
    [0.088, 0.048],
    [0.001, 0.048],
  );

  const g = lathe(pts, 72);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    const ay = Math.abs(y);
    if (r > 0.155 && ay < 0.055) {
      const theta = Math.atan2(z, x);
      const edgeFade = smoothstep(0.055, 0.038, ay);
      const centerFade = smoothstep(0.002, 0.011, ay);
      const stagger = y >= 0 ? 0 : Math.PI;
      const lug = smoothstep(-0.15, 0.35, Math.sin(theta * 12 + ay * 28 + stagger));
      const nr = r + WHEEL_LUG_H * lug * edgeFade * centerFade;
      const s = nr / r;
      pos.setX(i, x * s);
      pos.setZ(i, z * s);
    }
  }
  g.computeVertexNormals();
  g.rotateZ(Math.PI / 2);
  return g;
}

/** Cheeky D-shaped dark-navy mouth cavity (in shoulders-local Y, origin at y = 0.65). */
function makeMouthCavityGeo(): ExtrudeGeometry {
  const s = new Shape();
  s.moveTo(-0.168, -0.148);
  s.quadraticCurveTo(0, -0.172, 0.168, -0.148);
  s.bezierCurveTo(0.184, -0.154, 0.182, -0.204, 0.146, -0.244);
  s.bezierCurveTo(0.098, -0.296, -0.098, -0.296, -0.146, -0.244);
  s.bezierCurveTo(-0.182, -0.204, -0.184, -0.154, -0.168, -0.148);

  const g = new ExtrudeGeometry(s, {
    depth: 0.020,
    bevelEnabled: true,
    bevelSize: 0.008,
    bevelThickness: 0.008,
    bevelSegments: 4,
    curveSegments: 20,
  });
  g.translate(0, 0, FRONT_Z - 0.012);
  return g;
}

/** One rounded cartoon tooth pointing down (dir = -1) or up (dir = +1). */
function toothShape(cx: number, baseY: number, hw: number, h: number, dir: -1 | 1): Shape {
  const s = new Shape();
  const tipY = baseY + dir * h;
  const midY = baseY + dir * h * 0.58;
  if (dir === -1) {
    s.moveTo(cx - hw, baseY);
    s.quadraticCurveTo(cx - hw * 0.96, midY, cx - hw * 0.34, tipY + 0.004);
    s.quadraticCurveTo(cx, tipY - 0.003, cx + hw * 0.34, tipY + 0.004);
    s.quadraticCurveTo(cx + hw * 0.96, midY, cx + hw, baseY);
  } else {
    s.moveTo(cx + hw, baseY);
    s.quadraticCurveTo(cx + hw * 0.96, midY, cx + hw * 0.34, tipY - 0.004);
    s.quadraticCurveTo(cx, tipY + 0.003, cx - hw * 0.34, tipY - 0.004);
    s.quadraticCurveTo(cx - hw * 0.96, midY, cx - hw, baseY);
  }
  s.closePath();
  return s;
}

/** Seven sculpted white cartoon teeth (4 upper, 3 lower) combined in one mesh. */
function makeTeethGeo(): ExtrudeGeometry {
  const shapes: Shape[] = [
    // Upper row
    toothShape(-0.114, -0.157, 0.025, 0.038, -1),
    toothShape(-0.040, -0.162, 0.027, 0.043, -1),
    toothShape(0.040, -0.162, 0.027, 0.043, -1),
    toothShape(0.114, -0.157, 0.025, 0.038, -1),
    // Lower row (staggered between upper teeth)
    toothShape(-0.074, -0.258, 0.024, 0.036, 1),
    toothShape(0.000, -0.275, 0.027, 0.042, 1),
    toothShape(0.074, -0.258, 0.024, 0.036, 1),
  ];

  const g = new ExtrudeGeometry(shapes, {
    depth: 0.012,
    bevelEnabled: true,
    bevelSize: 0.003,
    bevelThickness: 0.005,
    bevelSegments: 3,
    curveSegments: 12,
  });
  g.translate(0, 0, FRONT_Z + 0.010);
  return g;
}

/** Curve a narrow extruded eye-overlay mesh onto the crowned eyeball dome (origin at eyeSocket). */
function conformToEyeDome(g: ExtrudeGeometry, zOffset = 0): ExtrudeGeometry {
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const u = Math.min(1, Math.hypot(x, y) / 0.126);
    const domeZ = 0.029 + 0.038 * Math.sqrt(1 - u * u);
    pos.setZ(i, pos.getZ(i) + domeZ + zOffset);
  }
  g.computeVertexNormals();
  return g;
}

/** Plump vinyl lower cheek-lid that pushes up over the lower eyeball while laughing. */
function makeLaughCheekGeo(): ReturnType<typeof sphere> {
  const g = sphere(1, 32, 16);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i);
    const uy = pos.getY(i);
    const uz = pos.getZ(i);
    const x = ux * 0.114;
    const yTop = 0.036 - 0.068 * ux * ux;
    const yBot = -Math.sqrt(Math.max(0.0001, 0.120 * 0.120 - x * x));
    const yMid = (yTop + yBot) * 0.5;
    const yHalf = Math.max(0.001, (yTop - yBot) * 0.5);
    const y = yMid + uy * yHalf;
    const u = Math.min(1, Math.hypot(x, y) / 0.124);
    const domeZ = 0.030 + 0.038 * Math.sqrt(1 - u * u);
    pos.setXYZ(i, x, y, domeZ + uz * 0.011);
  }
  g.computeVertexNormals();
  return g;
}

/** Bold "^"-shaped happy-squint crescent curving across the eyeball dome. */
function makeLaughArcGeo(): ExtrudeGeometry {
  const s = new Shape();
  s.moveTo(-0.094, -0.022);
  s.quadraticCurveTo(-0.098, -0.039, -0.076, -0.038);
  s.bezierCurveTo(-0.038, 0.054, 0.038, 0.054, 0.076, -0.038);
  s.quadraticCurveTo(0.098, -0.039, 0.094, -0.022);
  s.bezierCurveTo(0.048, 0.094, -0.048, 0.094, -0.094, -0.022);
  s.closePath();
  const g = new ExtrudeGeometry(s, {
    depth: 0.010,
    bevelEnabled: true,
    bevelSize: 0.004,
    bevelThickness: 0.004,
    bevelSegments: 3,
    curveSegments: 24,
  });
  g.translate(0, 0, -0.005);
  return conformToEyeDome(g, 0.011);
}

/** Chunky arched brow that pops up above the eye bezel during a big laugh. */
function makeLaughBrowGeo(): ExtrudeGeometry {
  const s = new Shape();
  s.moveTo(-0.076, -0.008);
  s.quadraticCurveTo(-0.080, -0.022, -0.066, -0.022);
  s.quadraticCurveTo(0, 0.006, 0.066, -0.022);
  s.quadraticCurveTo(0.080, -0.022, 0.076, -0.008);
  s.quadraticCurveTo(0, 0.028, -0.076, -0.008);
  s.closePath();
  const g = new ExtrudeGeometry(s, {
    depth: 0.014,
    bevelEnabled: true,
    bevelSize: 0.005,
    bevelThickness: 0.005,
    bevelSegments: 3,
    curveSegments: 16,
  });
  g.translate(0, 0, -0.007);
  return g;
}

/** Tiny teardrop of joy anchored at its tip (y = 0) and extending down to y = -0.041. */
function makeTearGeo(): LatheGeometry {
  const g = lathe([
    [0.001, -0.041],
    [0.011, -0.038],
    [0.016, -0.029],
    [0.014, -0.019],
    [0.008, -0.009],
    [0.002, -0.002],
    [0.001, 0.000],
  ], 16);
  g.scale(1, 1, 0.65);
  return g;
}

const sparkleMat = glow(C.snow, 1.5, 2.2);

const GEO = {
  // Part 1: complete W shell + chunky off-road wheels, dished hubs & stub axles
  bodyShell: makeBodyShellGeo(),
  wheel: makeOffroadWheelGeo(),
  hub: lathe([
    [0.001, -0.046],
    [0.068, -0.046],
    [0.090, -0.058],
    [0.090, 0.058],
    [0.068, 0.046],
    [0.001, 0.046],
  ], 24).rotateZ(Math.PI / 2),
  hubCap: lathe([
    [0.001, -0.061],
    [0.034, -0.060],
    [0.042, -0.053],
    [0.042, 0.053],
    [0.034, 0.060],
    [0.001, 0.061],
  ], 16).rotateZ(Math.PI / 2),
  axleStub: new CylinderGeometry(0.044, 0.044, 0.130, 16).rotateZ(Math.PI / 2),

  // Part 2: snap-on mouth (shoulders)
  mouthCavity: makeMouthCavityGeo(),
  teeth: makeTeethGeo(),

  // Part 3: snap-on cyclops eye (head)
  eyeSocket: lathe([
    [0.001, -0.014],
    [0.142, -0.014],
    [0.146, 0.004],
    [0.145, 0.018],
    [0.138, 0.032],
    [0.128, 0.036],
    [0.121, 0.031],
    [0.118, 0.016],
    [0.001, 0.014],
  ], 40).rotateX(Math.PI / 2),
  // Gently crowned eyeball dome so the pupil/iris stay flush across the full ±0.05 cursor range.
  eyeball: lathe([
    [0.001, 0.014],
    [0.121, 0.014],
    [0.122, 0.029],
    [0.116, 0.040],
    [0.104, 0.050],
    [0.085, 0.058],
    [0.056, 0.064],
    [0.024, 0.066],
    [0.001, 0.066],
  ], 40).rotateX(Math.PI / 2),
  iris: new TorusGeometry(0.041, 0.0085, 14, 36).scale(1, 1.05, 1.65),
  pupil: sphere(0.036, 22, 16).scale(1, 1.05, 0.36),
  sparkle: sphere(0.013, 12, 8).scale(1, 1, 0.45),
  laughCheek: makeLaughCheekGeo(),
  laughArc: makeLaughArcGeo(),
  laughBrow: makeLaughBrowGeo(),
  laughTear: makeTearGeo(),
};

export function buildBody(body: Group, paint: Material) {
  mk(GEO.bodyShell, paint, body);
  for (const side of [-1, 1] as const) {
    mk(GEO.axleStub, M.graphite, body, side * 0.315, WHEEL_Y, 0);
    mk(GEO.wheel, M.rubber, body, side * WHEEL_X, WHEEL_Y, 0);
    mk(GEO.hub, M.steel, body, side * WHEEL_X, WHEEL_Y, 0);
    mk(GEO.hubCap, M.graphite, body, side * WHEEL_X, WHEEL_Y, 0);
  }
}

/*
 * Talking mouth (added after agy's pass): an elliptical cavity whose width/height follow the
 * voice's mouth shapes, with an upper teeth row and a tongue that ride its edges.
 * The resting grin above stays the default; the two swap while the bot is speaking.
 */
const MOUTH_Y = -0.218; // centre of the grin, in mouth-part local space
const TALK = { rx: 0.15, ry: 0.085 };
const tongueMat = plastic(0x3d4a66, 0.5);
function ellipseGeo(rx: number, ry: number, depth: number, bevel: number) {
  const s = new Shape();
  s.absellipse(0, 0, rx, ry, 0, Math.PI * 2, false, 0);
  const g = new ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 32 });
  g.translate(0, 0, -depth / 2);
  return g;
}
function roundRectGeo(w: number, h: number, r: number, depth: number) {
  const s = new Shape();
  s.moveTo(-w / 2 + r, -h / 2);
  s.lineTo(w / 2 - r, -h / 2); s.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
  s.lineTo(w / 2, h / 2 - r); s.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2);
  s.lineTo(-w / 2 + r, h / 2); s.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r);
  s.lineTo(-w / 2, -h / 2 + r); s.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
  const g = new ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelSize: 0.003, bevelThickness: 0.004, bevelSegments: 2, curveSegments: 6 });
  g.translate(0, 0, -depth / 2);
  return g;
}
const TALK_GEO = {
  cavity: ellipseGeo(TALK.rx, TALK.ry, 0.02, 0.008),
  teeth: roundRectGeo(0.2, 0.036, 0.014, 0.01),
  tongue: ellipseGeo(0.075, 0.032, 0.01, 0.004),
};

/*
 * Blush: two soft pink ovals on the cheeks, either side of the mouth (on the flat front of the W,
 * clear of the V notches and the outer edges). Each toy gets its own material so one bot can
 * blush alone; `userData.blush.amount` (0..1) fades them, and they hide entirely at 0.
 */
const BLUSH_GEO = new CircleGeometry(0.06, 40).scale(1.25, 0.78, 1);
const BLUSH = { x: 0.262, y: 0.49 - SHOULDERS_Y };
function makeBlush(parent: Group) {
  const amount = uniform(0);
  const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  mat.colorNode = color(0xff4f86);
  const edge = float(1).sub(tslSmoothstep(0.18, 0.5, distance(uv(), vec2(0.5, 0.5))));
  mat.opacityNode = edge.mul(amount).mul(0.85);
  const meshes = [-1, 1].map((s) => mk(BLUSH_GEO, mat, parent, s * BLUSH.x, BLUSH.y, FRONT_Z + 0.003, false));
  for (const m of meshes) { m.visible = false; m.renderOrder = 2; }
  return { amount, meshes };
}

export function makeShoulders(_paint: Material): Group {
  const g = new Group();
  const rest = new Group();
  g.add(rest);
  mk(GEO.mouthCavity, M.ink, rest, 0, 0, 0, false);
  mk(GEO.teeth, M.white, rest, 0, 0, 0, false);
  const talk = new Group();
  talk.position.set(0, MOUTH_Y, FRONT_Z + 0.004);
  talk.visible = false;
  g.add(talk);
  const cavity = mk(TALK_GEO.cavity, M.ink, talk, 0, 0, 0, false);
  const tongue = mk(TALK_GEO.tongue, tongueMat, talk, 0, 0, 0.012, false);
  const teeth = mk(TALK_GEO.teeth, M.white, talk, 0, 0, 0.016, false);
  g.userData.mouth = { rest, talk, cavity, teeth, tongue, ...TALK };
  g.userData.blush = makeBlush(g);
  return g;
}

export function makeHead(paint: Material): Group {
  const g = new Group();
  mk(GEO.eyeSocket, M.graphite, g, 0, EYE_LOCAL_Y, FRONT_Z, false);
  mk(GEO.eyeball, M.white, g, 0, EYE_LOCAL_Y, FRONT_Z, false);

  const eyes = new Group();
  eyes.position.set(0, EYE_LOCAL_Y, FRONT_Z);
  g.add(eyes);
  mk(GEO.iris, M.eye, eyes, 0, 0, 0.060, false);
  mk(GEO.pupil, M.ink, eyes, 0, 0, 0.065, false);
  mk(GEO.sparkle, sparkleMat, eyes, -0.016, 0.017, 0.077, false);

  const laughEye = new Group();
  laughEye.position.set(0, EYE_LOCAL_Y, FRONT_Z);
  laughEye.visible = false;
  g.add(laughEye);
  const cheek = mk(GEO.laughCheek, paint, laughEye, 0, 0, 0, false);
  const arc = mk(GEO.laughArc, M.ink, laughEye, 0, 0, 0, false);
  const brow = mk(GEO.laughBrow, M.graphite, laughEye, 0, 0.130, 0.004, false);
  const tearL = mk(GEO.laughTear, M.eye, laughEye, -0.108, -0.032, 0.048, false);
  const tearR = mk(GEO.laughTear, M.eye, laughEye, 0.108, -0.032, 0.048, false);
  tearL.rotation.z = -0.85;
  tearR.rotation.z = 0.85;

  g.userData.eyes = eyes;
  g.userData.eyeBaseZ = FRONT_Z;
  g.userData.laughEye = { group: laughEye, cheek, arc, brow, tearL, tearR };
  g.userData.antennaBase = null;
  g.userData.yawLimit = 0;
  return g;
}
