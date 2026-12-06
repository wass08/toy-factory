import {
  NeutralToneMapping, PCFShadowMap, PerspectiveCamera, PMREMGenerator, Raycaster, RenderPipeline, Scene, Vector2,
  WebGPURenderer,
} from 'three/webgpu';
import { emissive, float, mix, mrt, normalView, output, pass, renderOutput, uniform, vec4 } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { denoise } from 'three/addons/tsl/display/DenoiseNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export type ViewOptions = {
  fov?: number;
  exposure?: number;
  shadows?: boolean;
  /** Ambient occlusion (GTAO) on the scene pass. */
  ao?: boolean;
  aoRadius?: number;
  bloom?: number;
  contrast?: number;
  maxPixelRatio?: number;
  /** Pause rendering while the container is scrolled out of view. */
  pauseOffscreen?: boolean;
  environment?: number;
  /** Field of view used when the container is taller than wide. */
  portraitFov?: number;
};

/**
 * One WebGPU canvas living inside a container element: renderer, camera, post pipeline
 * (MRT → GTAO, emissive-only bloom, tone mapping, contrast, FXAA), container-driven sizing,
 * pointer in normalised device coordinates, and a frame loop that pauses when hidden.
 */
export class View3D {
  renderer: WebGPURenderer;
  scene = new Scene();
  camera: PerspectiveCamera;
  post!: RenderPipeline;
  bloomStrength!: { value: number };
  aoStrength = uniform(1);
  contrast = uniform(1.1);
  ndc = new Vector2(10, 10);
  pointerInside = false;
  ray = new Raycaster();
  active = true;
  private onFrameCbs: ((dt: number) => void)[] = [];
  private last = performance.now();
  private ro: ResizeObserver;
  private io?: IntersectionObserver;
  private onScreen = true;

  private constructor(public container: HTMLElement, public opts: ViewOptions) {
    this.renderer = new WebGPURenderer({ antialias: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, opts.maxPixelRatio ?? 1.5));
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.toneMappingExposure = opts.exposure ?? 0.8;
    if (opts.shadows !== false) {
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = PCFShadowMap;
    }
    const c = this.renderer.domElement;
    c.style.display = 'block';
    c.style.width = '100%';
    c.style.height = '100%';
    container.appendChild(c);
    this.camera = new PerspectiveCamera(opts.fov ?? 40, 1, 0.1, 400);
    this.ro = new ResizeObserver(() => this.resize());
  }

  static async create(container: HTMLElement, opts: ViewOptions = {}) {
    const v = new View3D(container, opts);
    await v.renderer.init();
    if (opts.environment !== 0) {
      const pmrem = new PMREMGenerator(v.renderer);
      v.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      v.scene.environmentIntensity = opts.environment ?? 0.45;
    }
    v.buildPost();
    v.resize();
    v.ro.observe(container);
    v.bindPointer();
    if (opts.pauseOffscreen) {
      v.io = new IntersectionObserver((en) => { v.onScreen = en.some((e) => e.isIntersecting); }, { rootMargin: '120px' });
      v.io.observe(container);
    }
    v.renderer.setAnimationLoop(() => v.frame());
    return v;
  }

  private buildPost() {
    const { scene, camera, opts } = this;
    this.post = new RenderPipeline(this.renderer);
    const scenePass = pass(scene, camera);
    scenePass.setMRT(mrt({ output, emissive, normal: normalView }));
    const color = scenePass.getTextureNode('output');
    let lit = color.rgb;
    if (opts.ao !== false) {
      const aoPass = ao(scenePass.getTextureNode('depth'), scenePass.getTextureNode('normal'), camera);
      aoPass.resolutionScale = 0.5;
      aoPass.radius.value = opts.aoRadius ?? 0.85;
      // GTAO at half resolution is grainy (speckle on white plastic, inside boxes): denoise it.
      const aoClean = denoise(aoPass.getTextureNode(), scenePass.getTextureNode('depth'), scenePass.getTextureNode('normal'), camera);
      const occl = (aoClean as unknown as { r: ReturnType<typeof float> }).r; // swizzle exists at runtime, not in the typings
      lit = lit.mul(mix(float(1), occl.pow(1.6), this.aoStrength));
    }
    const bloomPass = bloom(scenePass.getTextureNode('emissive'), opts.bloom ?? 0.2, 0.3, 0.05);
    this.bloomStrength = bloomPass.strength;
    lit = lit.add(bloomPass.rgb);
    this.post.outputColorTransform = false;
    this.contrast.value = opts.contrast ?? 1.1;
    const graded = renderOutput(vec4(lit, 1));
    this.post.outputNode = fxaa(vec4(graded.rgb.sub(0.5).mul(this.contrast).add(0.5).clamp(0, 1), 1));
  }

  private shift = { x: 0, y: 0 };

  /**
   * Slide the rendered image by a fraction of the frame (x > 0 moves the subject right,
   * y > 0 moves it up), e.g. to keep it clear of a text card laid over the canvas.
   */
  setShift(x: number, y: number) {
    this.shift.x = x;
    this.shift.y = y;
    this.resize();
  }

  resize() {
    const r = this.container.getBoundingClientRect();
    const w = Math.round(r.width), h = Math.round(r.height);
    if (w < 2 || h < 2) return;
    this.camera.aspect = w / h;
    // Portrait screens: widen the lens so a shot framed for landscape still reads.
    if (this.opts.portraitFov) this.camera.fov = w < h ? this.opts.portraitFov : (this.opts.fov ?? 40);
    if (this.shift.x || this.shift.y) this.camera.setViewOffset(w, h, -w * this.shift.x, h * this.shift.y, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  private bindPointer() {
    const c = this.renderer.domElement;
    const set = (e: PointerEvent) => {
      const r = c.getBoundingClientRect();
      this.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    };
    c.addEventListener('pointermove', (e) => { set(e); this.pointerInside = true; });
    c.addEventListener('pointerdown', set);
    c.addEventListener('pointerleave', () => (this.pointerInside = false));
  }

  /** Ray through the pointer (call after the camera has moved). */
  pointerRay() {
    this.ray.setFromCamera(this.ndc, this.camera);
    return this.ray.ray;
  }

  onFrame(cb: (dt: number) => void) { this.onFrameCbs.push(cb); }

  /** Compile every pipeline up front so the stage does not pop in a second after it shows. */
  async warm() {
    try { await this.renderer.compileAsync(this.scene, this.camera); } catch { /* best effort */ }
  }

  /** Run the simulation callbacks without rendering (fixed 60 Hz). */
  advance(seconds: number) {
    for (let i = 0; i < Math.round(seconds * 60); i++) for (const cb of this.onFrameCbs) cb(1 / 60);
  }

  private frame() {
    const c = this.renderer.domElement;
    if (!this.active || !this.onScreen || document.hidden || !c.clientWidth || !c.clientHeight || !c.width) {
      this.last = performance.now();
      return;
    }
    const now = performance.now();
    const dt = Math.min((now - this.last) / 1000, 1 / 20);
    this.last = now;
    for (const cb of this.onFrameCbs) cb(dt);
    this.post.render();
  }

  /** Move the canvas into another container (e.g. switching page layouts). */
  mount(container: HTMLElement) {
    if (container === this.container) return;
    this.ro.unobserve(this.container);
    this.io?.unobserve(this.container);
    this.container = container;
    container.appendChild(this.renderer.domElement);
    this.ro.observe(container);
    this.io?.observe(container);
    this.resize();
  }
}

/** Wait (briefly) for the webfonts used on canvas-drawn signs and labels. */
export function fontsReady() {
  return Promise.race([
    Promise.all([
      document.fonts.load('700 64px "Space Grotesk"'),
      document.fonts.load('500 32px "Space Grotesk"'),
    ]),
    new Promise((r) => setTimeout(r, 1500)),
  ]);
}
