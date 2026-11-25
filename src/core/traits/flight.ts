import { AIR_RHO, G } from '../physics.ts';
import { hover } from '../physics.ts';
import { wrapAngle } from '../vec.ts';
import type { StepCtx, World } from '../world.ts';

/** Tier-1 flight: quasi-steady flapping wing with a fly-by-wire controller.
 *  The player asks for a velocity (W/S/A/D); the controller computes the thrust vector that would deliver it, converts thrust to
 *  wing-beat frequency with L = 1/2 rho CL S U^2 (U = 2 Phi f r2), and the muscles cap the result:
 *  profile power P = 1/2 rho CD S U^3 must stay below pSpec * m, and the fuel store drains at P.
 *  Because P/m grows as sqrt(size) while muscle power per kg does not, large fliers run out of power: the "why insects stay small" lesson. */
export const TILT_MAX = 40 * Math.PI / 180;      // stroke-plane tilt limit
const KV = 6;                                     // 1/s velocity loop gain
const WN = 20;                                    // rad/s attitude loop

export type Limiter = 'none' | 'power' | 'fuel';
export interface FlightState {
  on: boolean; f: number; U: number; P: number; thrust: number; tilt: number;
  fuel: number; fuelMax: number; limited: Limiter; vRef: number;
  Pmax: number; hoverF: number; hoverP: number; hoverOK: boolean;   // static facts about this body, for the HUD and the analyser
  phase: number; flewT: number;
}

export function newFlightState(world: World): FlightState {
  const b = world.bug, w = b.sp.wing;
  const st: FlightState = { on: false, f: 0, U: 0, P: 0, thrust: 0, tilt: 0, fuel: 0, fuelMax: 0, limited: 'none', vRef: 0, Pmax: 0, hoverF: 0, hoverP: 0, hoverOK: false, phase: 0, flewT: 0 };
  if (!w) return st;
  const h = hover(b.mass, w);
  st.Pmax = (b.sp.pSpec ?? 0) * b.mass;
  st.hoverF = h.f; st.hoverP = h.P; st.hoverOK = h.P <= st.Pmax;
  st.fuelMax = st.fuel = (b.sp.fuelPerKg ?? 0) * b.mass;
  st.vRef = 60 * b.L;                              // top commanded speed: 60 body lengths per second
  return st;
}

export function flightStep(ctx: StepCtx) {
  const { bug: b, world, input, dt } = ctx;
  const w = b.sp.wing, F = world.flight;
  if (!w) return;
  for (const e of input.edges) {
    if (e.type === 'down' && e.code === 'KeyV') {
      if (F.on) F.on = false;
      else if (F.fuel > 0 && !world.jump.charging) { F.on = true; F.limited = 'none'; }
    }
  }
  if (!F.on) { F.f = F.U = F.P = F.thrust = 0; F.tilt += (0 - F.tilt) * 0.2; return; }

  // wings on: the feet let go and stay off
  for (const p of b.pads) { p.attached = false; p.cooldown = 0.12; p.force = { x: 0, y: 0 }; }

  const k = (c: string, c2: string) => input.held.has(c) || input.held.has(c2);
  const vT = { x: ((k('KeyD', 'ArrowRight') ? 1 : 0) - (k('KeyA', 'ArrowLeft') ? 1 : 0)) * F.vRef,
               y: ((k('KeyW', 'ArrowUp') ? 1 : 0) - (k('KeyS', 'ArrowDown') ? 1 : 0)) * F.vRef * 0.5 };
  // desired force: cancel gravity and close the velocity error
  const Fx = b.mass * KV * (vT.x - b.vel.x), Fy = b.mass * (G + KV * (vT.y - b.vel.y));
  let tilt = Math.atan2(Fx, Math.max(Fy, 1e-12));
  tilt = Math.max(-TILT_MAX, Math.min(TILT_MAX, tilt));
  let T = Math.hypot(Fx, Math.max(Fy, 0));
  if (Fy <= 0) T = 0;                                                       // asked to fall faster than gravity: wings idle
  // thrust -> wing speed -> frequency and power
  let U = Math.sqrt((2 * T) / (AIR_RHO * w.CL * w.S));
  const Umax = Math.cbrt((2 * F.Pmax) / (AIR_RHO * w.CD * w.S));          // muscle power cap
  F.limited = 'none';
  if (U > Umax) { U = Umax; F.limited = 'power'; }
  T = 0.5 * AIR_RHO * w.CL * w.S * U * U;
  const P = 0.5 * AIR_RHO * w.CD * w.S * U ** 3;
  F.U = U; F.f = U / (2 * w.Phi * w.r2); F.P = P; F.thrust = T; F.tilt = tilt;
  F.phase += 2 * Math.PI * F.f * dt; F.flewT += dt;
  F.fuel -= P * dt;
  if (F.fuel <= 0) { F.fuel = 0; F.on = false; F.limited = 'fuel'; return; }

  b.force.x += T * Math.sin(tilt); b.force.y += T * Math.cos(tilt);
  // the body leans with the stroke plane (critically damped attitude loop)
  b.torque += b.I * (WN * WN * wrapAngle(-tilt * 0.6 - b.theta) - 2 * WN * b.omega);
}
