import { Group, MeshStandardNodeMaterial, MOUSE, Plane, TOUCH, TorusGeometry, Vector3 } from 'three/webgpu';
import { color, float, fract, fwidth, max, min, mix, positionWorld, smoothstep } from 'three/tsl';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { View3D } from '../core/view';
import { debug } from '../core/debug';
import { app } from '../core/state';
import { mk, sphere } from '../core/geo';
import { glow } from '../core/materials';
import { heightAt } from '../world/terrain';
import { studio } from '../site/studio';
import { Demo, Values } from './demos';

/** Light studio floor with a 1 m grid (the lab's "graph paper"). */
function gridFloor() {
  const m = new MeshStandardNodeMaterial({ roughness: 0.9 });
  const p = positionWorld.xz;
  const f = fract(p);
  const d = min(f, f.oneMinus());
  const w = fwidth(p);
  const line = max(float(1).sub(smoothstep(w.x.mul(0.5), w.x.mul(1.5), d.x)), float(1).sub(smoothstep(w.y.mul(0.5), w.y.mul(1.5), d.y)));
  m.colorNode = mix(color(0xd2d8e1), color(0xb9c1cd), line.mul(0.8));
  return m;
}

const HOLD = 2.5; // seconds the pointer keeps control before the idle path takes over

/**
 * The lab's 3D stage: one demo at a time, a target driven by the pointer (hover with a mouse,
 * drag with touch/pen, arrow keys when focused), an idle path when nobody is steering, and
 * orbit on right-drag / two fingers.
 */
export class LabStage {
  controls: OrbitControls;
  root = new Group();
  demo!: Demo;
  values!: Values;
  target = new Vector3();
  private goal = new Vector3();
  private pointer = new Vector3();
  private pointerAt = -99;
  private time = 0;
  private plane = new Plane();
  private marker = new Group();
  private flyTo: { pos: Vector3; target: Vector3 } | null = null;
  private tmp = new Vector3();

  private constructor(public view: View3D) {
    const { scene, camera, renderer } = view;
    studio(view, { shadowSize: 8, floorMat: gridFloor(), fogNear: 16, fogFar: 34, keyPos: new Vector3(-4, 9, 6) });
    scene.add(this.root, debug.root, this.marker);
    const ring = mk(new TorusGeometry(0.16, 0.022, 10, 40), glow(0xff2e7e, 1.2, 2), this.marker, 0, 0, 0, false);
    ring.rotation.x = Math.PI / 2;
    mk(sphere(0.05, 16, 12), glow(0xff2e7e, 1.2, 2), this.marker, 0, 0, 0, false);

    this.controls = new OrbitControls(camera, renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.mouseButtons = { LEFT: null as any, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.ROTATE };
    this.controls.touches = { ONE: null as any, TWO: TOUCH.DOLLY_ROTATE };
    this.controls.maxPolarAngle = 1.5;
    this.controls.minDistance = 3;
    this.controls.maxDistance = 22;
    this.controls.addEventListener('start', () => (this.flyTo = null));
    const c = renderer.domElement;
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    // Most demos follow the pointer (hover with a mouse, drag with touch). Click-to-move demos
    // only take a target on a click (a press without a drag), and keep it.
    let down: { x: number; y: number } | null = null;
    c.addEventListener('pointermove', (e) => {
      if (e.buttons & 2 || this.demo?.clickToMove) return; // orbiting, or click-only
      if (e.pointerType === 'mouse' || e.buttons & 1) this.aim();
    });
    c.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      down = { x: e.clientX, y: e.clientY };
      if (!this.demo?.clickToMove) this.aim();
    });
    c.addEventListener('pointerup', (e) => {
      if (!down || e.button !== 0) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      down = null;
      if (this.demo?.clickToMove && moved < 8 && this.project(this.pointer)) {
        this.pointerAt = Infinity;
        this.demo.onClick?.(this.pointer);
      }
    });
    view.onFrame((dt) => this.frame(dt));
  }

  static async create(el: HTMLElement) {
    const view = await View3D.create(el, { aoRadius: 0.6, bloom: 0.18, maxPixelRatio: 1.75 });
    return new LabStage(view);
  }

  /** Project the pointer onto the demo's interaction surface. */
  private project(out: Vector3) {
    const r = this.view.pointerRay();
    if (this.demo.plane === 'ground') {
      this.plane.set(new Vector3(0, 1, 0), 0);
      let h = 0;
      for (let i = 0; i < 3; i++) {
        this.plane.constant = -h;
        if (!r.intersectPlane(this.plane, out)) return false;
        h = heightAt(out.x, out.z);
      }
      out.y = h;
      return true;
    }
    this.view.camera.getWorldDirection(this.tmp);
    this.plane.setFromNormalAndCoplanarPoint(this.tmp.negate(), this.demo.pivot);
    return !!r.intersectPlane(this.plane, out);
  }

  private aim() {
    if (this.project(this.pointer)) this.pointerAt = this.time;
  }

  /** Arrow keys move the target in the view plane (Shift for bigger steps). */
  nudge(dx: number, dy: number) {
    if (this.time - this.pointerAt > HOLD) this.pointer.copy(this.target);
    const cam = this.view.camera;
    const right = this.tmp.set(1, 0, 0).applyQuaternion(cam.quaternion);
    if (this.demo.plane === 'ground') {
      right.setY(0).normalize();
      const fwd = new Vector3(0, 0, -1).applyQuaternion(cam.quaternion).setY(0).normalize();
      this.pointer.addScaledVector(right, dx).addScaledVector(fwd, -dy);
      this.pointer.y = heightAt(this.pointer.x, this.pointer.z);
    } else {
      const up = new Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
      this.pointer.addScaledVector(right, dx).addScaledVector(up, -dy);
    }
    this.pointerAt = this.time + 6;
  }

  select(demo: Demo, values: Values, keepCamera = false) {
    this.demo?.dispose?.();
    this.demo = demo;
    this.values = values;
    this.root.clear();
    demo.build(this.root, values);
    this.target.copy(demo.home);
    this.pointerAt = -99;
    if (!keepCamera) this.flyTo = this.fit(demo.camera);
  }

  /** Demo cameras are framed for a ~3:2 stage; back off on narrower stages so nothing is cut. */
  private fit(c: { pos: Vector3; target: Vector3 }) {
    const k = Math.pow(Math.max(1, 1.5 / this.view.camera.aspect), 0.9);
    return { pos: c.target.clone().add(c.pos.clone().sub(c.target).multiplyScalar(k)), target: c.target.clone() };
  }

  rebuild() {
    this.demo.dispose?.();
    this.root.clear();
    this.demo.build(this.root, this.values);
  }

  private frame(dt: number) {
    this.time += dt;
    const d = this.demo;
    if (!d) return;
    const steering = this.time - this.pointerAt < HOLD;
    if (steering) this.goal.copy(this.pointer);
    else d.idle(this.time, this.goal);
    d.clampTarget?.(this.goal);
    if (d.rawTarget?.(this.values)) this.target.copy(this.goal);
    else this.target.lerp(this.goal, 1 - Math.exp(-dt * 14));
    app.cursor.copy(this.target);

    debug.begin();
    d.update(dt, this.target, this.values);
    debug.end();

    this.marker.position.copy(this.target);
    if (d.plane === 'ground') {
      this.marker.position.y += 0.03;
      this.marker.quaternion.identity();
    } else {
      // Face the camera: the ring is horizontal in the marker's frame, so tip it up.
      this.marker.quaternion.copy(this.view.camera.quaternion);
      this.marker.rotateX(Math.PI / 2);
    }

    if (this.flyTo) {
      const k = 1 - Math.exp(-dt * 4);
      this.view.camera.position.lerp(this.flyTo.pos, k);
      this.controls.target.lerp(this.flyTo.target, k);
      if (this.view.camera.position.distanceTo(this.flyTo.pos) < 0.01) this.flyTo = null;
    }
    this.controls.update();
  }

  jumpCamera() {
    if (!this.flyTo) return;
    this.view.camera.position.copy(this.flyTo.pos);
    this.controls.target.copy(this.flyTo.target);
    this.flyTo = null;
    this.controls.update();
  }
}
