"""평가셋 v4 test 168문항과 대조 문장 84개로 세 세대의 크기 판단 방식을 비교한다.
1) 유사도 + 임계값: easy 24 / hard 22 예시와의 top-5 평균 유사도 차이를 sigmoid(x25), 0.4/0.80로 3단계
2) kNN k=11: 이전 참조 226문장
3) kNN k=11 x0.7 + 로지스틱 회귀 x0.3: v4 학습셋 336문장 (현재 서비스)
"""
import math, sys, torch
sys.path.insert(0, "/eval")
from app.routing import complexity as C
SIZES = ("small", "medium", "large")
base = torch.load("/eval/cache_base.pt", weights_only=False)
d = base["dataset_v4.jsonl"]; lg = base["legacy_reference_v3.json"]
rows, emb = d["rows"], d["emb"]
lab = torch.tensor([SIZES.index(r["tier"]) for r in rows])
isref = torch.tensor([r["split"] == "reference" for r in rows])
ref_e, ref_l, te, tl = emb[isref], lab[isref], emb[~isref], lab[~isref]
tlen = [r["length"] for r, m in zip(rows, isref) if not m]
le = lg["emb"]; ll = torch.tensor([SIZES.index(r["size"]) for r in lg["rows"]])
src = [r["source"] for r in lg["rows"]]
easy = le[torch.tensor([s == "examples_easy" for s in src])]
hard = le[torch.tensor([s == "examples_hard" for s in src])]
ca = torch.load("/eval/cache_aug.pt", weights_only=False)["aug_v4.jsonl"]
ce, cl = ca["emb"], torch.tensor([SIZES.index(r["tier"]) for r in ca["rows"]])

def m1(q):
    s = torch.sigmoid(((q @ hard.T).topk(5, 1).values.mean(1) - (q @ easy.T).topk(5, 1).values.mean(1)) * 25.0)
    return torch.where(s < 0.4, 0, torch.where(s < 0.8, 1, 2))
def m2(q):
    return C.knn_shares(q, le, ll, 11).argmax(1)
probe = C.fit_probe(ref_e, ref_l)
def m3(q):
    return C.size_probs(q, ref_e, ref_l, probe).argmax(1)
methods = [("1) 유사도 + 임계값 (easy 24, hard 22 예시)", m1), ("2) kNN k=11 (이전 참조 226문장)", m2), ("3) kNN 0.7 + 로지스틱 회귀 0.3 (학습셋 336문장)", m3)]

def rep(p, g, length=None):
    rec = lambda c: ((g == c) & (p == c)).sum().item() / int((g == c).sum()) * 100
    f1 = []
    for c in range(3):
        tp = ((p == c) & (g == c)).sum().item(); fp = ((p == c) & (g != c)).sum().item(); fn = ((p != c) & (g == c)).sum().item()
        pr = tp / (tp + fp) if tp + fp else 0; rc = tp / (tp + fn) if tp + fn else 0
        f1.append(2 * pr * rc / (pr + rc) if pr + rc else 0)
    out = dict(acc=(p == g).float().mean().item() * 100, f1=sum(f1) / 3 * 100, S=rec(0), M=rec(1), L=rec(2),
               ML=int(((g == 1) & (p == 2)).sum()), Sup=int(((g == 0) & (p >= 1)).sum()), LS=int(((g == 2) & (p == 0)).sum()))
    if length:
        sh = torch.tensor([x == "short" for x in length])
        out["long_small"] = (p[(~sh) & (g == 0)] == 0).float().mean().item() * 100
        out["short_large"] = (p[sh & (g == 2)] == 2).float().mean().item() * 100
    out["cm"] = [[int(((g == a) & (p == b)).sum()) for b in range(3)] for a in range(3)]
    return out

def mcn(a, b):
    x = int((a & ~b).sum()); y = int((~a & b).sum()); n = x + y
    p = min(1.0, 2 * sum(math.comb(n, i) for i in range(min(x, y) + 1)) / 2**n) if n else 1.0
    return x, y, p

P = {}
print("## TEST 168")
for name, f in methods:
    p = f(te); P[name] = p; r = rep(p, tl, tlen)
    print(name, {k: (round(v, 1) if isinstance(v, float) else v) for k, v in r.items()})
names = [n for n, _ in methods]
for i in range(3):
    for j in range(i + 1, 3):
        print("McNemar", names[i][:2], "vs", names[j][:2], mcn(P[names[i]] == tl, P[names[j]] == tl))
print("## CONTRAST 84")
for name, f in methods:
    r = rep(f(ce), cl)
    print(name, {k: (round(v, 1) if isinstance(v, float) else v) for k, v in r.items() if k in ("acc", "S", "M", "L", "cm")})
