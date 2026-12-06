import { BufferGeometry, Material, Matrix4, Mesh, Object3D } from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Merge every mesh under `root` into one mesh per (material, castShadow) pair.
 * Only for geometry that never moves: cuts hundreds of draw calls.
 */
export function bake<T extends Object3D>(root: T): T {
  root.updateMatrixWorld(true);
  const inv = new Matrix4().copy(root.matrixWorld).invert();
  const buckets = new Map<string, { mat: Material; cast: boolean; geos: BufferGeometry[] }>();
  const victims: Mesh[] = [];
  root.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh || Array.isArray(m.material) || (m as any).isInstancedMesh || !m.visible) return;
    const key = m.material.uuid + (m.castShadow ? ':c' : ':n');
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = { mat: m.material, cast: m.castShadow, geos: [] }));
    let g = m.geometry.clone();
    if (g.index) g = g.toNonIndexed();
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
    g.applyMatrix4(new Matrix4().multiplyMatrices(inv, m.matrixWorld));
    b.geos.push(g);
    victims.push(m);
  });
  for (const v of victims) v.removeFromParent();
  for (const b of buckets.values()) {
    const merged = mergeGeometries(b.geos, false);
    if (!merged) continue;
    const mesh = new Mesh(merged, b.mat);
    mesh.castShadow = b.cast;
    mesh.receiveShadow = true;
    root.add(mesh);
  }
  return root;
}
