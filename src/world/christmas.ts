import { Group, IcosahedronGeometry, InstancedMesh, MeshStandardNodeMaterial, Object3D, Vector3 } from 'three/webgpu';
import { color, cos, float, fract, hash, instanceIndex, mix, positionLocal, sin, time, vec3 } from 'three/tsl';
import { cyl, mk, rbox, sphere } from '../core/geo';
import { M, twinkle } from '../core/materials';
import { C } from '../core/palette';
import { app, themeU, xmasU } from '../core/state';
import { ALL_TOYS, syncBox } from './toy';
import { PackStation } from './stations';
import { Centipede } from '../entities/centipede';
import { Sign } from '../core/labels';
import { SIGNS } from './factory';
import { SLOT, P } from './line';
import { HALL } from './terrain';

/** Antlers from rigid cylinders: a main beam plus two tines per side. */
export function makeAntlers(scale = 1) {
  const g = new Group();
  const brown = M.orange.clone();
  brown.color.set(0x8a5a2b);
  brown.roughness = 0.7;
  for (const s of [-1, 1]) {
    const side = new Group();
    side.position.set(s * 0.14, 0, 0);
    side.rotation.z = -s * 0.35;
    g.add(side);
    mk(cyl(0.022, 0.03, 0.42, 10), brown, side, 0, 0.21, 0);
    for (const [y, a, l] of [[0.16, 0.9, 0.18], [0.3, 0.7, 0.14], [0.38, -0.5, 0.12]] as const) {
      const pivot = new Group();
      pivot.position.y = y;
      pivot.rotation.z = -s * a;
      side.add(pivot);
      mk(cyl(0.014, 0.02, l, 8), brown, pivot, 0, l / 2, 0);
    }
  }
  g.scale.setScalar(scale);
  return g;
}

/** GPU snowfall: positions come entirely from TSL (instance hash + time), no CPU updates. */
function makeSnow(count: number, x0: number, x1: number, z0: number, z1: number, H: number) {
  const mat = new MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.6 });
  const i = instanceIndex;
  const rx = hash(i), rz = hash(i.add(7919)), ry = hash(i.add(104729)), sp = hash(i.add(1299709));
  const fall = time.mul(sp.mul(0.5).add(0.45));
  const y = fract(ry.sub(fall.div(H))).mul(H);
  const fi = float(i);
  const x = mix(float(x0), float(x1), rx).add(sin(time.mul(0.9).add(fi)).mul(0.25));
  const z = mix(float(z0), float(z1), rz).add(cos(time.mul(0.7).add(fi.mul(1.3))).mul(0.25));
  mat.positionNode = positionLocal.mul(sp.mul(0.6).add(0.6)).add(vec3(x, y, z));
  mat.emissiveNode = color(0xdfe9ff).mul(mix(float(0.15), float(0.9), themeU));
  const mesh = new InstancedMesh(new IcosahedronGeometry(0.045, 0), mat, count);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  return mesh;
}

export class Christmas {
  group = new Group();
  private snow: InstancedMesh;
  private extras = new Group();

  constructor(private pack: PackStation, private centi: Centipede, private springsSign: Sign) {
    this.snow = makeSnow(1600, 3.6, HALL.x1 - 0.3, HALL.z0 + 0.3, 16, HALL.h - 0.2);
    this.group.add(this.snow, this.extras);
    // String lights along the packing gantry beams.
    const bulbs = [twinkle(C.red, 3), twinkle(C.green, 2.6), twinkle(0xffc23a, 3.4)];
    const gx = SLOT.pack * P;
    for (const sx of [-1, 1]) {
      for (let i = 0; i < 16; i++) {
        const z = -3.0 + i * 0.29;
        const y = 4.18 - Math.sin((i / 15) * Math.PI) * 0.18;
        mk(sphere(0.055, 10, 8), bulbs[i % 3], this.extras, gx + sx * 1.04, y, z, false);
      }
    }
    // Snow caps on the gantry beams.
    const snowMat = new MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.9 });
    for (const sx of [-1, 1]) mk(rbox(0.34, 0.1, 4.6, 0.05), snowMat, this.extras, gx + sx * 0.9, 4.6, -0.8);
    mk(rbox(2.1, 0.1, 0.34, 0.05), snowMat, this.extras, gx, 4.6, 1.4);
    // Antlers on the packer bot and the centipede, plus a red nose.
    pack.antlers.add(makeAntlers(0.9));
    pack.antlers.position.y = 0.18;
    const ca = makeAntlers(1.1);
    ca.rotation.y = Math.PI / 2;
    centi.antlers.add(ca);
    centi.antlers.position.set(0.05, 0.3, 0);
    this.apply();
  }

  apply() {
    const on = app.christmas;
    xmasU.value = on ? 1 : 0;
    this.group.visible = on;
    this.pack.antlers.visible = on;
    this.centi.antlers.visible = on;
    this.centi.nose.visible = on;
    for (const t of ALL_TOYS) syncBox(t.box);
    syncBox(this.pack.hanging);
    this.springsSign.setSpec(on ? SIGNS.gift : SIGNS.springs);
  }
}

export type { Object3D, Vector3 };
