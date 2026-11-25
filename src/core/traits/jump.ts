import type { V } from '../vec.ts';
import { add, sub, mul, dot, cross, len, norm, rot } from '../vec.ts';
import { G, dragForce, jumpConeMax } from '../physics.ts';
import { sweep } from '../terrain.ts';
import type { StepCtx, World } from '../world.ts';

export const CHARGE_TIME = 0.8;    // s to wind the spring from empty to full
export const ETA = 0.6;            // spring -> kinetic energy efficiency

export interface JumpPlan {
  f: number; v0: number; E: number; dir: V; aimAngle: number;   // aimAngle: signed angle from surface normal to aim (rad)
  coneMax: number; slipped: boolean; peakG: number; normal: V;
}
export interface JumpLog { v0: number; angleDeg: number; slipped: boolean; coneDeg: number; peakG: number; apex: number; apexVacuum: number; landed: boolean }
export interface JumpState {
  charging: boolean; f: number; aim: V; airborne: boolean; launchT: number; launchY: number; apexY: number;
  last: JumpLog | null; history: JumpLog[];
}
export const newJumpState = (): JumpState => ({ charging: false, f: 0, aim: { x: 0, y: 1 }, airborne: false, launchT: 0, launchY: 0, apexY: 0, last: null, history: [] });

/** What would happen if released now? Pure: used by both the launch and the preview overlay. */
export function planLaunch(world: World, aim: V, f: number): JumpPlan | null {
  const bug = world.bug;
  const att = bug.pads.filter(p => p.attached && p.mat);
  if (!att.length) return null;
  const m = bug.mass, L = bug.L, sp = bug.sp;
  const v0 = Math.sqrt(2 * ETA * sp.springE) * f;                  // E = Emax f^2 (x = f xmax)
  const E = sp.springE * m * f * f;
  const F = f > 0 ? (m * v0 * v0) / (2 * sp.stroke * L) : 0;      // peak push force over the stroke
  const n = norm(att.reduce((a, p) => add(a, p.n), { x: 0, y: 0 }));
  const mu = att.reduce((a, p) => a + p.mat!.mu, 0) / att.length;
  const S = att.reduce((a, p) => a + sp.pad.tau * p.mat!.adhesion * sp.pad.area, 0);   // adhesive shear capacity
  const coneMax = jumpConeMax(F, mu, S);
  const a = norm(aim);
  const beta = Math.atan2(cross(n, a), dot(n, a));                 // signed, from normal to aim
  const used = Math.sign(beta || 1) * Math.min(Math.abs(beta), coneMax);
  return { f, v0, E, dir: rot(n, used), aimAngle: beta, coneMax, slipped: Math.abs(beta) > coneMax + 1e-9, peakG: F / (m * G), normal: n };
}

/** Ballistic path from the bug's centre of mass. Stops at the first terrain hit or after tmax. */
export function trajectory(world: World, plan: JumpPlan, withDrag: boolean, tmax = 3): V[] {
  const bug = world.bug, m = bug.mass;
  let p: V = { ...bug.pos }, v: V = add(bug.vel, mul(plan.dir, plan.v0));
  const pts: V[] = [{ ...p }];
  const dt = 1 / 480;
  for (let t = 0, i = 0; t < tmax; t += dt, i++) {
    let F: V = { x: 0, y: -m * G };
    if (withDrag) F = add(F, dragForce(v, 0.3 * bug.L, 1.0, Math.PI * (0.3 * bug.L) ** 2));
    v = add(v, mul(F, dt / m));
    const q = add(p, mul(v, dt));
    const hit = sweep(world.segs, p, q);
    if (hit) { pts.push(hit.p); break; }
    p = q;
    if (i % 4 === 0) pts.push({ ...p });
  }
  return pts;
}

export function jumpStep(ctx: StepCtx) {
  const { bug, world, input, dt } = ctx;
  const J = world.jump;
  const att = bug.pads.filter(p => p.attached);
  const d = sub(input.mouse, bug.pos);
  J.aim = len(d) > 1e-12 ? norm(d) : { x: 0, y: 1 };

  if (J.airborne) {
    J.apexY = Math.max(J.apexY, bug.pos.y);
    if (att.length && world.t - J.launchT > 0.05) {                // landed
      J.airborne = false;
      if (J.last) { J.last.apex = J.apexY - J.launchY; J.last.landed = true; }
    }
  }

  for (const e of input.edges) {
    if (e.code !== 'Space') continue;
    if (e.type === 'down' && att.length && !J.airborne) { J.charging = true; J.f = 0; }
    if (e.type === 'up' && J.charging) {
      J.charging = false;
      const plan = planLaunch(world, J.aim, Math.max(J.f, 0.02));
      if (plan) {
        bug.vel = add(bug.vel, mul(plan.dir, plan.v0));
        for (const p of bug.pads) { p.attached = false; p.cooldown = 0.12; p.force = { x: 0, y: 0 }; }
        J.airborne = true; J.launchT = world.t; J.launchY = bug.pos.y; J.apexY = bug.pos.y;
        const vy = plan.v0 * plan.dir.y;
        J.last = {
          v0: plan.v0, angleDeg: Math.atan2(plan.dir.y, plan.dir.x) * 180 / Math.PI, slipped: plan.slipped, coneDeg: plan.coneMax * 180 / Math.PI, peakG: plan.peakG,
          apex: 0, apexVacuum: vy > 0 ? (vy * vy) / (2 * G) : 0, landed: false,
        };
        J.history.push(J.last);
        J.f = 0;
      }
    }
  }

  if (J.charging) {
    if (!att.length) { J.charging = false; J.f = 0; }               // lost grip: spring unloads
    else J.f = Math.min(1, J.f + dt / CHARGE_TIME);
  }
}
