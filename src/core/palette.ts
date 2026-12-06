/*
 * Machines and robots get the brightest white; the floor is warm polished concrete (mid grey),
 * the walls a cool light grey, the roof darker so it frames the scene. No pure black anywhere: darks are navy / charcoal.
 */
export const C = {
  // Machines & robots (brightest)
  white: 0xf4f6f9,
  snow: 0xfafbfd,
  panel: 0xe4e9ef,
  // Building
  floor: 0x8f8a82,
  floorLight: 0xa49e95,
  floorLine: 0x77726b,
  wall: 0xc0c5cc,
  wallLow: 0xaeb9c8,
  ceiling: 0x5d6573,
  beam: 0x454c59,
  structure: 0x9ea9b9,
  // Darks
  steel: 0xa9b2bf,
  graphite: 0x374157,
  ink: 0x1e2638,
  rubber: 0x2c3346,
  // Vibrant accents
  pink: 0xff2d87,
  cyan: 0x00d4ff,
  lime: 0x9dff00,
  yellow: 0xffd000,
  orange: 0xff6200,
  violet: 0x7a3cff,
  red: 0xff2b3a,
  green: 0x00e08a,
} as const;

/** Toy paint colors, cycled along the line. */
export const PAINTS = [C.pink, C.cyan, C.lime, C.yellow, C.orange, C.violet];
