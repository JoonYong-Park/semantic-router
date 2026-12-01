import sys, torch
sys.path.insert(0, "/eval")
import exp
SIZES = exp.SIZES
d = torch.load("/eval/cache_base.pt", weights_only=False)["dataset_v4.jsonl"]
rows, emb = d["rows"], d["emb"]
isref = torch.tensor([r["split"] == "reference" for r in rows])
lab = torch.tensor([SIZES.index(r["tier"]) for r in rows])
ref, rl = emb[isref], lab[isref]
a = torch.load("/eval/cache_contrast.pt", weights_only=False)["contrast_v4.jsonl"]
ae, al = a["emb"], torch.tensor([SIZES.index(r["tier"]) for r in a["rows"]])
lg = torch.load("/eval/cache_base.pt", weights_only=False)["legacy_reference_v3.json"]
le, ll = lg["emb"], torch.tensor([SIZES.index(r["size"]) for r in lg["rows"]])
C = exp.candidates()
print("== stress test: contrast 84 (small 28 hard-looking / medium 28 hard-looking / large 28 plain-looking)")
for name in [n for n in C if n.startswith("mix")] + ["knn k=11", "knn k=15", "knn k=21", "probe λ=0.001", "probe λ=0.01", "probe λ=0.01 large≥0.45", "probe λ=0.01 large≥0.55", "mix k=15 λ=0.01 α=0.5"]:
    p = C[name](ae, ref, rl)
    m = exp.metrics(p, al)
    cm = [[int(((al == g) & (p == q)).sum()) for q in range(3)] for g in range(3)]
    print(f"{name:30s} acc={m['acc']:.1f} S={m['S']:.0f} M={m['M']:.0f} L={m['L']:.0f} cm={cm}")
p = C["knn k=11"](ae, le, ll); m = exp.metrics(p, al)
print(f"{'legacy226 knn k=11':30s} acc={m['acc']:.1f} S={m['S']:.0f} M={m['M']:.0f} L={m['L']:.0f}")
