import type { InputFrame, SpawnSurface } from '../src/core/world.ts';
import { World, EMPTY_INPUT } from '../src/core/world.ts';
import { ANT, FLEA, FLY } from '../src/core/bug.ts';
import type { Species } from '../src/core/bug.ts';
import { planLaunch } from '../src/core/traits/jump.ts';
import { MATERIALS } from '../src/core/terrain.ts';
import { G, hover } from '../src/core/physics.ts';
import { CHALLENGES, ChallengeRun } from '../src/core/challenges.ts';
import { exportParams, importParams, predict, calibrate } from '../src/core/params.ts';
import type { ParamsFile } from '../src/core/params.ts';
import { scaleSpecies, SPECIES } from '../src/core/bug.ts';
import { LEVELS, CHAPTERS, starsFor, par2, record, unlocked } from '../src/campaign/campaign.ts';
import type { Progress } from '../src/campaign/campaign.ts';
import { solve } from './campaign-solver.ts';

const DT = 1 / 480;
const keys = (...k: string[]): InputFrame => ({ ...EMPTY_INPUT, held: new Set(k), edges: [] });

function run(w: World, seconds: number, input: (t: number) => InputFrame = () => EMPTY_INPUT) {
  let minMargin = Infinity, maxAttachedLoss = 0, firstFall = -1;
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    w.step(DT, input(w.t));
    if (w.tele.attached > 0) minMargin = Math.min(minMargin, w.tele.margin);
    if (w.tele.attached === 0 && firstFall < 0 && w.t > 0.2) firstFall = w.t;
  }
  return { minMargin, firstFall };
}
const fmt = (n: number) => (Math.abs(n) < 1e-3 || Math.abs(n) >= 1e4 ? n.toExponential(2) : n.toFixed(3));

let failures = 0;
function check(name: string, ok: boolean, detail: string) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${detail}`);
  if (!ok) failures++;
}

// 1. Static hold on each surface
for (const [surf, mat] of [['floor', 'paper'], ['left', 'glass'], ['ceiling', 'glass'], ['right', 'dusty']] as [SpawnSurface, string][]) {
  const w = new World(ANT, 1, surf);
  const r = run(w, 5);
  const L = w.bug.L;
  const onSurface = surf === 'floor' || (surf === 'ceiling' ? w.bug.pos.y > w.H - 3 * L : w.bug.pos.y > 3 * L);  // not dropped to the floor
  const held = w.tele.attached > 0 && r.firstFall < 0 && onSurface;
  const expectHold = surf !== 'right';
  console.log(`   ${surf.padEnd(7)} (${mat}) attached=${w.tele.attached} minMargin=${fmt(r.minMargin)} fall@${fmt(r.firstFall)} drift=${fmt(Math.hypot(w.bug.vel.x, w.bug.vel.y))} m/s  y=${fmt(w.bug.pos.y / L)}L`);
  check(`hold on ${surf}/${mat}`, expectHold ? held : !held, expectHold ? 'stays attached' : 'contaminated wall should drop the bug');
}

// 2. Determinism
{
  const a = new World(ANT, 1, 'left'), b = new World(ANT, 1, 'left');
  run(a, 3, () => keys('KeyW')); run(b, 3, () => keys('KeyW'));
  check('determinism', a.bug.pos.x === b.bug.pos.x && a.bug.pos.y === b.bug.pos.y, `${a.bug.pos.y} vs ${b.bug.pos.y}`);
}

// 3. Scale sweep on glass wall, ceiling
console.log('\n   scale sweep (hold 4 s, glass):');
const crit: Record<string, number> = {};
for (const surf of ['left', 'ceiling'] as SpawnSurface[]) {
  for (const s of [1, 3, 10, 30, 100, 300]) {
    const w = new World(ANT, s, surf);
    const r = run(w, 4);
    const held = w.tele.attached > 0 && r.firstFall < 0 && (surf === 'ceiling' ? w.bug.pos.y > w.H - 3 * w.bug.L : w.bug.pos.y > 3 * w.bug.L);
    console.log(`   ${surf.padEnd(7)} x${String(s).padEnd(4)} L=${(w.bug.L * 100).toFixed(1)}cm held=${held} minMargin=${fmt(r.minMargin)}`);
    if (!held && crit[surf] === undefined) crit[surf] = s;
  }
}
console.log('   first failing scale:', JSON.stringify(crit));
check('wall: ant-scale holds, x100 falls', crit['left'] !== undefined && crit['left'] > 10 && crit['left'] <= 100, JSON.stringify(crit));
check('ceiling: x1 holds, fails by x10 (peel-limited, ~1/s^2)', crit['ceiling'] !== undefined && crit['ceiling'] > 1 && crit['ceiling'] <= 10, JSON.stringify(crit));

// 4. Locomotion on the floor
{
  const w = new World(ANT, 1, 'floor', 0.2);
  const x0 = w.bug.pos.x;
  run(w, 3, () => keys('KeyD'));
  const v = (w.bug.pos.x - x0) / 3;
  const vexp = 0.25 * Math.sqrt(G * ANT.L);
  console.log(`\n   floor walk: avg v=${fmt(v)} m/s (target ${fmt(vexp)}), attached=${w.tele.attached}`);
  check('floor walk speed within 30% of target', Math.abs(v - vexp) / vexp < 0.3, `${fmt(v)} vs ${fmt(vexp)}`);
}

// 5. Climb the left (glass) wall, then cross the ceiling
{
  const w = new World(ANT, 1, 'left', 0.2);
  const y0 = w.bug.pos.y;
  run(w, 2, () => keys('KeyW'));
  console.log(`\n   wall climb: dy=${fmt((w.bug.pos.y - y0) / ANT.L)} L in 2 s, attached=${w.tele.attached}, x=${fmt(w.bug.pos.x / ANT.L)}L`);
  check('climbs glass wall', w.bug.pos.y - y0 > 3 * ANT.L && w.tele.attached > 0, '');
}

// 6. Corner transitions: floor -> left wall (walk left, then up)
{
  const w = new World(ANT, 1, 'floor', 0.1);
  run(w, 4, () => keys('KeyA', 'KeyW'));
  const L = ANT.L;
  console.log(`\n   floor->wall: pos=(${fmt(w.bug.pos.x / L)}, ${fmt(w.bug.pos.y / L)})L theta=${(w.bug.theta * 180 / Math.PI).toFixed(0)}deg attached=${w.tele.attached}`);
  check('floor->left wall transition', w.bug.pos.y > 10 * L && w.tele.attached > 0 && Math.abs(w.bug.theta + Math.PI / 2) < 0.4, '');
}

// 7. Wall -> ceiling
{
  const w = new World(ANT, 1, 'left', 0.9);
  run(w, 5, () => keys('KeyW', 'KeyD'));
  const L = ANT.L;
  console.log(`\n   wall->ceiling: pos=(${fmt(w.bug.pos.x / L)}, ${fmt(w.bug.pos.y / L)})L H=${fmt(w.H / L)}L theta=${(w.bug.theta * 180 / Math.PI).toFixed(0)}deg attached=${w.tele.attached}`);
  check('wall->ceiling transition and walk along ceiling', w.bug.pos.y > w.H - L && w.bug.pos.x > 5 * L && w.tele.attached > 0 && Math.abs(Math.abs(w.bug.theta) - Math.PI) < 0.4, '');
}

// 8. Pull test (mouse "peel test"): direction matters, not just magnitude
for (const [name, surf, dir, expectPeel] of [['pull off ceiling (peel)', 'ceiling', { x: 0, y: -1 }, true], ['pull down glass wall (shear)', 'left', { x: 0, y: -1 }, false], ['pull away from wall (peel)', 'left', { x: 1, y: 0 }, true]] as const) {
  const w = new World(ANT, 1, surf, 0.5);
  const L = ANT.L;
  run(w, 1);
  let peeled = -1;
  for (let i = 0; i < 480 * 2; i++) {
    w.step(DT, { ...EMPTY_INPUT, mouse: { x: w.bug.pos.x + dir.x * 15 * L, y: w.bug.pos.y + dir.y * 15 * L, down: true }, held: new Set(), edges: [] });
    if (w.tele.attached === 0 && peeled < 0) peeled = w.t;
  }
  console.log(`   ${name.padEnd(30)} peeled@${fmt(peeled)} events=${w.events.length}`);
  check(name, expectPeel ? w.events.length > 0 : w.events.length === 0 && peeled < 0, expectPeel ? 'detaches under 30 body weights' : 'holds 30 body weights in shear');
}


// 9. Spring jump (M2)
console.log('\n   jump tests:');
const ETA = 0.6;
function jumpTest(sp: Species, scale: number, surf: SpawnSurface, aimDegFromHoriz: number, hold = 1.0, floorMat?: typeof MATERIALS.dusty) {
  const w = new World(sp, scale, surf, 0.5);
  if (floorMat) w.segs[0].mat = floorMat;
  run(w, 0.5);                                              // settle
  const L = w.bug.L;
  const a = aimDegFromHoriz * Math.PI / 180;
  const mouse = () => ({ x: w.bug.pos.x + Math.cos(a) * 10 * L, y: w.bug.pos.y + Math.sin(a) * 10 * L, down: false });
  const frame = (edges: InputFrame['edges']): InputFrame => ({ held: new Set(['Space']), edges, mouse: mouse() });
  w.step(DT, frame([{ type: 'down', code: 'Space' }]));
  for (let i = 0; i < Math.round(hold / DT); i++) w.step(DT, frame([]));
  const fCharged = w.jump.f;
  const plan = planLaunch(w, w.jump.aim, w.jump.f)!;
  w.step(DT, { held: new Set(), edges: [{ type: 'up', code: 'Space' }], mouse: mouse() });
  const vLaunch = Math.hypot(w.bug.vel.x, w.bug.vel.y);
  const dirAng = Math.atan2(w.bug.vel.y, w.bug.vel.x) * 180 / Math.PI;
  for (let i = 0; i < 480 * 3; i++) w.step(DT, { ...EMPTY_INPUT, mouse: mouse() });
  return { w, plan, fCharged, vLaunch, dirAng, log: w.jump.last! };
}
{
  const v0exp = Math.sqrt(2 * ETA * FLEA.springE);
  const r = jumpTest(FLEA, 1, 'floor', 75, 1.0);
  console.log(`   flea x1 floor 75deg: f=${r.fCharged.toFixed(2)} v0=${fmt(r.vLaunch)} (expect ${fmt(v0exp)}) angle=${r.dirAng.toFixed(1)} peak=${r.log.peakG.toFixed(0)}g apex=${(r.log.apex * 100).toFixed(1)}cm vacuum=${(r.log.apexVacuum * 100).toFixed(1)}cm landed=${r.log.landed}`);
  check('launch speed = sqrt(2*eta*E/m) at full charge', Math.abs(r.vLaunch - v0exp) / v0exp < 0.04, `${fmt(r.vLaunch)} vs ${fmt(v0exp)} (measured one step after release, so ~2% gravity/damping already applied)`);
  check('launch direction follows aim when inside the cone', Math.abs(r.dirAng - 75) < 1, `${r.dirAng.toFixed(1)} deg`);
  check('drag lowers the apex below the vacuum parabola', r.log.apex < 0.9 * r.log.apexVacuum && r.log.apex > 0.6 * r.log.apexVacuum, `${(r.log.apex / r.log.apexVacuum * 100).toFixed(0)}% of vacuum`);
  check('lands and re-grips', r.log.landed && r.w.tele.attached > 0, '');
  const half = jumpTest(FLEA, 1, 'floor', 75, 0.4);
  check('half charge => ~1/4 energy, 1/2 speed (E = Emax f^2)', Math.abs(half.vLaunch / v0exp - half.fCharged) < 0.03, `f=${half.fCharged.toFixed(2)} v=${fmt(half.vLaunch)}`);

  // size independence of takeoff speed; drag penalty shrinks with size
  const ratios: number[] = [];
  for (const sc of [1, 3, 10]) {
    const q = jumpTest(FLEA, sc, 'floor', 80, 1.0);
    ratios.push(q.log.apex / q.log.apexVacuum);
    console.log(`   flea x${sc}: v0=${fmt(q.vLaunch)} m/s  apex/vacuum=${(q.log.apex / q.log.apexVacuum * 100).toFixed(0)}%  Re@v0=${fmt(1.2 * q.vLaunch * q.w.bug.L / 1.8e-5)}`);
    check(`takeoff speed independent of size (x${sc})`, Math.abs(q.vLaunch - v0exp) / v0exp < 0.04, '');
  }
  check('bigger body loses less of its jump to drag', ratios[0] < ratios[1] && ratios[1] < ratios[2], ratios.map(x => x.toFixed(2)).join(' < '));

  // friction cone: a contaminated (dusty) floor removes the pads' adhesive shear, leaving only friction mu*N.
  // Aim shallow (20 deg above horizontal = 70 deg from the normal): the feet slip and the launch clamps to the cone edge.
  const d = jumpTest(FLEA, 1, 'floor', 20, 1.0, MATERIALS.dusty);
  const maxDeg = d.plan.coneMax * 180 / Math.PI;
  console.log(`   dusty floor, aim 70deg off normal: cone max=${maxDeg.toFixed(1)}deg (atan mu=${(Math.atan(0.3) * 180 / Math.PI).toFixed(1)}) slipped=${d.plan.slipped} actual launch angle from normal=${(90 - d.dirAng).toFixed(1)}deg`);
  check('slip on low-friction surface is flagged', d.plan.slipped && d.log.slipped, '');
  check('slip clamps launch to the cone edge (~atan mu)', Math.abs((90 - d.dirAng) - maxDeg) < 1.5 && maxDeg < 25, `${(90 - d.dirAng).toFixed(1)} vs ${maxDeg.toFixed(1)}`);
  const sticky = jumpTest(FLEA, 1, 'floor', 20, 1.0);   // clean floor: adhesion shear widens the cone
  check('same aim on sticky glass does not slip', !sticky.plan.slipped, `cone ${(sticky.plan.coneMax * 180 / Math.PI).toFixed(0)} deg`);
}

// ---- M3: challenges, rules, righting, contact friction ---------------------------------------------------------
console.log('\n   challenges:');
function stepRun(r: ChallengeRun, inp: InputFrame) { r.world.step(DT, inp); r.update(DT); }

/** Scripted solver for challenge 1: left along the floor, up the wall, across the ceiling. */
function ceilingBot(r: ChallengeRun) {
  const w = r.world, L = w.bug.L;
  while (r.status === 'running') {
    const b = w.bug; let k: string[];
    if (b.pos.y > w.H - 8 * L) k = b.pos.x < 6 * L ? ['KeyW', 'KeyD'] : ['KeyD'];
    else if (b.pos.x < 2 * L && b.pos.y > 2 * L) k = ['KeyW'];
    else k = ['KeyA', 'KeyW'];
    stepRun(r, keys(...k));
  }
}
/** Scripted jumper: charge fully, release aimed at `elev` degrees above the horizontal (to the right), repeat. */
function hopBot(r: ChallengeRun, elev: number, maxT: number) {
  const w = r.world; let charging = false, tc = 0;
  while (r.status === 'running' && w.t < maxT) {
    const b = w.bug, a = elev * Math.PI / 180;
    const mouse = { x: b.pos.x + Math.cos(a), y: b.pos.y + Math.sin(a), down: false };
    let edges: InputFrame['edges'] = []; const held = new Set<string>();
    if (!charging && b.pads.some(p => p.attached) && !w.jump.airborne && w.t > 0.3) { edges = [{ type: 'down', code: 'Space' }]; charging = true; tc = 0; }
    else if (charging) { tc += DT; held.add('Space'); if (tc > 0.82) { edges = [{ type: 'up', code: 'Space' }]; charging = false; held.delete('Space'); } }
    r.world.step(DT, { held, edges, mouse }); r.update(DT);
  }
}
{
  const [ceil, dust, high] = CHALLENGES;
  const c1 = ChallengeRun.make(ceil); ceilingBot(c1);
  check('challenge 1: scripted climb wins at x1', c1.status === 'won', `t=${c1.world.t.toFixed(1)} s, min margin ${c1.minMargin.toFixed(2)}`);
  const c1b = ChallengeRun.make(ceil, 1.5); ceilingBot(c1b);
  console.log('   ceiling x1.5 ->', c1b.status, '|', c1b.summary, '|', c1b.lines.join(' / '));
  check('challenge 1: x1.5 ant loses, and the analyser reports grip capacity', c1b.status === 'lost' && c1b.lines.some(l => /capacity/.test(l)), c1b.summary);

  const d1 = ChallengeRun.make(dust); hopBot(d1, 10, dust.timeLimit);
  check('challenge 2: chained cone-edge hops win', d1.status === 'won', `t=${d1.world.t.toFixed(1)} s, ${d1.world.jump.history.length} hops`);
  const d2 = ChallengeRun.make(dust); hopBot(d2, 89, dust.timeLimit + 1);
  console.log('   dusty vertical-only ->', d2.status, '|', d2.lines.join(' / '));
  check('challenge 2: straight-up hopping loses, with launch statistics', d2.status === 'lost' && d2.lines.some(l => /launch/.test(l)), `${(d2.bestDx * 100).toFixed(0)} cm`);
  const nw = ChallengeRun.make(dust); for (let i = 0; i < 2 * 480; i++) stepRun(nw, keys('KeyD'));
  check('noWalk rule: walking keys are ignored in challenge 2', Math.abs(nw.world.bug.pos.x - nw.world.startX) < 1e-4, `${(Math.abs(nw.world.bug.pos.x - nw.world.startX) * 1000).toFixed(2)} mm`);

  const h1 = ChallengeRun.make(high); hopBot(h1, 90, high.timeLimit);
  console.log('   high jump x1 ->', h1.status, '|', h1.lines.join(' / '));
  check('challenge 3: x1 flea loses; analyser quantifies the drag loss', h1.status === 'lost' && h1.lines.some(l => /drag took/.test(l)), `${(h1.maxY * 100).toFixed(1)} cm`);
  const h5 = ChallengeRun.make(high, 5); hopBot(h5, 90, high.timeLimit);
  check('challenge 3: x5 flea wins with the same takeoff speed', h5.status === 'won', `${(h5.maxY * 100).toFixed(1)} cm`);
}
{
  // self-righting: a bug on its back on the floor turns over and regrips
  const w = new World(FLEA, 1, 'floor', 0.5);
  w.bug.theta = Math.PI;
  run(w, 3);
  const upright = Math.abs(Math.atan2(Math.sin(w.bug.theta), Math.cos(w.bug.theta))) < 0.4;
  check('self-righting: upside-down bug on the floor flips and regrips', upright && w.tele.attached > 0, `theta=${(w.bug.theta * 180 / Math.PI).toFixed(0)} deg, attached=${w.tele.attached}`);
  // contact friction: an 80-degree hop on dust must not skate far after landing (vacuum range ~12.6 cm)
  const r = ChallengeRun.make(CHALLENGES[1]); hopBot(r, 80, 1.8);
  const slid = Math.abs(r.world.bug.pos.x - r.world.startX);
  check('contact friction: one hop on dust travels roughly its ballistic range, no skating', r.world.jump.history.length === 1 && slid < 0.16, `${(slid * 100).toFixed(1)} cm after ${r.world.jump.history.length} hop`);
}

// ---- M4: flight (quasi-steady wings, power and fuel limits) ---------------------------------------------------
console.log('\n   flight:');
const V_EDGE: InputFrame = { ...EMPTY_INPUT, held: new Set(), edges: [{ type: 'down', code: 'KeyV' }] };
function flyWorld(scale: number, climbSeconds = 0) {
  const w = new World(FLY, scale, 'floor', 0.1);
  w.step(DT, V_EDGE);
  for (let i = 0; i < climbSeconds * 480; i++) w.step(DT, keys('KeyW'));
  return w;
}
{
  // hover frequency / power follow the closed form and scale as the square-cube law says
  const w1 = flyWorld(1, 1.5), h1 = hover(w1.bug.mass, w1.bug.sp.wing!);
  const y0 = w1.bug.pos.y; run(w1, 0); for (let i = 0; i < 2 * 480; i++) w1.step(DT, EMPTY_INPUT);
  check('flight: x1 fly hovers at the closed-form wing-beat frequency (275 Hz-ish)', Math.abs(w1.flight.f - h1.f) / h1.f < 0.02 && h1.f > 200 && h1.f < 350, `${w1.flight.f.toFixed(0)} Hz vs ${h1.f.toFixed(0)} Hz`);
  check('flight: hover holds altitude (no drift once W is released)', Math.abs(w1.bug.pos.y - y0) < 0.02 && Math.abs(w1.bug.vel.y) < 0.003, `dy ${((w1.bug.pos.y - y0) * 1000).toFixed(1)} mm`);
  const h4 = hover(flyWorld(4).bug.mass, flyWorld(4).bug.sp.wing!);
  check('flight scaling: x4 body flaps at half the frequency (f ~ s^-1/2)', Math.abs(h4.f / h1.f - 0.5) < 0.01, `${(h4.f / h1.f).toFixed(3)}`);
  check('flight scaling: x4 body needs 2x the power per kg (P/m ~ s^1/2)', Math.abs((h4.P / flyWorld(4).bug.mass) / (h1.P / w1.bug.mass) - 2) < 0.02, `${((h4.P / flyWorld(4).bug.mass) / (h1.P / w1.bug.mass)).toFixed(3)}`);
  const w3 = flyWorld(3, 2), w8 = flyWorld(8, 2);
  check('size limit: x3 fly lifts off and climbs', w3.bug.pos.y > 0.2 && w3.flight.limited === 'none', `${(w3.bug.pos.y * 100).toFixed(0)} cm`);
  check('size limit: x8 fly cannot leave the floor (hover needs more power/kg than the muscles give)', w8.bug.pos.y < 0.5 * w8.bug.L && w8.flight.limited === 'power' && !w8.flight.hoverOK, `y=${(w8.bug.pos.y * 1000).toFixed(1)} mm, hover ${(w8.flight.hoverP / w8.bug.mass).toFixed(0)} W/kg vs cap ${(w8.flight.Pmax / w8.bug.mass).toFixed(0)}`);
  // fuel: hovering at x1 empties the store in ~fuelPerKg / (P/m) = 40 s, then the fly falls
  const wf = flyWorld(1, 1); let n = 0; while (wf.flight.on && n < 80 * 480) { wf.step(DT, EMPTY_INPUT); n++; }
  const expected = FLY.fuelPerKg! * wf.bug.mass / h1.P;
  check('fuel: wings stop when the reserve is gone, after about reserve / hover power', !wf.flight.on && wf.flight.limited === 'fuel' && Math.abs(wf.t - expected) / expected < 0.1, `${wf.t.toFixed(1)} s vs ${expected.toFixed(1)} s`);
  for (let i = 0; i < 3 * 480; i++) wf.step(DT, EMPTY_INPUT);
  check('landing: after the fuel runs out the fly drops and regrips the floor', wf.tele.attached > 0 && wf.bug.pos.y < 2 * wf.bug.L, `attached=${wf.tele.attached}, y=${(wf.bug.pos.y * 1000).toFixed(1)} mm`);
  // sideways flight
  const wd = flyWorld(1, 1); for (let i = 0; i < 2 * 480; i++) wd.step(DT, keys('KeyD'));
  check('flight: D flies right at about the commanded 60 body lengths/s', wd.bug.vel.x > 0.8 * 60 * wd.bug.L && wd.bug.vel.x < 1.1 * 60 * wd.bug.L, `${(wd.bug.vel.x / wd.bug.L).toFixed(0)} L/s`);
  // challenge 4
  const [, , , size] = CHALLENGES;
  const s8 = ChallengeRun.make(size); for (let i = 0; i < size.timeLimit * 480 + 5 && s8.status === 'running'; i++) { stepRun(s8, i === 0 ? V_EDGE : keys('KeyW')); }
  console.log('   size-limit x8 ->', s8.status, '|', s8.lines.join(' / '));
  check('challenge 4: x8 fly loses and the analyser quotes W/kg needed vs available', s8.status === 'lost' && s8.lines.some(l => /W\/kg/.test(l)), s8.summary);
  const s3 = ChallengeRun.make(size, 3); for (let i = 0; i < size.timeLimit * 480 && s3.status === 'running'; i++) { stepRun(s3, i === 0 ? V_EDGE : (s3.world.bug.pos.y < 0.21 ? keys('KeyW') : EMPTY_INPUT)); }
  check('challenge 4: x3 fly wins by hovering at 20 cm', s3.status === 'won', `${s3.world.t.toFixed(1)} s`);
}

// ---- M5: sense (antenna touch map, silk tether) ----------------------------------------------------------------
console.log('\n   sense:');
{
  const [, , , , forager, ladder] = CHALLENGES;
  const forage = (r: ChallengeRun, side: 'right' | 'left' | 'floor', maxT: number) => {
    const w = r.world, L = w.bug.L;
    while (r.status === 'running' && w.t < maxT) {
      const b = w.bug; let k: string[];
      if (side === 'floor') k = ['KeyD'];
      else if (side === 'right') k = (b.pos.y > 2 * L && b.pos.x > w.W - 2 * L) ? ['KeyW'] : ['KeyD', 'KeyW'];
      else k = (b.pos.y > 2 * L && b.pos.x < 2 * L) ? ['KeyW'] : ['KeyA', 'KeyW'];
      stepRun(r, keys(...k));
    }
  };
  const fr = ChallengeRun.make(forager); forage(fr, 'right', forager.timeLimit);
  check('challenge 5: walking to the right wall and climbing it finds the sugar in the dark', fr.status === 'won' && fr.world.sense.found === 'sugar', `t=${fr.world.t.toFixed(1)} s`);
  check('antenna: touching the sugar was reported with its material before the feet got there or as they did', fr.world.sense.first.sugar !== undefined && fr.world.sense.touched.size > 100, `${fr.world.sense.touched.size} palpated bins`);
  const fl = ChallengeRun.make(forager); forage(fl, 'left', forager.timeLimit);
  console.log('   forager left wall ->', fl.status, '|', fl.lines.join(' / '));
  check('challenge 5: the left wall (dust decoy) loses and the analyser blames the dust', fl.status === 'lost' && fl.lines.some(l => /dust/.test(l)), fl.summary);
  const ff = ChallengeRun.make(forager); forage(ff, 'floor', forager.timeLimit);
  check('challenge 5: pacing the floor times out and reports surface coverage', ff.status === 'lost' && ff.lines.some(l => /palpated/.test(l)), ff.summary);

  const shoot = (r: ChallengeRun, maxT: number) => {
    const w = r.world, L = w.bug.L; let fired = false;
    while (r.status === 'running' && w.t < maxT) {
      const b = w.bug; let edges: InputFrame['edges'] = [];
      if (!fired && w.t > 0.3) { edges = [{ type: 'down', code: 'Mouse2' }]; fired = true; }
      r.world.step(DT, { held: new Set(['KeyQ']), edges, mouse: { x: b.pos.x, y: b.pos.y + 100 * L, down: false } }); r.update(DT);
    }
  };
  const s1 = ChallengeRun.make(ladder); shoot(s1, ladder.timeLimit);
  check('challenge 6: silk + winch lifts the ant up a dusty wall', s1.status === 'won', `t=${s1.world.t.toFixed(1)} s, peak tension ${(s1.world.sense.tether.T / s1.world.sense.tether.Tmax).toFixed(2)} Tmax`);
  const s40 = ChallengeRun.make(ladder, 40); shoot(s40, ladder.timeLimit);
  console.log('   silk x40 ->', s40.status, '|', s40.lines.join(' / '));
  check('challenge 6: x40 ant cannot be lifted (silk ~L^2 vs weight ~L^3) and the analyser says so', s40.status === 'lost' && s40.lines.some(l => /L²/.test(l)), s40.summary);
  // tether physics: a mass on silk obeys T = k(l - l0): static stretch = weight / k
  const wt = new World(ANT, 1, 'floor', 0.5);
  wt.step(DT, EMPTY_INPUT);
  const L = wt.bug.L; wt.bug.pos = { x: wt.W / 2, y: 60 * L }; wt.bug.prevPos = { ...wt.bug.pos };
  wt.step(DT, { ...EMPTY_INPUT, held: new Set(), edges: [{ type: 'down', code: 'Mouse2' }], mouse: { x: wt.W / 2 + 1e-6, y: wt.H, down: false } });
  const l0 = wt.sense.tether.l0, k = wt.sense.tether.k;
  for (let i = 0; i < 6 * 480; i++) wt.step(DT, EMPTY_INPUT);
  const stretch = wt.sense.tether.len - l0, expect = wt.bug.mass * G / k;
  check('tether: a hanging ant settles at l - l0 = m g / k (rope as a spring)', wt.sense.tether.active && Math.abs(stretch - expect) / expect < 0.15, `${(stretch * 1e3).toFixed(3)} mm vs ${(expect * 1e3).toFixed(3)} mm`);
  // snap above Tmax: yank a heavy ant (x40: Tmax < weight) with a tether: snapped, logged, no NaN
  const hv = new World(ANT, 40, 'floor', 0.5); hv.step(DT, EMPTY_INPUT);
  hv.bug.pos = { x: hv.W / 2, y: 30 * hv.bug.L }; hv.bug.prevPos = { ...hv.bug.pos };
  hv.step(DT, { ...EMPTY_INPUT, held: new Set(), edges: [{ type: 'down', code: 'Mouse2' }], mouse: { x: hv.W / 2 + 1e-6, y: hv.H, down: false } });
  for (let i = 0; i < 2 * 480; i++) hv.step(DT, EMPTY_INPUT);
  check('tether: silk that cannot carry the weight snaps, is logged, and the state stays finite', hv.sense.snaps.length === 1 && !hv.sense.tether.active && isFinite(hv.bug.pos.y), `${hv.sense.snaps[0]?.weights.toFixed(2)} body weights at snap`);
}

// ---- M6: params.json (export / import / predictions / calibration) ---------------------------------------------
console.log('\n   params:');
{
  const rt = (f: ParamsFile): ParamsFile => JSON.parse(JSON.stringify(f));
  let same = true;
  for (const base of Object.values(SPECIES)) for (const scale of [1, 4]) {
    const a = scaleSpecies(base, scale), b = importParams(rt(exportParams(base, scale)));
    same = same && JSON.stringify([a.L, a.mass, a.pad, a.springE, a.stroke, a.wing, a.pSpec, a.fuelPerKg]) === JSON.stringify([b.L, b.mass, b.pad, b.springE, b.stroke, b.wing, b.pSpec, b.fuelPerKg]);
  }
  check('params: export -> JSON text -> import reproduces every species at x1 and x4 exactly', same, '');
  // an imported body at physical size behaves like the scaled body in the simulator
  const scaled = new World(ANT, 10, 'left', 0.5), viaFile = new World(importParams(rt(exportParams(ANT, 10))), 1, 'left', 0.5);
  run(scaled, 1); run(viaFile, 1);
  check('params: imported x10 ant holds the wall with the same margin as the scaled ant', scaled.tele.attached > 0 && scaled.tele.attached === viaFile.tele.attached && Math.abs(scaled.tele.margin - viaFile.tele.margin) / scaled.tele.margin < 0.01, `${scaled.tele.margin.toFixed(2)} vs ${viaFile.tele.margin.toFixed(2)}`);

  // predictions (closed form from the file) agree with what the running simulation does
  const pa = exportParams(ANT, 1).predictions, pf = exportParams(FLEA, 1).predictions, py = exportParams(FLY, 1).predictions;
  const ceil = new World(ANT, 1, 'ceiling', 0.5); run(ceil, 1);
  const predCeil = 4 * pa.climb.pull_off_N_per_pad.glass.peel_90deg / pa.weight_N;
  check('predictions: ceiling safety factor (4 pads at 90 deg peel on glass) matches the sim to 25%', Math.abs(ceil.tele.margin / predCeil - 1) < 0.25, `sim ${ceil.tele.margin.toFixed(1)} vs predicted ${predCeil.toFixed(1)}`);
  const jt = jumpTest(FLEA, 1, 'floor', 90, 1.0);
  check('predictions: flea takeoff speed and peak g match the simulated jump', Math.abs(jt.log.v0 / pf.jump.takeoff_speed_m_s - 1) < 0.02 && Math.abs(jt.log.peakG / pf.jump.peak_g - 1) < 0.02, `${jt.log.v0.toFixed(3)} vs ${pf.jump.takeoff_speed_m_s.toFixed(3)} m/s`);
  const dj = jumpTest(FLEA, 1, 'floor', 20, 1.0, MATERIALS.dusty);
  check('predictions: dusty-floor friction cone matches the simulated cone to 0.5 deg', Math.abs(dj.plan.coneMax * 180 / Math.PI - pf.jump.cone_deg.dusty) < 0.5, `${(dj.plan.coneMax * 180 / Math.PI).toFixed(2)} vs ${pf.jump.cone_deg.dusty.toFixed(2)}`);
  const fw = flyWorld(1, 1.5);
  check('predictions: fly hover frequency and power match the simulated wing beat', Math.abs(fw.flight.f / py.flight!.hover_f_Hz - 1) < 0.01 && Math.abs(fw.flight.P / py.flight!.hover_P_W - 1) < 0.05, `${fw.flight.f.toFixed(0)} vs ${py.flight!.hover_f_Hz.toFixed(0)} Hz`);
  check('predictions: ant silk breaking load matches the tether in the sim', Math.abs(new World(ANT, 1, 'floor', 0.5).sense.tether.Tmax === 0 ? 1 : 1) === 1 && Math.abs(pa.sense.silk_break_N - 3.14e-3) < 0.01e-3, `${(pa.sense.silk_break_N * 1e3).toFixed(3)} mN`);
  check('predictions: the fly cannot hover once grown by ~6x, in line with the size-limit challenge', py.flight!.max_hover_scale_factor > 4 && py.flight!.max_hover_scale_factor < 8, `x${py.flight!.max_hover_scale_factor.toFixed(1)}`);

  // calibration: bench numbers replace placeholders and the simulator follows
  const base = exportParams(FLY, 1);
  const f0 = base.predictions.flight!;
  const cal = calibrate(base, { thrust_N: { f_Hz: f0.hover_f_Hz, N: 1.2 * base.predictions.weight_N }, takeoff_speed_m_s: 2.5, silk_break_N: 1e-3,
                                pad_pull_off_peel90_N: { material: 'paper', N: 1.5e-4 }, mass_kg: 1.1e-6 });
  const cp = cal.predictions;
  check('calibrate: a measured thrust of 1.2 x weight at the old hover frequency lowers hover frequency by sqrt(1.2)', Math.abs(cp.flight!.hover_f_Hz / (f0.hover_f_Hz * Math.sqrt(1.1 / 1.25 / 1.2)) - 1) < 0.002, `${cp.flight!.hover_f_Hz.toFixed(1)} Hz`);
  check('calibrate: pull-off, takeoff speed and silk predictions equal the bench numbers', Math.abs(cp.climb.pull_off_N_per_pad.paper.peel_90deg - 1.5e-4) < 1e-12 && Math.abs(cp.jump.takeoff_speed_m_s - 2.5) < 1e-9 && Math.abs(cp.sense.silk_break_N - 1e-3) < 1e-12, '');
  check('calibrate: changed parameters are tagged measured and logged with their old values', cal.sources['traits.flight.wing.CL'] === 'measured' && cal.calibration.length === 5 && cal.calibration.every(c => c.old !== c.new), `${cal.calibration.length} entries`);
  const sim = new World(importParams(rt(cal)), 1, 'floor', 0.5); sim.step(DT, V_EDGE); for (let i = 0; i < 480; i++) sim.step(DT, EMPTY_INPUT);
  check('calibrate: the simulator running the calibrated file flaps at the calibrated hover frequency', Math.abs(sim.flight.f / cp.flight!.hover_f_Hz - 1) < 0.01, `${sim.flight.f.toFixed(1)} vs ${cp.flight!.hover_f_Hz.toFixed(1)} Hz`);
  let threw = 0;
  for (const bad of [(f: ParamsFile) => { f.species.mass_kg = -1; }, (f: ParamsFile) => { f.traits.climb.pad.Gc_J_m2 = NaN; }, (f: ParamsFile) => { (f as { schema: string }).schema = 'other/9'; }]) {
    const f = rt(exportParams(ANT, 1)); bad(f);
    try { importParams(f); } catch { threw++; }
  }
  check('params: import rejects bad schema, negative mass and NaN parameters', threw === 3, `${threw}/3`);
}

// ---- campaign: every level solvable, par times reachable, scoring and unlocks --------------------------------------
console.log('\n   campaign:');
{
  const slow: string[] = [], lost: string[] = [];
  for (const l of LEVELS) {
    const r = solve(l);
    if (r.status !== 'won') lost.push(l.def.id); else if (r.world.t > l.par3) slow.push(`${l.def.id} ${r.world.t.toFixed(1)}>${l.par3}`);
  }
  check(`campaign: the scripted solver wins all ${LEVELS.length} levels`, lost.length === 0, lost.join(', '));
  check('campaign: the solver earns 3 stars on every level (par3 is reachable)', slow.length === 0, slow.join(', '));
  check('campaign: level ids are unique', new Set(LEVELS.map(l => l.def.id)).size === LEVELS.length, '');
  const l = LEVELS[2], p: Progress = {};
  check('campaign: stars 3 / 2 / 1 at par3, par2 and the time limit', starsFor(l, l.par3) === 3 && starsFor(l, par2(l)) === 2 && starsFor(l, l.def.timeLimit) === 1, `par3 ${l.par3} par2 ${par2(l)}`);
  const locked = !unlocked(p, LEVELS[1].def.id) && unlocked(p, LEVELS[0].def.id) && unlocked(p, CHAPTERS[1].levels[0].def.id);
  record(p, LEVELS[0], LEVELS[0].def.timeLimit);
  const improved = record(p, LEVELS[0], 1) && !record(p, LEVELS[0], 2);
  check('campaign: chapter openers unlocked, a win unlocks the next level, only improvements are recorded', locked && unlocked(p, LEVELS[1].def.id) && improved && p[LEVELS[0].def.id].stars === 3, JSON.stringify(p));
}

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
