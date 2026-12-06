import {
  BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, InstancedMesh, LineBasicNodeMaterial, LineSegments,
  Matrix4, MeshBasicNodeMaterial, Object3D, OctahedronGeometry, Quaternion, Vector3,
} from 'three/webgpu';
import { app } from './state';

const MAX_LINES = 6000;
const MAX_POINTS = 1200;
const c = new Color();
const m = new Matrix4();
const q = new Quaternion();
const s = new Vector3();
const a = new Vector3();
const b = new Vector3();

export const DBG = {
  foot: 0x9dff00,
  target: 0xffd000,
  home: 0x00d4ff,
  bone: 0xff2d87,
  joint: 0xffffff,
  chain: 0x7a3cff,
  rope: 0xff6200,
  look: 0x00e08a,
};

/** Immediate-mode debug overlay: call line/point/circle each frame between begin() and end(). */
class DebugDraw {
  root = new Object3D();
  private lines: LineSegments;
  private pos = new Float32Array(MAX_LINES * 6);
  private col = new Float32Array(MAX_LINES * 6);
  private posAttr: BufferAttribute;
  private colAttr: BufferAttribute;
  private pts: InstancedMesh;
  private nl = 0;
  private np = 0;

  constructor() {
    const g = new BufferGeometry();
    this.posAttr = new BufferAttribute(this.pos, 3).setUsage(DynamicDrawUsage);
    this.colAttr = new BufferAttribute(this.col, 3).setUsage(DynamicDrawUsage);
    g.setAttribute('position', this.posAttr);
    g.setAttribute('color', this.colAttr);
    const lm = new LineBasicNodeMaterial({ vertexColors: true, depthTest: false, transparent: true, opacity: 0.95 });
    this.lines = new LineSegments(g, lm);
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 999;

    const pm = new MeshBasicNodeMaterial({ depthTest: false, transparent: true });
    this.pts = new InstancedMesh(new OctahedronGeometry(1, 1), pm, MAX_POINTS);
    this.pts.frustumCulled = false;
    this.pts.renderOrder = 1000;
    this.pts.setColorAt(0, c.set(0xffffff));
    this.root.add(this.lines, this.pts);
    this.root.visible = false;
  }

  get on() { return app.debug; }

  begin() { this.nl = 0; this.np = 0; }

  line(p0: Vector3, p1: Vector3, color: number) {
    if (!app.debug || this.nl >= MAX_LINES) return;
    const i = this.nl++ * 6;
    c.set(color);
    this.pos[i] = p0.x; this.pos[i + 1] = p0.y; this.pos[i + 2] = p0.z;
    this.pos[i + 3] = p1.x; this.pos[i + 4] = p1.y; this.pos[i + 5] = p1.z;
    this.col[i] = this.col[i + 3] = c.r;
    this.col[i + 1] = this.col[i + 4] = c.g;
    this.col[i + 2] = this.col[i + 5] = c.b;
  }

  polyline(points: Vector3[], color: number) {
    for (let i = 0; i < points.length - 1; i++) this.line(points[i], points[i + 1], color);
  }

  point(p: Vector3, color: number, size = 0.06) {
    if (!app.debug || this.np >= MAX_POINTS) return;
    s.setScalar(size);
    m.compose(p, q, s);
    this.pts.setMatrixAt(this.np, m);
    this.pts.setColorAt(this.np, c.set(color));
    this.np++;
  }

  circle(center: Vector3, r: number, color: number, seg = 20) {
    if (!app.debug) return;
    for (let i = 0; i < seg; i++) {
      const t0 = (i / seg) * Math.PI * 2, t1 = ((i + 1) / seg) * Math.PI * 2;
      a.set(center.x + Math.cos(t0) * r, center.y, center.z + Math.sin(t0) * r);
      b.set(center.x + Math.cos(t1) * r, center.y, center.z + Math.sin(t1) * r);
      this.line(a, b, color);
    }
  }

  cross(p: Vector3, r: number, color: number) {
    a.set(p.x - r, p.y, p.z); b.set(p.x + r, p.y, p.z); this.line(a, b, color);
    a.set(p.x, p.y, p.z - r); b.set(p.x, p.y, p.z + r); this.line(a, b, color);
  }

  end() {
    this.root.visible = app.debug;
    if (!app.debug) return;
    this.lines.geometry.setDrawRange(0, this.nl * 2);
    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
    this.pts.count = this.np;
    this.pts.instanceMatrix.needsUpdate = true;
    if (this.pts.instanceColor) this.pts.instanceColor.needsUpdate = true;
  }
}

export const debug = new DebugDraw();
