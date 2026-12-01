"""dev와 대조 세트로 고른 후보를 test 168문항에서 한 번 확인 (현재 규칙과 비교) + McNemar + 비용."""
import sys, torch, math
sys.path.insert(0, "/eval"); import exp
from astra_exp import mk
S = exp.SIZES
d = torch.load("/eval/cache_base.pt", weights_only=False)["dataset_v4.jsonl"]
rows, emb = d["rows"], d["emb"]
isref = torch.tensor([r["split"] == "reference" for r in rows]); lab = torch.tensor([S.index(r["tier"]) for r in rows])
ref, rl, te, tl = emb[isref], lab[isref], emb[~isref], lab[~isref]
a = torch.load("/eval/cache_aug.pt", weights_only=False)["aug_v4.jsonl"]
ce, cl = a["emb"], torch.tensor([S.index(r["tier"]) for r in a["rows"]])
blend = [0.2, 4.0, 20.0]; mix = [0.6, 0.3, 0.1]
def cost(cm):
    share = [sum(mix[g] * cm[g][p] / max(sum(cm[g]), 1) for g in range(3)) for p in range(3)]
    return 0.3 * sum(share[i] * blend[i] for i in range(3)) * 100 * 12 * 1400 / 1e4, share[2] * 100
def mcn(pa, pb):
    b = int(((pa == tl) & (pb != tl)).sum()); c = int(((pa != tl) & (pb == tl)).sum()); n = b + c
    p = min(1.0, 2 * sum(math.comb(n, i) for i in range(0, min(b, c) + 1)) / 2 ** n) if n else 1.0
    return b, c, p
R = {"current k=11 a=0.7 tau=0.55": mk(11, 0.7, tau=0.55), "noτ k=11 a=0.7": mk(11, 0.7),
     "NEW k=21 a=0.8 tau=0.5": mk(21, 0.8, tau=0.5)}
knn = exp.rule_knn(11)(te, ref, rl)
P = {}
for n, f in R.items():
    p = f(te, ref, rl); P[n] = p; m = exp.metrics(p, tl)
    cm = [[int(((tl == g) & (p == q)).sum()) for q in range(3)] for g in range(3)]
    c = exp.metrics(f(ce, ref, rl), cl); won, ast = cost(cm)
    print(f"{n:30s} test acc={m['acc']:.1f} F1={m['F1']:.1f} S={m['S']:.1f} M={m['M']:.1f} L={m['L']:.1f} cm={cm} | contrast={c['acc']:.1f} (S{c['S']:.0f} M{c['M']:.0f} L{c['L']:.0f}) | 연간 {won:.0f}만원 Astra {ast:.1f}% | McNemar vs kNN11 b,c,p={mcn(knn, p)}")
print("NEW vs current", mcn(P["current k=11 a=0.7 tau=0.55"], P["NEW k=21 a=0.8 tau=0.5"]))
