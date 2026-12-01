"""현재 규칙(kNN 0.7 + probe 0.3)에 'large 확률이 τ 이상일 때만 large' 문턱을 더한 효과.
dev(학습셋 4-fold CV x5), 대조 세트, test, 비용 시뮬레이션(60:30:10)까지 한 번에 본다."""
import sys, torch
sys.path.insert(0, "/eval")
import exp
SIZES = exp.SIZES
d = torch.load("/eval/cache_base.pt", weights_only=False)["dataset_v4.jsonl"]
rows, emb = d["rows"], d["emb"]
isref = torch.tensor([r["split"] == "reference" for r in rows])
lab = torch.tensor([SIZES.index(r["tier"]) for r in rows])
ref, rl, te, tl = emb[isref], lab[isref], emb[~isref], lab[~isref]
cells = [(r["category"], r["tier"], r["length"]) for r in rows if r["split"] == "reference"]
a = torch.load("/eval/cache_aug.pt", weights_only=False)["aug_v4.jsonl"]
ce, cl = a["emb"], torch.tensor([SIZES.index(r["tier"]) for r in a["rows"]])

def rule(tau):
    def f(q, R, L):
        s = exp.shares(q, R, L, 11)
        W, b, sc = exp.train_probe(R, L, 1e-3)
        p = 0.7 * s + 0.3 * torch.softmax(q * sc @ W + b, 1)
        if tau is None:
            return p.argmax(1)
        m = p[:, :2].argmax(1)
        return torch.where(p[:, 2] >= tau, torch.full_like(m, 2), m)
    return f

blend = [0.2, 4.0, 20.0]
mix = [0.6, 0.3, 0.1]
def cost(pred, gold):
    cm = [[int(((gold == g) & (pred == p)).sum()) for p in range(3)] for g in range(3)]
    share = [sum(mix[g] * cm[g][p] / max(sum(cm[g]), 1) for g in range(3)) for p in range(3)]
    return 0.3 * sum(share[i] * blend[i] for i in range(3)) * 100 * 12 * 1400 / 1e4, cm

print(f"{'rule':12s} | dev acc  M    L   | test acc  M    L   M->L  L->S | contrast | 100명 연간(만원) | Astra 호출 비율")
for tau in [None, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7]:
    f = rule(tau)
    dv = exp.cv(f, ref, rl, cells)
    p = f(te, ref, rl); m = exp.metrics(p, tl)
    c = exp.metrics(f(ce, ref, rl), cl)
    won, cm = cost(p, tl)
    astra = sum(mix[g] * cm[g][2] / 56 for g in range(3)) * 100
    name = "argmax" if tau is None else f"large≥{tau}"
    print(f"{name:12s} | {dv['acc']:5.1f} {dv['M']:4.0f} {dv['L']:4.0f} | {m['acc']:5.1f} {m['M']:4.0f} {m['L']:4.0f} {cm[1][2]:4d} {cm[2][0]:4d} | {c['acc']:6.1f}   | {won:8.0f}       | {astra:5.1f}%  cm={cm}")
