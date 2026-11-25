// Pure physics helpers. SI units everywhere. No DOM, no rendering.
export const G = 9.81;
export const AIR_RHO = 1.2;      // kg/m^3
export const AIR_MU = 1.8e-5;    // Pa*s

export interface Vec2 { x: number; y: number }

/** Reynolds number: ratio of inertial to viscous forces. */
export const reynolds = (speed: number, L: number) => (AIR_RHO * Math.abs(speed) * L) / AIR_MU;

/** Blended drag: Stokes (linear) + quadratic. F = -(k1 v + k2 |v| v).
 *  k1 = 6*pi*mu*r (sphere radius r), k2 = 0.5*rho*Cd*A. */
export function dragForce(v: Vec2, r: number, Cd = 1.0, A = Math.PI * r * r): Vec2 {
  const k1 = 6 * Math.PI * AIR_MU * r;
  const k2 = 0.5 * AIR_RHO * Cd * A;
  const s = Math.hypot(v.x, v.y);
  const k = k1 + k2 * s;
  return { x: -k * v.x, y: -k * v.y };
}

/** Kendall peel model for a tape-like pad.
 *  theta = angle between pull direction and the surface plane (0 = pure shear, PI/2 = 90deg peel).
 *  Peel limit: F = Gc*b / (1 - cos(theta)); shear cap: F <= tau*A. */
export interface Pad { Gc: number; b: number; tau: number; area: number }
export function padCapacity(pad: Pad, theta: number): number {
  const shearCap = pad.tau * pad.area;
  const denom = 1 - Math.cos(theta);
  if (denom < 1e-6) return shearCap;
  return Math.min(shearCap, (pad.Gc * pad.b) / denom);
}

/** Safety factor for holding on a surface: capacity / load. <1 = falls. */
export const safetyFactor = (capacityN: number, loadN: number) => capacityN / loadN;

/** Square-cube scaling. Linear scale s: mass ~ s^3, pad area ~ s^2, pad width ~ s. */
export function scaleBug<T extends { mass: number; pad: Pad; L: number }>(bug: T, s: number): T {
  return {
    ...bug,
    L: bug.L * s,
    mass: bug.mass * s ** 3,
    pad: { ...bug.pad, b: bug.pad.b * s, area: bug.pad.area * s ** 2 },
  };
}

/** Spring/latch jump. Stored energy E = 1/2 k x^2, converted with efficiency eta.
 *  phi = takeoff angle above horizontal. Friction cone: need tan(phi) >= 1/mu or foot slips. */
export interface JumpIn { m: number; k: number; x: number; eta: number; stroke: number; mu: number; phi: number }
export function jump(j: JumpIn) {
  const E = 0.5 * j.k * j.x * j.x;
  const v0 = Math.sqrt((2 * j.eta * E) / j.m);
  const phiMin = Math.atan(1 / j.mu);               // steepest-cone edge
  const slipped = j.phi < phiMin;
  const phi = slipped ? phiMin : j.phi;
  const accel = (v0 * v0) / (2 * j.stroke);          // constant-accel over stroke
  return {
    E, v0, phi, slipped,
    vx: v0 * Math.cos(phi), vy: v0 * Math.sin(phi),
    peakG: accel / G,
    vacuumHeight: (v0 * Math.sin(phi)) ** 2 / (2 * G),
  };
}

/** Quasi-steady hover. Mean lift = 1/2 rho CL S Ubar^2, Ubar = 2*Phi*f*r2.
 *  Phi = stroke amplitude (rad, peak-to-peak), r2 = radius of 2nd moment of wing area. */
export interface Wing { S: number; r2: number; Phi: number; CL: number; CD: number }
export function hover(m: number, w: Wing) {
  const Ureq = Math.sqrt((2 * m * G) / (AIR_RHO * w.CL * w.S));
  const f = Ureq / (2 * w.Phi * w.r2);
  const P = 0.5 * AIR_RHO * w.CD * w.S * Ureq ** 3;   // aerodynamic profile power, W
  return { Ureq, f, P, powerPerKg: P / m };
}

/** Tether: damped spring, tension-only, snaps above Tmax. */
export function tetherTension(len: number, rest: number, lenRate: number, k: number, c: number, Tmax: number) {
  if (len <= rest) return { T: 0, snapped: false };
  const T = Math.max(0, k * (len - rest) + c * lenRate);
  return T > Tmax ? { T: 0, snapped: true } : { T, snapped: false };
}

/** Fixed-timestep accumulator (pure; the caller supplies time and step callback). */
export class FixedStep {
  acc = 0; last = -1;
  dt: number; maxSteps: number;
  constructor(dt = 1 / 240, maxSteps = 8) { this.dt = dt; this.maxSteps = maxSteps; }
  advance(nowMs: number, step: (dt: number) => void) {
    if (this.last < 0) this.last = nowMs;
    this.acc += Math.min((nowMs - this.last) / 1000, 0.1);
    this.last = nowMs;
    let n = 0;
    while (this.acc >= this.dt && n < this.maxSteps) { step(this.dt); this.acc -= this.dt; n++; }
    if (n === this.maxSteps) this.acc = 0;           // drop backlog: avoid spiral of death
    return { steps: n, alpha: this.acc / this.dt };  // alpha = render interpolation factor
  }
}

/** Largest launch angle from the surface normal (rad) that the feet can push without slipping.
 *  Peak leg force F is split into normal F*cos(b) and tangential F*sin(b). Tangential capacity is
 *  friction mu*Fn plus the pads' adhesive shear capacity S:  F sin b <= mu F cos b + S.
 *  Returns PI/2 when even a grazing push holds. */
export function jumpConeMax(F: number, mu: number, S: number): number {
  const ok = (b: number) => F * Math.sin(b) <= mu * F * Math.cos(b) + S;
  const hi = Math.PI / 2 - 1e-6;
  if (ok(hi)) return Math.PI / 2;
  let lo = 0, up = hi;
  for (let i = 0; i < 50; i++) { const mid = 0.5 * (lo + up); if (ok(mid)) lo = mid; else up = mid; }
  return lo;
}
