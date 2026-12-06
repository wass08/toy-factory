import { CanvasTexture, Group, Mesh, MeshStandardNodeMaterial, PlaneGeometry, SRGBColorSpace } from 'three/webgpu';
import { color, float, mix, texture } from 'three/tsl';
import { themeU } from './state';
import { mk, rbox } from './geo';
import { M } from './materials';

export const FONT = '"Space Grotesk", ui-sans-serif, system-ui, -apple-system, sans-serif';

const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

export type SignSpec = { num: string; title: string; sub: string; accent: number };

/**
 * Two canvases: a color map (white panel, vibrant number block, dark text) and an emissive mask
 * (only the block and lettering) so the panel goes dark at night while the lettering glows.
 */
function paintSign(spec: SignSpec, W = 1024, H = 300) {
  const make = () => {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    return [c, c.getContext('2d')!] as const;
  };
  const [cc, g] = make();
  const [ec, e] = make();
  const pad = 18, block = H - pad * 2;
  const accent = hex(spec.accent);

  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, W, H);
  e.fillStyle = '#000'; e.fillRect(0, 0, W, H);

  for (const [ctx, fill] of [[g, accent], [e, accent]] as const) {
    ctx.fillStyle = fill;
    roundRect(ctx, pad, pad, block, block, 24); ctx.fill();
  }
  for (const ctx of [g, e]) {
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${block * 0.56}px ${FONT}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(spec.num, pad + block / 2, pad + block / 2 + 6);
  }
  const tx = pad * 2 + block + 18;
  let size = 82;
  g.font = `700 ${size}px ${FONT}`;
  while (g.measureText(spec.title).width > W - tx - 30 && size > 40) { size -= 2; g.font = `700 ${size}px ${FONT}`; }
  for (const [ctx, col, sub] of [[g, '#1e2638', '#7b8494'], [e, '#e8f0ff', '#6c7590']] as const) {
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = col; ctx.font = `700 ${size}px ${FONT}`;
    ctx.fillText(spec.title, tx, H * 0.53);
    ctx.fillStyle = sub; ctx.font = `500 40px ${FONT}`;
    ctx.fillText(spec.sub.toUpperCase(), tx + 2, H * 0.53 + 62);
  }
  const ct = new CanvasTexture(cc); ct.colorSpace = SRGBColorSpace; ct.anisotropy = 8;
  const et = new CanvasTexture(ec); et.colorSpace = SRGBColorSpace; et.anisotropy = 8;
  return { ct, et };
}

function signMaterial(spec: SignSpec) {
  const { ct, et } = paintSign(spec);
  const m = new MeshStandardNodeMaterial({ roughness: 0.4 });
  m.colorNode = texture(ct);
  m.emissiveNode = texture(et).rgb.mul(mix(float(0.18), float(1.25), themeU));
  return m;
}

export class Sign extends Group {
  face: Mesh;
  constructor(spec: SignSpec, public w = 3.4) {
    super();
    const h = w * (300 / 1024);
    mk(rbox(w + 0.08, h + 0.08, 0.08, 0.05), M.white, this, 0, 0, -0.045);
    this.face = new Mesh(new PlaneGeometry(w, h), signMaterial(spec));
    this.add(this.face);
  }
  setSpec(spec: SignSpec) {
    this.face.material = signMaterial(spec);
  }
}

/*
 * Brand marks, drawn from the same vector paths as the website logo:
 * - the WAWA wordmark (four solid shapes, 640 × 160 units),
 * - the W mark (white W in an indigo rounded square, 64 × 64 units).
 */
export const BRAND = { indigo: '#615fff', navy: '#1e2638' };
const WORDMARK = [
  new Path2D('M10 4H195L145 160 103 98 62 160Z'),
  new Path2D('M250 2 330 158H172Z'),
  new Path2D('M310 4H492L441 160 400 98 359 160Z'),
  new Path2D('M550 2 632 158H470Z'),
];
const W_MARK = new Path2D('M11 15H53L41.6 50 32.1 36 22.8 50Z');

/** WAWA wordmark with its top-left at (x, y), `h` pixels tall. Returns the drawn width. */
function drawWordmark(ctx: CanvasRenderingContext2D, x: number, y: number, h: number, fill: string) {
  const k = h / 160;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(k, k);
  ctx.fillStyle = fill;
  for (const p of WORDMARK) ctx.fill(p);
  ctx.restore();
  return 640 * k;
}

/** The W mark: indigo rounded square with the white W, `size` pixels square. */
function drawMark(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, fill = BRAND.indigo, ink = '#ffffff') {
  const k = size / 64;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(k, k);
  ctx.fillStyle = fill;
  roundRect(ctx, 0, 0, 64, 64, 14); ctx.fill();
  ctx.fillStyle = ink;
  ctx.fill(W_MARK);
  ctx.restore();
}

/** Spaced capitals (canvas letterSpacing where supported, hair spaces otherwise). */
function spaced(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, em: number) {
  const c = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
  if ('letterSpacing' in c) {
    c.letterSpacing = `${em}em`;
    ctx.fillText(text, x, y);
    c.letterSpacing = '0px';
  } else ctx.fillText(text.split('').join(String.fromCharCode(8202)), x, y);
}

/**
 * Back-wall title, laid out like the site header: WAWA wordmark | INDUSTRIES (brand indigo),
 * with a small subtitle underneath. The emissive copy makes it neon at night.
 */
export function wallTitleMaterial(_title: string, sub: string) {
  const W = 2048, H = 300;
  const mkc = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return [c, c.getContext('2d')!] as const; };
  const [cc, g] = mkc();
  const [ec, e] = mkc();
  e.fillStyle = '#000'; e.fillRect(0, 0, W, H);
  const markH = 150, gap = 46, ind = 92;
  g.font = `700 ${ind}px ${FONT}`;
  (g as any).letterSpacing = '0.22em';
  const indW = g.measureText('INDUSTRIES').width;
  (g as any).letterSpacing = '0px';
  const total = 640 * (markH / 160) + gap * 2 + 6 + indW;
  for (const [ctx, ink, accent, rule, s] of [
    [g, BRAND.navy, BRAND.indigo, '#8e98a8', '#6f7a8c'],
    [e, '#ffffff', '#8f8dff', '#000000', '#5a6a90'],
  ] as const) {
    let x = (W - total) / 2;
    const top = 30;
    x += drawWordmark(ctx, x, top, markH, ink) + gap;
    ctx.fillStyle = rule;
    ctx.fillRect(x, top + 8, 6, markH - 16);
    x += 6 + gap;
    ctx.fillStyle = accent;
    ctx.font = `700 ${ind}px ${FONT}`;
    ctx.textBaseline = 'middle';
    spaced(ctx, 'INDUSTRIES', x, top + markH / 2 + 4, 0.22);
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = s; ctx.font = `500 40px ${FONT}`;
    ctx.textAlign = 'center';
    spaced(ctx, sub.toUpperCase(), W / 2, 270, 0.12);
    ctx.textAlign = 'left';
  }
  const ct = new CanvasTexture(cc); ct.colorSpace = SRGBColorSpace; ct.anisotropy = 8;
  const et = new CanvasTexture(ec); et.colorSpace = SRGBColorSpace;
  // Cut-out (alpha test) rather than blended: empty canvas areas leave no trace on the wall.
  const m = new MeshStandardNodeMaterial({ transparent: true, alphaTest: 0.35, roughness: 0.5 });
  m.colorNode = texture(ct);
  m.opacityNode = texture(ct).a;
  m.emissiveNode = texture(et).rgb.mul(mix(float(0.0), float(1.0), themeU)).add(color(0x000000));
  return { mat: m, aspect: W / H };
}

/** The bare W (no square), `w` pixels wide, centred on (cx, cy). */
function drawW(ctx: CanvasRenderingContext2D, cx: number, cy: number, w: number, fill: string) {
  const k = w / 42; // the W spans x 11…53, y 15…50 in the mark's 64-unit grid
  ctx.save();
  ctx.translate(cx - 32 * k, cy - 32.5 * k);
  ctx.scale(k, k);
  ctx.fillStyle = fill;
  ctx.fill(W_MARK);
  ctx.restore();
}

/**
 * Wawabot retail box prints (one brand colour, white, navy):
 * front = wordmark, die-cut window (transparent), product name; sides = indigo with a big white W;
 * back = wordmark. Pixel sizes follow the box faces (0.98 × 1.28 front, 0.84 × 1.28 sides).
 */
export function boxTextures() {
  const tex = (c: HTMLCanvasElement) => { const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace; t.anisotropy = 8; return t; };
  const canvas = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')!] as const; };
  const paper = '#f7f8fb';

  // Front
  const FW = 512, FH = 669;
  const [fc, f] = canvas(FW, FH);
  f.fillStyle = paper; f.fillRect(0, 0, FW, FH);
  drawWordmark(f, (FW - 150) / 2, 34, 150 / 4, BRAND.navy);
  const win = { x: 60, y: 104, w: FW - 120, h: 392, r: 64 };
  f.lineWidth = 8; f.strokeStyle = BRAND.indigo;
  roundRect(f, win.x - 4, win.y - 4, win.w + 8, win.h + 8, win.r + 4); f.stroke();
  f.save();
  f.globalCompositeOperation = 'destination-out';
  roundRect(f, win.x, win.y, win.w, win.h, win.r); f.fill();
  f.restore();
  f.textAlign = 'center';
  f.fillStyle = BRAND.indigo; f.font = `700 64px ${FONT}`;
  f.fillText('Wawabot', FW / 2, 572);
  f.fillStyle = BRAND.navy; f.font = `500 17px ${FONT}`;
  spaced(f, 'THE DESK ROBOT THAT LOOKS BACK', FW / 2 + 2, 612, 0.14);
  f.fillStyle = '#8a93a3'; f.font = `500 14px ${FONT}`;
  spaced(f, 'NO KEYFRAMES INSIDE', FW / 2 + 2, 640, 0.18);

  // Sides
  const SW = 440, SH = 670;
  const [sc, sd] = canvas(SW, SH);
  sd.fillStyle = BRAND.indigo; sd.fillRect(0, 0, SW, SH);
  drawW(sd, SW / 2, 300, 250, '#ffffff');
  drawWordmark(sd, (SW - 128) / 2, 560, 32, '#ffffff');
  sd.fillStyle = 'rgba(255,255,255,0.75)'; sd.font = `700 13px ${FONT}`; sd.textAlign = 'center';
  spaced(sd, 'INDUSTRIES', SW / 2 + 2, 618, 0.3);

  // Back
  const [bc, b] = canvas(FW, FH);
  b.fillStyle = paper; b.fillRect(0, 0, FW, FH);
  drawWordmark(b, (FW - 240) / 2, 250, 60, BRAND.navy);
  b.fillStyle = BRAND.indigo; b.font = `700 22px ${FONT}`; b.textAlign = 'center';
  spaced(b, 'INDUSTRIES', FW / 2 + 3, 360, 0.3);
  b.fillStyle = '#8a93a3'; b.font = `500 15px ${FONT}`;
  spaced(b, 'BUILT ON LINE 01', FW / 2 + 2, 600, 0.18);

  return { front: tex(fc), side: tex(sc), back: tex(bc), window: { u0: win.x / FW, u1: (win.x + win.w) / FW, v0: 1 - (win.y + win.h) / FH, v1: 1 - win.y / FH } };
}
