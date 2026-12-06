import { Camera, ExtrudeGeometry, InstancedMesh, Matrix4, Object3D, OctahedronGeometry, Quaternion, Shape, Vector3 } from 'three/webgpu';
import { glow } from '../core/materials';

/*
 * "Best friends forever": a burst of puffy hearts and twinkling sparkles. Each kind is one
 * instanced mesh (one draw call, one shader), so a few hundred cost nothing.
 * Hearts pop in, fly out, slow down, float up and wobble, then shrink away.
 */

function heartGeometry() {
  const s = new Shape();
  // The classic two-lobe heart (tip at the top here, flipped below).
  s.moveTo(5, 5);
  s.bezierCurveTo(5, 5, 4, 0, 0, 0);
  s.bezierCurveTo(-6, 0, -6, 7, -6, 7);
  s.bezierCurveTo(-6, 11, -3, 15.4, 5, 19);
  s.bezierCurveTo(12, 15.4, 16, 11, 16, 7);
  s.bezierCurveTo(16, 7, 16, 0, 10, 0);
  s.bezierCurveTo(7, 0, 5, 5, 5, 5);
  const g = new ExtrudeGeometry(s, { depth: 3, bevelEnabled: true, bevelThickness: 2.4, bevelSize: 1.6, bevelSegments: 5, curveSegments: 18 });
  g.center();
  g.rotateZ(Math.PI);
  g.scale(1 / 20, 1 / 20, 1 / 20);
  g.computeVertexNormals();
  return g;
}

type P = { pos: Vector3; vel: Vector3; age: number; life: number; size: number; seed: number; mesh: number };

const HEART_COLOURS = [0xff2e7e, 0xff5c9d, 0xff8fb8, 0xe0004f];
const PER_MESH = 90;
const SPARKS = 140;
const m4 = new Matrix4();
const q = new Quaternion();
const q2 = new Quaternion();
const sc = new Vector3();
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);

const backOut = (t: number) => { const c = 1.9; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };

export class HeartBurst {
  private hearts: InstancedMesh[];
  private sparks: InstancedMesh;
  private parts: P[] = [];
  private emit = 0;
  private emitAt = new Vector3();
  private emitToward = new Vector3();

  constructor(parent: Object3D) {
    const geo = heartGeometry();
    this.hearts = HEART_COLOURS.map((c) => {
      const m = new InstancedMesh(geo, glow(c, 0.35, 1.2), PER_MESH);
      m.frustumCulled = false;
      // One invisible instance so the shader compiles at load, not on the first burst.
      m.count = 1;
      m.setMatrixAt(0, m4.makeScale(0, 0, 0));
      m.castShadow = true;
      parent.add(m);
      return m;
    });
    this.sparks = new InstancedMesh(new OctahedronGeometry(1, 0).scale(0.35, 1, 0.35), glow(0xfff4c2, 1.2, 3), SPARKS);
    this.sparks.frustumCulled = false;
    this.sparks.count = 1;
    this.sparks.setMatrixAt(0, m4.makeScale(0, 0, 0));
    parent.add(this.sparks);
  }

  /** One big burst at `at`, flung mostly up and toward `toward` (the camera), then a trickle. */
  burst(at: Vector3, toward: Vector3, n = 110, trickle = 2.2) {
    this.emitAt.copy(at);
    this.emitToward.copy(toward);
    for (let i = 0; i < n; i++) this.spawn(i % 3 === 0 ? 3.6 : 2.6, -Math.random() * 0.12);
    for (let i = 0; i < 60; i++) this.spawn(3.2, -Math.random() * 0.2, true);
    this.emit = trickle;
  }

  clear() { this.parts.length = 0; this.emit = 0; }

  private spawn(speed: number, age: number, spark = false) {
    const dir = new Vector3(Math.random() * 2 - 1, Math.random() * 1.1 + 0.25, Math.random() * 2 - 1).normalize();
    const to = this.emitToward.clone().sub(this.emitAt).setY(0).normalize();
    dir.addScaledVector(to, 0.55).normalize();
    const counts = this.hearts.length;
    this.parts.push({
      pos: this.emitAt.clone().add(new Vector3((Math.random() - 0.5) * 0.3, Math.random() * 0.2, (Math.random() - 0.5) * 0.3)),
      vel: dir.multiplyScalar(speed * (0.45 + Math.random() * 0.75)),
      age,
      life: spark ? 0.9 + Math.random() * 1.1 : 2.2 + Math.random() * 1.6,
      size: spark ? 0.025 + Math.random() * 0.035 : 0.07 + Math.random() * 0.1,
      seed: Math.random() * 100,
      mesh: spark ? -1 : Math.floor(Math.random() * counts),
    });
  }

  update(dt: number, cam: Camera) {
    if (this.emit > 0) {
      this.emit -= dt;
      const n = Math.round(dt * 38 + Math.random() * 0.6);
      for (let i = 0; i < n; i++) this.spawn(1.6, 0, i % 2 === 0);
    }
    for (const m of this.hearts) m.count = 0;
    this.sparks.count = 0;
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i];
      p.age += dt;
      if (p.age < 0) continue;
      const k = p.age / p.life;
      if (k >= 1) { this.parts.splice(i, 1); continue; }
      p.vel.multiplyScalar(Math.exp(-dt * 1.7));
      p.vel.y += dt * (p.mesh < 0 ? 0.1 : 0.55); // hearts float up
      p.pos.addScaledVector(p.vel, dt);
      p.pos.x += Math.sin(p.age * 2.6 + p.seed) * dt * 0.12;
      const pop = backOut(Math.min(1, p.age / 0.28));
      const fade = 1 - Math.max(0, (k - 0.75) / 0.25);
      if (p.mesh < 0) {
        const tw = 0.55 + 0.45 * Math.sin(p.age * 22 + p.seed);
        q.copy(cam.quaternion).multiply(q2.setFromAxisAngle(Z, p.seed));
        m4.compose(p.pos, q, sc.setScalar(p.size * pop * fade * tw));
        const m = this.sparks;
        if (m.count < SPARKS) m.setMatrixAt(m.count++, m4);
      } else {
        // Face the camera, rocking side to side as it floats.
        q.copy(cam.quaternion).multiply(q2.setFromAxisAngle(Z, Math.sin(p.age * 3 + p.seed) * 0.35));
        q.multiply(q2.setFromAxisAngle(Y, Math.sin(p.age * 2.2 + p.seed * 2) * 0.7));
        m4.compose(p.pos, q, sc.setScalar(p.size * pop * fade));
        const m = this.hearts[p.mesh];
        if (m.count < PER_MESH) m.setMatrixAt(m.count++, m4);
      }
    }
    for (const m of this.hearts) m.instanceMatrix.needsUpdate = true;
    this.sparks.instanceMatrix.needsUpdate = true;
  }
}
