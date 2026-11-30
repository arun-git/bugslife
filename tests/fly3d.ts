// Headless checks for the 3D flight slice: node --experimental-strip-types tests/fly3d.ts
// The 2D game is the oracle: a 3D fly kept in one vertical plane must reproduce the 2D trajectory.
import { World, EMPTY_INPUT } from '../src/core/world.ts';
import type { InputFrame } from '../src/core/world.ts';
import { FLY } from '../src/core/bug.ts';
import { hover } from '../src/core/physics.ts';
import { Fly3, NO_INPUT, terminalSpeed } from '../src/core3d/fly.ts';
import type { FlyInput } from '../src/core3d/fly.ts';
import { Game3, PAR } from '../src/core3d/game.ts';
import { Autopilot, ROUTE, ROUTE_NO_SUGAR } from '../src/core3d/autopilot.ts';
import { raycast, sphereContacts, box, cyl } from '../src/core3d/room.ts';
import { ROOM } from '../src/core3d/kitchen.ts';
import { v3, len3, qRot, dot3 } from '../src/core3d/v3.ts';

const DT = 1 / 480;
let failures = 0;
const check = (name: string, ok: boolean, detail: string) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${detail}`); if (!ok) failures++; };
const perchOf = (g: Game3) => g.fly.perch;   // read through a call so TS does not narrow away a perch set inside step()
const mv = (x: number, y: number, z: number): FlyInput => ({ ...NO_INPUT, move: v3(x, y, z) });

// ---- 1. 2D oracle -----------------------------------------------------------------------------------------------
{
  const w = new World(FLY, 1, 'floor', 0.1);
  w.step(DT, { ...EMPTY_INPUT, edges: [{ type: 'down', code: 'KeyV' }] });
  const k = (...c: string[]): InputFrame => ({ ...EMPTY_INPUT, held: new Set(c), edges: [] });
  for (let i = 0; i < 1.5 * 480; i++) w.step(DT, k('KeyW'));
  const b = w.bug;
  const script: [number, string[], number, number][] = [[1, ['KeyD'], 1, 0], [0.5, ['KeyW', 'KeyA'], -1, 1], [1, [], 0, 0], [0.5, ['KeyS', 'KeyD'], 1, -1]];
  // the same flight in the x-y plane and, rotated 90 degrees about the vertical, in the z-y plane
  const fx = new Fly3(FLY, 1, v3(b.pos.x, b.pos.y, 0)), fz = new Fly3(FLY, 1, v3(0, b.pos.y, b.pos.x));
  for (const f of [fx, fz]) { f.on = true; f.fuel = w.flight.fuel; }
  fx.vel = v3(b.vel.x, b.vel.y, 0); fz.vel = v3(0, b.vel.y, b.vel.x);
  let maxErr = 0, maxErrZ = 0;
  for (const [sec, keys, h, u] of script) for (let i = 0; i < sec * 480; i++) {
    w.step(DT, k(...keys));
    fx.step(DT, mv(h, u, 0), []); fz.step(DT, mv(0, u, h), []);
    maxErr = Math.max(maxErr, Math.hypot(fx.pos.x - b.pos.x, fx.pos.y - b.pos.y), Math.abs(fx.pos.z));
    maxErrZ = Math.max(maxErrZ, Math.hypot(fz.pos.z - b.pos.x, fz.pos.y - b.pos.y), Math.abs(fz.pos.x));
  }
  check('oracle: 3D flight in the x-y plane retraces the 2D flight', maxErr < 1e-9, `max deviation ${maxErr.toExponential(1)} m over 3 s`);
  check('oracle: the same flight turned 90° (z-y plane) is identical (no preferred direction)', maxErrZ < 1e-9, `${maxErrZ.toExponential(1)} m`);
  check('oracle: fuel burned matches 2D', Math.abs(fx.fuel - w.flight.fuel) / w.flight.fuel < 1e-9, `${fx.fuel.toExponential(4)} vs ${w.flight.fuel.toExponential(4)} J`);
  check('oracle: wing-beat frequency matches 2D', Math.abs(fx.f - w.flight.f) < 1e-6, `${fx.f.toFixed(1)} vs ${w.flight.f.toFixed(1)} Hz`);
}

// ---- 2. flight physics in 3D ------------------------------------------------------------------------------------
{
  const f = new Fly3(FLY, 1, v3(0, 1, 0)); f.on = true; f.vel = v3();
  for (let i = 0; i < 2 * 480; i++) f.step(DT, NO_INPUT, []);
  const h = hover(f.mass, f.sp.wing!);
  check('hover: wing beat settles on the closed-form hover frequency', Math.abs(f.f / h.f - 1) < 0.01, `${f.f.toFixed(0)} vs ${h.f.toFixed(0)} Hz`);
  check('hover: altitude holds', Math.abs(f.pos.y - 1) < 0.01 && len3(f.vel) < 1e-3, `dy ${((f.pos.y - 1) * 1000).toFixed(2)} mm`);
  // diagonal flight: body points the way it is told, leans into the motion, reaches commanded speed
  const g = new Fly3(FLY, 1, v3(0, 1, 0), { vRefBodies: 120 }); g.on = true;
  const d = v3(Math.SQRT1_2, 0, Math.SQRT1_2);
  for (let i = 0; i < 2 * 480; i++) g.step(DT, { ...NO_INPUT, move: d, heading: d }, []);
  const ax = g.axes(), sp = dot3(g.vel, d);
  check('3D flight: diagonal command reaches ~120 body lengths/s along the diagonal', sp > 0.9 * g.vRef && sp < 1.05 * g.vRef, `${(sp / g.L).toFixed(0)} L/s`);
  check('attitude: body faces its heading', dot3(ax.fwd, d) > 0.98, `cos ${dot3(ax.fwd, d).toFixed(3)}`);
  // lean during acceleration
  const a = new Fly3(FLY, 1, v3(0, 1, 0), { vRefBodies: 120 }); a.on = true;
  for (let i = 0; i < 0.05 * 480; i++) a.step(DT, { ...NO_INPUT, move: v3(1, 0, 0), heading: v3(1, 0, 0) }, []);
  check('attitude: body pitches forward while it accelerates', a.axes().up.x > 0.02 && a.tilt > 5 * Math.PI / 180, `up.x ${a.axes().up.x.toFixed(2)}, stroke-plane tilt ${(a.tilt * 180 / Math.PI).toFixed(0)}°`);
  // fuel
  const e = new Fly3(FLY, 1, v3(0, 2, 0)); e.on = true; let n = 0;
  while (e.on && n < 120 * 480) { e.step(DT, NO_INPUT, []); n++; }
  const expect = e.fuelMax / e.hoverP;
  check('fuel: a full tank hovers for reserve / hover power (~40 s)', Math.abs(e.t - expect) / expect < 0.05, `${e.t.toFixed(1)} s vs ${expect.toFixed(1)} s`);
  // terminal speed
  const fall = new Fly3(FLY, 1, v3(0, 100, 0));
  for (let i = 0; i < 4 * 480; i++) fall.step(DT, NO_INPUT, []);
  const vt = terminalSpeed(fall);
  check('falling: a fuel-less fly tops out at its drag-limited terminal speed (~3 m/s)', Math.abs(-fall.vel.y / vt - 1) < 0.01 && vt > 2 && vt < 4, `${(-fall.vel.y).toFixed(2)} vs ${vt.toFixed(2)} m/s`);
}

// ---- 3. geometry -------------------------------------------------------------------------------------------------
{
  const shapes = [box('b', [0, 0, 0], [1, 1, 1], 0, 'wood'), cyl('c', 3, 0, 0, 1, 0.5, 0, 'wood')];
  const r1 = raycast(shapes, v3(0.5, 5, 0.5), v3(0, -1, 0));
  const r2 = raycast(shapes, v3(-1, 0.5, 0.5), v3(1, 0, 0));
  const r3 = raycast(shapes, v3(3, 0.5, -5), v3(0, 0, 1));
  const r4 = raycast(shapes, v3(3, 3, 0.2), v3(0, -1, 0));
  check('raycast: box top, box side, cylinder side, cylinder cap', Math.abs(r1.t - 4) < 1e-12 && r1.n.y === 1 && Math.abs(r2.t - 1) < 1e-12 && r2.n.x === -1 && Math.abs(r3.t - 4.5) < 1e-12 && r3.n.z < -0.99 && Math.abs(r4.t - 2) < 1e-12 && r4.n.y === 1,
    `${r1.t}, ${r2.t}, ${r3.t.toFixed(3)}, ${r4.t}`);
  const c1 = sphereContacts(shapes, v3(0.5, 1.05, 0.5), 0.1), c2 = sphereContacts(shapes, v3(0.5, 0.95, 0.5), 0.1);
  check('contacts: sphere resting on / sunk into a box top gets pushed up', c1.length === 1 && c1[0].n.y === 1 && Math.abs(c1[0].depth - 0.05) < 1e-12 && c2[0].n.y === 1 && Math.abs(c2[0].depth - 0.15) < 1e-12, `${c1[0]?.depth}, ${c2[0]?.depth}`);
}

// ---- 4. the kitchen ---------------------------------------------------------------------------------------------
{
  // fly flat out into the back wall for 5 s: never passes through
  const g = new Game3(); g.fly.perch = null; g.fly.on = true; g.fly.pos = v3(2.5, 1.5, 1.0);
  let minZ = Infinity;
  for (let i = 0; i < 5 * 480; i++) { g.step(DT, mv(0, 0, -1)); minZ = Math.min(minZ, g.fly.pos.z); }
  check('collision: flying into the back wall stops at the wall', minZ >= g.fly.r * 0.99 && !g.fly.perch, `closest ${(minZ * 1000).toFixed(2)} mm (radius ${(g.fly.r * 1000).toFixed(2)} mm), skimming not perching`);
  // descend onto the worktop: perches on top
  const h = new Game3(); h.fly.perch = null; h.fly.on = true; h.fly.pos = v3(1.2, 1.1, 0.5);
  for (let i = 0; i < 6 * 480 && !h.fly.perch; i++) h.step(DT, mv(0, -1, 0));
  check('landing: letting down onto the worktop perches on it', perchOf(h)?.shape.name === 'worktop' && Math.abs(h.fly.pos.y - 0.9 - h.fly.r) < 1e-6, `${perchOf(h)?.shape.name}, y=${h.fly.pos.y.toFixed(4)}`);
  // fuel-less fly falls and clings to whatever it hits; impact is harmless
  const k = new Game3(); k.fly.perch = null; k.fly.on = false; k.fly.pos = v3(2.0, 2.3, 1.2);
  for (let i = 0; i < 5 * 480 && !k.fly.perch; i++) k.step(DT, NO_INPUT);
  check('falling: a dropped fly lands on the floor below at < terminal speed', perchOf(k)?.shape.name === 'floor' && k.fly.lastImpact < terminalSpeed(k.fly), `${k.fly.lastImpact.toFixed(2)} m/s`);
  // starting point and everything else sits inside the room
  const s = new Game3();
  check('start: the fly starts perched on the bread board, inside the room', s.fly.perch?.shape.name === 'bread board' && s.fly.pos.x > ROOM.x0 && s.fly.pos.x < ROOM.x1, '');
  // size limit
  const big = new Game3(8);
  for (let i = 0; i < 3 * 480; i++) big.step(DT, { ...mv(0, 1, 0), takeoff: i === 0 });
  check('size limit: an x8 fly cannot leave the bread board (power-limited)', big.fly.pos.y < 0.92 + 2 * big.fly.L && !big.fly.hoverOK, `rose ${((big.fly.pos.y - 0.92) / big.fly.L).toFixed(2)} L, limiter ${big.fly.limited}`);
  const x3 = new Game3(3);
  for (let i = 0; i < 2 * 480; i++) x3.step(DT, { ...mv(0, 1, 0), takeoff: i === 0 });
  check('size limit: an x3 fly still flies', x3.fly.pos.y > 1.0, `y=${x3.fly.pos.y.toFixed(2)} m`);
}

// ---- 5. the course is finishable, and only with sugar -------------------------------------------------------------
{
  const fly = (route = ROUTE, limit = 400) => {
    const g = new Game3(), ap = new Autopilot(route);
    for (let i = 0; i < limit * 480 && g.status === 'playing'; i++) g.step(DT, ap.input(g));
    return { g, ap };
  };
  const { g } = fly();
  const refuels = g.events.filter(e => e.kind === 'refuel').length;
  check('course: the autopilot lands on the window sill and wins', g.status === 'won', `${g.status} at ${g.t.toFixed(1)} s, ${g.cp}/${g.cps.length} checkpoints, ${g.dist.toFixed(1)} m flown, ${g.fly.flewT.toFixed(0)} s wings on`);
  check('course: the winning route needed sugar', refuels >= 1, `${refuels} refuel stops`);
  check('stars: the autopilot earns 3 stars (par is beatable)', g.stars() === 3, `${g.t.toFixed(1)} s vs 3-star ${PAR.three} s`);
  const { g: dry } = fly(ROUTE_NO_SUGAR);
  check('course: skipping all sugar runs the tank dry and loses', dry.status === 'lost' && /fuel/i.test(dry.lines.join(' ')), `${dry.status} at checkpoint ${dry.cp}/${dry.cps.length}: ${dry.lines[0]}`);
  // determinism
  const a = fly(ROUTE, 30).g, b = fly(ROUTE, 30).g;
  check('determinism', a.fly.pos.x === b.fly.pos.x && a.fly.pos.y === b.fly.pos.y && a.fly.pos.z === b.fly.pos.z, '');
  const ax = qRot(a.fly.q, v3(0, 1, 0));
  check('attitude: quaternion stays unit length', Math.abs(len3(ax) - 1) < 1e-9, '');
}

console.log(failures ? `\n${failures} FAILED` : '\nall 3D checks passed');
process.exit(failures ? 1 : 0);
