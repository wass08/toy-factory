import { BoxGeometry, BufferGeometry, CylinderGeometry, Material, Mesh, Object3D, Quaternion, SphereGeometry, Vector3 } from 'three/webgpu';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export function mk(geo: BufferGeometry, mat: Material, parent?: Object3D, x = 0, y = 0, z = 0, shadow = true): Mesh {
  const m = new Mesh(geo, mat);
  m.castShadow = shadow;
  m.receiveShadow = true;
  m.position.set(x, y, z);
  parent?.add(m);
  return m;
}

export function at<T extends Object3D>(o: T, parent: Object3D, x = 0, y = 0, z = 0): T {
  o.position.set(x, y, z);
  parent.add(o);
  return o;
}

export const box = (w: number, h: number, d: number) => new BoxGeometry(w, h, d);
export const rbox = (w: number, h: number, d: number, r = 0.05, seg = 2) =>
  new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2 - 1e-3, h / 2 - 1e-3, d / 2 - 1e-3));
export const sphere = (r: number, w = 24, h = 16) => new SphereGeometry(r, w, h);
export const cyl = (rt: number, rb: number, h: number, s = 24) => new CylinderGeometry(rt, rb, h, s);

/** Cylinder lying along +X, from x=0 to x=len (r0 at the start, r1 at the end). */
export function cylX(len: number, r0: number, r1 = r0, s = 16) {
  const g = new CylinderGeometry(r1, r0, len, s);
  g.rotateZ(-Math.PI / 2);
  g.translate(len / 2, 0, 0);
  return g;
}

/** Cylinder lying along Z, centered. */
export function cylZ(len: number, r: number, s = 20) {
  const g = new CylinderGeometry(r, r, len, s);
  g.rotateX(Math.PI / 2);
  return g;
}

/** Unit cylinder (radius 1, height 1, along Y) to stretch between two points. */
export const UNIT_CYL = new CylinderGeometry(1, 1, 1, 10, 1);
const Y = new Vector3(0, 1, 0);
const tmpD = new Vector3();
const tmpQ = new Quaternion();

/** Place a UNIT_CYL mesh (or Matrix compose inputs) between a and b. */
export function segment(o: Object3D, a: Vector3, b: Vector3, r: number) {
  tmpD.subVectors(b, a);
  const len = tmpD.length();
  o.position.addVectors(a, b).multiplyScalar(0.5);
  if (len > 1e-6) o.quaternion.copy(tmpQ.setFromUnitVectors(Y, tmpD.divideScalar(len)));
  o.scale.set(r, Math.max(len, 1e-4), r);
}

/** Tiny parts don't need to cast shadows (each caster is an extra draw call in the shadow pass). */
export function trimShadows(root: Object3D, minRadius = 0.09) {
  root.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh || !m.castShadow) return;
    if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
    const s = Math.max(m.scale.x, m.scale.y, m.scale.z);
    if (m.geometry.boundingSphere!.radius * s < minRadius) m.castShadow = false;
  });
}
