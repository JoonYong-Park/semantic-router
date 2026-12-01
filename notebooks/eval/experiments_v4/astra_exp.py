"""Astra 재현율과 대조 세트를 함께 개선하는 후보 실험. 선택은 dev(학습셋 4-fold x5)와 대조 세트로만 한다."""
import sys, itertools, torch
sys.path.insert(0, "/eval"); import exp
S = exp.SIZES
d = torch.load("/eval/cache_base.pt", weights_only=False)["dataset_v4.jsonl"]
rows, emb = d["rows"], d["emb"]
isref = torch.tensor([r["split"] == "reference" for r in rows]); lab = torch.tensor([S.index(r["tier"]) for r in rows])
ref, rl = emb[isref], lab[isref]
cells = [(r["category"], r["tier"], r["length"]) for r in rows if r["split"] == "reference"]
a = torch.load("/eval/cache_aug.pt", weights_only=False)["aug_v4.jsonl"]
ce, cl = a["emb"], torch.tensor([S.index(r["tier"]) for r in a["rows"]])

def probe_p(q, R, L, lam=1e-3, scale=10.0, cw=None):
    torch.manual_seed(0)
    W = torch.zeros(R.shape[1], 3, requires_grad=True); b = torch.zeros(3, requires_grad=True)
    opt = torch.optim.LBFGS([W, b], max_iter=200, line_search_fn="strong_wolfe"); X = R * scale
    wt = None if cw is None else torch.tensor(cw)
    def cl_():
        opt.zero_grad(); loss = torch.nn.functional.cross_entropy(X @ W + b, L, weight=wt) + lam * (W ** 2).sum(); loss.backward(); return loss
    opt.step(cl_)
    return torch.softmax((q * scale) @ W.detach() + b.detach(), 1)

def ordinal_p(q, R, L, lam=1e-3, scale=10.0):
    """누적 로짓 순서형 회귀: P(y>0), P(y>1) = σ(xw - θ)"""
    torch.manual_seed(0)
    w = torch.zeros(R.shape[1], requires_grad=True); th = torch.tensor([-1.0, 1.0], requires_grad=True)
    opt = torch.optim.LBFGS([w, th], max_iter=200, line_search_fn="strong_wolfe"); X = R * scale
    def probs(z):
        c1 = torch.sigmoid(z - th[0]); c2 = torch.sigmoid(z - th[1])
        return torch.stack([1 - c1, (c1 - c2).clamp(min=1e-6), c2], 1)
    def cl_():
        opt.zero_grad(); p = probs(X @ w)
        loss = -torch.log(p[torch.arange(len(L)), L] + 1e-9).mean() + lam * (w ** 2).sum(); loss.backward(); return loss
    opt.step(cl_)
    with torch.no_grad(): return probs((q * scale) @ w)

def decide(p, tau):
    if tau is None: return p.argmax(1)
    m = p[:, :2].argmax(1)
    return torch.where(p[:, 2] >= tau, torch.full_like(m, 2), m)

def mk(k=11, alpha=0.7, lam=1e-3, tau=None, weight="sim", T=0.05, kind="probe", cw=None, scale=10.0):
    def f(q, R, L, ret_p=False):
        s = exp.shares(q, R, L, k, weight, T)
        if kind == "probe": pp = probe_p(q, R, L, lam, scale, cw)
        else: pp = ordinal_p(q, R, L, lam, scale)
        p = alpha * s + (1 - alpha) * pp
        return p if ret_p else decide(p, tau)
    return f

def _main():
    C = {}
    for k, al, tau in itertools.product((11, 15, 21), (0.5, 0.6, 0.7, 0.8), (None, 0.45, 0.5, 0.55)):
        C[f"mix k={k} a={al} tau={tau}"] = mk(k, al, tau=tau)
    for k, T, al, tau in itertools.product((11, 21), (0.02, 0.05), (0.6, 0.7, 0.8), (None, 0.5, 0.55)):
        C[f"mixsoft k={k} T={T} a={al} tau={tau}"] = mk(k, al, tau=tau, weight="softmax", T=T)
    for k, al, lam, tau in itertools.product((11, 21), (0.5, 0.7), (1e-3, 1e-2), (None, 0.5, 0.55)):
        C[f"ord k={k} a={al} lam={lam} tau={tau}"] = mk(k, al, lam, tau, kind="ordinal")
    for al, cw, tau in itertools.product((0.5, 0.7), ((1, 1, 1.5), (1, 1.3, 1.3)), (None, 0.5, 0.55)):
        C[f"cw k=11 a={al} cw={cw} tau={tau}"] = mk(11, al, tau=tau, cw=list(cw))
    for al, sc, tau in itertools.product((0.5, 0.7), (5.0, 20.0), (None, 0.5, 0.55)):
        C[f"scale k=11 a={al} s={sc} tau={tau}"] = mk(11, al, tau=tau, scale=sc)
    mix = [0.6, 0.3, 0.1]
    print("name | dev acc F1 M L M->L% | contrast acc S M L | Astra call% (dev, 60:30:10)")
    res = []
    for name, f in C.items():
        dv = exp.cv(f, ref, rl, cells)
        pc = f(ce, ref, rl); mc = exp.metrics(pc, cl)
        # Astra 호출 비율: dev 재현율로 근사 (gold g가 large로 갈 비율)
        astra = mix[0] * 0 + mix[1] * dv["M→L%"] * 3 / 100 + mix[2] * dv["L"] / 100
        res.append((name, dv, mc, astra))
        print(f"{name:40s} | {dv['acc']:5.1f} {dv['F1']:5.1f} {dv['M']:4.0f} {dv['L']:4.0f} {dv['M→L%']:4.1f} | {mc['acc']:5.1f} {mc['S']:3.0f} {mc['M']:3.0f} {mc['L']:3.0f} | {astra*100:4.1f}", flush=True)

if __name__ == "__main__":
    _main()
