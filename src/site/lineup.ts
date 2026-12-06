import { Group, MeshStandardNodeMaterial, Vector3 } from 'three/webgpu';
import { color, float, fract, mix, positionWorld, smoothstep, uniform } from 'three/tsl';
import { box, cyl, mk, rbox } from '../core/geo';
import { M } from '../core/materials';
import { C } from '../core/palette';
import { View3D } from '../core/view';
import { Pallet } from '../world/line';
import { Toy, toyPool } from '../world/toy';
import { floorMaterial } from '../world/factory';
import { BOT_COLOURS } from './product';
import { PagePointer, studio } from './studio';

/**
 * "Line 01, mid-shift": a stretch of conveyor with Wawabots in the five colours riding past.
 * Every head turns to the pointer, each on its own spring.
 */
export class LineupScene {
  private pallets: { p: Pallet; toy: Toy }[] = [];
  private offset = uniform(0);
  private x = 0;
  private pointer: PagePointer;
  readonly speed = 0.45;
  readonly pitch = 2.1;
  readonly count = 10; // a multiple of the five colours, so the order never repeats in view

  private constructor(public view: View3D) {
    const { scene, camera } = view;
    camera.fov = 24;
    camera.position.set(0.4, 2.15, 8.6);
    camera.lookAt(0.2, 1.45, 0);
    camera.updateProjectionMatrix();
    studio(view, { keyPos: new Vector3(-4, 7, 5), shadowSize: 8, floorMat: floorMaterial(), fog: false });

    // Back wall with the hall's cyan line and pilasters.
    const wall = new MeshStandardNodeMaterial({ color: C.wall, roughness: 0.85 });
    mk(box(30, 6, 0.2), wall, scene, 0, 3, -3.2, false);
    mk(box(30, 0.08, 0.06), M.glowCyan, scene, 0, 2.05, -3.08, false);
    for (let x = -12; x <= 12; x += 4.2) mk(box(0.45, 6, 0.3), new MeshStandardNodeMaterial({ color: C.structure, roughness: 0.5 }), scene, x, 3, -3.0, false);

    // Conveyor
    const g = new Group();
    scene.add(g);
    const belt = new MeshStandardNodeMaterial({ roughness: 0.8 });
    const u = fract(positionWorld.x.sub(this.offset).mul(3.2));
    const rib = smoothstep(0.82, 0.9, u).mul(float(1).sub(smoothstep(0.94, 1.0, u)));
    belt.colorNode = mix(color(C.rubber), color(0x434c62), rib);
    const L = 30, Y = 1.0;
    mk(box(L, 0.06, 1.6), belt, g, 0, Y - 0.03, 0);
    for (const z of [-0.9, 0.9]) {
      mk(rbox(L, 0.2, 0.14, 0.04), M.white, g, 0, Y - 0.02, z);
      mk(box(L, 0.035, 0.02), M.glowCyan, g, 0, Y - 0.04, z + Math.sign(z) * 0.075, false);
    }
    mk(rbox(L, 0.38, 1.7, 0.06), M.panel, g, 0, Y - 0.3, 0);
    for (let x = -14; x <= 14; x += 2) for (const z of [-0.62, 0.62]) {
      mk(box(0.14, Y - 0.45, 0.14), M.graphite, g, x, (Y - 0.45) / 2, z);
      mk(cyl(0.13, 0.15, 0.05, 16), M.graphite, g, x, 0.025, z);
    }

    const colours = Object.values(BOT_COLOURS);
    for (let i = 0; i < this.count; i++) {
      const p = new Pallet(i);
      g.add(p.group);
      const toy = toyPool.get();
      toy.managed = false;
      toy.setStage(2);
      toy.paintHex = colours[i % colours.length];
      toy.mat.paint.value.set(toy.paintHex);
      p.setToy(toy);
      this.pallets.push({ p, toy });
    }
    this.pointer = new PagePointer(view, new Vector3(0, 1.6, 2.4));
    for (const { toy } of this.pallets) toy.lookAt = this.pointer.point;
    view.onFrame((dt) => this.update(dt));
  }

  static async create(el: HTMLElement) {
    const view = await View3D.create(el, { pauseOffscreen: true, aoRadius: 0.5, bloom: 0.15 });
    const s = new LineupScene(view);
    await view.warm();
    return s;
  }

  private update(dt: number) {
    this.pointer.update(dt);
    this.x += this.speed * dt;
    this.offset.value = this.x;
    const span = this.count * this.pitch;
    this.pallets.forEach(({ p, toy }, i) => {
      const x = (((i * this.pitch + this.x) % span) + span) % span - span / 2;
      p.group.position.set(x, 1.0, 0);
      toy.update(dt);
    });
  }
}
