import { Color, DirectionalLight, Fog, HemisphereLight, Mesh, MeshStandardNodeMaterial, PlaneGeometry, Plane, Vector3 } from 'three/webgpu';
import { color, mix, screenUV } from 'three/tsl';
import { View3D } from '../core/view';

/**
 * Studio set for the small product / lab scenes: soft gradient backdrop that matches the page's
 * --floor tone, a shadow-catching floor, cool sky fill and a warm key light (same mood as the hall).
 */
export function studio(view: View3D, opts: { floor?: number; top?: number; bottom?: number; keyPos?: Vector3; shadowSize?: number; floorMat?: MeshStandardNodeMaterial; fog?: boolean; fogColor?: number; fogNear?: number; fogFar?: number } = {}) {
  const { scene } = view;
  scene.backgroundNode = mix(color(opts.bottom ?? 0xdde3eb), color(opts.top ?? 0xf1f4f8), screenUV.y.oneMinus());
  // Seamless cyclorama: the floor fades into the backdrop instead of showing a horizon.
  if (opts.fog !== false) scene.fog = new Fog(new Color(opts.fogColor ?? 0xe3e8ee), opts.fogNear ?? 5, opts.fogFar ?? 13);
  const hemi = new HemisphereLight(0xd6e2ff, 0xc2b39f, 1.35);
  scene.add(hemi);
  const key = new DirectionalLight(0xffe2bf, 3.2);
  key.position.copy(opts.keyPos ?? new Vector3(-3, 6, 4));
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  const s = opts.shadowSize ?? 4;
  Object.assign(key.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 0.5, far: 30 });
  key.shadow.bias = -0.0005;
  key.shadow.normalBias = 0.02;
  key.shadow.radius = 4;
  const rim = new DirectionalLight(0xcfe0ff, 1.4);
  rim.position.set(4, 3, -4);
  scene.add(key, key.target, rim);
  const floorMat = opts.floorMat ?? new MeshStandardNodeMaterial({ color: opts.floor ?? 0xc9d0da, roughness: 0.85 });
  const floor = new Mesh(new PlaneGeometry(80, 80).rotateX(-Math.PI / 2), floorMat);
  floor.receiveShadow = true;
  scene.add(floor);
  return { hemi, key, rim, floor };
}

/**
 * Pointer anywhere on the page → a point on a camera-facing plane in the scene, so robots in a
 * small embedded scene can watch the mouse even when it is outside their frame.
 */
export class PagePointer {
  point = new Vector3();
  private ndc = { x: 0, y: 0 };
  private plane = new Plane();
  private tmp = new Vector3();
  active = false;
  constructor(private view: View3D, private depthPoint: Vector3) {
    window.addEventListener('pointermove', (e) => {
      const r = view.renderer.domElement.getBoundingClientRect();
      if (!r.width) return;
      this.ndc.x = ((e.clientX - r.left) / r.width) * 2 - 1;
      this.ndc.y = -((e.clientY - r.top) / r.height) * 2 + 1;
      this.active = true;
    }, { passive: true });
  }
  update(dt: number) {
    const cam = this.view.camera;
    cam.getWorldDirection(this.tmp);
    this.plane.setFromNormalAndCoplanarPoint(this.tmp.setY(0).normalize().negate(), this.depthPoint);
    this.view.ray.setFromCamera({ x: Math.max(-4, Math.min(4, this.ndc.x)), y: Math.max(-4, Math.min(4, this.ndc.y)) } as any, cam);
    if (this.view.ray.ray.intersectPlane(this.plane, this.tmp)) this.point.lerp(this.tmp, 1 - Math.exp(-dt * 12));
  }
}

/** Mark a stage as loaded, or show a readable error instead of a blank box. */
export function stageReady(el: HTMLElement, err?: unknown) {
  el.classList.add('is-ready');
  if (err) {
    console.error(err);
    const msg = document.createElement('p');
    msg.className = 'stage-error';
    msg.textContent = 'The 3D view could not start in this browser.';
    el.appendChild(msg);
  }
}
