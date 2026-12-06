import { Group, Mesh, Object3D, SpotLight, Vector3 } from 'three/webgpu';
import { color, float, mix } from 'three/tsl';
import { cyl, mk, rbox, segment, sphere, UNIT_CYL } from '../core/geo';
import { M, shell } from '../core/materials';
import { debug, DBG } from '../core/debug';
import { themeU } from '../core/state';
import { solveFabrik } from '../math/ik';
import { SpringScalar, TAU, clamp } from '../math/spring';
import { Rope, RopeView } from '../physics/verlet';
import { LookHead } from '../entities/lookHead';
import { Centipede } from '../entities/centipede';
import { IKArm } from '../world/stations';
import { TOY, Toy } from '../world/toy';
import { EXTRA, Prim, buildTerrain } from '../world/terrain';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import { TECH, TechId } from '../core/techniques';

/*
 * The lab's six isolated techniques. Each demo builds its rig under `root`, then gets the
 * (smoothed) pointer target and the current parameter values every frame. The rigs and solvers
 * are the very same classes the factory uses.
 */

export type Param = { key: string; label: string; min: number; max: number; step: number; value: number; unit: string };
export type Toggle = { key: string; label: string; value: boolean };
export type Values = Record<string, number | boolean>;

export interface Demo {
  id: string;
  num: string;
  color: string;
  name: string;
  /** The technical term, shown under the friendly name. */
  tech: string;
  blurb: string;
  hint: string;
  how: string;
  /** Where this technique shows up in the factory. */
  factory: string;
  code: string;
  params: Param[];
  toggles: Toggle[];
  /** Changing these rebuilds the rig (segment counts, lengths…). */
  rebuild: string[];
  camera: { pos: Vector3; target: Vector3 };
  /** Where the pointer lands: a camera-facing plane through `pivot`, or the ground. */
  plane: 'screen' | 'ground';
  /** Target only moves on a click (and stays), instead of following the pointer. */
  clickToMove?: boolean;
  pivot: Vector3;
  home: Vector3;
  idle(t: number, out: Vector3): Vector3;
  clampTarget?(v: Vector3): void;
  /** True when the target should follow the pointer exactly, with no smoothing. */
  rawTarget?(p: Values): boolean;
  /** Click-to-move demos: called with the floor point on every click. */
  onClick?(at: Vector3): void;
  build(root: Group, p: Values): void;
  update(dt: number, target: Vector3, p: Values): void;
  dispose?(): void;
}

const tmp = new Vector3();
const tmp2 = new Vector3();
const tmp3 = new Vector3();
const num = (v: number | boolean) => v as number;
const techInfo = (id: TechId) => TECH[id];

// =====================================================================================
// 02 · Two-bone IK
// =====================================================================================
function twoBone(): Demo {
  let arm: IKArm;
  const tip = new Vector3();
  const sh = new Vector3(), el = new Vector3(), wr = new Vector3();
  return {
    id: 'twobone', ...techInfo('twobone'),
    blurb: 'Shoulder and elbow, solved with one triangle.',
    hint: 'Move the pointer and the gripper follows. Reach past the arm to see it lock straight.',
    how: 'Turn the base to face the target, and what is left is a flat triangle: upper arm, forearm, and the gap to the target. With all three sides known, the law of cosines gives both angles. The sign you pick bends the elbow up or down.',
    factory: 'Station 02: two arms pick the mouth and the eye and snap them onto the body.',
    code: 'yaw = atan2(target.z, target.x)\nd   = clamp(dist, |a-b|, a+b)\nα   = acos((a² + d² - b²) / 2ad)\nβ   = acos((a² + b² - d²) / 2ab)\nshoulder = aim ± α\nelbow    = ±(π - β)',
    params: [
      { key: 'upper', label: 'Upper arm', min: 0.8, max: 2.2, step: 0.05, value: 1.45, unit: 'm' },
      { key: 'lower', label: 'Forearm', min: 0.8, max: 2.2, step: 0.05, value: 1.35, unit: 'm' },
    ],
    toggles: [{ key: 'flip', label: 'Bend the elbow down', value: false }],
    rebuild: ['upper', 'lower'],
    camera: { pos: new Vector3(3.4, 3.1, 5.4), target: new Vector3(0.6, 1.5, 0) },
    plane: 'screen', pivot: new Vector3(1.2, 1.6, 0.4),
    home: new Vector3(1.6, 1.2, 0.8),
    idle: (t, o) => o.set(1.4 + Math.cos(t * 0.8) * 1.2, 1.5 + Math.sin(t * 1.3) * 0.9, 0.4 + Math.sin(t * 0.6) * 1.2),
    build(root, p) {
      arm = new IKArm(new Vector3(0, 0, 0), num(p.upper), num(p.lower), 'cyan', 'glowCyan');
      root.add(arm.group);
      tip.copy(this.home);
      arm.grip = 0.6;
    },
    update(dt, target, p) {
      tip.lerp(target, 1 - Math.exp(-dt * 10));
      arm.bendUp = !p.flip;
      arm.tip.copy(tip);
      arm.solve();
      arm.lookHead.target.copy(tip);
      arm.lookHead.update(dt);
      if (debug.on) {
        arm.group.updateMatrixWorld(true);
        arm.shoulder.getWorldPosition(sh);
        arm.elbow.getWorldPosition(el);
        arm.wrist.getWorldPosition(wr);
        debug.line(sh, el, DBG.bone);
        debug.line(el, wr, DBG.bone);
        debug.line(sh, wr, DBG.home);
        for (const q of [sh, el, wr]) debug.point(q, DBG.joint, 0.06);
        debug.point(tip, DBG.target, 0.08);
        // Reach limit: the arc the wrist can reach in the arm's vertical plane.
        const R = arm.L1 + arm.L2;
        const dir = tmp3.set(tip.x, 0, tip.z).normalize();
        const pts: Vector3[] = [];
        for (let i = 0; i <= 40; i++) {
          const a = -Math.PI / 2 + (i / 40) * Math.PI;
          pts.push(new Vector3(sh.x + dir.x * Math.cos(a) * R, sh.y + Math.sin(a) * R, sh.z + dir.z * Math.cos(a) * R));
        }
        debug.polyline(pts, DBG.home);
      }
    },
  };
}

// =====================================================================================
// 03 · FABRIK
// =====================================================================================
function fabrik(): Demo {
  let joints: Vector3[] = [];
  let lengths: number[] = [];
  let links: Mesh[] = [];
  let balls: Mesh[] = [];
  let nozzle: Group;
  const goal = new Vector3();
  const base = new Vector3(0, 1.15, 0);
  return {
    id: 'fabrik', ...techInfo('fabrik'),
    blurb: 'Any number of joints reaching a target. No angles.',
    hint: 'Move the pointer and the tentacle reaches. Set solver passes to 1 to watch it fall short.',
    how: 'Drag the tip onto the target and pull each joint along behind it. Then pin the base back in place and pull the other way. A few passes and the chain fits, every bone still its own length.',
    factory: 'Station 03: a twelve-joint tentacle sprays the paint.',
    code: 'repeat passes:\n  p[n] = target\n  for i = n-1 → 0: pull(i, i+1)\n  p[0] = base\n  for i = 1 → n:   pull(i, i-1)\n\npull(a,b): p[a] = p[b] + dir·len',
    params: [
      { key: 'segments', label: 'Segments', min: 3, max: 24, step: 1, value: 12, unit: '' },
      { key: 'length', label: 'Segment length', min: 0.15, max: 0.6, step: 0.01, value: 0.32, unit: 'm' },
      { key: 'iterations', label: 'Solver passes', min: 1, max: 20, step: 1, value: 6, unit: '' },
      { key: 'arch', label: 'Upward arch', min: 0, max: 1, step: 0.05, value: 0.3, unit: '' },
    ],
    toggles: [],
    rebuild: ['segments', 'length'],
    camera: { pos: new Vector3(3.0, 3.0, 5.4), target: new Vector3(0, 2.0, 0) },
    plane: 'screen', pivot: new Vector3(0, 2.2, 0.8),
    home: new Vector3(1.6, 1.8, 1),
    idle: (t, o) => o.set(Math.sin(t * 0.7) * 2.9, 2.5 + Math.sin(t * 1.1) * 1.2, 1.0 + Math.cos(t * 0.5) * 1.2),
    build(root, p) {
      const n = num(p.segments), L = num(p.length);
      mk(cyl(0.55, 0.62, 0.14, 32), M.graphite, root, 0, 0.07, 0);
      mk(rbox(0.9, 1.0, 0.9, 0.12), M.white, root, 0, 0.6, 0);
      mk(rbox(0.92, 0.12, 0.92, 0.05), M.glowViolet, root, 0, 0.85, 0, false);
      mk(cyl(0.3, 0.34, 0.12, 24), M.graphite, root, 0, 1.12, 0);
      joints = []; lengths = []; links = []; balls = [];
      for (let i = 0; i <= n; i++) joints.push(new Vector3(base.x, base.y + i * L, base.z));
      for (let i = 0; i < n; i++) {
        lengths.push(L);
        const r = 0.11 - (i / n) * 0.05;
        const link = mk(UNIT_CYL, M.white, root);
        link.userData.r = r;
        links.push(link);
        const ball = mk(sphere(r * 1.25, 18, 12), i % 2 ? M.glowViolet : M.glowPink, root, 0, 0, 0, false);
        balls.push(ball);
      }
      nozzle = new Group();
      root.add(nozzle);
      mk(cyl(0.05, 0.09, 0.26, 16).rotateX(Math.PI / 2), M.graphite, nozzle, 0, 0, 0.1);
      goal.copy(this.home);
    },
    update(dt, target, p) {
      goal.lerp(target, 1 - Math.exp(-dt * 12));
      const n = joints.length - 1;
      const arch = num(p.arch);
      joints[0].copy(base);
      for (let i = 1; i < n; i++) joints[i].y += arch * 0.06 * Math.sin((Math.PI * i) / n);
      solveFabrik(joints, lengths, goal, num(p.iterations), 1e-4);
      for (let i = 0; i < n; i++) {
        segment(links[i], joints[i], joints[i + 1], links[i].userData.r);
        balls[i].position.copy(joints[i + 1]);
      }
      balls[n - 1].visible = false;
      nozzle.position.copy(joints[n]);
      nozzle.lookAt(tmp.copy(joints[n]).add(tmp2.subVectors(joints[n], joints[n - 1])));
      if (debug.on) {
        debug.polyline(joints, DBG.chain);
        for (const j of joints) debug.point(j, DBG.joint, 0.045);
        debug.point(goal, DBG.target, 0.08);
        debug.line(joints[n], goal, DBG.target);
      }
    },
  };
}

// =====================================================================================
// 04 · Look-At
// =====================================================================================
function lookAt(): Demo {
  const heads: LookHead[] = [];
  const mixF = [0.55, 1.5, 1, 1.9, 0.8];
  const mixZ = [1.6, 0.35, 1, 0.6, 2.4];
  return {
    id: 'lookat', ...techInfo('lookat'),
    blurb: 'Heads and cameras that turn to watch a point.',
    hint: 'Move the pointer and every head watches. Lower the damping for an overshooting, curious look. Raise the turn multiplier to push the heads into their angle limits.',
    how: 'Bring the target into the head’s own space and read two angles: left–right and up–down. Clamp them so the neck never turns too far. Then each angle chases its goal with the spring from lesson 01, so heads ease in instead of snapping.',
    factory: 'Station 04: the scanner, the wall cameras and every robot watch your cursor.',
    code: 'p     = toLocal(neck, target)\nyaw   = clamp(atan2(p.x, p.z))\npitch = clamp(atan2(-p.y, |p.xz|))\n\n// ease in with the 01 spring\nhead.yaw   = spring(yaw)\nhead.pitch = spring(pitch)',
    params: [
      { key: 'frequency', label: 'Spring speed', min: 0.3, max: 5, step: 0.1, value: 1.8, unit: 'Hz' },
      { key: 'zeta', label: 'Damping', min: 0.05, max: 1.5, step: 0.05, value: 0.5, unit: '' },
      { key: 'yaw', label: 'Left–right limit', min: 10, max: 180, step: 5, value: 100, unit: '°' },
      { key: 'pitch', label: 'Up–down limit', min: 0, max: 80, step: 5, value: 50, unit: '°' },
      { key: 'turn', label: 'Turn multiplier', min: 1, max: 4, step: 0.1, value: 1, unit: '×' },
    ],
    toggles: [
      { key: 'snap', label: 'No damping (snap straight to the angle)', value: false },
      { key: 'mixed', label: 'Give each head its own personality', value: false },
    ],
    rebuild: [],
    camera: { pos: new Vector3(0, 2.4, 8.6), target: new Vector3(0, 1.3, 0) },
    plane: 'screen', pivot: new Vector3(0, 1.5, 2.6),
    home: new Vector3(1.2, 1.8, 2.6),
    idle: (t, o) => o.set(Math.sin(t * 0.9) * 3.6, 1.5 + Math.sin(t * 1.7) * 1.0, 2.6),
    // With no damping, the target must not ease either, or the smoothing would sneak back in.
    rawTarget: (p) => !!p.snap,
    build(root) {
      heads.length = 0;
      const rings = [M.glowCyan, M.glowPink, M.glowLime, M.glowYellow, M.glowViolet];
      for (let i = 0; i < 5; i++) {
        const x = -3 + i * 1.5, h = i % 2 ? 1.25 : 0.95;
        mk(cyl(0.3, 0.36, 0.08, 28), M.graphite, root, x, 0.04, 0);
        mk(cyl(0.07, 0.07, h, 16), M.white, root, x, h / 2, 0);
        const mount = new Group();
        mount.position.set(x, h + 0.05, 0);
        root.add(mount);
        mk(cyl(0.16, 0.2, 0.1, 24), M.graphite, mount);
        const head = new LookHead(mount, { frequency: 1.8, zeta: 0.5 });
        head.yawPivot.position.y = 0.06;
        head.pitchPivot.position.y = 0.32;
        const hp = head.pitchPivot;
        mk(sphere(0.32, 32, 22), shell(), hp);
        mk(cyl(0.21, 0.21, 0.06, 28).rotateX(Math.PI / 2), M.ink, hp, 0, 0, 0.29);
        const e = mk(sphere(0.075, 14, 10), [M.eye, M.eyePink][i % 2], hp, 0, 0, 0.32, false);
        e.scale.set(1, 1, 0.5);
        e.userData.sy = 1;
        head.eyes.push(e);
        mk(cyl(0.32, 0.32, 0.04, 28), rings[i], hp, 0, 0.02, 0, false);
        heads.push(head);
      }
    },
    update(dt, target, p) {
      heads.forEach((h, i) => {
        const f = num(p.frequency) * (p.mixed ? mixF[i] : 1);
        const z = num(p.zeta) * (p.mixed ? mixZ[i] : 1);
        h.yaw.frequency = f; h.yaw.zeta = z;
        h.pitch.frequency = f * 1.2; h.pitch.zeta = z;
        h.yawLimit = (num(p.yaw) * Math.PI) / 180;
        h.pitchMin = -(num(p.pitch) * Math.PI) / 180;
        h.pitchMax = (num(p.pitch) * Math.PI) / 180;
        h.turnScale = num(p.turn);
        h.instant = !!p.snap;
        h.target.copy(target);
        h.update(dt);
      });
    },
  };
}

// =====================================================================================
// 01 · Damped spring
// =====================================================================================
function spring(): Demo {
  // One Wawabot, reused across visits (Toy registers itself globally, so don't make one per build).
  let toy: Toy | null = null;
  const squash = new SpringScalar(2.6, 0.25, 1);
  const spot = new Vector3();
  const SPOTS = [new Vector3(-1.5, 0, 0.3), new Vector3(1.4, 0, -0.3), new Vector3(0, 0, 0.6)];
  const G = 18;
  let y = 0, vy = 0, clock = 0, lastDrop = -99, lastClick = -99, next = 0;
  // (lastClick < 0 means nobody has clicked since the lesson opened.)
  let dropHeight = 3;
  const drop = (at: Vector3) => {
    spot.set(clamp(at.x, -3, 3), 0, clamp(at.z, -2, 2));
    y = dropHeight; vy = 0;
    squash.value = 1; squash.vel = 0;
    lastDrop = clock;
  };
  return {
    id: 'spring', ...techInfo('spring'),
    blurb: 'Squash, wobble and settle from two numbers.',
    hint: 'Click the floor to drop a body there. Set damping to zero and it wobbles forever.',
    how: 'Gravity pulls the body down, and the speed it lands with becomes a kick to a spring on its height. The spring pulls the scale back to its resting 1, harder the further it is squashed. Stiffness is how hard it pulls: high snaps back, low takes its time. Damping calms it: below 1 overshoots, 1 settles without overshoot.',
    factory: 'Station 01: every body squashes like this as it lands. Station 05 swings its boxes on the same spring.',
    code: 'if landed: vel -= impact\n\npull  = stiffness · (1 - s)\ncalm  = 2ζ·√stiffness · vel\nvel  += (pull - calm) · dt\ns    += vel · dt\nscale = (1/√s, s, 1/√s)',
    params: [
      { key: 'stiffness', label: 'Stiffness', min: 10, max: 1400, step: 10, value: 270, unit: '' },
      { key: 'zeta', label: 'Damping', min: 0, max: 1.5, step: 0.05, value: 0.25, unit: '' },
      { key: 'height', label: 'Drop height', min: 0.5, max: 5, step: 0.1, value: 3, unit: 'm' },
    ],
    toggles: [{ key: 'volume', label: 'Keep the volume (stretch as it falls)', value: true }],
    rebuild: [],
    clickToMove: true,
    camera: { pos: new Vector3(0, 2.3, 6.2), target: new Vector3(0, 1.4, 0) },
    plane: 'ground', pivot: new Vector3(0, 0, 0),
    home: new Vector3(0, 0, 0),
    idle: (_t, o) => o.copy(spot),
    clampTarget: (v) => { v.set(clamp(v.x, -3, 3), 0, clamp(v.z, -2, 2)); },
    onClick(at) { lastClick = clock; drop(at); },
    build(root, p) {
      toy ??= new Toy();
      toy.managed = false;
      toy.reset();
      toy.setStage(2);
      root.add(toy.group);
      dropHeight = num(p.height);
      next = 0;
      lastClick = -99;
      drop(SPOTS[0]);
    },
    update(dt, _target, p) {
      if (!toy) return;
      clock += dt;
      dropHeight = num(p.height);
      // Pull = stiffness × distance (unit mass), so the wobble rate is √stiffness / 2π.
      squash.frequency = Math.sqrt(num(p.stiffness)) / TAU;
      squash.zeta = num(p.zeta);
      // Until the first click, drop again on its own every few seconds.
      if (lastClick < 0 && clock - lastDrop > 3.2) drop(SPOTS[next = (next + 1) % SPOTS.length]);

      // Gravity. The body itself never bounces: on impact its speed kicks the squash spring.
      const airborne = y > 0;
      if (airborne) {
        vy -= G * dt;
        y += vy * dt;
        if (y <= 0) { y = 0; squash.vel -= Math.min(9, -vy * 0.6); vy = 0; }
      }
      let s = clamp(squash.update(1, dt), 0.35, 1.8);
      if (airborne && p.volume) s = 1 + Math.min(0.3, -vy * 0.025); // stretch along the fall
      const side = p.volume ? 1 / Math.sqrt(s) : 1;

      toy.update(dt); // eyes and look-at
      toy.group.position.copy(spot);
      toy.inner.position.y = y;
      toy.inner.scale.set(side, s, side);

      if (debug.on) {
        const restTop = tmp.copy(spot).setY(TOY.height);
        const top = tmp2.copy(spot).setY(y + TOY.height * s);
        const off = tmp3.set(0.75, 0, 0);
        restTop.add(off); top.add(off);
        debug.line(tmp3.copy(spot).add(off), restTop, DBG.home);
        debug.cross(restTop, 0.12, DBG.home);
        debug.point(top, DBG.target, 0.07);
        debug.line(top, tmp3.copy(top).setY(top.y + squash.vel * 0.12), DBG.bone);
      }
    },
  };
}

// =====================================================================================
// 05 · Verlet rope
// =====================================================================================
function rope(): Demo {
  let r: Rope, view: RopeView;
  const shade = new Group();
  let light: SpotLight;
  const anchor = new Vector3();
  const LEN = 3.2;
  return {
    id: 'rope', ...techInfo('rope'),
    blurb: 'A cable made of points that keep their distance.',
    hint: 'Move the pointer to drag the ceiling mount. Fewer solver passes make the cord stretchy.',
    how: 'Each point remembers where it was last frame, so it keeps moving without storing a velocity. After gravity moves every point, push each pair of neighbours back to their length, a few passes over. Pin the first point to the mount and hang the lamp on the last.',
    factory: 'Station 05: the lamps hang on ropes like this one.',
    code: 'for p in points:\n  v = (p.pos - p.prev) · (1-drag)\n  p.prev = p.pos\n  p.pos += v + gravity · dt²\n\nrepeat passes:\n  for link in links:\n    keepDistance(link.a, link.b)',
    params: [
      { key: 'segments', label: 'Segments', min: 4, max: 40, step: 1, value: 14, unit: '' },
      { key: 'gravity', label: 'Gravity', min: 1, max: 30, step: 0.5, value: 9.8, unit: 'm/s²' },
      { key: 'iterations', label: 'Solver passes', min: 1, max: 30, step: 1, value: 14, unit: '' },
      { key: 'drag', label: 'Air drag', min: 0, max: 5, step: 0.1, value: 1.2, unit: '%' },
    ],
    toggles: [],
    rebuild: ['segments'],
    camera: { pos: new Vector3(0, 3, 8.6), target: new Vector3(0, 2.6, 0) },
    plane: 'screen', pivot: new Vector3(0, 4.6, 0),
    home: new Vector3(0, 4.6, 0),
    idle: (t, o) => o.set(Math.sin(t * 0.55) * 1.8, 4.6 + Math.sin(t * 1.1) * 0.15, 0),
    build(root, p) {
      const n = num(p.segments);
      anchor.copy(this.home);
      r = new Rope(anchor, tmp.copy(anchor).setY(anchor.y - LEN), n + 1, LEN / n);
      r.pin(0, anchor);
      r.collide = (q) => { if (q.y < 0.04) { q.y = 0.04; return true; } return false; };
      view = new RopeView(r, 0.025, M.graphite, root);
      mk(rbox(0.5, 0.12, 0.5, 0.04), M.graphite, root).name = 'mount';
      root.add(shade);
      shade.clear();
      mk(cyl(0.16, 0.62, 0.55, 40), M.white, shade, 0, -0.27, 0);
      mk(cyl(0.6, 0.6, 0.04, 40), M.glowOrange, shade, 0, -0.53, 0, false);
      mk(cyl(0.1, 0.1, 0.14, 20), M.graphite, shade, 0, 0.05, 0);
      const bulb = new MeshStandardNodeMaterial({ color: 0xffffff });
      bulb.emissiveNode = color(0xffe2b8).mul(mix(float(1.2), float(3), themeU));
      mk(sphere(0.17, 24, 16), bulb, shade, 0, -0.48, 0, false);
      light = new SpotLight(0xffd2a0, 18, 12, 0.6, 0.5, 1.4);
      light.position.set(0, -0.45, 0);
      light.target.position.set(0, -5, 0);
      shade.add(light, light.target);
    },
    update(dt, target, p) {
      // The mount follows the pointer smoothly: a snapping mount whips the rope around.
      anchor.lerp(target, 1 - Math.exp(-dt * 4.5));
      r.moveTo(0, anchor);
      const mount = shade.parent?.getObjectByName('mount');
      mount?.position.copy(anchor).setY(anchor.y + 0.06);
      r.gravity.set(0, -num(p.gravity), 0);
      r.iterations = num(p.iterations);
      r.damping = 1 - num(p.drag) / 100;
      r.update(dt);
      view.update();
      const n = r.pos.length;
      shade.position.copy(r.pos[n - 1]);
      tmp.subVectors(r.pos[n - 2], r.pos[n - 1]).normalize();
      shade.quaternion.setFromUnitVectors(tmp2.set(0, 1, 0), tmp);
      if (debug.on) {
        debug.polyline(r.pos, DBG.rope);
        for (const q of r.pos) debug.point(q, DBG.rope, 0.035);
        debug.point(anchor, DBG.target, 0.08);
      }
    },
  };
}

// =====================================================================================
// 06 · Chain & gait
// =====================================================================================
const OBSTACLES: Prim[] = [
  { kind: 'box', x0: -1.4, x1: 1.4, z0: 1.4, z1: 3.4, h: 0.22, trim: 'glowLime' },
  { kind: 'box', x0: -0.8, x1: 0.8, z0: 1.9, z1: 2.9, h: 0.44, trim: 'glowLime' },
  { kind: 'pipe', axis: 'z', c: 3.4, a0: -4, a1: 1, r: 0.22, mat: 'cyan' },
  { kind: 'ramp', axis: 'x', x0: -5.2, x1: -3.6, z0: -2.6, z1: -0.6, h0: 0, h1: 0.4 },
  { kind: 'box', x0: -3.6, x1: -2.4, z0: -2.6, z1: -0.6, h: 0.4, trim: 'glowLime' },
];
function gait(): Demo {
  let centi: Centipede;
  let terrain: Object3D | null = null;
  const goal = new Vector3();
  return {
    id: 'gait', ...techInfo('gait'),
    blurb: 'A follow-the-leader body whose feet step on their own.',
    hint: 'Click the floor and the carrier walks there, over steps and pipes. Raise the stride for long, lazy steps.',
    how: 'The head turns towards the target, and every segment is pulled to a fixed gap behind the one ahead. Each foot stays planted until its home spot drifts too far, then swings over in an arc, but only while its neighbours are down. Feet read the floor height, so stairs just work.',
    factory: 'Station 06: the carrier walks every box up the stairs to shipping.',
    code: 'steer(head, target)\nfor seg in body:\n  seg = lead + dir(seg-lead) · gap\n\nfor foot in feet:\n  far = |home - foot| > stride\n  if far and neighbours planted:\n    step(foot → home)',
    params: [
      { key: 'segments', label: 'Body segments', min: 3, max: 16, step: 1, value: 7, unit: '' },
      { key: 'threshold', label: 'Stride length', min: 0.15, max: 0.8, step: 0.01, value: 0.4, unit: 'm' },
      { key: 'speed', label: 'Walk speed', min: 0.4, max: 3, step: 0.1, value: 1.4, unit: 'm/s' },
      { key: 'stepTime', label: 'Step time', min: 0.08, max: 0.4, step: 0.01, value: 0.18, unit: 's' },
    ],
    toggles: [{ key: 'obstacles', label: 'Steps, pipe and ramp on the floor', value: true }],
    rebuild: ['segments', 'obstacles'],
    camera: { pos: new Vector3(0, 8.5, 11), target: new Vector3(0, 0, 0.6) },
    plane: 'ground', pivot: new Vector3(0, 0, 0), clickToMove: true,
    home: new Vector3(3, 0, -1),
    idle: (t, o) => o.set(Math.sin(t * 0.33) * 5, 0, Math.sin(t * 0.66) * 3),
    clampTarget: (v) => { v.x = clamp(v.x, -7, 7); v.z = clamp(v.z, -5, 6); },
    build(root, p) {
      EXTRA.length = 0;
      if (p.obstacles) {
        EXTRA.push(...OBSTACLES);
        terrain = buildTerrain(OBSTACLES);
        root.add(terrain);
      }
      goal.copy(this.home);
      centi = new Centipede(root, num(p.segments), { goal });
      centi.group.position.set(0, 0, 0);
    },
    update(dt, target, p) {
      goal.copy(target);
      centi.threshold = num(p.threshold);
      centi.speed = num(p.speed);
      centi.stepTime = num(p.stepTime);
      centi.update(dt);
    },
    dispose() { EXTRA.length = 0; terrain = null; },
  };
}

export const DEMOS: Demo[] = [spring(), twoBone(), fabrik(), lookAt(), rope(), gait()];
export const demoById = (id: string) => DEMOS.find((d) => d.id === id);

