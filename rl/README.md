# E1: PPO ant on Challenge 1 (ceiling crossing)

```bash
# env server + wrapper: rl/env-server.ts (Node, JSON lines, N envs per process), rl/vec_env.py (numpy)
python3 rl/bench_ipc.py                                   # end-to-end throughput
node --experimental-strip-types --no-warnings rl/raw-throughput.ts
python3 rl/ppo.py --total 4.5e6 --repeat 16 --lr 1e-4 --out rl/runs/e1b --seed 1 --max-seconds 150
python3 rl/eval_policy.py rl/policies/e1_ceiling_crossing_seed1.npz 1,1.5,2
node --experimental-strip-types --no-warnings rl/bot-scale-sweep.ts   # scripted bot, same scales
```
numpy-only PPO (no torch: the sandbox torch wheel needs CUDA libs). Policy acts at 30 Hz (16 substeps of 1/480 s). Actions = the 9 WASD chords.
Reward = 10 * delta(ChallengeRun.progress) + 10 on win - 1 on fall - 0.002/step. Results: see the project doc `claude/e1-e5-results.md`.
Note: `rl/runs/e1_seed0*` is the first, unstable run (lr 3e-4, per-minibatch advantage norm), kept only because the sandbox cannot delete files.

# E5: `e5/` JSON challenge specs, bot-validated
`node --experimental-strip-types --no-warnings e5/validate.ts` reads `e5/candidates.json`, writes the survivors to `e5/accepted/` and `e5/results.json`.
