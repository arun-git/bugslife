import sys, time, numpy as np
sys.path.insert(0, __import__("os").path.dirname(__file__))
from vec_env import VecBugEnv
for workers, n in [(1, 16), (2, 64), (4, 64), (4, 256)]:
    env = VecBugEnv(n_envs=n, workers=workers, repeat=8)
    env.reset(); rng = np.random.default_rng(0); steps = 0; t0 = time.time()
    while time.time() - t0 < 8:
        env.step(rng.integers(0, env.n_actions, n)); steps += n
    dt = time.time() - t0
    print(f"workers={workers} n_envs={n}: {steps/dt:,.0f} env-steps/s ({steps*8/dt:,.0f} substeps/s)")
    env.close()
