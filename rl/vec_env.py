"""Gym-style vectorised wrapper around rl/env-server.ts (one Node process per worker, n envs per process).

    env = VecBugEnv("ceiling-crossing", n_envs=64, workers=4, repeat=8)
    obs = env.reset()                       # (64, 14)
    obs, rew, term, trunc, info = env.step(actions)   # actions: int array (64,)
Envs auto-reset; `info[i]` is None while running, a dict with the final status when an episode ended.
"""
import json, os, subprocess
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
NODE = ["node", "--experimental-strip-types", "--no-warnings", os.path.join(HERE, "env-server.ts")]


class _Worker:
    def __init__(self, challenge, n, repeat, scale, reward):
        self.p = subprocess.Popen(NODE, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, bufsize=1, cwd=os.path.dirname(HERE))
        self.n = n
        self.send({"cmd": "init", "challenge": challenge, "n": n, "repeat": repeat, **({"scale": scale} if scale else {}), **({"reward": reward} if reward else {})})
        self.meta = self.recv()
        assert self.meta.get("ok"), self.meta

    def send(self, o):
        self.p.stdin.write(json.dumps(o) + "\n"); self.p.stdin.flush()

    def recv(self):
        return json.loads(self.p.stdout.readline())


class VecBugEnv:
    def __init__(self, challenge="ceiling-crossing", n_envs=64, workers=4, repeat=8, scale=None, reward=None):
        assert n_envs % workers == 0
        self.workers = [_Worker(challenge, n_envs // workers, repeat, scale, reward) for _ in range(workers)]
        m = self.workers[0].meta
        self.n_envs, self.obs_dim, self.n_actions, self.max_steps = n_envs, m["obsDim"], m["nActions"], m["maxSteps"]
        self.repeat, self.dt, self.time_limit = repeat, m["dt"], m["timeLimit"]

    def reset(self, scale=None):
        for w in self.workers: w.send({"cmd": "reset", **({"scale": scale} if scale is not None else {})})
        return np.concatenate([np.asarray(w.recv()["obs"], dtype=np.float32) for w in self.workers])

    def step(self, actions):
        a = np.asarray(actions).reshape(len(self.workers), -1)
        for w, ai in zip(self.workers, a): w.send({"cmd": "step", "actions": ai.tolist()})   # all workers run in parallel
        rs = [w.recv() for w in self.workers]
        obs = np.concatenate([np.asarray(r["obs"], dtype=np.float32) for r in rs])
        rew = np.concatenate([np.asarray(r["rew"], dtype=np.float32) for r in rs])
        term = np.concatenate([np.asarray(r["term"], dtype=bool) for r in rs])
        trunc = np.concatenate([np.asarray(r["trunc"], dtype=bool) for r in rs])
        info = [i for r in rs for i in r["info"]]
        return obs, rew, term, trunc, info

    def close(self):
        for w in self.workers:
            try: w.send({"cmd": "close"})
            except Exception: pass
            w.p.wait(timeout=5)
