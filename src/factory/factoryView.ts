import { Color, DirectionalLight, Fog, HemisphereLight, Plane, Vector3 } from 'three/webgpu';
import { color, mix, screenUV } from 'three/tsl';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { app, themeU } from '../core/state';
import { debug } from '../core/debug';
import { damp, lerp } from '../math/spring';
import { trimShadows } from '../core/geo';
import { View3D, ViewOptions } from '../core/view';
import { buildTerrain, heightAt, HALL } from '../world/terrain';
import { Line, populateLine } from '../world/line';
import { Hopper, InspectStation, OutputStation, PackStation, PaintStation, PickStation } from '../world/stations';
import { ALL_TOYS, toyPool } from '../world/toy';
import { Centipede } from '../entities/centipede';
import { Logistics } from '../world/logistics';
import { Factory, SUN } from '../world/factory';
import { Christmas } from '../world/christmas';

export type Shot = { name: string; pos: Vector3; target: Vector3 };
/** 0 = whole hall, 1–6 = stations. */
export const SHOTS: Shot[] = [
  { name: 'All', pos: new Vector3(7.9, 8.8, 34), target: new Vector3(7.9, 2.9, 0) },
  { name: '01', pos: new Vector3(-6.4, 4.6, 7.8), target: new Vector3(-10, 2.6, 0) },
  { name: '02', pos: new Vector3(-2.6, 5.0, 7.8), target: new Vector3(-6, 1.7, 0) },
  { name: '03', pos: new Vector3(1.4, 5.2, 7.6), target: new Vector3(-2, 2.1, -0.6) },
  { name: '04', pos: new Vector3(6.2, 4.0, 6.0), target: new Vector3(2, 2.5, 0) },
  { name: '05', pos: new Vector3(9.0, 5.0, 7.8), target: new Vector3(6, 2.6, -0.4) },
  { name: '06', pos: new Vector3(11.0, 7.6, 19.0), target: new Vector3(20.2, 1.6, -0.8) },
];

export type FactoryViewOptions = ViewOptions & {
  /** Orbit with the mouse (otherwise the camera only moves between shots). */
  orbit?: boolean;
  /** Mouse wheel zooms (off when the page itself should scroll). */
  zoom?: boolean;
  shot?: number;
};

/**
 * The whole factory (hall, line, stations, centipede, logistics) rendering into a container.
 * Pages drive it through goShot(), setNight(), setDebug(), setChristmas().
 */
export class FactoryView {
  controls: OrbitControls;
  flying: Shot | null = null;
  shot = 0;
  xmas!: Christmas;
  parts!: Record<string, any>;

  private constructor(public view: View3D, opts: FactoryViewOptions) {
    const { camera, renderer } = view;
    const s = SHOTS[opts.shot ?? 0];
    this.shot = opts.shot ?? 0;
    camera.position.copy(s.pos);
    this.controls = new OrbitControls(camera, renderer.domElement);
    this.controls.target.copy(s.target);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = 1.48;
    this.controls.minDistance = 3;
    this.controls.maxDistance = 42;
    this.setOrbit(opts.orbit ?? true, opts.zoom ?? true);
  }

  static async create(container: HTMLElement, opts: FactoryViewOptions = {}) {
    const view = await View3D.create(container, { fov: 40, portraitFov: 62, ...opts });
    const fv = new FactoryView(view, opts);
    fv.build();
    await view.warm();
    return fv;
  }

  setOrbit(orbit: boolean, zoom = orbit) {
    this.controls.enableRotate = orbit;
    this.controls.enablePan = orbit;
    this.controls.enableZoom = zoom;
  }

  goShot(i: number) {
    this.shot = i;
    this.flying = SHOTS[i];
  }

  /** Cut straight to a shot (no fly-in). */
  jump(i: number) {
    this.shot = i;
    const s = SHOTS[i];
    this.view.camera.position.copy(s.pos);
    this.controls.target.copy(s.target);
    this.flying = null;
    this.controls.update();
  }

  setNight(on: boolean) { app.night = on; }
  setDebug(on: boolean) { app.debug = on; }
  setChristmas(on: boolean) { app.christmas = on; this.xmas.apply(); }

  advance(seconds: number) { this.view.advance(seconds); this.controls.update(); }

  private build() {
    const { scene, camera } = this.view;
    const controls = this.controls;

    // The camera never leaves the hall: clamp it (and what it orbits around) to the inside.
    const inside = { x0: HALL.x0 + 0.8, x1: HALL.x1 - 0.8, y0: 0.6, y1: HALL.h - 1.9, z0: HALL.z0 + 0.8, z1: HALL.z1 - 0.8 };
    const clampIn = (v: Vector3, pad = 0) => v.set(
      Math.min(Math.max(v.x, inside.x0 + pad), inside.x1 - pad),
      Math.min(Math.max(v.y, inside.y0), inside.y1),
      Math.min(Math.max(v.z, inside.z0 + pad), inside.z1 - pad),
    );

    const dayBg = mix(color(0xdfe5ee), color(0xf7f9fc), screenUV.y.oneMinus());
    const nightBg = mix(color(0x03050d), color(0x0b1230), screenUV.y.oneMinus());
    scene.backgroundNode = mix(dayBg, nightBg, themeU);
    const fogDay = new Color(0xe9edf3), fogNight = new Color(0x070b1c);
    scene.fog = new Fog(fogDay.clone(), 150, 300);

    // Cool sky fill from above, warm bounce from the concrete below.
    const hemi = new HemisphereLight(0xc9d8ff, 0xb9a68c, 1.1);
    scene.add(hemi);
    // Warm sun from behind the hall (back-right, ~35° up): it only gets in through the windows
    // and skylights, as warm slanted patches against the cool shade.
    const sun = new DirectionalLight(0xffd6a3, 5.4);
    sun.position.copy(SUN).multiplyScalar(1.6).add(new Vector3(5, 0, 0));
    sun.target.position.set(5, 0, 0);
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    Object.assign(sun.shadow.camera, { left: -38, right: 38, top: 34, bottom: -34, near: 1, far: 140 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    sun.shadow.radius = 7;
    scene.add(sun, sun.target);

    // --- World ---------------------------------------------------------------------------
    const factory = new Factory();
    scene.add(factory.group, buildTerrain(), debug.root);
    const line = new Line();
    scene.add(line.group);
    const hopper = new Hopper(line);
    const pick = new PickStation(line);
    const paint = new PaintStation(line);
    const inspect = new InspectStation(line);
    const pack = new PackStation(line);
    const out = new OutputStation(line);
    scene.add(hopper.group, pick.group, paint.group, inspect.group, pack.group, out.group);
    line.update(0); // settle the first stop before pre-filling the slots
    populateLine(line);
    const centi = new Centipede(scene as any);
    const logistics = new Logistics(out, centi);
    scene.add(logistics.group);
    logistics.prefill(() => { const t = toyPool.get(); t.setStage(4); return t; });
    this.xmas = new Christmas(pack, centi, factory.signs.springs);
    scene.add(this.xmas.group);
    trimShadows(scene);
    this.parts = { factory, line, hopper, pick, paint, inspect, pack, out, centi, logistics, sun, hemi };

    // --- Input: cursor on the (analytic) ground, swipes poke the lamps -------------------
    const ground = new Plane(new Vector3(0, 1, 0), 0);
    const hit = new Vector3(), lampPt = new Vector3(), lastLampPt = new Vector3(), pointerVel = new Vector3();
    const groundPoint = (o: Vector3) => {
      const r = this.view.pointerRay();
      let h = 0;
      for (let i = 0; i < 4; i++) {
        ground.constant = -h;
        if (!r.intersectPlane(ground, o)) return null;
        h = heightAt(o.x, o.z);
      }
      return o;
    };
    this.view.renderer.domElement.addEventListener('pointerdown', () => { this.flying = null; });

    const sunDay = new Color(0xffd6a3), sunNight = new Color(0x8ea6ff);
    const hemiDay = new Color(0xc9d8ff), hemiNight = new Color(0x5b6cae);

    this.view.onFrame((dt) => {
      app.time += dt;
      app.theme = damp(app.theme, app.night ? 1 : 0, 2.6, dt);
      const t = app.theme;
      themeU.value = t;
      hemi.intensity = lerp(1.15, 0.32, t);
      hemi.color.lerpColors(hemiDay, hemiNight, t);
      sun.intensity = lerp(5.4, 0.9, t);
      sun.color.lerpColors(sunDay, sunNight, t);
      scene.environmentIntensity = lerp(0.45, 0.06, t);
      (scene.fog as Fog).color.lerpColors(fogDay, fogNight, t);
      this.view.bloomStrength.value = lerp(0.18, 0.38, t);
      this.view.aoStrength.value = lerp(1.0, 0.6, t);

      if (this.view.pointerInside && groundPoint(hit) && hit.distanceTo(camera.position) < 90) {
        app.cursor.lerp(hit.setY(Math.max(hit.y, 0) + 0.6), 1 - Math.exp(-dt * 30));
      }
      const r = this.view.pointerRay();
      r.at(camera.position.distanceTo(controls.target) * 0.85, lampPt);
      pointerVel.subVectors(lampPt, lastLampPt).divideScalar(Math.max(dt, 1e-3)).clampLength(0, 9);
      lastLampPt.copy(lampPt);
      if (this.view.pointerInside) factory.poke(r.origin, r.direction, pointerVel);

      debug.begin();
      line.update(dt);
      hopper.update(dt);
      pick.update(dt);
      paint.update(dt);
      inspect.update(dt);
      pack.update(dt);
      out.update(dt);
      for (const toy of ALL_TOYS) if (toy.managed && toy.group.parent) toy.update(dt);
      centi.update(dt);
      logistics.update(dt);
      factory.update(dt);
      debug.end();

      if (this.flying) {
        const f = this.flying;
        camera.position.lerp(f.pos, 1 - Math.exp(-dt * 2.4));
        controls.target.lerp(f.target, 1 - Math.exp(-dt * 2.4));
        if (camera.position.distanceTo(f.pos) < 0.02) this.flying = null;
      }
      controls.update();
      clampIn(controls.target, 1);
      clampIn(camera.position);
    });
  }
}
