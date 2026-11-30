// Static 3D geometry: axis-aligned boxes and vertical cylinders, with sphere contact and ray casts.
// Kept deliberately simple (no meshes, no BVH): a kitchen at real scale is ~40 shapes, and a brute-force loop over them
// costs microseconds. The renderer draws the same shapes, so what you see is exactly what you collide with.
import type { V3 } from './v3.ts';
import { v3, sub3, len3, mul3, add3, dot3 } from './v3.ts';

export type Surface = 'wood' | 'tile' | 'ceramic' | 'glass' | 'paint' | 'metal' | 'fabric' | 'plant';
interface ShapeBase { name: string; color: number; surface: Surface; hidden?: boolean; emissive?: number; opacity?: number }
export interface Box extends ShapeBase { kind: 'box'; min: V3; max: V3 }
export interface Cyl extends ShapeBase { kind: 'cyl'; x: number; z: number; y0: number; y1: number; r: number }
export type Shape = Box | Cyl;

export interface Contact { n: V3; depth: number; shape: Shape }

export const box = (name: string, min: [number, number, number], max: [number, number, number], color: number, surface: Surface, extra: Partial<ShapeBase> = {}): Box =>
  ({ kind: 'box', name, min: v3(...min), max: v3(...max), color, surface, ...extra });
export const cyl = (name: string, x: number, z: number, y0: number, y1: number, r: number, color: number, surface: Surface, extra: Partial<ShapeBase> = {}): Cyl =>
  ({ kind: 'cyl', name, x, z, y0, y1, r, color, surface, ...extra });

/** Closest point on a shape's solid to p, and whether p is inside. */
function closest(s: Shape, p: V3): { q: V3; inside: boolean; n?: V3; depth?: number } {
  if (s.kind === 'box') {
    const q = v3(Math.min(Math.max(p.x, s.min.x), s.max.x), Math.min(Math.max(p.y, s.min.y), s.max.y), Math.min(Math.max(p.z, s.min.z), s.max.z));
    const inside = q.x === p.x && q.y === p.y && q.z === p.z;
    if (!inside) return { q, inside };
    // inside: leave through the nearest face
    const d = [p.x - s.min.x, s.max.x - p.x, p.y - s.min.y, s.max.y - p.y, p.z - s.min.z, s.max.z - p.z];
    let k = 0; for (let i = 1; i < 6; i++) if (d[i] < d[k]) k = i;
    const n = [v3(-1, 0, 0), v3(1, 0, 0), v3(0, -1, 0), v3(0, 1, 0), v3(0, 0, -1), v3(0, 0, 1)][k];
    return { q, inside, n, depth: d[k] };
  }
  const dx = p.x - s.x, dz = p.z - s.z, rr = Math.hypot(dx, dz);
  const y = Math.min(Math.max(p.y, s.y0), s.y1);
  const inR = rr <= s.r, inY = p.y >= s.y0 && p.y <= s.y1;
  if (inR && inY) {
    const side = s.r - rr, top = s.y1 - p.y, bot = p.y - s.y0;
    if (top <= side && top <= bot) return { q: p, inside: true, n: v3(0, 1, 0), depth: top };
    if (bot <= side) return { q: p, inside: true, n: v3(0, -1, 0), depth: bot };
    const n = rr > 1e-12 ? v3(dx / rr, 0, dz / rr) : v3(1, 0, 0);
    return { q: p, inside: true, n, depth: side };
  }
  const k = rr > s.r ? s.r / rr : 1;
  return { q: v3(s.x + dx * k, y, s.z + dz * k), inside: false };
}

/** All shapes a sphere (centre p, radius r) overlaps, with the push-out normal and depth. */
export function sphereContacts(shapes: Shape[], p: V3, r: number): Contact[] {
  const out: Contact[] = [];
  for (const s of shapes) {
    const c = closest(s, p);
    if (c.inside) { out.push({ n: c.n!, depth: c.depth! + r, shape: s }); continue; }
    const d = sub3(p, c.q), l = len3(d);
    if (l < r) out.push({ n: mul3(d, 1 / l), depth: r - l, shape: s });
  }
  return out;
}

/** Distance along unit ray d from o to the first shape (Infinity if none within maxT). Slab test for boxes, quadratic for cylinders. */
export function raycast(shapes: Shape[], o: V3, d: V3, maxT = Infinity): { t: number; shape: Shape | null; n: V3 } {
  let best = maxT, hit: Shape | null = null, hn = v3();
  for (const s of shapes) {
    if (s.kind === 'box') {
      let t0 = -Infinity, t1 = Infinity, nAx = 0, nSign = 0;
      const o_ = [o.x, o.y, o.z], d_ = [d.x, d.y, d.z], mn = [s.min.x, s.min.y, s.min.z], mx = [s.max.x, s.max.y, s.max.z];
      let ok = true;
      for (let i = 0; i < 3; i++) {
        if (Math.abs(d_[i]) < 1e-15) { if (o_[i] < mn[i] || o_[i] > mx[i]) { ok = false; break; } continue; }
        let a = (mn[i] - o_[i]) / d_[i], b = (mx[i] - o_[i]) / d_[i];
        if (a > b) { const t = a; a = b; b = t; }
        if (a > t0) { t0 = a; nAx = i; nSign = -Math.sign(d_[i]); }
        t1 = Math.min(t1, b);
      }
      if (ok && t0 <= t1 && t0 > 0 && t0 < best) {
        best = t0; hit = s; hn = v3(nAx === 0 ? nSign : 0, nAx === 1 ? nSign : 0, nAx === 2 ? nSign : 0);
      }
    } else {
      // side: (ox + t dx - x)^2 + (oz + t dz - z)^2 = r^2
      const ox = o.x - s.x, oz = o.z - s.z, A = d.x * d.x + d.z * d.z, B = 2 * (ox * d.x + oz * d.z), C = ox * ox + oz * oz - s.r * s.r;
      if (A > 1e-15) {
        const disc = B * B - 4 * A * C;
        if (disc >= 0) {
          const t = (-B - Math.sqrt(disc)) / (2 * A), y = o.y + t * d.y;
          if (t > 0 && t < best && y >= s.y0 && y <= s.y1) { best = t; hit = s; hn = v3((ox + t * d.x) / s.r, 0, (oz + t * d.z) / s.r); }
        }
      }
      // caps
      if (Math.abs(d.y) > 1e-15) for (const [yc, ny] of [[s.y1, 1], [s.y0, -1]] as const) {
        const t = (yc - o.y) / d.y;
        if (t > 0 && t < best && Math.hypot(ox + t * d.x, oz + t * d.z) <= s.r && Math.sign(-d.y) === ny) { best = t; hit = s; hn = v3(0, ny, 0); }
      }
    }
  }
  return { t: hit ? best : Infinity, shape: hit, n: hn };
}

/** Height of the first surface straight below p (for the blob shadow and the altimeter). */
export const groundBelow = (shapes: Shape[], p: V3) => { const r = raycast(shapes, p, v3(0, -1, 0)); return r.shape ? p.y - r.t : 0; };

export const shapeTop = (s: Shape) => (s.kind === 'box' ? s.max.y : s.y1);
export const shapeCentre = (s: Shape): V3 => (s.kind === 'box' ? mul3(add3(s.min, s.max), 0.5) : v3(s.x, (s.y0 + s.y1) / 2, s.z));
export const insideXZ = (s: Shape, p: V3, margin = 0) => s.kind === 'box'
  ? p.x >= s.min.x - margin && p.x <= s.max.x + margin && p.z >= s.min.z - margin && p.z <= s.max.z + margin
  : Math.hypot(p.x - s.x, p.z - s.z) <= s.r + margin;
export { dot3 };
