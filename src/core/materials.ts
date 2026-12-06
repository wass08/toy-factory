import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import { color, float, mix, positionWorld, fract, step, sin, time, hash, floor } from 'three/tsl';
import { themeU } from './state';
import { C } from './palette';

export function plastic(hex: number, roughness = 0.38, metalness = 0) {
  return new MeshStandardNodeMaterial({ color: hex, roughness, metalness });
}

/** Glossy clear-coated shell, the "toy" look for robot bodies. */
export function shell(hex: number = C.snow) {
  return new MeshPhysicalNodeMaterial({ color: hex, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.12 });
}

/** Emissive accent: lit a little by day so labels pop, glows hard at night (picked up by bloom). */
export function glow(hex: number, day = 0.45, night = 3.2) {
  const m = new MeshStandardNodeMaterial({ color: hex, roughness: 0.35 });
  m.emissiveNode = color(hex).mul(mix(float(day), float(night), themeU));
  return m;
}

/** Yellow/graphite hazard stripes in world space. */
export function hazard(a: number = 0xd2b257, b: number = 0x5a6274, freq = 2.2) {
  // Muted ochre / slate: still reads as "safety", without pulling the eye to the frame edges.
  const m = new MeshStandardNodeMaterial({ roughness: 0.55 });
  const s = step(0.5, fract(positionWorld.x.add(positionWorld.z).mul(freq)));
  m.colorNode = mix(color(a), color(b), s);
  m.emissiveNode = color(a).mul(float(1).sub(s)).mul(themeU.mul(0.12));
  return m;
}

/** Twinkling bulb material: phase comes from world position so one material serves many bulbs. */
export function twinkle(hex: number, speed = 3, night = 5) {
  const m = new MeshStandardNodeMaterial({ color: hex, roughness: 0.3 });
  const phase = hash(floor(positionWorld.x.mul(7)).add(floor(positionWorld.z.mul(7)).mul(13))).mul(6.283);
  const pulse = sin(time.mul(speed).add(phase)).mul(0.5).add(0.5);
  m.emissiveNode = color(hex).mul(pulse.mul(mix(float(1.2), float(night), themeU)).add(0.15));
  return m;
}

export const M = {
  white: plastic(C.white, 0.34),
  shell: shell(),
  panel: plastic(C.panel, 0.55),
  steel: plastic(C.steel, 0.32, 0.65),
  graphite: plastic(C.graphite, 0.45, 0.25),
  ink: plastic(C.ink, 0.2, 0.1),
  rubber: plastic(C.rubber, 0.85),
  pink: plastic(C.pink, 0.32),
  cyan: plastic(C.cyan, 0.32),
  lime: plastic(C.lime, 0.32),
  yellow: plastic(C.yellow, 0.32),
  orange: plastic(C.orange, 0.32),
  violet: plastic(C.violet, 0.32),
  glowCyan: glow(C.cyan, 0.6, 1.3),
  glowPink: glow(C.pink, 0.6, 1.5),
  glowLime: glow(C.lime, 0.6, 1.6),
  glowYellow: glow(C.yellow, 0.6, 1.6),
  glowViolet: glow(C.violet, 0.6, 2.0),
  glowOrange: glow(C.orange, 0.6, 1.6),
  glowRed: glow(C.red, 0.8, 2.6),
  eye: glow(C.cyan, 1.4, 3.6),
  eyePink: glow(C.pink, 1.4, 3.6),
  hazard: hazard(),
};
