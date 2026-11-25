// Scripted solvers (right) and deliberately wrong strategies per family. Right bots are the ones in tests/headless.ts,
// parameterised only by the spec; none reads the answer from the physics.
import type { InputFrame } from '../src/core/world.ts';
import { EMPTY_INPUT } from '../src/core/world.ts';
import type { ChallengeRun } from '../src/core/challenges.ts';
import type { ChallengeSpec, Family } from './spec.ts';

const DT = 1 / 480;
const keys = (...k: string[]): InputFrame => ({ ...EMPTY_INPUT, held: new Set(k), edges: [] });
const V_EDGE: InputFrame = { ...EMPTY_INPUT, held: new Set(), edges: [{ type: 'down', code: 'KeyV' }] };
const tick = (r: ChallengeRun, f: InputFrame) => { r.world.step(DT, f); r.update(DT); };
const running = (r: ChallengeRun) => r.status === 'running' && r.world.t < r.def.timeLimit + 1;

function ceilingBot(r: ChallengeRun) {
  const w = r.world, L = w.bug.L;
  while (running(r)) {
    const b = w.bug; let k: string[];
    if (b.pos.y > w.H - 8 * L) k = b.pos.x < 6 * L ? ['KeyW', 'KeyD'] : ['KeyD'];
    else if (b.pos.x < 2 * L && b.pos.y > 2 * L) k = ['KeyW'];
    else k = ['KeyA', 'KeyW'];
    tick(r, keys(...k));
  }
}
function hopBot(r: ChallengeRun, elev: number) {
  const w = r.world; let charging = false, tc = 0;
  while (running(r)) {
    const b = w.bug, a = elev * Math.PI / 180;
    const mouse = { x: b.pos.x + Math.cos(a), y: b.pos.y + Math.sin(a), down: false };
    let edges: InputFrame['edges'] = []; const held = new Set<string>();
    if (!charging && b.pads.some(p => p.attached) && !w.jump.airborne && w.t > 0.3) { edges = [{ type: 'down', code: 'Space' }]; charging = true; tc = 0; }
    else if (charging) { tc += DT; held.add('Space'); if (tc > 0.82) { edges = [{ type: 'up', code: 'Space' }]; charging = false; held.delete('Space'); } }
    tick(r, { held, edges, mouse });
  }
}
function hoverBot(r: ChallengeRun, climb: boolean) {
  const g = r.def.goal as { y: number };
  let first = true;
  while (running(r)) {
    tick(r, first ? V_EDGE : (climb && r.world.bug.pos.y < g.y + 0.01 ? keys('KeyW') : EMPTY_INPUT)); first = false;
  }
}
function forage(r: ChallengeRun, side: 'right' | 'left' | 'floor') {
  const w = r.world, L = w.bug.L;
  while (running(r)) {
    const b = w.bug; let k: string[];
    if (side === 'floor') k = ['KeyD'];
    else if (side === 'right') k = (b.pos.y > 2 * L && b.pos.x > w.W - 2 * L) ? ['KeyW'] : ['KeyD', 'KeyW'];
    else k = (b.pos.y > 2 * L && b.pos.x < 2 * L) ? ['KeyW'] : ['KeyA', 'KeyW'];
    tick(r, keys(...k));
  }
}
function silkBot(r: ChallengeRun) {
  const w = r.world, L = w.bug.L; let fired = false;
  while (running(r)) {
    const b = w.bug; let edges: InputFrame['edges'] = [];
    if (!fired && w.t > 0.3) { edges = [{ type: 'down', code: 'Mouse2' }]; fired = true; }
    tick(r, { held: new Set(['KeyQ']), edges, mouse: { x: b.pos.x, y: b.pos.y + 100 * L, down: false } });
  }
}
const walk = (r: ChallengeRun, ...k: string[]) => { while (running(r)) tick(r, keys(...k)); };

export type Bot = (r: ChallengeRun) => void;
export const RIGHT: Record<Family, Bot> = {
  'ceiling': ceilingBot, 'hop-distance': r => hopBot(r, 10), 'hop-height': r => hopBot(r, 90),
  'hover': r => hoverBot(r, true), 'forager': r => forage(r, 'right'), 'silk': silkBot,
};
export const WRONG: Record<Family, { name: string; bot: Bot }> = {
  'ceiling': { name: 'pace the floor', bot: r => walk(r, 'KeyD') },
  'hop-distance': { name: 'straight-up hops', bot: r => hopBot(r, 89) },
  'hop-height': { name: 'flat 25° hops', bot: r => hopBot(r, 25) },
  'hover': { name: 'wings on, never climb', bot: r => hoverBot(r, false) },
  'forager': { name: 'left wall (dust decoy)', bot: r => forage(r, 'left') },
  'silk': { name: 'walk up the dusty wall', bot: r => walk(r, 'KeyD', 'KeyW') },
};
export const IDLE: Bot = r => { while (running(r)) tick(r, EMPTY_INPUT); };
export type { ChallengeSpec };
