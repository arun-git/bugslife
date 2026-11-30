import type { SpawnSurface } from './world.ts';
import { World } from './world.ts';
import { SPECIES } from './bug.ts';
import type { MaterialName } from './terrain.ts';
import { reynolds } from './physics.ts';
import { MATERIALS, splitSeg } from './terrain.ts';
import { silkTmax, SILK } from './traits/sense.ts';

/** A challenge is data (what to start with, what counts as winning) plus a generic runner + analyser.
 *  Goals refer to the centre of mass. Lengths in metres unless noted. */
export type Goal =
  | { kind: 'ceilingFar'; xFrac: number }           // attached to the ceiling at x >= xFrac * room width
  | { kind: 'distance'; dx: number }                // |x - start x| >= dx
  | { kind: 'height'; y: number }                   // y >= value
  | { kind: 'hold'; y: number; t: number }          // stay at y >= value for t seconds (flight)
  | { kind: 'touch'; mat: string }                  // an antenna or pad has felt this material
  | { kind: 'top' };                                // within 3 body lengths of the ceiling

export interface ChallengeDef {
  id: string; title: string; brief: string; lesson: string;
  species: string; scale: number; spawn: SpawnSurface; along: number; floor?: MaterialName;
  noWalk?: boolean; touchOnly?: boolean; timeLimit: number; goal: Goal;
  setup?: (w: World) => void;                        // room layout tweaks (patches of other materials)
}

export const CHALLENGES: ChallengeDef[] = [
  {
    id: 'ceiling-crossing', title: '1 · Ceiling crossing',
    brief: 'Ant ×1. Walk to the left wall, climb it, and get across the glass ceiling to the far side. Use A/D/W/S.',
    lesson: 'Upside down, the whole body weight pulls the pads in peel, the weakest way to load an adhesive. Try the same route as a ×1.5 ant (scale slider): it already struggles.',
    species: 'ant', scale: 1, spawn: 'floor', along: 0.15, timeLimit: 45, goal: { kind: 'ceilingFar', xFrac: 0.6 },
  },
  {
    id: 'dusty-hopper', title: '2 · Dusty hopper',
    brief: 'Flea on a dusty floor. Legs cannot walk, only jump (hold Space, aim with the mouse, release). Get 45 cm from your start in 20 s.',
    lesson: 'Dust kills adhesion, leaving only friction. The foot can push at most atan(μ) ≈ 17° off the vertical before it slips, so a flat, long jump is not available.',
    species: 'flea', scale: 1, spawn: 'floor', along: 0.1, floor: 'dusty', noWalk: true, timeLimit: 20, goal: { kind: 'distance', dx: 0.45 },
  },
  {
    id: 'high-jump', title: '3 · Same legs, bigger body',
    brief: 'Flea on a clean floor. Get your centre of mass 18 cm above the floor with one jump. The scale slider is allowed.',
    lesson: 'Spring energy scales with mass, so takeoff speed is the same at any size; but drag grows with area (L²) and weight with volume (L³), so bigger bodies keep more of their ballistic height.',
    species: 'flea', scale: 1, spawn: 'floor', along: 0.5, timeLimit: 60, goal: { kind: 'height', y: 0.18 },
  },
  {
    id: 'size-limit', title: '4 · Size limit',
    brief: 'A ×8 fly. Press V to start the wings, hold W to climb, and hover 20 cm up for 2 s (A/D move sideways, V stops). It will not go well; fix it with the scale slider.',
    lesson: 'Hover power per kilogram grows as the square root of size, but muscle power per kilogram does not. Past a certain size a flier simply cannot keep itself up: this is why flying insects stay small.',
    species: 'fly', scale: 8, spawn: 'floor', along: 0.1, timeLimit: 30, goal: { kind: 'hold', y: 0.2, t: 2 },
  },
  {
    id: 'blind-forager', title: '5 · Blind forager',
    brief: 'Ant ×1 in the dark. Your antennae light up whatever they touch. Find the pink sugar patch on a wall (A/D/W/S walk and climb). A grey patch is dust: your feet cannot grip it.',
    lesson: 'Touch is short-range: 1.5 body lengths of warning, and it only maps what you sweep. Sensing range against speed decides whether you stop in time, which is also why a robot needs the same reach-versus-speed budget.',
    species: 'ant', scale: 1, spawn: 'floor', along: 0.4, touchOnly: true, timeLimit: 90, goal: { kind: 'touch', mat: 'sugar' },
    setup: w => { w.segs[1].mat = MATERIALS.glass; splitSeg(w.segs, 1, 0.5, 0.58, MATERIALS.sugar); splitSeg(w.segs, 3, 0.3, 0.45, MATERIALS.dusty); },
  },
  {
    id: 'silk-ladder', title: '6 · Silk ladder',
    brief: 'Both walls are dusty, so the ant cannot climb. Right-click to shoot silk at the ceiling (click again to cut), hold Q to reel in, C to pay out. Reach the top. Then try ×30 with the scale slider.',
    lesson: 'Silk strength grows with its cross-section (L²) but body weight with volume (L³): the safety factor falls as 1/size. The same thread that carries an ant many times over breaks under a large animal.',
    species: 'ant', scale: 1, spawn: 'floor', along: 0.5, timeLimit: 60, goal: { kind: 'top' },
    setup: w => { w.segs[3].mat = MATERIALS.dusty; },
  },
];

export type Status = 'running' | 'won' | 'lost';

export class ChallengeRun {
  status: Status = 'running';
  summary = '';
  lines: string[] = [];
  progress = 0;
  endT = 0;            // sim time when the run was decided
  maxY = 0; holdT = 0; bestDx = 0; minMargin = Infinity; fell = false; private noGrip = 0;

  def: ChallengeDef; world: World;
  constructor(def: ChallengeDef, world: World) {
    this.def = def; this.world = world;
    world.rules.noWalk = !!def.noWalk; world.rules.touchOnly = !!def.touchOnly;
    this.maxY = world.bug.pos.y;
  }

  static make(def: ChallengeDef, scale = def.scale): ChallengeRun {
    const w = new World(SPECIES[def.species], scale, def.spawn, def.along, def.floor);
    def.setup?.(w);
    return new ChallengeRun(def, w);
  }

  get timeLeft() { return Math.max(0, this.def.timeLimit - this.world.t); }

  /** Call once per physics step, after world.step. */
  update(dt: number) {
    if (this.status !== 'running') return;
    const w = this.world, b = w.bug, g = this.def.goal, L = b.L;
    this.maxY = Math.max(this.maxY, b.pos.y);
    this.bestDx = Math.max(this.bestDx, Math.abs(b.pos.x - w.startX));
    if (w.tele.attached > 0) this.minMargin = Math.min(this.minMargin, w.tele.margin);
    this.noGrip = w.tele.attached === 0 && !w.jump.airborne ? this.noGrip + dt : 0;

    let won = false;
    switch (g.kind) {
      case 'ceilingFar':
        this.progress = Math.max(this.progress, Math.min(1, 0.5 * (b.pos.y / w.H) + 0.5 * Math.max(0, b.pos.x / (g.xFrac * w.W)) * (b.pos.y > w.H - 2 * L ? 1 : 0)));
        won = w.tele.attached > 0 && b.pos.y > w.H - 1.6 * L && b.pos.x >= g.xFrac * w.W; break;
      case 'distance': this.progress = Math.min(1, this.bestDx / g.dx); won = this.bestDx >= g.dx; break;
      case 'height': this.progress = Math.min(1, this.maxY / g.y); won = this.maxY >= g.y; break;
      case 'hold':
        this.holdT = b.pos.y >= g.y ? this.holdT + dt : 0;
        this.progress = Math.min(1, 0.5 * Math.min(1, b.pos.y / g.y) + 0.5 * Math.min(1, this.holdT / g.t));
        won = this.holdT >= g.t; break;
      case 'touch': {
        const S = w.sense;
        this.progress = Math.min(1, S.touched.size / (0.5 * S.perimeterBins));
        won = S.found === g.mat; break;
      }
      case 'top':
        this.progress = Math.max(this.progress, Math.min(1, b.pos.y / (w.H - 3 * L)));
        won = b.pos.y >= w.H - 3 * L; break;
    }
    if (won) { this.endT = w.t; this.status = 'won'; this.summary = 'Goal reached.'; this.lines = this.explainWin(); return; }

    // a climber that has lost its grip for half a second has fallen
    if ((g.kind === 'ceilingFar' || g.kind === 'touch') && this.noGrip > 0.5) { this.fell = true; this.finishLoss('You fell.'); return; }
    if (w.t >= this.def.timeLimit) this.finishLoss('Out of time.');
  }

  private finishLoss(head: string) { this.endT = this.world.t; this.status = 'lost'; this.summary = head; this.lines = this.explainLoss(); }

  private where(): string {
    const b = this.world.bug, L = b.L, w = this.world;
    if (b.pos.y < 3 * L) return 'on the floor';
    if (b.pos.y > w.H - 3 * L) return 'on the ceiling';
    return `on the ${b.pos.x < w.W / 2 ? 'left' : 'right'} wall`;
  }

  private explainWin(): string[] {
    const out: string[] = [`Time ${this.world.t.toFixed(1)} s.`];
    if (isFinite(this.minMargin) && this.minMargin < 99) out.push(`Weakest grip you ever had: capacity/load = ${this.minMargin.toFixed(1)}×.`);
    const Sx = this.world.sense;
    if (Sx.fired) out.push(`Silk shots ${Sx.fired}, snapped ${Sx.snaps.length}. Silk limit ${(silkTmax(this.world.bug.L) * 1e3).toFixed(2)} mN = ${(silkTmax(this.world.bug.L) / this.world.tele.weight).toFixed(0)} body weights.`);
    if (this.def.goal.kind === 'touch') out.push(`Found the sugar at ${this.world.t.toFixed(0)} s after palpating ${(100 * Math.min(1, Sx.touched.size / Sx.perimeterBins)).toFixed(0)}% of the room's surface.`);
    const F = this.world.flight;
    if (F.flewT > 0) out.push(`Wing beat at hover ${F.hoverF.toFixed(0)} Hz, ${(F.hoverP * 1e6).toFixed(0)} µW = ${(F.hoverP / this.world.bug.mass).toFixed(0)} W/kg of a ${(F.Pmax / this.world.bug.mass).toFixed(0)} W/kg budget; fuel left ${(100 * F.fuel / F.fuelMax).toFixed(0)}%.`);
    const h = this.world.jump.history;
    if (h.length) out.push(`${h.length} launch${h.length > 1 ? 'es' : ''}, ${h.filter(x => x.slipped).length} slipped.`);
    out.push(this.def.lesson);
    return out;
  }

  /** The "why" engine: name the limiting factor with the numbers that caused it. */
  private explainLoss(): string[] {
    const w = this.world, b = w.bug, g = this.def.goal, out: string[] = [];
    const deg = (r: number) => (r * 180 / Math.PI).toFixed(0);
    if (g.kind === 'ceilingFar') {
      const e = w.events[w.events.length - 1];
      if (this.fell && e) {
        const mode = e.theta > Math.PI / 4 ? 'peel-limited (load pulling away from the surface)' : 'shear-limited (load along the surface)';
        out.push(`Last pad to let go: t=${e.t.toFixed(1)} s on ${e.mat}, load ${e.load.toExponential(1)} N > capacity ${e.cap.toExponential(1)} N at ${deg(e.theta)}° pull angle: ${mode}.`);
        out.push(`Safety factor was ${this.minMargin.toFixed(2)}×; weight ∝ L³ but pad area ∝ L², so a bigger ant has less margin.`);
      } else {
        out.push(`You were ${this.where()} at ${(b.pos.x / w.W * 100).toFixed(0)}% of the room width when time ran out.`);
        if (isFinite(this.minMargin) && this.minMargin < 3) out.push(`Your weakest grip was only ${this.minMargin.toFixed(2)}× capacity/load: the pads were nearly at their limit, so a bigger body has no spare grip to climb with.`);
        else out.push(`Walking speed is ≈ ${(0.25 * Math.sqrt(9.81 * b.L) * 100).toFixed(1)} cm/s at this size (Froude scaling): head for the wall early.`);
      }
    } else if (g.kind === 'distance') {
      const h = w.jump.history;
      out.push(`Reached ${(this.bestDx * 100).toFixed(0)} cm of ${(g.dx * 100).toFixed(0)} cm with ${h.length} launch${h.length === 1 ? '' : 'es'}.`);
      if (h.length) {
        const slips = h.filter(x => x.slipped).length;
        out.push(`${slips} of ${h.length} aims were outside the friction cone (${h[h.length - 1].coneDeg.toFixed(0)}° from vertical on ${w.segs[0].mat.name}, μ=${w.segs[0].mat.mu}) and clamped to its edge.`);
        out.push('No aim can beat the cone here. Chain full-charge hops at the cone edge and don\'t waste time on re-aims.');
      } else out.push('You never launched: hold Space (the bug must be gripping), aim with the mouse, release.');
    } else if (g.kind === 'touch') {
      const S = w.sense, pct = (100 * Math.min(1, S.touched.size / S.perimeterBins)).toFixed(0);
      if (this.fell) {
        out.push(S.first.dusty !== undefined
          ? `Your antenna first felt dust at t=${S.first.dusty.toFixed(1)} s (pad adhesion ×${MATERIALS.dusty.adhesion}); feet cannot grip it, so the ant slid off.`
          : 'The ant lost its grip before the antenna reported anything unusual.');
        out.push('The antennae reach only 1.5 body lengths ahead: when they feel dust you must stop and turn within that distance.');
      } else {
        if (S.first.dusty !== undefined) out.push(`Your antenna felt dust at t=${S.first.dusty.toFixed(1)} s and the ant could not get past it: dust cuts pad adhesion to ×${MATERIALS.dusty.adhesion}. Route around it.`);
        out.push(`Time ran out after you had palpated ${pct}% of the room's surface. The sugar was on the right wall at about half height.`);
      }
    } else if (g.kind === 'top') {
      const S = w.sense, A = silkTmax(b.L);
      out.push(`Highest point ${(this.maxY * 100).toFixed(0)} cm of ${((w.H - 3 * b.L) * 100).toFixed(0)} cm.`);
      if (S.snaps.length) {
        const sn = S.snaps[S.snaps.length - 1];
        out.push(`The silk snapped at t=${sn.t.toFixed(1)} s: tension ${(sn.T * 1e3).toFixed(2)} mN > limit ${(sn.Tmax * 1e3).toFixed(2)} mN (${sn.weights.toFixed(1)} body weights).`);
        out.push(`Silk strength ∝ L² but weight ∝ L³, so this thread's static safety factor is ${(A / w.tele.weight).toFixed(1)}× at this size (it was ~31× at ×1). Shrink the ant or use a thicker thread.`);
      } else if (S.fired === 0) out.push('You never shot silk: right-click on the ceiling above you, then hold Q to reel in.');
      else if (SILK.winchLimit * A < w.tele.weight) out.push(`The winch may not load the silk beyond ${(100 * SILK.winchLimit).toFixed(0)}% of its strength = ${(SILK.winchLimit * A / w.tele.weight).toFixed(2)} body weights, which is less than the ant's own weight, so it cannot lift it (silk strength ∝ L², weight ∝ L³).`);
      else out.push(`The silk held (limit ${(A / w.tele.weight).toFixed(0)} body weights) but you ran out of time: hold Q to reel, and shoot from straight below the anchor so you do not swing.`);
    } else if (g.kind === 'hold') {
      const F = w.flight, mkg = b.mass;
      out.push(`Best height ${(this.maxY * 100).toFixed(1)} cm; the goal is ${(g.y * 100).toFixed(0)} cm held for ${g.t} s.`);
      if (F.flewT === 0) out.push('You never took off: press V to start the wings, then hold W.');
      else if (!F.hoverOK) out.push(`Hovering this ${(b.L * 1000).toFixed(0)} mm fly needs ${(F.hoverP / mkg).toFixed(0)} W/kg (wing beat ${(F.hoverF).toFixed(0)} Hz); its muscles can supply at most ${(F.Pmax / mkg).toFixed(0)} W/kg. It cannot even stay up, let alone climb.`);
      else if (F.limited === 'power') out.push(`Climbing needed more than the muscles can give: hover alone takes ${(100 * F.hoverP / F.Pmax).toFixed(0)}% of the available power, leaving little to accelerate with.`);
      else if (F.limited === 'fuel') out.push(`The fuel ran out: the reserve is ${F.fuelMax.toFixed(3)} J, hovering burns ${(F.hoverP * 1e6).toFixed(0)} µW, so about ${(F.fuelMax / F.hoverP).toFixed(0)} s of hover.`);
      if (!F.hoverOK) out.push('Hover power per kg grows as √size (power ∝ L^3.5, mass ∝ L³) while muscle power per kg is fixed. Shrink the fly with the scale slider.');
    } else {
      const landed = w.jump.history.filter(x => x.landed);
      const last = landed.sort((a, b) => b.apex - a.apex)[0];            // your best completed jump
      out.push(`Best height ${(this.maxY * 100).toFixed(1)} cm of ${(g.y * 100).toFixed(1)} cm.`);
      if (last) {
        const lost = last.apexVacuum > 0 ? 100 * (1 - last.apex / last.apexVacuum) : 0;
        out.push(`Takeoff speed ${last.v0.toFixed(2)} m/s would reach ${(last.apexVacuum * 100).toFixed(1)} cm in vacuum; drag took ${lost.toFixed(0)}% (Reynolds ≈ ${reynolds(last.v0, b.L).toFixed(0)}).`);
        out.push('Try a larger body with the scale slider: same takeoff speed, less drag loss.');
      } else out.push('You never launched: hold Space, aim straight up with the mouse, release.');
    }
    return out;
  }
}
