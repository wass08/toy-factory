/**
 * The six techniques, in the order the line (and the video) teaches them.
 * Factory station numbers and lab lesson numbers are the same thing, so the
 * tour, the signs, the lab and the video chapters all line up.
 *
 * name: what you see (friendly). tech: the term to search for.
 */
export type TechId = 'spring' | 'twobone' | 'fabrik' | 'lookat' | 'rope' | 'gait';

export const TECH: Record<TechId, { num: string; name: string; tech: string; color: string }> = {
  spring: { num: '01', name: 'Bounce & Settle', tech: 'Damped spring', color: 'c-pink' },
  twobone: { num: '02', name: 'Reaching Arm', tech: 'Two-bone IK', color: 'c-cyan' },
  fabrik: { num: '03', name: 'Tentacle Arm', tech: 'FABRIK', color: 'c-purple' },
  lookat: { num: '04', name: 'Head Tracking', tech: 'Look-at', color: 'c-yellow' },
  rope: { num: '05', name: 'Swinging Rope', tech: 'Verlet rope', color: 'c-orange' },
  gait: { num: '06', name: 'Walking Carrier', tech: 'Chain & gait', color: 'c-lime' },
};

export const TECH_ORDER: TechId[] = ['spring', 'twobone', 'fabrik', 'lookat', 'rope', 'gait'];
