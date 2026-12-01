"""2차 후보: kNN과 probe가 엇갈릴 때의 결합 규칙. dev(4-fold x5)와 대조 세트로만 선택."""
import sys, itertools, torch
sys.path.insert(0, "/eval"); import exp
from astra_exp import probe_p, ref, rl, cells, ce, cl
def base(q, R, L, k=11):
    return exp.shares(q, R, L, k), probe_p(q, R, L)
def r_or(t1, t2, a=0.7):
    def f(q, R, L):
        s, pp = base(q, R, L); p = a * s + (1 - a) * pp
        m = p[:, :2].argmax(1)
        big = (p[:, 2] >= t1) | (pp[:, 2] >= t2)
        return torch.where(big, torch.full_like(m, 2), m)
    return f
def r_poe(a, tau):
    def f(q, R, L):
        s, pp = base(q, R, L); lp = a * torch.log(s + 0.02) + (1 - a) * torch.log(pp + 1e-6)
        p = torch.softmax(lp, 1); m = p[:, :2].argmax(1)
        return p.argmax(1) if tau is None else torch.where(p[:, 2] >= tau, torch.full_like(m, 2), m)
    return f
def r_stack(tau):
    """메타 로지스틱 회귀: 학습 fold 안에서 다시 4-fold로 OOF [kNN 3 + probe 3]을 만들어 학습"""
    def f(q, R, L):
        n = len(L); g = torch.Generator().manual_seed(0); fold = torch.randperm(n, generator=g) % 4
        F = torch.zeros(n, 6)
        for k in range(4):
            tr, te = fold != k, fold == k
            s, pp = base(R[te], R[tr], L[tr]); F[te] = torch.cat([s, pp], 1)
        W = torch.zeros(6, 3, requires_grad=True); b = torch.zeros(3, requires_grad=True)
        opt = torch.optim.LBFGS([W, b], max_iter=200, line_search_fn="strong_wolfe")
        def c():
            opt.zero_grad(); l = torch.nn.functional.cross_entropy(F @ W + b, L) + 1e-3 * (W ** 2).sum(); l.backward(); return l
        opt.step(c)
        s, pp = base(q, R, L); p = torch.softmax(torch.cat([s, pp], 1) @ W.detach() + b.detach(), 1)
        m = p[:, :2].argmax(1)
        return p.argmax(1) if tau is None else torch.where(p[:, 2] >= tau, torch.full_like(m, 2), m)
    return f
C = {}
for t1, t2 in itertools.product((0.55, 0.6, 0.65), (0.8, 0.85, 0.9, 0.95)): C[f"or mix>={t1} | probe>={t2}"] = r_or(t1, t2)
for a, tau in itertools.product((0.5, 0.7), (None, 0.5, 0.55)): C[f"poe a={a} tau={tau}"] = r_poe(a, tau)
for tau in (None, 0.5, 0.55, 0.6): C[f"stack tau={tau}"] = r_stack(tau)
print("name | dev acc F1 M L M->L% | contrast acc S M L | Astra call%")
for name, f in C.items():
    dv = exp.cv(f, ref, rl, cells); mc = exp.metrics(f(ce, ref, rl), cl)
    astra = 0.3 * dv["M→L%"] * 3 / 100 + 0.1 * dv["L"] / 100
    print(f"{name:32s} | {dv['acc']:5.1f} {dv['F1']:5.1f} {dv['M']:4.0f} {dv['L']:4.0f} {dv['M→L%']:4.1f} | {mc['acc']:5.1f} {mc['S']:3.0f} {mc['M']:3.0f} {mc['L']:3.0f} | {astra*100:4.1f}", flush=True)
