// E5 gate: keep a candidate only if (1) it is structurally valid, (2) the scripted solver wins, (3) a deliberately wrong
// strategy loses, (4) doing nothing loses, (5) the solver is deterministic, (6) the failure text carries numbers.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { ChallengeRun } from '../src/core/challenges.ts';
import { checkSpec, toDef } from './spec.ts';
import type { ChallengeSpec } from './spec.ts';
import { RIGHT, WRONG, IDLE } from './bots.ts';

const here = path.dirname(new URL(import.meta.url).pathname);
const cands: ChallengeSpec[] = JSON.parse(fs.readFileSync(path.join(here, 'candidates.json'), 'utf8'));
fs.mkdirSync(path.join(here, 'accepted'), { recursive: true });
const rows: any[] = []; let kept = 0;
for (const s of cands) {
  const errs = checkSpec(s);
  if (errs.length) { rows.push({ id: s.id, family: s.family, verdict: 'REJECT', why: 'invalid spec: ' + errs.join('; ') }); continue; }
  const def = toDef(s);
  const run = (bot: (r: ChallengeRun) => void) => { const r = ChallengeRun.make(def); bot(r); return r; };
  const a = run(RIGHT[s.family]), a2 = run(RIGHT[s.family]), w = run(WRONG[s.family].bot), i = run(IDLE);
  const why: string[] = [];
  if (a.status !== 'won') why.push(`solver ${a.status} (${a.summary}; progress ${a.progress.toFixed(2)})`);
  if (w.status !== 'lost') why.push(`wrong strategy "${WRONG[s.family].name}" ${w.status}`);
  if (i.status !== 'lost') why.push('idle wins');
  if (a.world.t !== a2.world.t) why.push('solver not deterministic');
  if (w.status === 'lost' && !w.lines.some(l => /\d/.test(l))) why.push('failure text has no numbers');
  const ok = why.length === 0; if (ok) { kept++; fs.writeFileSync(path.join(here, 'accepted', `${s.id}.json`), JSON.stringify(s, null, 2) + '\n'); }
  rows.push({ id: s.id, family: s.family, scale: s.scale, verdict: ok ? 'KEEP' : 'REJECT', why: why.join(' | '), solverT: a.status === 'won' ? +a.world.t.toFixed(1) : null, wrongSays: w.lines[0] ?? '' });
}
for (const r of rows) console.log(`${r.verdict.padEnd(6)} ${r.id.padEnd(22)} ${String(r.family).padEnd(13)} x${String(r.scale ?? '').padEnd(5)} ${r.verdict === 'KEEP' ? `solver ${r.solverT}s | wrong: ${r.wrongSays.slice(0, 90)}` : r.why}`);
console.log(`\nkept ${kept} of ${cands.length}`);
fs.writeFileSync(path.join(here, 'results.json'), JSON.stringify(rows, null, 2) + '\n');
