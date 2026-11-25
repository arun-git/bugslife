// E5: challenge specs as plain JSON -> ChallengeDef. Touches no physics; reuses the existing runner and analyser.
import type { ChallengeDef, Goal } from '../src/core/challenges.ts';
import type { SpawnSurface } from '../src/core/world.ts';
import { MATERIALS, splitSeg } from '../src/core/terrain.ts';
import type { MaterialName } from '../src/core/terrain.ts';
import { SPECIES } from '../src/core/bug.ts';

export type Family = 'ceiling' | 'hop-distance' | 'hop-height' | 'hover' | 'forager' | 'silk';
export interface ChallengeSpec {
  id: string; family: Family; title: string; brief: string; lesson: string;
  species: string; scale: number; spawn: SpawnSurface; along: number; floor?: MaterialName;
  noWalk?: boolean; touchOnly?: boolean; timeLimit: number; goal: Goal;
  segMats?: { seg: number; mat: MaterialName }[];                          // recolour a whole wall/floor/ceiling
  patches?: { seg: number; u0: number; u1: number; mat: MaterialName }[];  // applied in order (splitSeg appends segments)
}
const FAMILIES = ['ceiling', 'hop-distance', 'hop-height', 'hover', 'forager', 'silk'];
const GOALS = ['ceilingFar', 'distance', 'height', 'hold', 'touch', 'top'];

/** Strict structural validation: an LLM-written spec must not be able to crash the runner or reference unknown names. */
export function checkSpec(s: any): string[] {
  const e: string[] = [];
  const num = (k: string, lo: number, hi: number) => { if (typeof s[k] !== 'number' || !(s[k] >= lo && s[k] <= hi)) e.push(`${k} must be a number in [${lo}, ${hi}]`); };
  if (typeof s.id !== 'string' || !/^[a-z0-9-]+$/.test(s.id)) e.push('id must be kebab-case');
  if (!FAMILIES.includes(s.family)) e.push('unknown family');
  for (const k of ['title', 'brief', 'lesson']) if (typeof s[k] !== 'string' || s[k].length < 10) e.push(`${k} missing`);
  if (!(s.species in SPECIES)) e.push('unknown species');
  if (!['floor', 'ceiling', 'left', 'right'].includes(s.spawn)) e.push('bad spawn');
  num('scale', 0.1, 100); num('along', 0, 1); num('timeLimit', 1, 300);
  if (s.floor !== undefined && !(s.floor in MATERIALS)) e.push('unknown floor material');
  if (!s.goal || !GOALS.includes(s.goal.kind)) e.push('bad goal kind');
  for (const p of [...(s.segMats ?? []), ...(s.patches ?? [])]) {
    if (!(p.mat in MATERIALS)) e.push(`unknown material ${p.mat}`);
    if (!Number.isInteger(p.seg) || p.seg < 0 || p.seg > 3 + 2 * (s.patches?.length ?? 0)) e.push('bad seg index');
    if ('u0' in p && !(p.u0 >= 0 && p.u1 > p.u0 && p.u1 <= 1)) e.push('bad patch range');
  }
  return e;
}

export function toDef(s: ChallengeSpec): ChallengeDef {
  const { segMats, patches, family: _f, ...rest } = s;
  return { ...rest, setup: w => {
    for (const m of segMats ?? []) w.segs[m.seg].mat = MATERIALS[m.mat];
    for (const p of patches ?? []) splitSeg(w.segs, p.seg, p.u0, p.u1, MATERIALS[p.mat]);
  } };
}
