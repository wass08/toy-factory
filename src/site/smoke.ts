import { Camera, CanvasTexture, DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshBasicNodeMaterial, Object3D, PlaneGeometry, Quaternion, SRGBColorSpace, Vector3 } from 'three/webgpu';
import { color, floor, instancedDynamicBufferAttribute, mix, mod, texture, uv, vec2 } from 'three/tsl';

/**
 * Smoke: soft billboard puffs. Each texture is a procedural cloud (overlapping radial blobs,
 * lit from the top-left), so no image files are needed.
 */
function smokeAtlas() {
  // 2 × 2 atlas of cloud variants, one texture for every puff.
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S * 2;
  const g = c.getContext('2d')!;
  let r = 1234;
  const rand = () => ((r = (r * 9301 + 49297) % 233280) / 233280);
  for (let tile = 0; tile < 4; tile++) {
    const ox = (tile % 2) * S, oy = Math.floor(tile / 2) * S;
    for (let i = 0; i < 22; i++) {
      const a = rand() * Math.PI * 2, d = rand() * S * 0.22;
      const x = ox + S / 2 + Math.cos(a) * d, y = oy + S / 2 + Math.sin(a) * d;
      const rad = S * (0.14 + rand() * 0.16);
      const lit = (x - ox + y - oy) / (2 * S) < 0.5; // top-left blobs a bit brighter
      const tone = lit ? 255 : 214;
      const grad = g.createRadialGradient(x, y, 0, x, y, rad);
      grad.addColorStop(0, `rgba(${tone},${tone},${tone},${0.5 + rand() * 0.25})`);
      grad.addColorStop(1, `rgba(${tone},${tone},${tone},0)`);
      g.fillStyle = grad;
      g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
    }
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

const MAX_SMOKE = 64;

/**
 * All smoke puffs in ONE instanced mesh with ONE material (compiled once at load): creating a
 * material per puff made every toot compile dozens of shaders and stutter. Per puff data goes
 * in an instanced attribute: x = opacity, y = tint mix, z = atlas tile.
 */
class Smoke {
  mesh: InstancedMesh;
  private data = new InstancedBufferAttribute(new Float32Array(MAX_SMOKE * 3), 3);
  private m = new Matrix4();
  private s = new Vector3();
  constructor(parent: Object3D) {
    this.data.setUsage(DynamicDrawUsage);
    // Typed loosely: the swizzles (.x/.y/.z) exist at runtime but not in the node typings.
    // setInstanced: in three r187 the helper only flags matrix-typed attributes as per-instance.
    const d = (instancedDynamicBufferAttribute(this.data, 'vec3') as any).setInstanced(true);
    const tile = vec2(mod(d.z, 2), floor(d.z.div(2))).mul(0.5);
    const tex = texture(smokeAtlas(), uv().mul(0.5).add(tile));
    const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    mat.colorNode = tex.rgb.mul(mix(color(0x8fa86a), color(0xb8c6a2), d.y));
    mat.opacityNode = tex.a.mul(d.x);
    this.mesh = new InstancedMesh(new PlaneGeometry(1, 1), mat, MAX_SMOKE);
    this.mesh.frustumCulled = false;
    this.mesh.count = 1; // one invisible instance so the shader compiles with the rest of the scene
    this.mesh.setMatrixAt(0, this.m.identity());
    parent.add(this.mesh);
  }
  begin() { this.mesh.count = 0; }
  push(pos: Vector3, quat: Quaternion, size: number, opacity: number, tint: number, tileIndex: number) {
    const i = this.mesh.count;
    if (i >= MAX_SMOKE) return;
    this.mesh.setMatrixAt(i, this.m.compose(pos, quat, this.s.setScalar(size)));
    this.data.setXYZ(i, opacity, tint, tileIndex);
    this.mesh.count = i + 1;
  }
  end() {
    this.mesh.instanceMatrix.needsUpdate = true;
    this.data.needsUpdate = true;
  }
}

const ROLL = new Quaternion();
const Z_AXIS = new Vector3(0, 0, 1);
const tmpQ = new Quaternion();
const tmpS = new Vector3();

type Puff = { pos: Vector3; vel: Vector3; age: number; life: number; spin: number; size: number; seed: number; tint: number; tile: number };

/** A toot's cloud: puffs out of a toy's back that billow, rise, curl and fade, facing the camera. */
export class PuffCloud {
  private smoke: Smoke;
  private puffs: Puff[] = [];
  private q = new Quaternion();
  constructor(parent: Object3D) { this.smoke = new Smoke(parent); }

  /** A stream of puffs from the back of `toy` (a Toy's group) for as long as the toot lasts. */
  spawn(toy: Object3D, dur: number) {
    toy.getWorldQuaternion(tmpQ);
    toy.getWorldScale(tmpS);
    const k = tmpS.y;
    const n = Math.min(MAX_SMOKE - this.puffs.length, Math.round(18 + dur * 24));
    const back = new Vector3(0, 0, -1).applyQuaternion(tmpQ);
    const right = new Vector3(1, 0, 0).applyQuaternion(tmpQ);
    for (let i = 0; i < n; i++) {
      // Out of the back, between the feet, and quickly billowing past both sides so it reads
      // from the front (the W's own body would hide a cloud that stayed behind it).
      const dir = i % 2 ? 1 : -1;
      const pos = toy.localToWorld(new Vector3(dir * (0.08 + Math.random() * 0.12), 0.22, -0.2));
      const vel = back.clone().multiplyScalar(0.2 + Math.random() * 0.35)
        .addScaledVector(right, dir * (0.55 + Math.random() * 0.6))
        .add(new Vector3(0, 0.2 + Math.random() * 0.4, 0.1 + Math.random() * 0.15))
        .multiplyScalar(k);
      this.puffs.push({ pos, vel, age: -(i / n) * dur, life: 1.7 + Math.random() * 0.9, spin: (Math.random() - 0.5) * 1.4, size: (0.6 + Math.random() * 0.5) * k, seed: Math.random() * 10, tint: Math.random(), tile: i % 4 });
    }
  }

  clear() { this.puffs.length = 0; }

  update(dt: number, cam: Camera) {
    // Smoke drifts, curls, swells, spins and fades, always facing the camera.
    const q = this.q;
    this.smoke.begin();
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const p = this.puffs[i];
      p.age += dt;
      if (p.age < 0) continue;
      const k = p.age / p.life;
      if (k >= 1) { this.puffs.splice(i, 1); continue; }
      p.vel.multiplyScalar(Math.exp(-dt * 1.4));
      p.vel.y += dt * 0.25; // warm air rises
      p.pos.addScaledVector(p.vel, dt);
      p.pos.x += Math.sin(p.age * 3 + p.seed) * dt * 0.12; // curl
      const grow = 1 - Math.pow(1 - k, 2.2);
      q.copy(cam.quaternion).multiply(ROLL.setFromAxisAngle(Z_AXIS, p.seed + p.age * p.spin));
      this.smoke.push(p.pos, q, 0.12 + grow * p.size, Math.min(1, k * 7) * Math.pow(1 - k, 1.4), p.tint, p.tile);
    }
    this.smoke.end();
  }
}
