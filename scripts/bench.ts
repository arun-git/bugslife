// Bench companion: turns a params file into a test sheet, and a measurement file into a calibrated params file.
//
//   node --experimental-strip-types --no-warnings scripts/bench.ts params/fly.json
//        prints what to measure and what the simulator predicts (with the sources of each number)
//   ... scripts/bench.ts params/fly.json --measured bench/fly-run1.json [--out params/fly-calibrated.json]
//        compares each measurement with the prediction, then writes a calibrated file (default: <input>.calibrated.json)
//
// measured file = the `Measured` shape from src/core/params.ts, e.g.
//   { "mass_kg": 1.3e-6, "thrust_N": { "f_Hz": 275, "N": 1.6e-5 }, "takeoff_speed_m_s": 2.1 }
import { readFileSync, writeFileSync } from 'node:fs';
import { calibrate, importParams, predict, SCHEMA } from '../src/core/params.ts';
import type { Measured, ParamsFile } from '../src/core/params.ts';

const args = process.argv.slice(2), flag = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const file = args.find(a => !a.startsWith('--') && a !== flag('--measured') && a !== flag('--out'));
if (!file) { console.error('usage: bench.ts <params.json> [--measured m.json] [--out out.json]'); process.exit(2); }

const p: ParamsFile = JSON.parse(readFileSync(file, 'utf8'));
if (p.schema !== SCHEMA) { console.error(`${file}: schema ${p.schema} is not ${SCHEMA}`); process.exit(2); }
const sp = importParams(p), pr = predict(sp);          // always recompute: the stored predictions are a convenience, not an input
const g = (x: number, d = 3) => (x === 0 ? '0' : Math.abs(x) >= 1e4 || Math.abs(x) < 1e-2 ? x.toExponential(d - 1) : x.toFixed(d));
const src = (path: string) => `[${p.sources[path] ?? '?'}]`;
const row = (a: string, b: string, c = '') => console.log(`  ${a.padEnd(54)} ${b.padEnd(26)} ${c}`);

console.log(`\n${sp.name}  L=${g(sp.L * 1000)} mm  mass=${g(sp.mass * 1e6)} mg  weight=${g(pr.weight_N * 1e3)} mN   (scale vs base: x${p.species.scale_vs_base})`);
console.log('\n1. CLIMB: pad pull-off (one pad, on the named surface)');
for (const [mat, c] of Object.entries(pr.climb.pull_off_N_per_pad)) row(`${mat}: peel at 90 deg / 30 deg / shear`, `${g(c.peel_90deg * 1e3)} / ${g(c.peel_30deg * 1e3)} / ${g(c.shear_0deg * 1e3)} mN`);
row('Gc, tau (pad)', `${g(sp.pad.Gc)} J/m2, ${g(sp.pad.tau)} Pa`, src('traits.climb.pad.Gc_J_m2'));
row('4 pads on paper: ceiling / wall safety factor', `${g(pr.climb.ceiling_safety_factor_paper, 1)}x / ${g(pr.climb.wall_safety_factor_paper, 1)}x`, 'must stay > 1 or the bug falls off');
console.log('\n2. JUMP');
row('takeoff speed (full charge)', `${g(pr.jump.takeoff_speed_m_s)} m/s`, src('traits.jump.springE_J_per_kg'));
row('peak acceleration / spring energy', `${g(pr.jump.peak_g, 1)} g / ${g(pr.jump.spring_energy_J * 1e6)} uJ`);
row('vacuum apex height', `${g(pr.jump.vacuum_apex_m * 100)} cm`);
row('friction cone half-angle (paper / glass / dusty)', `${['paper', 'glass', 'dusty'].map(k => g(pr.jump.cone_deg[k], 1)).join(' / ')} deg`, 'angle from the surface normal beyond which the foot slips (90 = never)');
if (pr.flight) {
  const f = pr.flight;
  console.log('\n3. FLIGHT (tethered on a load cell)');
  row('hover wingbeat frequency / power', `${g(f.hover_f_Hz, 1)} Hz / ${g(f.hover_P_W * 1e3)} mW`, src('traits.flight.wing.CL'));
  row('hover power per kg vs muscle limit', `${g(f.hover_W_per_kg, 1)} vs ${g(f.muscle_W_per_kg, 1)} W/kg`, f.can_hover ? 'can hover' : 'CANNOT hover');
  row('size factor at which hover power = muscle limit', `x${g(f.max_hover_scale_factor, 1)}`);
  console.log('  thrust table (drive the wing at these frequencies, read the load cell):');
  for (const t of f.thrust_table) row(`    f = ${g(t.f_Hz, 1)} Hz`, `${g(t.thrust_N * 1e3)} mN`, `${g(t.thrust_over_weight, 2)} x weight, aero power ${g(t.P_W * 1e3)} mW`);
}
console.log('\n4. SENSE: silk');
row('breaking load', `${g(pr.sense.silk_break_N * 1e3)} mN`, `${g(pr.sense.silk_break_over_weight, 1)} body weights ${src('traits.sense.silk.sigma_Pa')}`);
row('stiffness at 20 body lengths', `${g(pr.sense.silk_stiffness_N_per_m_at_20L)} N/m`);
row('antenna reach', `${g(pr.sense.antenna_reach_m * 1000)} mm`);

const mf = flag('--measured');
if (mf) {
  const m: Measured = JSON.parse(readFileSync(mf, 'utf8'));
  console.log(`\nMEASURED vs PREDICTED  (${mf})`);
  const cmp = (name: string, meas: number | undefined, pred: number | undefined, unit: string) => {
    if (meas === undefined || pred === undefined) return;
    const r = meas / pred; row(name, `${g(meas)} vs ${g(pred)} ${unit}`, `${g(r, 2)}x  ${Math.abs(r - 1) < 0.2 ? 'ok (within 20%)' : r < 1 ? 'LOWER than the sim: placeholder was optimistic' : 'HIGHER than the sim: placeholder was pessimistic'}`);
  };
  cmp('mass', m.mass_kg, sp.mass, 'kg');
  cmp('pad peel pull-off @90deg', m.pad_pull_off_peel90_N?.N, m.pad_pull_off_peel90_N ? pr.climb.pull_off_N_per_pad[m.pad_pull_off_peel90_N.material].peel_90deg : undefined, 'N');
  cmp('pad shear pull-off', m.pad_shear_N?.N, m.pad_shear_N ? pr.climb.pull_off_N_per_pad[m.pad_shear_N.material].shear_0deg : undefined, 'N');
  cmp('takeoff speed', m.takeoff_speed_m_s, pr.jump.takeoff_speed_m_s, 'm/s');
  if (m.thrust_N && sp.wing) { const U = 2 * sp.wing.Phi * m.thrust_N.f_Hz * sp.wing.r2; cmp(`thrust @ ${m.thrust_N.f_Hz} Hz`, m.thrust_N.N, 0.5 * 1.2 * sp.wing.CL * sp.wing.S * U * U, 'N'); }
  cmp('silk breaking load', m.silk_break_N, pr.sense.silk_break_N, 'N');
  const out = calibrate(p, m), of = flag('--out') ?? file.replace(/\.json$/, '') + '.calibrated.json';
  writeFileSync(of, JSON.stringify(out, null, 2) + '\n');
  console.log(`\ncalibrated ${out.calibration.length} parameter(s) -> ${of}`);
  for (const c of out.calibration) row(`  ${c.parameter}`, `${g(c.old)} -> ${g(c.new)}`);
  if (out.predictions.flight) row('  new hover frequency', `${g(out.predictions.flight.hover_f_Hz, 1)} Hz`, `(was ${g(pr.flight!.hover_f_Hz, 1)} Hz)`);
  console.log('  load the calibrated file in the simulator (Import params) and rerun the challenges.');
}
