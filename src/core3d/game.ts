// The 3D course as a game: checkpoints in order, sugar to refuel, win by landing on the window sill, lose by running
// dry somewhere without sugar. Pure (no DOM): the browser, the tests and the autopilot bot all drive this class.
import { FLY } from '../core/bug.ts';
import type { Species } from '../core/bug.ts';
import { Fly3, terminalSpeed } from './fly.ts';
import type { FlyInput } from './fly.ts';
import { kitchenShapes, CHECKPOINTS, SUGAR, START } from './kitchen.ts';
import type { Checkpoint, SugarSpot } from './kitchen.ts';
import type { Shape } from './room.ts';
import { dist3, v3 } from './v3.ts';

export const TOP_SPEED_BODIES = 120;   // 30 cm/s for the 2.5 mm fly: a typical fruit-fly cruise
export const REFUEL_PER_S = 0.5;        // fraction of a full tank per second while sitting on sugar
/** Star thresholds in seconds (set from the autopilot's time; see tests/fly3d.ts). */
export const PAR = { three: 80, two: 130 };

export type Status = 'playing' | 'won' | 'lost';
export interface GameEvent { t: number; kind: 'checkpoint' | 'refuel' | 'land' | 'takeoff' | 'empty'; text: string }

export class Game3 {
  shapes: Shape[] = kitchenShapes();
  fly: Fly3;
  cps: Checkpoint[] = CHECKPOINTS;
  sugar: SugarSpot[] = SUGAR;
  cp = 0;                       // index of the next checkpoint
  status: Status = 'playing';
  t = 0;
  events: GameEvent[] = [];
  lines: string[] = [];         // analyser text when lost or won
  onSugar: SugarSpot | null = null;
  maxDrop = 0;                  // highest touchdown speed seen (m/s)
  dist = 0;                     // path length flown (m)

  constructor(scale = 1, species: Species = FLY) {
    this.fly = new Fly3(species, scale, v3(START.x, START.y + 0.5 * species.L * scale, START.z), { vRefBodies: TOP_SPEED_BODIES });
    // start sitting on the bread board
    this.fly.perch = { n: v3(0, 1, 0), shape: this.shapes.find(s => s.name === 'bread board')! };
  }

  get next(): Checkpoint | null { return this.cps[this.cp] ?? null; }

  step(dt: number, inp: FlyInput) {
    if (this.status !== 'playing') { this.fly.step(dt, { ...inp, move: v3(), takeoff: false, wings: false }, this.shapes); return; }
    const f = this.fly, wasPerched = !!f.perch, wasOn = f.on;
    const p0 = f.pos;
    f.step(dt, inp, this.shapes);
    this.t += dt;
    this.dist += dist3(p0, f.pos);
    if (wasPerched && !f.perch) this.log('takeoff', 'Take-off');
    if (!wasPerched && f.perch) { this.maxDrop = Math.max(this.maxDrop, f.lastImpact); this.log('land', `Landed on the ${f.perch.shape.name}`); }
    if (wasOn && !f.on && f.limited === 'fuel') this.log('empty', 'Out of fuel: wings stopped');

    // sugar
    this.onSugar = null;
    if (f.perch) for (const s of this.sugar) if (dist3(f.pos, s.pos) < s.r + 2 * f.L) { this.onSugar = s; break; }
    if (this.onSugar && f.fuel < f.fuelMax) {
      if (f.fuel < 0.98 * f.fuelMax && !this.events.some(e => e.kind === 'refuel' && this.t - e.t < 3)) this.log('refuel', `Drinking from the ${this.onSugar.name}`);
      f.fuel = Math.min(f.fuelMax, f.fuel + REFUEL_PER_S * f.fuelMax * dt);
      if (f.limited === 'fuel') f.limited = 'none';
    }

    // checkpoints
    const c = this.next;
    if (c && dist3(f.pos, c.pos) < c.r && (!c.land || f.perch)) {
      this.log('checkpoint', c.name);
      this.cp++;
      if (!this.next) this.finish();
    }

    // stuck: dry and sitting somewhere without sugar
    if (f.fuel <= 0 && f.perch && !this.onSugar) this.lose();
  }

  private log(kind: GameEvent['kind'], text: string) { this.events.push({ t: this.t, kind, text }); }

  stars() { return this.status !== 'won' ? 0 : this.t <= PAR.three ? 3 : this.t <= PAR.two ? 2 : 1; }

  private finish() {
    this.status = 'won';
    const f = this.fly;
    this.lines = [
      `${this.t.toFixed(1)} s, ${this.dist.toFixed(1)} m flown (${Math.round(this.dist / f.L).toLocaleString('en-US')} body lengths), ${f.flewT.toFixed(0)} s with wings on.`,
      `Your wings beat about ${Math.round(f.flewT * f.hoverF).toLocaleString('en-US')} times.`,
    ];
  }

  private lose() {
    this.status = 'lost';
    const f = this.fly, m = f.mass;
    const hoverPerKg = f.hoverP / m, capPerKg = f.Pmax / m;
    if (!f.hoverOK) {
      this.lines = [
        `At ×${f.scale} you weigh ${(m * 1e6).toFixed(1)} mg. Hovering needs ${hoverPerKg.toFixed(0)} W/kg, but flight muscle gives only ${capPerKg.toFixed(0)} W/kg.`,
        `Wing power per kg grows as √size while muscle power per kg stays the same. That is the square-cube law, and it is why flying insects stay small.`,
      ];
      return;
    }
    const tank = f.fuelMax / f.hoverP;
    this.lines = [
      `Out of fuel ${this.next ? `before "${this.next.name}"` : ''} after ${f.flewT.toFixed(0)} s with wings on. A full tank lasts about ${tank.toFixed(0)} s, whether you hover, cruise or climb.`,
      `Land on sugar to refuel: the sugar bowl, the orange, the soda spilled on top of the fridge or the jam on the plate.`,
      this.maxDrop > 0.5 ? `You fell and landed at ${this.maxDrop.toFixed(1)} m/s, below your ${terminalSpeed(f).toFixed(1)} m/s terminal speed. At ${(m * 1e6).toFixed(1)} mg that is only ${(0.5 * m * this.maxDrop ** 2 * 1e6).toFixed(1)} µJ of impact energy, so the fall did no harm.` : '',
    ].filter(Boolean);
  }
}
