import { Vector3 } from 'three/webgpu';

/**
 * Analytic two-bone IK in a plane (law of cosines).
 * x = horizontal reach, y = vertical offset, from the root joint.
 * Returns the root angle (from horizontal) and the relative bend at the middle joint.
 * bendUp = true keeps the elbow/knee above the line root→target.
 */
export function solveTwoBone(L1: number, L2: number, x: number, y: number, bendUp = true) {
  const d = Math.min(Math.max(Math.hypot(x, y), Math.abs(L1 - L2) + 1e-4), L1 + L2 - 1e-4);
  const theta = Math.atan2(y, x);
  const alpha = Math.acos(Math.min(1, Math.max(-1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d))));
  const beta = Math.acos(Math.min(1, Math.max(-1, (L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2))));
  return bendUp
    ? { a1: theta + alpha, a2: -(Math.PI - beta) }
    : { a1: theta - alpha, a2: Math.PI - beta };
}

const dir = new Vector3();
const root = new Vector3();

/**
 * FABRIK (Forward And Backward Reaching IK). Mutates `points` in place.
 * points[0] is the fixed root, lengths[i] is the distance between points[i] and points[i+1].
 */
export function solveFabrik(points: Vector3[], lengths: number[], target: Vector3, iterations = 12, tolerance = 1e-3) {
  const n = points.length;
  root.copy(points[0]);
  let total = 0;
  for (const l of lengths) total += l;

  if (root.distanceTo(target) >= total) {
    for (let i = 0; i < n - 1; i++) {
      dir.subVectors(target, points[i]).normalize();
      points[i + 1].copy(points[i]).addScaledVector(dir, lengths[i]);
    }
    return false;
  }

  for (let it = 0; it < iterations; it++) {
    // Backward: pin the end on the target, walk to the root.
    points[n - 1].copy(target);
    for (let i = n - 2; i >= 0; i--) {
      dir.subVectors(points[i], points[i + 1]).normalize();
      points[i].copy(points[i + 1]).addScaledVector(dir, lengths[i]);
    }
    // Forward: pin the root back, walk to the end.
    points[0].copy(root);
    for (let i = 0; i < n - 1; i++) {
      dir.subVectors(points[i + 1], points[i]).normalize();
      points[i + 1].copy(points[i]).addScaledVector(dir, lengths[i]);
    }
    if (points[n - 1].distanceToSquared(target) < tolerance * tolerance) break;
  }
  return true;
}
