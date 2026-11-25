import type { V } from './vec.ts';
import { add, sub, mul, dot, len, norm, clamp, cross } from './vec.ts';

/** adhesion: multiplier on pad tau and Gc (contamination/roughness). mu: friction coefficient. */
export interface Material { name: string; mu: number; adhesion: number; color: string }

export const MATERIALS = {
  glass: { name: 'glass', mu: 0.35, adhesion: 1.0, color: '#7fb8d6' },
  paper: { name: 'paper', mu: 0.7, adhesion: 0.8, color: '#d9c49a' },
  dusty: { name: 'dusty', mu: 0.3, adhesion: 0.004, color: '#8a8a8a' },
  sugar: { name: 'sugar', mu: 0.5, adhesion: 0.9, color: '#f472b6' },   // a sticky, tasty goal patch
} satisfies Record<string, Material>;

export type MaterialName = keyof typeof MATERIALS;

export interface Seg { a: V; b: V; mat: Material }
export interface Hit { p: V; n: V; t: V; seg: Seg; dist: number }

/** Closest point on any segment within maxDist of p. Normal always points into the (convex, CCW-wound) room. */
export function nearest(segs: Seg[], p: V, maxDist: number, exclude?: Seg | null): Hit | null {
  let best: Hit | null = null;
  for (const s of segs) {
    if (s === exclude) continue;
    const ab = sub(s.b, s.a);
    const l2 = dot(ab, ab);
    const u = l2 > 0 ? clamp(dot(sub(p, s.a), ab) / l2, 0, 1) : 0;
    const q = add(s.a, mul(ab, u));
    const d = len(sub(p, q));
    if (d <= maxDist && (!best || d < best.dist)) {
      const t = norm(ab);
      const n: V = { x: -t.y, y: t.x };   // terrain is a CCW closed room: the left-hand normal always points into the room, even for a pad that has sunk below the surface
      best = { p: q, n, t, seg: s, dist: d };
    }
  }
  return best;
}

/** Swept test: did the path p0->p1 cross a segment? Returns crossing hit (normal faces p0). */
export function sweep(segs: Seg[], p0: V, p1: V): Hit | null {
  let best: Hit | null = null;
  let bestU = Infinity;
  const r = sub(p1, p0);
  for (const s of segs) {
    const q = sub(s.b, s.a);
    const den = cross(r, q);
    if (Math.abs(den) < 1e-18) continue;
    const w = sub(s.a, p0);
    const u = cross(w, q) / den;      // along p0->p1
    const w2 = cross(w, r) / den;     // along segment
    if (u >= 0 && u <= 1 && w2 >= 0 && w2 <= 1 && u < bestU) {
      const t = norm(q);
      const n: V = { x: -t.y, y: t.x };
      bestU = u;
      best = { p: add(p0, mul(r, u)), n, t, seg: s, dist: 0 };
    }
  }
  return best;
}

/** Closed rectangular test room sized in body lengths so every scale feels the same. */
export function makeRoom(L: number, widthBodies = 100): { segs: Seg[]; W: number; H: number } {
  const W = widthBodies * L, H = 120 * L;   // tall enough that the flea's ~75-body-length apex never meets the ceiling
  const segs: Seg[] = [
    { a: { x: 0, y: 0 }, b: { x: W, y: 0 }, mat: MATERIALS.paper },   // floor
    { a: { x: W, y: 0 }, b: { x: W, y: H }, mat: MATERIALS.dusty },   // right wall (contaminated)
    { a: { x: W, y: H }, b: { x: 0, y: H }, mat: MATERIALS.glass },   // ceiling
    { a: { x: 0, y: H }, b: { x: 0, y: 0 }, mat: MATERIALS.glass },   // left wall
  ];
  return { segs, W, H };
}

/** Replace the part [u0,u1] (fractions along the segment) of segs[i] by a patch of another material. Index i keeps the first
 *  piece, so segs[0..3] stay the floor/right wall/ceiling/left wall; the patch and the remainder are appended. */
export function splitSeg(segs: Seg[], i: number, u0: number, u1: number, mat: Material) {
  const s = segs[i], d = sub(s.b, s.a);
  const p0 = add(s.a, mul(d, u0)), p1 = add(s.a, mul(d, u1));
  const tail: Seg = { a: p1, b: s.b, mat: s.mat };
  segs[i] = { a: s.a, b: p0, mat: s.mat };
  segs.push({ a: p0, b: p1, mat }, tail);
}

/** First segment crossed by the ray o + t*d (d unit), t in (0, maxT]. */
export function rayHit(segs: Seg[], o: V, d: V, maxT: number): { t: number; p: V; seg: Seg } | null {
  let best: { t: number; p: V; seg: Seg } | null = null;
  for (const s of segs) {
    const q = sub(s.b, s.a);
    const den = cross(d, q);
    if (Math.abs(den) < 1e-18) continue;
    const w = sub(s.a, o);
    const t = cross(w, q) / den, u = cross(w, d) / den;
    if (t > 1e-12 && t <= maxT && u >= 0 && u <= 1 && (!best || t < best.t)) best = { t, p: add(o, mul(d, t)), seg: s };
  }
  return best;
}
