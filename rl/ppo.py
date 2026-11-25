"""Minimal PPO (numpy only, manual backprop) for the bug env. Discrete actions, tanh MLPs, GAE, Adam.
numpy-only because the sandbox VM has no usable torch wheel; the net is 14-64-64-9 so this is fast enough.

    python3 rl/ppo.py --total 6e6 --repeat 16 --out rl/runs/e1
"""
import argparse, json, os, sys, time
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from vec_env import VecBugEnv


class MLP:
    def __init__(self, sizes, rng, out_gain=0.01):
        self.W, self.b = [], []
        for i, (a, c) in enumerate(zip(sizes[:-1], sizes[1:])):
            g = out_gain if i == len(sizes) - 2 else np.sqrt(2)
            w = rng.standard_normal((a, c)); w *= g / np.maximum(np.linalg.norm(w, axis=0, keepdims=True), 1e-8)   # orthogonal-ish
            self.W.append(w.astype(np.float32)); self.b.append(np.zeros(c, np.float32))
    def params(self): return self.W + self.b
    def forward(self, x, cache=False):
        hs = [x]
        for i, (w, b) in enumerate(zip(self.W, self.b)):
            x = x @ w + b
            if i < len(self.W) - 1: x = np.tanh(x)
            hs.append(x)
        return (x, hs) if cache else x
    def backward(self, hs, dout):
        gW, gb = [None] * len(self.W), [None] * len(self.W)
        d = dout
        for i in reversed(range(len(self.W))):
            gW[i] = hs[i].T @ d; gb[i] = d.sum(0)
            if i > 0: d = (d @ self.W[i].T) * (1 - hs[i] ** 2)
        return gW + gb


class Adam:
    def __init__(self, params, lr): self.p, self.lr, self.t = params, lr, 0; self.m = [np.zeros_like(x) for x in params]; self.v = [np.zeros_like(x) for x in params]
    def step(self, grads, max_norm=0.5):
        n = np.sqrt(sum(float((g ** 2).sum()) for g in grads))
        if n > max_norm: grads = [g * max_norm / n for g in grads]
        self.t += 1
        for p, g, m, v in zip(self.p, grads, self.m, self.v):
            m *= 0.9; m += 0.1 * g; v *= 0.999; v += 0.001 * g * g
            p -= self.lr * (m / (1 - 0.9 ** self.t)) / (np.sqrt(v / (1 - 0.999 ** self.t)) + 1e-8)


def log_softmax(z): z = z - z.max(1, keepdims=True); return z - np.log(np.exp(z).sum(1, keepdims=True))


class Agent:
    def __init__(self, obs_dim, n_act, seed=0, hid=64):
        rng = np.random.default_rng(seed)
        self.pi = MLP([obs_dim, hid, hid, n_act], rng, 0.01); self.vf = MLP([obs_dim, hid, hid, 1], rng, 1.0)
    def act(self, obs, rng, greedy=False):
        lp = log_softmax(self.pi.forward(obs))
        if greedy: return lp.argmax(1), lp.max(1), self.vf.forward(obs)[:, 0]
        a = (np.cumsum(np.exp(lp), 1) > rng.random((len(obs), 1))).argmax(1)
        return a, lp[np.arange(len(obs)), a], self.vf.forward(obs)[:, 0]
    def save(self, path): np.savez(path, **{f"pi{i}": p for i, p in enumerate(self.pi.params())}, **{f"vf{i}": p for i, p in enumerate(self.vf.params())})
    def load(self, path):
        z = np.load(path)
        for i, p in enumerate(self.pi.params()): p[...] = z[f"pi{i}"]
        for i, p in enumerate(self.vf.params()): p[...] = z[f"vf{i}"]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--total", type=float, default=6e6); ap.add_argument("--repeat", type=int, default=16)
    ap.add_argument("--n-envs", type=int, default=64); ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--T", type=int, default=128); ap.add_argument("--gamma", type=float, default=0.995); ap.add_argument("--lam", type=float, default=0.95)
    ap.add_argument("--lr", type=float, default=3e-4); ap.add_argument("--ent", type=float, default=0.01); ap.add_argument("--clip", type=float, default=0.2)
    ap.add_argument("--epochs", type=int, default=4); ap.add_argument("--mb", type=int, default=2048)
    ap.add_argument("--seed", type=int, default=0); ap.add_argument("--out", default="rl/runs/e1"); ap.add_argument("--challenge", default="ceiling-crossing")
    ap.add_argument("--resume", default=None, help="policy.npz to start from (Adam state is not restored)")
    ap.add_argument("--sparse", action="store_true", help="no progress shaping: only the win bonus and fall penalty")
    ap.add_argument("--max-seconds", type=float, default=1e9, help="wall-clock budget; saves and exits when reached")
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    rng = np.random.default_rng(a.seed)
    env = VecBugEnv(a.challenge, a.n_envs, a.workers, a.repeat, reward={"sparse": True} if a.sparse else None)
    N, T = a.n_envs, a.T
    ag = Agent(env.obs_dim, env.n_actions, a.seed)
    if a.resume: ag.load(a.resume)
    best = -1.0
    opt = Adam(ag.pi.params() + ag.vf.params(), a.lr)
    obs = env.reset(); steps = 0; t0 = time.time(); upd = 0
    ep_ret = np.zeros(N); ep_len = np.zeros(N)
    recent = []   # (return, reason, progress, t_sim)
    log = open(os.path.join(a.out, "log.jsonl"), "a")
    while steps < a.total and time.time() - t0 < a.max_seconds:
        O = np.zeros((T, N, env.obs_dim), np.float32); A = np.zeros((T, N), np.int64); LP = np.zeros((T, N), np.float32)
        R = np.zeros((T, N), np.float32); D = np.zeros((T, N), np.float32); V = np.zeros((T + 1, N), np.float32)
        for t in range(T):
            act, lp, v = ag.act(obs, rng)
            O[t], A[t], LP[t], V[t] = obs, act, lp, v
            obs, rew, term, trunc, info = env.step(act)
            R[t] = rew; D[t] = term | trunc; ep_ret += rew
            for i, inf in enumerate(info):
                if inf is not None: recent.append((ep_ret[i], inf["reason"], inf["progress"], inf["t"])); ep_ret[i] = 0
        V[T] = ag.vf.forward(obs)[:, 0]
        adv = np.zeros((T, N), np.float32); last = 0
        for t in reversed(range(T)):
            nd = 1 - D[t]; delta = R[t] + a.gamma * V[t + 1] * nd - V[t]
            last = delta + a.gamma * a.lam * nd * last; adv[t] = last
        ret = adv + V[:T]
        fo, fa, flp, fadv, fret = O.reshape(T * N, -1), A.reshape(-1), LP.reshape(-1), adv.reshape(-1), ret.reshape(-1)
        fadv = (fadv - fadv.mean()) / (fadv.std() + 1e-8)
        n = len(fa); stats = {}
        for _ in range(a.epochs):
            perm = rng.permutation(n)
            for s in range(0, n, a.mb):
                ix = perm[s:s + a.mb]; ob, ac, olp, ad, rt = fo[ix], fa[ix], flp[ix], fadv[ix], fret[ix]
                m = len(ix)
                z, hp = ag.pi.forward(ob, True); lpa = log_softmax(z); p = np.exp(lpa)
                lp_a = lpa[np.arange(m), ac]; ratio = np.exp(lp_a - olp)
                active = ~(((ad > 0) & (ratio > 1 + a.clip)) | ((ad < 0) & (ratio < 1 - a.clip)))
                g_lp = -(ad * ratio * active) / m                           # d loss / d logp_a
                dz = -p * g_lp[:, None]; dz[np.arange(m), ac] += g_lp       # d logp_a / d z = onehot - p
                H = -(p * lpa).sum(1, keepdims=True)
                dz += a.ent * p * (lpa + H) / m                             # loss term -ent*H
                v, hv = ag.vf.forward(ob, True)
                dv = 0.5 * (v - rt[:, None]) / m * 2 * 0.5                  # vf coef 0.5 on 0.5*(v-R)^2
                opt.step(ag.pi.backward(hp, dz) + ag.vf.backward(hv, dv))
                stats = dict(ent=float(H.mean()), kl=float((olp - lp_a).mean()), vloss=float(((v[:, 0] - rt) ** 2).mean()))
        steps += T * N; upd += 1
        if upd % 5 == 0 or steps >= a.total:
            r = recent[-200:]; w = np.mean([x[1] == "won" for x in r]) if r else 0; f = np.mean([x[1] == "fell" for x in r]) if r else 0
            row = dict(upd=upd, steps=steps, wall=round(time.time() - t0), ret=round(float(np.mean([x[0] for x in r])), 2) if r else None,
                       win=round(float(w), 3), fell=round(float(f), 3), prog=round(float(np.mean([x[2] for x in r])), 3) if r else None,
                       sps=round(steps / (time.time() - t0)), **{k: round(v, 4) for k, v in stats.items()})
            print(json.dumps(row), flush=True); log.write(json.dumps(row) + "\n"); log.flush()
            ag.save(os.path.join(a.out, "policy.npz"))
            score = row['win'] + 0.01 * (row['prog'] or 0)
            if len(r) >= 100 and score > best: best = score; ag.save(os.path.join(a.out, "best.npz"))
    ag.save(os.path.join(a.out, "policy.npz")); env.close()


if __name__ == "__main__": main()
