// Picks the scripted solver for a campaign level (the E5 family bots). Levels whose lesson is "change your size"
// are solved at the size the lesson points to.
import { ChallengeRun } from '../src/core/challenges.ts';
import type { Level } from '../src/campaign/campaign.ts';
import { RIGHT } from '../e5/bots.ts';
import type { Family } from '../e5/spec.ts';

const FAMILY: Record<string, Family> = { ceilingFar: 'ceiling', distance: 'hop-distance', height: 'hop-height', hold: 'hover', touch: 'forager', top: 'silk' };
const SOLVE_SCALE: Record<string, number> = { 'high-jump': 5, 'size-limit': 1 };

export function solve(l: Level): ChallengeRun & { scale: number } {
  const scale = SOLVE_SCALE[l.def.id] ?? l.def.scale;
  const r = ChallengeRun.make(l.def, scale);
  RIGHT[FAMILY[l.def.goal.kind]](r);
  return Object.assign(r, { scale });
}
