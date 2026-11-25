import type { InputFrame } from '../src/core/world.ts';
import { EMPTY_INPUT } from '../src/core/world.ts';
import { CHALLENGES, ChallengeRun } from '../src/core/challenges.ts';
const DT = 1 / 480; const keys = (...k: string[]): InputFrame => ({ ...EMPTY_INPUT, held: new Set(k), edges: [] });
function ceilingBot(r: ChallengeRun) {   // verbatim from tests/headless.ts
  const w = r.world, L = w.bug.L;
  while (r.status === 'running') {
    const b = w.bug; let k: string[];
    if (b.pos.y > w.H - 8 * L) k = b.pos.x < 6 * L ? ['KeyW', 'KeyD'] : ['KeyD'];
    else if (b.pos.x < 2 * L && b.pos.y > 2 * L) k = ['KeyW'];
    else k = ['KeyA', 'KeyW'];
    r.world.step(DT, keys(...k)); r.update(DT);
  }
}
for (const s of [1, 1.25, 1.5, 1.75, 2, 3]) { const r = ChallengeRun.make(CHALLENGES[0], s); ceilingBot(r); console.log(`bot x${s}: ${r.status} t=${r.world.t.toFixed(1)}s minMargin=${r.minMargin.toFixed(2)}`); }
