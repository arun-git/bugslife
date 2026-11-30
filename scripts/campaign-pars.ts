// Runs the scripted solver on every campaign level and prints solver time and the suggested par3 (x1.5, at least +3 s).
// npm run pars
import { LEVELS, levelCode } from '../src/campaign/campaign.ts';
import { solve } from '../tests/campaign-solver.ts';

for (const l of LEVELS) {
  const r = solve(l);
  const t = r.status === 'won' ? r.world.t : NaN;
  const par = Math.min(l.def.timeLimit, Math.ceil(Math.max(1.5 * t, t + 3)));
  console.log(`${levelCode(l.def.id).padEnd(5)} ${l.def.id.padEnd(18)} ${r.status.padEnd(5)} solver ${t.toFixed(1).padStart(5)} s  par3 ${par} s  limit ${l.def.timeLimit} s${r.scale !== l.def.scale ? `  (solved at x${r.scale})` : ''}`);
}
