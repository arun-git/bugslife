import type { V } from '../vec.ts';
import { add, sub, mul, dot, cross, len, norm, rot } from '../vec.ts';
import { G, padCapacity } from '../physics.ts';
import { nearest, sweep } from '../terrain.ts';
import type { StepCtx } from '../world.ts';

// Tunables (fractions of body length L unless noted)
export const REACH = 0.4;          // pad may attach to a surface within this distance (generous: stance sag + swing)
export const STRIDE = 0.15;        // anchor stretch that triggers a step (re-plant) with no drive input
export const TRANSFER = 0.25;      // an attached pad hops to a different surface that comes this close (corners)
export const EDGE_TOL = 0.3;       // a sliding foot may overhang a surface end by this much before it lets go
export const AWAY_DOT = 0.5;        // while driving, a pad on a surface whose normal points along travel lets go (leg lifts)
export const HOP_COOLDOWN = 0.3;     // s
export const PAD_COOLDOWN = 0.12;  // s, after a peel before a pad can re-attach
export const SWING = 0.015;        // s, a gait group stays up while stepping
export const DRIVE_G = 0.4;        // gait thrust authority in body weights (on top of gravity feed-forward when climbing)
export const VMAX_FROUDE = 0.25;   // vmax = this * sqrt(g L)  (Froude-scaled gait)

/**
 * climb trait. Four sticky pads in two gait groups. Each attached pad is a damped spring to a fixed
 * surface anchor. Demanded pad force is checked against capacity: pulling load uses Kendall peel +
 * shear cap, pushing load adds friction mu*N. Exceeding capacity peels the pad. Capacity scales with
 * material.adhesion (contamination). Walking = thrust at the stance group + alternate re-planting.
 */
export function climbStep(ctx: StepCtx) {
  const { bug, world, input, dt } = ctx;
  const L = bug.L, m = bug.mass;
  const np = bug.pads.length;

  for (const e of input.edges) {
    if (e.type === 'down' && e.code === 'KeyE') {
      bug.adhesionOn = !bug.adhesionOn;
      if (!bug.adhesionOn) for (const p of bug.pads) { p.attached = false; p.cooldown = PAD_COOLDOWN; }
    }
  }

  // Pad spring from natural frequency: all pads together sag 0.06 L under 1 g (scale-free), capped for stability.
  const w = Math.min(Math.sqrt(G / (0.06 * L)), 0.5 / dt);
  const k = (m / np) * w * w;          // per pad: effective mass m/np
  const c = 2 * 0.7 * (m / np) * w;    // zeta = 0.7

  // Drive intent (resolved first because the gait needs it to decide when to step)
  const h = input.held;
  const dx = (h.has('KeyD') || h.has('ArrowRight') ? 1 : 0) - (h.has('KeyA') || h.has('ArrowLeft') ? 1 : 0);
  const dy = (h.has('KeyW') || h.has('ArrowUp') ? 1 : 0) - (h.has('KeyS') || h.has('ArrowDown') ? 1 : 0);
  const want = norm({ x: dx, y: dy });
  const ex = rot({ x: 1, y: 0 }, bug.theta);
  const s = dot(want, ex);                       // component of intent along the body axis
  const driving = (dx !== 0 || dy !== 0) && Math.abs(s) > 0.2 && !world.jump.charging;   // crouched while winding the spring
  const dirMove = mul(ex, Math.sign(s));

  // Gait thrust (signed scalar along the body axis ex): gravity feed-forward along the travel direction (so a wall
  // can be climbed) + speed feedback. It is delivered as tangential pad force below, so traction limits apply.
  const vmax = VMAX_FROUDE * Math.sqrt(G * L);
  const nAtt0 = Math.max(1, bug.pads.filter(p => p.attached).length);
  const Fd = driving
    ? Math.sign(s) * m * G * Math.max(0, dirMove.y) + DRIVE_G * m * G * Math.max(-1, Math.min(1, (vmax * s - dot(bug.vel, ex)) / vmax))
    : 0;

  // A surface whose outward normal points along the direction of travel is one we are leaving.
  const leaving = (n: V) => driving && dot(n, dirMove) > AWAY_DOT;

  // --- Phase A: kinematics, attach, demanded force, capacity check (peel) ---
  const stretch = [0, 0];                        // per group: worst |ut|
  bug.pads.forEach((pad, i) => {
    const r = rot(pad.local, bug.theta);
    pad.prev = pad.pos;
    pad.pos = add(bug.pos, r);
    const vp: V = { x: bug.vel.x - bug.omega * r.y, y: bug.vel.y + bug.omega * r.x };
    pad.force = { x: 0, y: 0 };
    pad.cooldown = Math.max(0, pad.cooldown - dt);
    pad.hop = Math.max(0, pad.hop - dt);
    pad.peelFlash = Math.max(0, pad.peelFlash - dt);

    if (!pad.attached && bug.adhesionOn && pad.cooldown === 0) {
      const hit = sweep(world.segs, pad.prev, pad.pos) ?? nearest(world.segs, pad.pos, REACH * L);
      if (hit && !(leaving(hit.n) && bug.pads.some(o => o !== pad && o.attached))) {
        pad.attached = true; pad.anchor = hit.p; pad.n = hit.n; pad.t = hit.t; pad.mat = hit.seg.mat; pad.seg = hit.seg;
      }
    }
    if (!pad.attached || !pad.mat) { pad.load = 0; pad.util = 0; return; }

    // Lift off surfaces we are walking away from, as long as another pad still holds a surface we are not leaving.
    if (leaving(pad.n) && bug.pads.some(o => o !== pad && o.attached && !leaving(o.n))) {
      pad.attached = false; pad.cooldown = 0.08; pad.force = { x: 0, y: 0 };
      return;
    }

    // Corner handling: hop to another surface that has come close (e.g. floor -> wall).
    if (pad.seg && pad.hop === 0) {
      const alt = nearest(world.segs, pad.pos, TRANSFER * L, pad.seg);
      if (alt) { pad.anchor = alt.p; pad.n = alt.n; pad.t = alt.t; pad.mat = alt.seg.mat; pad.seg = alt.seg; pad.hop = HOP_COOLDOWN; }
    }
    const u = sub(pad.pos, pad.anchor);
    const un = dot(u, pad.n), ut = dot(u, pad.t);
    const vn = dot(vp, pad.n), vt = dot(vp, pad.t);
    const Fn = -k * un - c * vn;
    let Ft: number;
    if (driving) {
      // Walking: the leg muscles set the tangential force (thrust share); the foot spring is re-referenced so
      // it does not fight the motion. Traction (peel/friction capacity) is still enforced below.
      pad.anchor = add(pad.anchor, mul(pad.t, ut));
      const ab = sub(pad.seg!.b, pad.seg!.a);
      const abl = len(ab);
      const uu = dot(sub(pad.anchor, pad.seg!.a), ab) / (abl * abl);
      const over = Math.max(-uu, uu - 1) * abl;      // metres past either end of the surface
      if (over > EDGE_TOL * L) {                     // walked off the end of this surface
        pad.attached = false; pad.cooldown = 0; pad.force = { x: 0, y: 0 };
        return;
      }
      if (over > 0) pad.anchor = add(pad.seg!.a, mul(ab, Math.min(1, Math.max(0, uu))));
      Ft = (Fd / nAtt0) * dot(ex, pad.t);
    } else {
      Ft = -k * ut - c * vt;
    }
    const pull = Math.max(-Fn, 0), push = Math.max(Fn, 0);

    const pp = bug.sp.pad;
    const adh = { ...pp, Gc: pp.Gc * pad.mat.adhesion, tau: pp.tau * pad.mat.adhesion };
    let load: number, cap: number, theta: number;
    if (pull > 0) {
      theta = Math.atan2(pull, Math.abs(Ft));
      cap = padCapacity(adh, theta);
      load = Math.hypot(pull, Ft);
    } else {
      theta = 0;
      cap = adh.tau * adh.area + pad.mat.mu * push;
      load = Math.abs(Ft);
    }
    pad.load = load; pad.cap = cap; pad.theta = theta; pad.util = load / cap;

    if (pad.util > 1) {                            // peel / slip
      pad.attached = false; pad.cooldown = PAD_COOLDOWN; pad.peelFlash = 0.3;
      world.events.push({ t: world.t, pad: i, theta, load, cap, mat: pad.mat.name });
      if (world.events.length > 50) world.events.shift();
      return;
    }
    pad.force = add(mul(pad.n, Fn), mul(pad.t, Ft));
    if (!driving) stretch[pad.group] = Math.max(stretch[pad.group], Math.abs(ut));
  });

  // --- Phase B: gait. A group re-plants when stretched, if the other group is fully down. ---
  for (let g = 0; g < 2; g++) {
    const others = bug.pads.filter(p => p.group !== g);
    const grp = bug.pads.filter(p => p.group === g);
    const otherDown = others.length > 0 && others.every(p => p.attached);
    if (otherDown && stretch[g] > STRIDE * L) {
      for (const p of grp) if (p.attached) { p.attached = false; p.cooldown = SWING; p.force = { x: 0, y: 0 }; }
      break;                                       // never lift both groups in one step
    }
  }

  // --- Phase C: sum pad forces, margin telemetry ---
  let minMargin = Infinity;
  for (const p of bug.pads) {
    if (!p.attached) continue;
    bug.force = add(bug.force, p.force);
    bug.torque += cross(sub(p.pos, bug.pos), p.force);
    minMargin = Math.min(minMargin, p.cap / Math.max(p.load, 1e-30));
  }
  const att = bug.pads.filter(p => p.attached);
  world.tele.attached = att.length;
  world.tele.margin = att.length ? Math.min(minMargin, 999) : 0;

  // Steering: muscle torque turns the belly toward the mean surface normal of attached pads.
  if (att.length) {
    // While driving, surfaces that block the way (normal opposing travel) dominate: that is how the body
    // pitches up to climb a wall it walks into. Surfaces behind/under it count only a little.
    const wgt = (p: { n: V }) => (driving && dot(p.n, dirMove) > -0.3 ? 0.15 : 1);
    const navg = norm(att.reduce((acc, p) => add(acc, mul(p.n, wgt(p))), { x: 0, y: 0 }));
    const belly = rot({ x: 0, y: -1 }, bug.theta);
    const target = mul(navg, -1);
    const delta = Math.atan2(cross(belly, target), dot(belly, target));
    const ws = 0.7 * w;
    bug.torque += bug.I * (ws * ws * delta - 2 * 0.7 * ws * bug.omega);
    world.tele.surfaceAngleDeg = Math.atan2(navg.y, navg.x) * 180 / Math.PI;
  }

  if (driving && att.length && Math.abs(s) > 0.2) world.facing = Math.sign(dot(want, { x: 1, y: 0 })) || world.facing;

  // Mouse pull ("peel test"): spring to cursor, capped at 30 body weights.
  world.tele.pulling = false;
  if (input.mouse.down) {
    const d = sub(input.mouse, bug.pos);
    const dl = len(d);
    if (dl > 1e-12) {
      bug.force = add(bug.force, mul(d, (m * G * Math.min(30, 2 * dl / L)) / dl));
      world.tele.pulling = true;
    }
  }
}
