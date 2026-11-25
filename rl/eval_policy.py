"""Evaluate a saved policy on Challenge 1 at several body scales. Reports win rate, win time, weakest grip margin,
which wall it climbed, and the analyser's own failure text.   python3 rl/eval_policy.py rl/runs/e1b/policy.npz"""
import sys, os, collections, numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from vec_env import VecBugEnv
from ppo import Agent

path = sys.argv[1]; scales = [float(x) for x in sys.argv[2].split(",")] if len(sys.argv) > 2 else [1.0, 1.5]
for greedy in (False, True):
    for sc in scales:
        n = 32
        env = VecBugEnv("ceiling-crossing", n, 4, 16, scale=sc); ag = Agent(env.obs_dim, env.n_actions); ag.load(path)
        rng = np.random.default_rng(123); obs = env.reset(); done = [None] * n; wall_x = [None] * n
        for _ in range(env.max_steps + 5):
            for i in range(n):
                if done[i] is None and wall_x[i] is None and obs[i][1] > 0.5: wall_x[i] = obs[i][0]
            a, _, _ = ag.act(obs, rng, greedy)
            obs, rew, term, trunc, info = env.step(a)
            for i, inf in enumerate(info):
                if inf is not None and done[i] is None: done[i] = inf
            if all(d is not None for d in done): break
        res = collections.Counter(d["reason"] for d in done)
        wins = [d for d in done if d["reason"] == "won"]
        mm = [d["minMargin"] for d in done if d["minMargin"] is not None]
        side = "left" if np.mean([x < 0.5 for x in wall_x if x is not None] or [0]) > 0.5 else "right"
        print(f"{'greedy ' if greedy else 'sampled'} x{sc}: {dict(res)}  win_t={np.mean([d['t'] for d in wins]):.1f}s" if wins else f"{'greedy ' if greedy else 'sampled'} x{sc}: {dict(res)}", end="")
        print(f"  weakest margin: median {np.median(mm):.2f}x min {np.min(mm):.2f}x  climbs {side} wall ({sum(x is not None for x in wall_x)}/{n} reached mid-height)")
        for d in done:
            if d["reason"] != "won": print("    analyser:", " / ".join(d["lines"][:3])); break
        env.close()
