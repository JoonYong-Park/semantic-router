"""크기 판단 규칙 실험. 튜닝은 reference 336문장 안의 층화 4-fold 교차검증(dev)으로만 하고,
test 168문항은 마지막에 고른 후보만 확인한다(--final).

    python /eval/exp.py /eval/cache_base.pt [--aug /eval/cache_aug.pt] [--final name ...]
"""

import argparse
import itertools
import random
from collections import defaultdict

import torch

SIZES = ("small", "medium", "large")


# ---------- 규칙 ----------
def shares(q, ref, lab, k, weight="sim", T=0.05):
    sims = q @ ref.T
    top = sims.topk(min(k, ref.shape[0]), 1)
    if weight == "sim":
        w = top.values.clamp(min=0)
    elif weight == "uniform":
        w = torch.ones_like(top.values)
    else:  # softmax 온도
        w = torch.softmax(top.values / T, 1)
    v = torch.zeros(q.shape[0], 3)
    for i in range(q.shape[0]):
        v[i].index_add_(0, lab[top.indices[i]], w[i])
    return v / v.sum(1, keepdim=True).clamp(min=1e-9)


def rule_knn(k, weight="sim", T=0.05):
    return lambda q, ref, lab: shares(q, ref, lab, k, weight, T).argmax(1)


def rule_large_tau(k, tau, weight="sim"):
    def f(q, ref, lab):
        s = shares(q, ref, lab, k, weight)
        p = s[:, :2].argmax(1)
        return torch.where(s[:, 2] >= tau, torch.full_like(p, 2), p)
    return f


def rule_ordinal(k, a, b):
    def f(q, ref, lab):
        e = shares(q, ref, lab, k) @ torch.tensor([0.0, 1.0, 2.0])
        return torch.where(e < a, 0, torch.where(e < b, 1, 2))
    return f


def rule_centroid():
    def f(q, ref, lab):
        c = torch.stack([torch.nn.functional.normalize(ref[lab == i].mean(0), dim=0) for i in range(3)])
        return (q @ c.T).argmax(1)
    return f


def train_probe(ref, lab, lam, scale=10.0, steps=200):
    torch.manual_seed(0)
    W = torch.zeros(ref.shape[1], 3, requires_grad=True)
    b = torch.zeros(3, requires_grad=True)
    opt = torch.optim.LBFGS([W, b], max_iter=steps, line_search_fn="strong_wolfe")
    X = ref * scale

    def closure():
        opt.zero_grad()
        loss = torch.nn.functional.cross_entropy(X @ W + b, lab) + lam * (W ** 2).sum()
        loss.backward()
        return loss

    opt.step(closure)
    return W.detach(), b.detach(), scale


def rule_probe(lam, tau=None):
    def f(q, ref, lab):
        W, b, s = train_probe(ref, lab, lam)
        p = torch.softmax(q * s @ W + b, 1)
        if tau is None:
            return p.argmax(1)
        m = p[:, :2].argmax(1)
        return torch.where(p[:, 2] >= tau, torch.full_like(m, 2), m)
    return f


def rule_mix(k, lam, alpha):
    """kNN 득표 비율과 probe 확률을 섞는다."""
    def f(q, ref, lab):
        s = shares(q, ref, lab, k)
        W, b, sc = train_probe(ref, lab, lam)
        p = torch.softmax(q * sc @ W + b, 1)
        return (alpha * s + (1 - alpha) * p).argmax(1)
    return f


# ---------- 지표 ----------
def metrics(pred, gold):
    def rec(c):
        return ((gold == c) & (pred == c)).sum().item() / max(int((gold == c).sum()), 1) * 100
    f1 = []
    for c in range(3):
        tp = ((pred == c) & (gold == c)).sum().item()
        fp = ((pred == c) & (gold != c)).sum().item()
        fn = ((pred != c) & (gold == c)).sum().item()
        pr = tp / (tp + fp) if tp + fp else 0
        rc = tp / (tp + fn) if tp + fn else 0
        f1.append(2 * pr * rc / (pr + rc) if pr + rc else 0)
    n = len(gold)
    return {
        "acc": (pred == gold).float().mean().item() * 100,
        "F1": sum(f1) / 3 * 100,
        "S": rec(0), "M": rec(1), "L": rec(2),
        "M→L%": ((gold == 1) & (pred == 2)).sum().item() / n * 100,
        "S↑%": ((gold == 0) & (pred >= 1)).sum().item() / n * 100,
        "L→S%": ((gold == 2) & (pred == 0)).sum().item() / n * 100,
    }


def cv(rule, emb, lab, cells, repeats=5, extra=None):
    """칸(카테고리, 크기, 길이)마다 4문장을 4개 fold에 하나씩 나눈다. extra(보강 문장)는 학습 쪽에만 더한다."""
    acc = defaultdict(float)
    for r in range(repeats):
        rng = random.Random(r)
        fold = torch.zeros(len(lab), dtype=torch.long)
        by = defaultdict(list)
        for i, c in enumerate(cells):
            by[c].append(i)
        for idx in by.values():
            perm = list(range(len(idx)))
            rng.shuffle(perm)
            for j, i in enumerate(idx):
                fold[i] = perm[j] % 4
        preds, golds = [], []
        for f in range(4):
            tr, te = fold != f, fold == f
            ref, rl = emb[tr], lab[tr]
            if extra is not None:
                ref, rl = torch.cat([ref, extra[0]]), torch.cat([rl, extra[1]])
            preds.append(rule(emb[te], ref, rl))
            golds.append(lab[te])
        m = metrics(torch.cat(preds), torch.cat(golds))
        for k_, v in m.items():
            acc[k_] += v / repeats
    return dict(acc)


def fmt(m):
    return " ".join(f"{k}={v:5.1f}" for k, v in m.items())


def candidates():
    C = {}
    for k in (5, 7, 9, 11, 13, 15, 21, 31):
        C[f"knn k={k}"] = rule_knn(k)
    for k in (11, 15, 21):
        C[f"knn k={k} uniform"] = rule_knn(k, "uniform")
        for T in (0.01, 0.02, 0.05):
            C[f"knn k={k} softmax T={T}"] = rule_knn(k, "softmax", T)
    for k, tau in itertools.product((11, 15, 21), (0.4, 0.45, 0.5, 0.55, 0.6, 0.65)):
        C[f"knn k={k} large≥{tau}"] = rule_large_tau(k, tau)
    for k, (a, b) in itertools.product((11, 15, 21), ((0.5, 1.4), (0.6, 1.5), (0.6, 1.6), (0.7, 1.5), (0.7, 1.6), (0.5, 1.5))):
        C[f"knn k={k} ordinal {a}/{b}"] = rule_ordinal(k, a, b)
    C["centroid"] = rule_centroid()
    for lam in (1e-4, 1e-3, 1e-2, 3e-2, 1e-1):
        C[f"probe λ={lam}"] = rule_probe(lam)
    for lam, tau in itertools.product((1e-3, 1e-2), (0.45, 0.55, 0.65)):
        C[f"probe λ={lam} large≥{tau}"] = rule_probe(lam, tau)
    for k, lam, al in itertools.product((11, 15, 21), (1e-3, 1e-2), (0.3, 0.5, 0.6, 0.7, 0.8)):
        C[f"mix k={k} λ={lam} α={al}"] = rule_mix(k, lam, al)
    return C


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("cache")
    ap.add_argument("--aug")
    ap.add_argument("--final", nargs="*")
    ap.add_argument("--only", nargs="*")
    a = ap.parse_args()
    d = torch.load(a.cache, weights_only=False)["dataset_v4.jsonl"]
    rows, emb = d["rows"], d["emb"]
    is_ref = torch.tensor([r["split"] == "reference" for r in rows])
    lab_all = torch.tensor([SIZES.index(r["tier"]) for r in rows])
    ref_emb, ref_lab = emb[is_ref], lab_all[is_ref]
    cells = [(r["category"], r["tier"], r["length"]) for r in rows if r["split"] == "reference"]
    test_emb, test_lab = emb[~is_ref], lab_all[~is_ref]

    extra = None
    if a.aug:
        ad = torch.load(a.aug, weights_only=False)
        key = [k for k in ad if k.endswith(".jsonl")][0]
        extra = (ad[key]["emb"], torch.tensor([SIZES.index(r["tier"]) for r in ad[key]["rows"]]))
        print("aug", extra[0].shape[0])

    C = candidates()
    if a.only:
        C = {k: v for k, v in C.items() if any(k.startswith(o) for o in a.only)}
    if a.final is None:
        res = [(name, cv(rule, ref_emb, ref_lab, cells, extra=extra)) for name, rule in C.items()]
        res.sort(key=lambda x: -x[1]["acc"])
        print(f"== dev CV (reference {len(ref_lab)}, 4-fold x5){' + aug' if extra else ''}")
        for name, m in res:
            print(f"{name:34s} {fmt(m)}")
    else:
        ref, rl = ref_emb, ref_lab
        if extra is not None:
            ref, rl = torch.cat([ref, extra[0]]), torch.cat([rl, extra[1]])
        print(f"== TEST ({len(test_lab)}) reference={len(rl)}")
        for name in a.final:
            p = C[name](test_emb, ref, rl)
            m = metrics(p, test_lab)
            cm = [[int(((test_lab == g) & (p == q)).sum()) for q in range(3)] for g in range(3)]
            print(f"{name:34s} {fmt(m)} cm={cm}")


if __name__ == "__main__":
    main()
