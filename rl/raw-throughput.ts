// Pure-Node throughput of the sim with random actions (no IPC): upper bound for the Node-subprocess route.
import { CHALLENGES } from '../src/core/challenges.ts';
import { BugEnv, DEFAULT_REWARD, N_ACTIONS } from './env-server.ts';
const def = CHALLENGES[0];
for (const repeat of [8, 16]) {
  const e = new BugEnv(def, repeat, DEFAULT_REWARD); e.reset();
  let n = 0, eps = 0; const t0 = performance.now();
  while (performance.now() - t0 < 8000) {
    const o = e.step(Math.floor(Math.random() * N_ACTIONS)); n++;
    if (o.info) { e.reset(); eps++; }
  }
  const s = (performance.now() - t0) / 1000;
  console.log(`repeat=${repeat}: ${(n / s).toFixed(0)} policy steps/s, ${(n * repeat / s).toFixed(0)} substeps/s, ${eps} episodes`);
}
