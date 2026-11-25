import { nearest } from '../terrain.ts';
import { wrapAngle } from '../vec.ts';
import type { StepCtx } from '../world.ts';

/** Self-righting reflex. A hard landing can leave the bug on its back with its pads facing away from the
 *  floor; real insects flip over with legs and wings (it costs them time). After RIGHT_DELAY seconds of lying
 *  on a surface with no pad attached, a critically-damped torque (omega_n = 15 rad/s) turns the pads toward it.
 *  Never active while gripping or in free flight, so it cannot cheat a jump. */
export const RIGHT_DELAY = 0.3;
const WN = 15;

export function rightStep(ctx: StepCtx) {
  const { bug, world, dt } = ctx;
  if (bug.pads.some(p => p.attached) || world.jump.charging || world.flight.on) { world.ungrip = 0; return; }
  const h = nearest(world.segs, bug.pos, 0.6 * bug.L);
  if (!h) { world.ungrip = 0; return; }
  world.ungrip += dt;
  if (world.ungrip < RIGHT_DELAY) return;
  const target = Math.atan2(h.n.y, h.n.x) - Math.PI / 2;      // local +y (the bug's back) along the surface normal
  const err = wrapAngle(target - bug.theta);
  bug.torque += bug.I * (WN * WN * err - 2 * WN * bug.omega);
}
