// The campaign: the six built-in challenges plus the bot-validated E5 specs, grouped into chapters by trait and
// ordered by difficulty. Pure data + scoring, no DOM, so tests and scripts can import it.
import { CHALLENGES } from '../core/challenges.ts';
import type { ChallengeDef } from '../core/challenges.ts';
import { toDef } from '../../e5/spec.ts';
import type { ChallengeSpec } from '../../e5/spec.ts';
import ceilFar from '../../e5/accepted/ceil-far.json' with { type: 'json' };
import ceilPatient from '../../e5/accepted/ceil-patient.json' with { type: 'json' };
import ceilShortHop from '../../e5/accepted/ceil-short-hop.json' with { type: 'json' };
import ceilSmallAnt from '../../e5/accepted/ceil-small-ant.json' with { type: 'json' };
import dustShort from '../../e5/accepted/dust-short.json' with { type: 'json' };
import dustSprint from '../../e5/accepted/dust-sprint.json' with { type: 'json' };
import forageHigh from '../../e5/accepted/forage-high.json' with { type: 'json' };
import forageLow from '../../e5/accepted/forage-low.json' with { type: 'json' };
import hoverX1 from '../../e5/accepted/hover-x1.json' with { type: 'json' };
import hoverX2 from '../../e5/accepted/hover-x2.json' with { type: 'json' };
import hoverX4 from '../../e5/accepted/hover-x4.json' with { type: 'json' };
import hoverX6 from '../../e5/accepted/hover-x6.json' with { type: 'json' };
import jumpLow from '../../e5/accepted/jump-low.json' with { type: 'json' };
import jumpX2 from '../../e5/accepted/jump-x2.json' with { type: 'json' };
import silkX10 from '../../e5/accepted/silk-x10.json' with { type: 'json' };
// Not used: e5 dust-standard, forage-mid and silk-x1 are the same setups as built-in challenges 2, 5 and 6.

const builtin = (id: string, over: Partial<ChallengeDef> = {}): ChallengeDef => {
  const d = CHALLENGES.find(c => c.id === id)!;
  return { ...d, title: d.title.replace(/^\d+ · /, ''), ...over };
};
const spec = (s: unknown) => toDef(s as ChallengeSpec);

export interface Level {
  def: ChallengeDef;
  /** Scale slider allowed (the lesson IS changing size). Otherwise the level runs at def.scale. */
  allowScale?: boolean;
  /** Time for ★★★ in seconds: 1.5x the scripted solver's time, rounded up (see scripts/campaign-pars.ts). */
  par3: number;
}
export interface Chapter { id: string; title: string; trait: string; levels: Level[] }

// par3 values come from `npm run pars` (scripted solver time x1.5, at least +3 s, capped at the time limit). tests/headless.ts checks the solver still beats each one.
export const CHAPTERS: Chapter[] = [
  { id: 'climb', title: 'Climb', trait: 'Wall and ceiling grip: peel vs shear, size vs safety factor', levels: [
    { def: spec(ceilSmallAnt), par3: 22 },
    { def: spec(ceilShortHop), par3: 26 },
    { def: builtin('ceiling-crossing'), par3: 29 },
    { def: spec(ceilFar), par3: 28 },
    { def: spec(ceilPatient), par3: 32 },
  ] },
  { id: 'jump', title: 'Jump', trait: 'Spring energy, drag and the friction cone', levels: [
    { def: spec(jumpLow), par3: 5 },
    { def: spec(jumpX2), par3: 5 },
    { def: spec(dustShort), par3: 9 },
    { def: builtin('dusty-hopper'), par3: 11 },
    { def: spec(dustSprint), par3: 8 },
    { def: builtin('high-jump'), allowScale: true, par3: 5 },
  ] },
  { id: 'fly', title: 'Fly', trait: 'Hover power, wing-beat frequency and the size limit', levels: [
    { def: spec(hoverX1), par3: 7 },
    { def: spec(hoverX2), par3: 8 },
    { def: spec(hoverX4), par3: 8 },
    { def: spec(hoverX6), par3: 8 },
    { def: builtin('size-limit'), allowScale: true, par3: 8 },
  ] },
  { id: 'sense', title: 'Feel', trait: 'Antennae: sensing range against speed', levels: [
    { def: spec(forageLow), par3: 13 },
    { def: builtin('blind-forager'), par3: 20 },
    { def: spec(forageHigh), par3: 20 },
  ] },
  { id: 'silk', title: 'Silk', trait: 'Thread strength (L²) against body weight (L³)', levels: [
    { def: builtin('silk-ladder', { brief: 'Both walls are dusty, so the ant cannot climb. Right-click to shoot silk at the ceiling (click again to cut), hold Q to reel in, C to pay out. Reach the top.' }), par3: 36 },
    { def: spec(silkX10), par3: 36 },
  ] },
];

export const LEVELS: Level[] = CHAPTERS.flatMap(c => c.levels);
export const findLevel = (id: string) => LEVELS.find(l => l.def.id === id);
export const chapterOf = (id: string) => CHAPTERS.find(c => c.levels.some(l => l.def.id === id))!;
/** "2-3" style label. */
export function levelCode(id: string) {
  const ci = CHAPTERS.findIndex(c => c.levels.some(l => l.def.id === id));
  return `${ci + 1}-${CHAPTERS[ci].levels.findIndex(l => l.def.id === id) + 1}`;
}
export const nextLevel = (id: string): Level | undefined => LEVELS[LEVELS.findIndex(l => l.def.id === id) + 1];

/** ★ = goal reached, ★★ = within halfway between par and the time limit, ★★★ = within par. */
export function par2(l: Level) { return Math.round((l.par3 + l.def.timeLimit) / 2); }
export function starsFor(l: Level, t: number): 1 | 2 | 3 { return t <= l.par3 ? 3 : t <= par2(l) ? 2 : 1; }

export type Progress = Record<string, { stars: number; best: number }>;
/** Records a win; returns true if it improved the stored result. */
export function record(p: Progress, l: Level, t: number): boolean {
  const s = starsFor(l, t), old = p[l.def.id];
  if (old && old.stars >= s && old.best <= t) return false;
  p[l.def.id] = { stars: Math.max(s, old?.stars ?? 0), best: Math.min(t, old?.best ?? Infinity) };
  return true;
}
/** The first level of each chapter is open; every other level opens when the one before it is won. */
export function unlocked(p: Progress, id: string): boolean {
  const c = chapterOf(id), i = c.levels.findIndex(l => l.def.id === id);
  return i === 0 || !!p[c.levels[i - 1].def.id];
}
