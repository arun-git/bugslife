// E1 environment server: a batch of Challenge-style envs behind a JSON-lines stdio protocol.
// One Node process hosts N independent worlds so IPC cost is paid once per batch step, not per env.
//
// Protocol (one JSON object per line, one reply per line):
//   -> {"cmd":"init","challenge":"ceiling-crossing","n":16,"repeat":8,"scale":1}
//   <- {"ok":true,"obsDim":14,"nActions":9,"dt":0.0020833,"maxSteps":N}
//   -> {"cmd":"reset","scale":1.5}                     (optional scale override; all envs)
//   <- {"obs":[[...]*n]}
//   -> {"cmd":"step","actions":[0..8]*n}
//   <- {"obs":[...],"rew":[...],"term":[0|1],"trunc":[0|1],"info":[{"status","t","progress","reason"}|null]}
// Envs auto-reset when done; the returned obs is the NEW episode's first obs, and info carries the final state.
import * as readline from 'node:readline';
import type { InputFrame } from '../src/core/world.ts';
import { EMPTY_INPUT } from '../src/core/world.ts';
import { CHALLENGES, ChallengeRun } from '../src/core/challenges.ts';
import type { ChallengeDef } from '../src/core/challenges.ts';
import { G } from '../src/core/physics.ts';

export const DT = 1 / 480;
const clip = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

// Discrete action = (dx, dy) in {-1,0,1}^2, i.e. the 8 WASD chords plus "do nothing". Same keys a human has.
const KEYS: string[][] = [];
for (const dy of [0, 1, -1]) for (const dx of [0, 1, -1]) {
  const k: string[] = [];
  if (dx === 1) k.push('KeyD'); if (dx === -1) k.push('KeyA');
  if (dy === 1) k.push('KeyW'); if (dy === -1) k.push('KeyS');
  KEYS.push(k);
}
export const N_ACTIONS = KEYS.length;
const FRAMES: InputFrame[] = KEYS.map(k => ({ ...EMPTY_INPUT, held: new Set(k), edges: [] }));

// Reward shaping. 'progress' reuses ChallengeRun.progress (monotone: best of "height" and "ceiling distance").
// It rewards getting up and across, but encodes nothing about HOW to load the pads (no shear/peel logic).
export interface RewardCfg { progressScale: number; win: number; fall: number; timeCost: number; sparse: boolean }
export const DEFAULT_REWARD: RewardCfg = { progressScale: 10, win: 10, fall: 1, timeCost: 0.002, sparse: false };

export const OBS_DIM = 14;
export class BugEnv {
  def: ChallengeDef; run!: ChallengeRun; repeat: number; rc: RewardCfg;
  prevProg = 0; steps = 0; maxSteps: number;
  constructor(def: ChallengeDef, repeat: number, rc: RewardCfg) {
    this.def = def; this.repeat = repeat; this.rc = rc;
    this.maxSteps = Math.ceil(def.timeLimit / (repeat * DT)) + 1;
  }
  reset(scale = this.def.scale) {
    this.run = ChallengeRun.make(this.def, scale);
    this.prevProg = 0; this.steps = 0;
    return this.obs();
  }
  /** Scale-free observation: everything divided by the body's own length/time scales, so ×1 and ×1.5 look alike. */
  obs(): number[] {
    const w = this.run.world, b = w.bug, L = b.L;
    const vmax = 0.25 * Math.sqrt(G * L), wref = Math.sqrt(G / L);
    const att = b.pads.map(p => (p.attached ? 1 : 0));
    const margin = w.tele.attached > 0 ? Math.log10(clip(w.tele.margin, 0.1, 1e4)) / 4 : -0.5;   // log capacity/load
    return [
      b.pos.x / w.W, b.pos.y / w.H,
      Math.cos(b.theta), Math.sin(b.theta),
      clip(b.vel.x / vmax, -5, 5), clip(b.vel.y / vmax, -5, 5),
      clip(b.omega / wref, -5, 5),
      att[0], att[1], att[2], att[3],
      margin, w.tele.attached / b.pads.length,
      1 - w.t / this.def.timeLimit,
    ];
  }
  step(a: number) {
    const frame = FRAMES[a];
    for (let i = 0; i < this.repeat && this.run.status === 'running'; i++) {
      this.run.world.step(DT, frame); this.run.update(DT);
    }
    this.steps++;
    const r = this.run, st = r.status;
    let rew = this.rc.sparse ? 0 : this.rc.progressScale * (r.progress - this.prevProg) - this.rc.timeCost;
    this.prevProg = r.progress;
    const term = st === 'won' || (st === 'lost' && r.fell);
    const trunc = st === 'lost' && !r.fell;
    if (st === 'won') rew += this.rc.win;
    if (st === 'lost' && r.fell) rew -= this.rc.fall;
    return { rew, term, trunc, info: st === 'running' ? null : { status: st, t: r.world.t, progress: r.progress, reason: st === 'won' ? 'won' : r.fell ? 'fell' : 'timeout', minMargin: isFinite(r.minMargin) ? r.minMargin : null, lines: r.lines } };
  }
}

function main() {
  let envs: BugEnv[] = []; let scale: number | undefined;
  const rl = readline.createInterface({ input: process.stdin });
  const send = (o: unknown) => process.stdout.write(JSON.stringify(o) + '\n');
  rl.on('line', line => {
    const m = JSON.parse(line);
    if (m.cmd === 'init') {
      const def = CHALLENGES.find(c => c.id === m.challenge);
      if (!def) return send({ ok: false, error: `unknown challenge ${m.challenge}` });
      const rc = { ...DEFAULT_REWARD, ...(m.reward ?? {}) };
      envs = Array.from({ length: m.n }, () => new BugEnv(def, m.repeat ?? 8, rc));
      scale = m.scale;
      send({ ok: true, obsDim: OBS_DIM, nActions: N_ACTIONS, dt: DT, maxSteps: envs[0].maxSteps, timeLimit: def.timeLimit });
    } else if (m.cmd === 'reset') {
      if (m.scale !== undefined) scale = m.scale;
      send({ obs: envs.map(e => e.reset(scale)) });
    } else if (m.cmd === 'step') {
      const obs: number[][] = [], rew: number[] = [], term: number[] = [], trunc: number[] = [], info: unknown[] = [];
      envs.forEach((e, i) => {
        const o = e.step(m.actions[i]);
        rew.push(o.rew); term.push(o.term ? 1 : 0); trunc.push(o.trunc ? 1 : 0); info.push(o.info);
        obs.push(o.info ? e.reset(scale) : e.obs());
      });
      send({ obs, rew, term, trunc, info });
    } else if (m.cmd === 'close') process.exit(0);
  });
}
if (process.argv[1]?.endsWith('env-server.ts')) main();
