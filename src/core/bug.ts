import type { V } from './vec.ts';
import { rot, add } from './vec.ts';
import type { Pad, Wing } from './physics.ts';
import { scaleBug } from './physics.ts';
import type { Material, Seg } from './terrain.ts';

/** Silk tether parameters (see traits/sense.ts). dRatio = thread diameter / body length, so strength scales with area. */
export interface SilkParams { dRatio: number; sigma: number; E: number; zeta: number; range: number; reel: number; winchLimit: number }

export interface Species {
  name: string; L: number; mass: number; pad: Pad; source: 'placeholder' | 'literature';
  springE: number;   // max stored spring energy per kg of body mass (J/kg): energy ∝ mass => takeoff speed is size-independent
  stroke: number;    // leg push stroke as a fraction of body length (sets peak acceleration)
  roomW?: number;    // test-room width in body lengths (default 100); jumpers need room to land
  wing?: Wing;       // quasi-steady flapping wing, values at scale 1 (S scales as s^2, r2 as s)
  pSpec?: number;    // sustainable mechanical flight-muscle power per kg of body mass (W/kg): does NOT grow with size
  fuelPerKg?: number; // energy reserve per kg of body mass (J/kg)
  silk?: Partial<SilkParams>;   // overrides of the default silk (calibrated from a bench break test)
}

/** Placeholder ant. Pad values are order-of-magnitude, NOT sourced (tag kept until they are).
 *  Four sim-pads in two alternating gait groups (a 2D stand-in for the tripod gait); the per-pad
 *  numbers are chosen so the four pads together match the earlier 2-pad totals (sum Gc*b = 1e-3 N). */
export const ANT: Species = {
  name: 'Ant', L: 0.005, mass: 1e-5, source: 'placeholder',
  pad: { Gc: 2, b: 1.25e-4, tau: 5e4, area: 9e-8 },
  springE: 0.3, stroke: 0.3,        // ants barely jump: weak store
};
export const scaleSpecies = (sp: Species, s: number): Species => {
  const o = scaleBug(sp, s);
  return sp.wing ? { ...o, wing: { ...sp.wing, S: sp.wing.S * s * s, r2: sp.wing.r2 * s } } : o;   // area ~ s^2, radius ~ s; Phi, CL, CD are shape, unchanged
};

/** Placeholder flea-like jumper: 0.4x the ant in length (0.064x mass) with a big spring store.
 *  3 J/kg at eta=0.6 gives v0 = sqrt(2*0.6*3) = 1.9 m/s. */
export const FLEA: Species = { ...scaleBug(ANT, 0.4), name: 'Flea', springE: 3, stroke: 0.25, roomW: 300 };
/** Placeholder fruit-fly-like flier: 2.5 mm, 1.25 mg (ant x0.5), wing numbers from the architecture doc (S 4 mm2, r2 1.4 mm, Phi 2.4 rad, CL = CD = 1.5).
 *  Hover needs ~18 W/kg; sustainable muscle power is set to 45 W/kg (2.5x hover) and the fuel store to 40 s of hover at x1. Both are placeholders. */
export const FLY: Species = {
  ...scaleBug(ANT, 0.5), name: 'Fly', springE: 0.3, stroke: 0.3, roomW: 300,
  wing: { S: 4e-6, r2: 1.4e-3, Phi: 2.4, CL: 1.5, CD: 1.5 }, pSpec: 45, fuelPerKg: 720,
};
export const SPECIES: Record<string, Species> = { ant: ANT, flea: FLEA, fly: FLY };

export interface PadState {
  local: V;                 // body frame, metres
  attached: boolean;
  anchor: V; n: V; t: V; mat: Material | null; seg: Seg | null;
  group: number;            // gait group (0/1): a group swings together while the other holds
  cooldown: number;         // s until it may re-attach
  hop: number;              // s until it may hop to another surface again (prevents corner ping-pong)
  prev: V;                  // previous world pos (for swept contact)
  pos: V;                   // current world pos
  force: V;                 // last force applied to body (world)
  load: number; cap: number; util: number; theta: number;
  peelFlash: number;        // s remaining of "just peeled" display
}

export interface BugState {
  sp: Species; L: number; mass: number; I: number; scale: number;
  pos: V; vel: V; theta: number; omega: number;
  prevPos: V; prevTheta: number;           // for render interpolation
  force: V; torque: number;                // accumulators, cleared each step
  pads: PadState[];
  adhesionOn: boolean;
}

export function makeBug(sp: Species, scale: number, pos: V, theta: number): BugState {
  const L = sp.L;
  const mk = (x: number, y: number, group: number): PadState => ({
    local: { x: x * L, y: y * L }, group, attached: false, anchor: { x: 0, y: 0 }, n: { x: 0, y: 1 }, t: { x: 1, y: 0 },
    mat: null, seg: null, cooldown: 0, hop: 0, prev: { x: 0, y: 0 }, pos: { x: 0, y: 0 }, force: { x: 0, y: 0 },
    load: 0, cap: 1, util: 0, theta: 0, peelFlash: 0,
  });
  const pads = [mk(0.4, -0.3, 0), mk(-0.15, -0.3, 0), mk(-0.4, -0.3, 1), mk(0.15, -0.3, 1)];
  for (const p of pads) { p.pos = add(pos, rot(p.local, theta)); p.prev = { ...p.pos }; }
  return {
    sp, L, mass: sp.mass, I: 0.2 * sp.mass * L * L, scale,
    pos: { ...pos }, vel: { x: 0, y: 0 }, theta, omega: 0,
    prevPos: { ...pos }, prevTheta: theta,
    force: { x: 0, y: 0 }, torque: 0, pads, adhesionOn: true,
  };
}
