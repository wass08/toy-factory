import { Vector3 } from 'three/webgpu';
import { uniform } from 'three/tsl';

/** 0 = day (light theme), 1 = night. Animated, so every TSL material can blend on it. */
export const themeU = uniform(0);
/** 0/1, Christmas re-skin of the last station. */
export const xmasU = uniform(0);

export const app = {
  night: false,
  debug: false,
  christmas: false,
  theme: 0,
  time: 0,
  /** World point under the cursor (on the floor / belt plane). */
  cursor: new Vector3(4, 1, 6),
  cursorOnScreen: false,
};
