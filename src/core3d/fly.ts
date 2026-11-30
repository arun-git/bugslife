// 3D flier. The same tier-1 flight model as the 2D game (src/core/traits/flight.ts), lifted into three dimensions:
//   the player asks for a velocity; a fly-by-wire controller finds the thrust vector that delivers it;
//   thrust -> wing speed with L = 1/2 rho CL S U^2 (U = 2 Phi f r2); profile power P = 1/2 rho CD S U^3 is capped by the
//   flight muscles (pSpec * m) and drains the fuel store.
// New in 3D: the thrust tilt has a direction as well as a size, the body carries a quaternion attitude driven by a
// critically damped attitude loop, and the bug collides with real-scale geometry (sphere vs boxes/cylinders) and can perch.
// Inertia is treated as isotropic (scalar I = 0.2 m L^2, as in 2D). A full tensor matters once wings produce off-axis
// torques (tier 2); with a fly-by-wire attitude loop it would only change how fast the body leans, not where it goes.
import type { Species } from '../core/bug.ts';
import { scaleSpecies } from '../core/bug.ts';
import { AIR_RHO, G, AIR_MU, hover } from '../core/physics.ts';
import { TILT_MAX } from '../core/traits/flight.ts';
import type { V3, Q } from './v3.ts';
import { v3, add3, mul3, dot3, len3, norm3, sub3, qLook, qErr, qIntegrate, qRot, UP } from './v3.ts';
import type { Shape } from './room.ts';
import { sphereContacts, groundBelow } from './room.ts';

const KV = 6;                 // 1/s velocity loop gain (same as 2D)
const WN = 20;                // rad/s attitude loop (same as 2D)

export interface FlyInput {
  move: V3;                   // desired velocity as a fraction of top speed: x/z horizontal (world, camera-relative already applied), y = climb
  heading: V3;                // where the body should point (horizontal), usually the camera's forward
  takeoff: boolean;           // edge: leave the surface (wings on)
  wings: boolean;             // edge: toggle wings in the air (V, like 2D)
}
export const NO_INPUT: FlyInput = { move: v3(), heading: v3(1, 0, 0), takeoff: false, wings: false };

export type Limiter = 'none' | 'power' | 'fuel';
export interface Perch { n: V3; shape: Shape }

export class Fly3 {
  sp: Species; scale: number; L: number; mass: number; I: number; r: number;
  pos: V3; vel: V3 = v3(); q: Q; omega: V3 = v3();
  prevPos: V3; prevQ: Q;
  perch: Perch | null = null;
  heading: V3 = v3(1, 0, 0);
  // flight state (mirrors 2D FlightState)
  on = false; f = 0; U = 0; P = 0; thrust = 0; tilt = 0; thrustDir: V3 = v3(0, 1, 0);
  fuel: number; fuelMax: number; limited: Limiter = 'none';
  Pmax: number; hoverF: number; hoverP: number; hoverOK: boolean;
  vRef: number; phase = 0; flewT = 0; t = 0;
  lastImpact = 0;             // m/s normal speed of the most recent touchdown

  constructor(base: Species, scale: number, pos: V3, opts: { vRefBodies?: number } = {}) {
    this.sp = scaleSpecies(base, scale); this.scale = scale;
    this.L = this.sp.L; this.mass = this.sp.mass; this.I = 0.2 * this.mass * this.L ** 2;
    this.r = 0.5 * this.L;
    this.pos = { ...pos }; this.prevPos = { ...pos };
    this.q = qLook(v3(1, 0, 0), UP); this.prevQ = { ...this.q };
    const w = this.sp.wing;
    if (!w) throw new Error(`${base.name} has no wings`);
    const h = hover(this.mass, w);
    this.Pmax = (this.sp.pSpec ?? 0) * this.mass;
    this.hoverF = h.f; this.hoverP = h.P; this.hoverOK = h.P <= this.Pmax;
    this.fuelMax = this.fuel = (this.sp.fuelPerKg ?? 0) * this.mass;
    this.vRef = (opts.vRefBodies ?? 60) * this.L;
  }

  get speed() { return len3(this.vel); }
  get Re() { return (AIR_RHO * this.speed * this.L) / AIR_MU; }
  altitude(shapes: Shape[]) { return this.pos.y - groundBelow(shapes, this.pos); }

  takeOff() {
    if (!this.perch || this.fuel <= 0) return false;
    const n = this.perch.n;
    this.pos = add3(this.pos, mul3(n, 0.3 * this.L));      // legs push the body clear of the surface
    this.perch = null; this.on = true; this.limited = 'none';
    return true;
  }

  step(dt: number, inp: FlyInput, shapes: Shape[]) {
    this.prevPos = { ...this.pos }; this.prevQ = { ...this.q };
    this.t += dt;
    if (len3(inp.heading) > 1e-9) this.heading = norm3(v3(inp.heading.x, 0, inp.heading.z));
    if (inp.takeoff) this.takeOff();
    if (inp.wings && !this.perch) { if (this.on) this.on = false; else if (this.fuel > 0) { this.on = true; this.limited = 'none'; } }

    if (this.perch) {                                          // sitting: no flight, pads hold (adhesion margin is huge at this size)
      this.vel = v3(); this.on = false; this.f = this.U = this.P = this.thrust = 0;
      this.attitude(this.perch.n, dt);
      return;
    }

    let force = v3(0, -this.mass * G, 0);
    if (this.on) force = add3(force, this.flightForce(inp, dt));
    else { this.f = this.U = this.P = this.thrust = 0; this.tilt *= 0.8; }

    // blended Stokes + quadratic drag on a sphere of radius 0.3 L (same as 2D)
    const rd = 0.3 * this.L, k1 = 6 * Math.PI * AIR_MU * rd, k2 = 0.5 * AIR_RHO * 1.0 * Math.PI * rd * rd;
    force = add3(force, mul3(this.vel, -(k1 + k2 * this.speed)));

    // semi-implicit Euler (same integrator as 2D)
    this.vel = add3(this.vel, mul3(force, dt / this.mass));
    this.pos = add3(this.pos, mul3(this.vel, dt));

    const lean = this.on ? norm3(add3(mul3(this.thrustDir, 0.6), mul3(UP, 0.4))) : UP;
    this.attitude(lean, dt);
    this.collide(inp, shapes);
  }

  private flightForce(inp: FlyInput, dt: number): V3 {
    const w = this.sp.wing!, m = this.mass;
    const vT = v3(inp.move.x * this.vRef, inp.move.y * this.vRef * 0.5, inp.move.z * this.vRef);
    // desired force: cancel gravity and close the velocity error
    const Fx = m * KV * (vT.x - this.vel.x), Fz = m * KV * (vT.z - this.vel.z), Fy = m * (G + KV * (vT.y - this.vel.y));
    const Fh = Math.hypot(Fx, Fz);
    let tilt = Math.atan2(Fh, Math.max(Fy, 1e-12));
    tilt = Math.min(TILT_MAX, tilt);
    let T = Math.hypot(Fh, Math.max(Fy, 0));
    if (Fy <= 0) T = 0;                                      // asked to fall faster than gravity: wings idle
    let U = Math.sqrt((2 * T) / (AIR_RHO * w.CL * w.S));
    const Umax = Math.cbrt((2 * this.Pmax) / (AIR_RHO * w.CD * w.S));   // muscle power cap
    this.limited = 'none';
    if (U > Umax) { U = Umax; this.limited = 'power'; }
    T = 0.5 * AIR_RHO * w.CL * w.S * U * U;
    const P = 0.5 * AIR_RHO * w.CD * w.S * U ** 3;
    this.U = U; this.f = U / (2 * w.Phi * w.r2); this.P = P; this.thrust = T; this.tilt = tilt;
    this.phase += 2 * Math.PI * this.f * dt; this.flewT += dt;
    this.fuel -= P * dt;
    if (this.fuel <= 0) { this.fuel = 0; this.on = false; this.limited = 'fuel'; return v3(); }
    const hx = Fh > 1e-15 ? Fx / Fh : 0, hz = Fh > 1e-15 ? Fz / Fh : 0;
    this.thrustDir = v3(Math.sin(tilt) * hx, Math.cos(tilt), Math.sin(tilt) * hz);
    return mul3(this.thrustDir, T);
  }

  /** Critically damped attitude loop toward a body frame with the given up and the current heading. */
  private attitude(up: V3, dt: number) {
    const target = qLook(this.heading, up);
    const e = qErr(this.q, target);
    this.omega = add3(this.omega, mul3(sub3(mul3(e, WN * WN), mul3(this.omega, 2 * WN)), dt));
    this.q = qIntegrate(this.q, this.omega, dt);
  }

  private collide(inp: FlyInput, shapes: Shape[]) {
    const cs = sphereContacts(shapes, this.pos, this.r);
    if (!cs.length) return;
    let perchOn: { n: V3; shape: Shape } | null = null;
    const vIn = this.vel;
    for (const c of cs) {
      this.pos = add3(this.pos, mul3(c.n, c.depth));
      const vn = dot3(this.vel, c.n);
      if (vn < 0) this.vel = sub3(this.vel, mul3(c.n, vn));
      // touchdown: with wings off the pads grab whatever they hit; with wings on, only an upward-facing surface
      // you are descending onto (so skimming a wall or a tabletop does not glue you to it)
      const descending = inp.move.y < 0 || dot3(vIn, c.n) < -0.1 * this.vRef;
      const land = !this.on || (c.n.y > 0.7 && descending);
      if (land && (!perchOn || c.n.y > perchOn.n.y)) perchOn = { n: c.n, shape: c.shape };
    }
    if (perchOn) {
      this.lastImpact = Math.max(0, -dot3(vIn, perchOn.n));
      this.perch = perchOn; this.vel = v3(); this.on = false;
      this.f = this.U = this.P = this.thrust = 0;
    }
  }

  /** Body axes in world (for the renderer and tests). */
  axes() { return { fwd: qRot(this.q, v3(1, 0, 0)), up: qRot(this.q, v3(0, 1, 0)), right: qRot(this.q, v3(0, 0, 1)) }; }
}

/** Terminal fall speed of a wingless/fuel-less body under the same drag law: solves m g = k1 v + k2 v^2. */
export function terminalSpeed(f: Fly3) {
  const rd = 0.3 * f.L, k1 = 6 * Math.PI * AIR_MU * rd, k2 = 0.5 * AIR_RHO * Math.PI * rd * rd, W = f.mass * G;
  return (-k1 + Math.sqrt(k1 * k1 + 4 * k2 * W)) / (2 * k2);
}
