// 3D vector and quaternion helpers. Pure, allocation-light, no dependencies (three.js stays in the renderer).
// Axes: x right, y UP, z toward the viewer. SI units (metres).
export interface V3 { x: number; y: number; z: number }
export const v3 = (x = 0, y = 0, z = 0): V3 => ({ x, y, z });
export const add3 = (a: V3, b: V3): V3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const sub3 = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const mul3 = (a: V3, s: number): V3 => ({ x: a.x * s, y: a.y * s, z: a.z * s });
export const dot3 = (a: V3, b: V3) => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross3 = (a: V3, b: V3): V3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
export const len3 = (a: V3) => Math.hypot(a.x, a.y, a.z);
export const dist3 = (a: V3, b: V3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export const norm3 = (a: V3): V3 => { const l = len3(a); return l > 1e-15 ? mul3(a, 1 / l) : v3(); };
export const UP: V3 = { x: 0, y: 1, z: 0 };

/** Unit quaternion (w + xi + yj + zk). Body frame: +x forward (head), +y up (dorsal), +z right wing. */
export interface Q { w: number; x: number; y: number; z: number }
export const qId = (): Q => ({ w: 1, x: 0, y: 0, z: 0 });
export const qMul = (a: Q, b: Q): Q => ({
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
});
export const qConj = (q: Q): Q => ({ w: q.w, x: -q.x, y: -q.y, z: -q.z });
export const qNorm = (q: Q): Q => { const l = Math.hypot(q.w, q.x, q.y, q.z) || 1; return { w: q.w / l, x: q.x / l, y: q.y / l, z: q.z / l }; };
export const qAxisAngle = (axis: V3, ang: number): Q => { const s = Math.sin(ang / 2), a = norm3(axis); return { w: Math.cos(ang / 2), x: a.x * s, y: a.y * s, z: a.z * s }; };
/** Rotate a vector by q. */
export function qRot(q: Q, v: V3): V3 {
  const t = mul3(cross3(q, v), 2);                                     // t = 2 (q.xyz x v)
  return add3(add3(v, mul3(t, q.w)), cross3(q, t));
}
/** Orthonormal frame -> quaternion: columns are the body axes (forward, up, right) expressed in world. */
export function qFromBasis(f: V3, u: V3, r: V3): Q {
  const m00 = f.x, m01 = u.x, m02 = r.x, m10 = f.y, m11 = u.y, m12 = r.y, m20 = f.z, m21 = u.z, m22 = r.z;
  const tr = m00 + m11 + m22;
  let q: Q;
  if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; q = { w: 0.25 * s, x: (m21 - m12) / s, y: (m02 - m20) / s, z: (m10 - m01) / s }; }
  else if (m00 > m11 && m00 > m22) { const s = Math.sqrt(1 + m00 - m11 - m22) * 2; q = { w: (m21 - m12) / s, x: 0.25 * s, y: (m01 + m10) / s, z: (m02 + m20) / s }; }
  else if (m11 > m22) { const s = Math.sqrt(1 + m11 - m00 - m22) * 2; q = { w: (m02 - m20) / s, x: (m01 + m10) / s, y: 0.25 * s, z: (m12 + m21) / s }; }
  else { const s = Math.sqrt(1 + m22 - m00 - m11) * 2; q = { w: (m10 - m01) / s, x: (m02 + m20) / s, y: (m12 + m21) / s, z: 0.25 * s }; }
  return qNorm(q);
}
/** Body frame whose up is `up` and whose forward is as close to `fwd` as the up axis allows. */
export function qLook(fwd: V3, up: V3): Q {
  const u = norm3(up);
  let f = sub3(fwd, mul3(u, dot3(fwd, u)));
  if (len3(f) < 1e-9) f = Math.abs(u.x) < 0.9 ? cross3(u, { x: 0, y: 0, z: 1 }) : cross3(u, { x: 0, y: 1, z: 0 });
  f = norm3(f);
  return qFromBasis(f, u, cross3(f, u));
}
/** Rotation vector (axis * angle, shortest way) that takes a to b. */
export function qErr(a: Q, b: Q): V3 {
  let e = qMul(b, qConj(a));
  if (e.w < 0) e = { w: -e.w, x: -e.x, y: -e.y, z: -e.z };
  const s = Math.hypot(e.x, e.y, e.z);
  if (s < 1e-12) return v3();
  const ang = 2 * Math.atan2(s, e.w);
  return { x: (e.x / s) * ang, y: (e.y / s) * ang, z: (e.z / s) * ang };
}
/** Integrate orientation by world angular velocity w over dt. */
export function qIntegrate(q: Q, w: V3, dt: number): Q {
  const a = len3(w) * dt;
  return a < 1e-15 ? q : qNorm(qMul(qAxisAngle(w, a), q));
}
