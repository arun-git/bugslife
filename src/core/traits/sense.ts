import type { V } from '../vec.ts';
import { add, sub, mul, dot, cross, len, norm, rot } from '../vec.ts';
import { rayHit } from '../terrain.ts';
import type { Seg } from '../terrain.ts';
import type { StepCtx, World } from '../world.ts';
import type { SilkParams, Species } from '../bug.ts';

/** Tactile sensing and silk tether.
 *  Antenna: a fan of short rays (1.5 body lengths) from the head. Whatever they touch is remembered, with its material, so a "touch-only"
 *  room can be drawn from what the bug has palpated. Tether: a tension-only spring-damper T = k(l - l0) + c*dl/dt that snaps above
 *  Tmax = sigma*A. Silk diameter scales with body length (d = 4e-4 L), so strength ~ L^2 but weight ~ L^3: the safety factor falls as 1/size. */
export const SILK: SilkParams = { dRatio: 4e-4, sigma: 1e9, E: 1e10, zeta: 0.3, range: 130, reel: 5, winchLimit: 0.7 };   // placeholders: spider-dragline-like
export const silkOf = (sp: Species): SilkParams => ({ ...SILK, ...sp.silk });
export const ANTENNA = { reach: 1.5, angles: [-70, -35, 0, 35, 70].map(a => a * Math.PI / 180), bin: 0.25 };

export interface Touch { x: number; y: number; mat: string; t: number }
export interface Tether {
  active: boolean; anchor: V; seg: Seg | null; l0: number; len: number; T: number; Tmax: number; k: number; c: number;
}
export interface SnapEvent { t: number; T: number; Tmax: number; len: number; weights: number }
export interface SenseState {
  tether: Tether; snaps: SnapEvent[]; fired: number;
  touched: Map<string, Touch>; first: Record<string, number>;   // palpated points; first time each material was felt
  last: { mat: string; dist: number; t: number } | null;
  found: string | null;                                          // a goal material the bug has touched
  rays: { o: V; p: V; hit: boolean }[];                          // for drawing
  perimeterBins: number;
}

export function newSenseState(world: World): SenseState {
  const b = world.bug;
  return {
    tether: { active: false, anchor: { x: 0, y: 0 }, seg: null, l0: 0, len: 0, T: 0, Tmax: 0, k: 0, c: 0 },
    snaps: [], fired: 0, touched: new Map(), first: {}, last: null, found: null, rays: [],
    perimeterBins: (2 * world.W + 2 * world.H) / (ANTENNA.bin * b.L),
  };
}

export const silkArea = (L: number, sk: SilkParams = SILK) => Math.PI * (sk.dRatio * L) ** 2 / 4;
export const silkTmax = (L: number, sk: SilkParams = SILK) => sk.sigma * silkArea(L, sk);

function spinneret(world: World): V {
  const b = world.bug;
  return add(b.pos, rot({ x: -0.45 * b.L * world.facing, y: 0 }, b.theta));
}

export function senseStep(ctx: StepCtx) {
  const { bug: b, world, input, dt } = ctx;
  const S = world.sense, T = S.tether, L = b.L, sk = silkOf(b.sp);

  // ---- antenna ------------------------------------------------------------------------------------------------
  const head = add(b.pos, rot({ x: 0.46 * L * world.facing, y: 0 }, b.theta));
  const fwd = rot({ x: world.facing, y: 0 }, b.theta);
  S.rays.length = 0;
  for (const a of ANTENNA.angles) {
    const d = rot(fwd, a);
    const h = rayHit(world.segs, head, d, ANTENNA.reach * L);
    S.rays.push({ o: head, p: h ? h.p : add(head, mul(d, ANTENNA.reach * L)), hit: !!h });
    if (h) touch(world, h.p, h.seg.mat.name, h.t);
  }
  for (const p of b.pads) if (p.attached && p.mat) touch(world, p.pos, p.mat.name, 0);

  // ---- tether -------------------------------------------------------------------------------------------------
  for (const e of input.edges) {
    if (e.type !== 'down' || e.code !== 'Mouse2') continue;
    if (T.active) { T.active = false; continue; }                       // second click cuts the silk
    const o = spinneret(world), d = norm(sub(input.mouse, o));
    if (!isFinite(d.x) || !isFinite(d.y)) continue;
    const h = rayHit(world.segs, o, d, sk.range * L);
    if (!h) continue;
    const A = silkArea(L, sk), l0 = Math.max(0.5 * L, h.t);
    T.active = true; T.anchor = h.p; T.seg = h.seg; T.l0 = l0; T.len = h.t; T.T = 0; S.fired++;
    T.Tmax = sk.sigma * A; T.k = (sk.E * A) / l0; T.c = 2 * sk.zeta * Math.sqrt(T.k * b.mass);
  }
  if (!T.active) { T.T = 0; return; }

  const o = spinneret(world), r = sub(T.anchor, o), l = len(r), dir = mul(r, 1 / Math.max(l, 1e-12));
  // winch: Q reels in, C pays out; it cannot pull harder than winchLimit * Tmax
  const reel = sk.reel * L * dt;
  if (input.held.has('KeyQ') && T.T < sk.winchLimit * T.Tmax) T.l0 = Math.max(0.5 * L, T.l0 - reel);
  if (input.held.has('KeyC')) T.l0 += reel;
  T.k = (sk.E * silkArea(L, sk)) / T.l0; T.c = 2 * sk.zeta * Math.sqrt(T.k * b.mass);
  const vRel = dot(sub(b.vel, mul({ x: -b.omega * (o.y - b.pos.y), y: b.omega * (o.x - b.pos.x) }, -1)), dir);   // rate of change of length
  const lRate = -vRel;
  T.len = l;
  const tension = l > T.l0 ? Math.max(0, T.k * (l - T.l0) + T.c * lRate) : 0;
  T.T = tension;
  if (tension > T.Tmax) {
    S.snaps.push({ t: world.t, T: tension, Tmax: T.Tmax, len: l, weights: tension / (b.mass * 9.81) });
    T.active = false; T.T = 0; return;
  }
  const f = mul(dir, tension);
  b.force = add(b.force, f);
  b.torque += cross(sub(o, b.pos), f);
}

function touch(world: World, p: V, mat: string, dist: number) {
  const S = world.sense, q = ANTENNA.bin * world.bug.L;
  const key = `${Math.round(p.x / q)},${Math.round(p.y / q)}`;
  if (!S.touched.has(key)) {
    if (S.touched.size > 4000) S.touched.delete(S.touched.keys().next().value as string);
    S.touched.set(key, { x: p.x, y: p.y, mat, t: world.t });
  }
  if (S.first[mat] === undefined) S.first[mat] = world.t;
  S.last = { mat, dist, t: world.t };
  if (mat === 'sugar') S.found = mat;
}
