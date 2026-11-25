import type { V } from './vec.ts';
import { add, mul, len, dot, rot, sub } from './vec.ts';
import { G, dragForce, reynolds } from './physics.ts';
import type { Seg } from './terrain.ts';
import { makeRoom, MATERIALS } from './terrain.ts';
import type { MaterialName } from './terrain.ts';
import type { BugState, Species } from './bug.ts';
import { makeBug, scaleSpecies } from './bug.ts';
import { climbStep } from './traits/climb.ts';
import { jumpStep, newJumpState } from './traits/jump.ts';
import { rightStep } from './traits/right.ts';
import { flightStep, newFlightState } from './traits/flight.ts';
import { senseStep, newSenseState } from './traits/sense.ts';
import type { SenseState } from './traits/sense.ts';
import type { FlightState } from './traits/flight.ts';
import type { JumpState } from './traits/jump.ts';

export interface InputFrame {
  held: ReadonlySet<string>;                                  // KeyboardEvent.code values
  edges: { type: 'down' | 'up'; code: string }[];            // consumed by the FIRST substep of a frame only
  mouse: { x: number; y: number; down: boolean };            // WORLD metres
}
export const EMPTY_INPUT: InputFrame = { held: new Set(), edges: [], mouse: { x: 0, y: 0, down: false } };

export interface StepCtx { bug: BugState; world: World; input: InputFrame; dt: number }
export interface Trait { id: string; step(ctx: StepCtx): void }

export interface PeelEvent { t: number; pad: number; theta: number; load: number; cap: number; mat: string }
export interface Telemetry {
  attached: number; margin: number; speed: number; Re: number; weight: number;
  pulling: boolean; surfaceAngleDeg: number;
}
export type SpawnSurface = 'floor' | 'ceiling' | 'left' | 'right';

export class World {
  segs: Seg[]; W: number; H: number;
  bug: BugState; t = 0;
  traits: Trait[] = [{ id: 'flight', step: flightStep }, { id: 'climb', step: climbStep }, { id: 'jump', step: jumpStep }, { id: 'right', step: rightStep }, { id: 'sense', step: senseStep }];
  jump: JumpState = newJumpState();
  flight!: FlightState;
  sense!: SenseState;
  events: PeelEvent[] = [];
  tele: Telemetry = { attached: 0, margin: 999, speed: 0, Re: 0, weight: 0, pulling: false, surfaceAngleDeg: 0 };
  facing = 1;
  rules: { noWalk: boolean; touchOnly: boolean } = { noWalk: false, touchOnly: false };
  startX = 0;
  ungrip = 0;          // s the bug has been resting on a surface with no pad attached

  constructor(base: Species, scale = 1, spawn: SpawnSurface = 'floor', along = 0.5, floor?: MaterialName) {
    const sp = scaleSpecies(base, scale);
    const room = makeRoom(sp.L, sp.roomW ?? 100);
    this.segs = room.segs; this.W = room.W; this.H = room.H;
    const h = 0.3 * sp.L;                       // COM height above the surface the pads grip
    let pos: V, th: number;
    switch (spawn) {
      case 'floor':   pos = { x: this.W * along, y: h };              th = 0; break;
      case 'ceiling': pos = { x: this.W * along, y: this.H - h };     th = Math.PI; break;
      case 'left':    pos = { x: h, y: this.H * along };              th = -Math.PI / 2; break;
      case 'right':   pos = { x: this.W - h, y: this.H * along };     th = Math.PI / 2; break;
    }
    if (floor) this.segs[0].mat = MATERIALS[floor];
    this.startX = pos.x;
    this.bug = makeBug(sp, scale, pos, th);
    this.tele.weight = this.bug.mass * G;
    this.flight = newFlightState(this);
    this.sense = newSenseState(this);
  }

  step(dt: number, inputIn: InputFrame) {
    const b = this.bug;
    let input = inputIn;
    if (this.rules.noWalk) {                                     // challenge rule: legs may grip but not walk
      const held = new Set(inputIn.held);
      for (const k of ['KeyA', 'KeyD', 'KeyW', 'KeyS', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) held.delete(k);
      input = { ...inputIn, held };
    }
    b.prevPos = { ...b.pos }; b.prevTheta = b.theta;
    b.force = { x: 0, y: 0 }; b.torque = 0;
    const ctx: StepCtx = { bug: b, world: this, input, dt };
    for (const tr of this.traits) tr.step(ctx);

    // environment: gravity + low-Re/quadratic blended drag
    b.force.y -= b.mass * G;
    const d = dragForce(b.vel, 0.3 * b.L, 1.0, Math.PI * (0.3 * b.L) ** 2);
    b.force = add(b.force, d);

    // semi-implicit Euler
    b.vel = add(b.vel, mul(b.force, dt / b.mass));
    b.pos = add(b.pos, mul(b.vel, dt));
    b.omega += (b.torque / b.I) * dt;
    b.theta += b.omega * dt;
    this.t += dt;

    this.contain();

    // telemetry
    const speed = len(b.vel);
    this.tele.speed = speed;
    this.tele.Re = reynolds(speed, b.L);
    this.tele.weight = b.mass * G;
  }

  /** Hard containment for the (convex) test room: neither the centre of mass nor any pad may be outside it,
   *  whatever its attach state. Pushes the body back inside and removes the outward velocity (inelastic).
   *  Segments are wound counter-clockwise, so the inward normal is the left-hand normal. */
  private contain() {
    const b = this.bug;
    // Pads may sink a little (their springs carry the weight); only a deep penetration triggers the hard stop.
    const slack = 0.25 * b.L;
    const pts: { p: V; slack: number }[] = [{ p: b.pos, slack: 0 }, ...b.pads.map(q => ({ p: add(b.pos, rot(q.local, b.theta)), slack }))];
    for (const { p, slack: sl } of pts) {
      for (const s of this.segs) {
        const t = sub(s.b, s.a);
        const tl = len(t);
        const n: V = { x: -t.y / tl, y: t.x / tl };
        const d = dot(sub(p, s.a), n);
        if (d < -sl) {
          b.pos = add(b.pos, mul(n, -d - sl));
          const vn = dot(b.vel, n);
          if (vn < 0) {
            b.vel = sub(b.vel, mul(n, vn));
            // Coulomb friction on the impulse that stopped the body: an ungripped body skids to a halt instead of skating forever
            const tn: V = { x: -n.y, y: n.x };
            const vt = dot(b.vel, tn);
            const dv = Math.min(Math.abs(vt), s.mat.mu * -vn);
            b.vel = sub(b.vel, mul(tn, Math.sign(vt) * dv));
            b.omega *= 0.995;                              // rolling/skidding also bleeds spin
          }
        }
      }
    }
  }

  explain(): string {
    const e = this.events[this.events.length - 1];
    if (!e) return 'No peel events yet.';
    return `t=${e.t.toFixed(2)}s pad ${e.pad} peeled on ${e.mat}: load ${e.load.toExponential(2)} N > capacity ${e.cap.toExponential(2)} N at ${(e.theta * 180 / Math.PI).toFixed(0)}° pull angle.`;
  }
}
