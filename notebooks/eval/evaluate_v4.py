"""라우터 평가 v4: 카테고리(mmBERT)와 크기(kNN)를 평가셋 v4 test 168문항으로 잰다.

평가셋 v4 (data/dataset_v4.jsonl, 기준표 RUBRIC_v4.md)
- 14 카테고리 x 3 크기(small=Luna, medium=Sol, large=Astra) x 2 길이(short, long), 칸마다 6문항
- 칸마다 test 2 / reference 4. test 168문항은 여기서만 쓰고, reference 336문장은 서비스 kNN 참조
  (backend/app/routing/complexity_reference.jsonl)로 쓴다. 두 쪽은 겹치지 않는다.

비교
- 이전 서비스: kNN k=11 + 이전 참조 226문장(data/legacy_reference_v3.json)
- kNN 단독 + v4 참조 336문장, K = 5/7/11/15
- 현재 서비스 규칙: kNN k=11 득표 비율 0.7 + linear probe 확률 0.3 (complexity.size_probs),
  확률이 가장 높은 크기 (complexity.choose_size). 비교용으로 대형 문턱 0.55 규칙도 함께 잰다.
- 차이는 McNemar 정확 검정(이항)으로 유의성을 본다.
- 대조 문장 84개(data/contrast_v4.jsonl): 겉보기 단서를 뒤집은 문장(어려워 보이는 small/medium,
  쉬운 말의 large)으로, 표면 단서에 기대는 정도를 따로 본다.

backend 컨테이너 안에서 실행한다 (HF 모델 캐시 사용, API 키 불필요).

    docker cp notebooks/eval backend:/tmp/eval
    docker exec -w /app -e PYTHONPATH=/app -e HF_HUB_OFFLINE=1 backend \\
        python /tmp/eval/evaluate_v4.py /tmp/eval/data/dataset_v4.jsonl /tmp/eval/router_eval_v4.md
    docker cp backend:/tmp/eval/router_eval_v4.md notebooks/eval/results/router_eval_v4.md
"""

import json
import math
import sys
from collections import Counter
from pathlib import Path

import torch

from app.routing import classifier as K
from app.routing import complexity as C

SIZES = ("small", "medium", "large")
KS = (5, 7, 11, 15)
MAIN_K = 11
CATEGORIES = (
    "biology", "business", "chemistry", "computer science", "economics", "engineering", "health",
    "history", "law", "math", "other", "philosophy", "physics", "psychology",
)
# 설계상 카테고리 -> 회사 매핑 (개발계획서 2.3). 데모 키 사정과 무관하게 이 기준으로 잰다.
DESIGN_COMPANY = {
    "computer science": "anthropic", "engineering": "anthropic", "law": "anthropic", "philosophy": "anthropic",
    "biology": "google", "chemistry": "google", "physics": "google", "health": "google",
}
HERE = Path(__file__).parent


def company(cat: str) -> str:
    return DESIGN_COMPANY.get(cat, "openai")


def read_jsonl(path: str | Path) -> list[dict]:
    return [json.loads(line) for line in Path(path).read_text(encoding="utf-8").splitlines() if line.strip()]


def embed(texts: list[str]) -> torch.Tensor:
    return torch.cat([C._embed(texts[i : i + 32]) for i in range(0, len(texts), 32)])


def knn(q: torch.Tensor, ref: torch.Tensor, lab: torch.Tensor, k: int) -> torch.Tensor:
    """서비스 complexity._votes와 같은 규칙: 상위 k개가 유사도만큼 자기 크기에 투표."""
    top = (q @ ref.T).topk(min(k, ref.shape[0]), 1)
    votes = torch.zeros(q.shape[0], 3)
    for i in range(q.shape[0]):
        votes[i].index_add_(0, lab[top.indices[i]], top.values[i].clamp(min=0))
    return votes.argmax(1)


def macro_f1(pred: list, gold: list, labels) -> float:
    f1s = []
    for c in labels:
        tp = sum(p == c and g == c for p, g in zip(pred, gold))
        fp = sum(p == c and g != c for p, g in zip(pred, gold))
        fn = sum(p != c and g == c for p, g in zip(pred, gold))
        prec = tp / (tp + fp) if tp + fp else 0.0
        rec = tp / (tp + fn) if tp + fn else 0.0
        f1s.append(2 * prec * rec / (prec + rec) if prec + rec else 0.0)
    return sum(f1s) / len(f1s) * 100


def tier_metrics(pred: torch.Tensor, gold: torch.Tensor, length: list[str]) -> dict:
    short = torch.tensor([l == "short" for l in length])
    long_small = (~short) & (gold == 0)
    short_large = short & (gold == 2)
    recall = lambda c: ((gold == c) & (pred == c)).sum().item() / max(int((gold == c).sum()), 1) * 100
    return {
        "일치율": (pred == gold).float().mean().item() * 100,
        "macro-F1": macro_f1(pred.tolist(), gold.tolist(), range(3)),
        "small 재현율": recall(0),
        "medium 재현율": recall(1),
        "large 재현율": recall(2),
        "과잉 상향": int(((gold == 0) & (pred >= 1)).sum()),
        "large→small": int(((gold == 2) & (pred == 0)).sum()),
        "긴 small→small": (pred[long_small] == 0).float().mean().item() * 100,
        "짧은 large→large": (pred[short_large] == 2).float().mean().item() * 100,
    }


def threshold_rule(probs: torch.Tensor, tau: float = 0.55) -> torch.Tensor:
    """비교용: 대형은 확률 tau 이상일 때만, 아니면 소형과 중형 중 큰 쪽 (이전 서비스 규칙)."""
    small_or_medium = probs[:, :2].argmax(dim=1)
    return torch.where(probs[:, 2] >= tau, torch.full_like(small_or_medium, 2), small_or_medium)


def mcnemar_exact(a_ok: torch.Tensor, b_ok: torch.Tensor) -> tuple[int, int, float]:
    """한쪽만 맞힌 문항 수(b, c)로 양측 이항 정확 검정 p값."""
    b = int((a_ok & ~b_ok).sum())
    c = int((~a_ok & b_ok).sum())
    n = b + c
    if n == 0:
        return b, c, 1.0
    tail = sum(math.comb(n, i) for i in range(0, min(b, c) + 1)) / 2**n
    return b, c, min(1.0, 2 * tail)


def fmt(v) -> str:
    return f"{v:.1f}%" if isinstance(v, float) else str(v)


def main(src: str, dst: str) -> None:
    rows = read_jsonl(src)
    test = [r for r in rows if r["split"] == "test"]
    ref_v4 = [r for r in rows if r["split"] == "reference"]
    legacy = json.loads((HERE / "data" / "legacy_reference_v3.json").read_text(encoding="utf-8"))["items"]

    K.load_classifier()
    C.load_complexity_model()  # E5 모델 로드 (서비스 참조도 함께 임베딩된다)

    gold_cat = [r["category"] for r in test]
    gold = torch.tensor([SIZES.index(r["tier"]) for r in test])
    length = [r["length"] for r in test]

    # --- 카테고리 ---
    pred_cat = [K.classify(r["question"]) for r in test]
    cat_acc = sum(p == g for p, g in zip(pred_cat, gold_cat)) / len(test) * 100
    comp_acc = sum(company(p) == company(g) for p, g in zip(pred_cat, gold_cat)) / len(test) * 100
    cat_f1 = macro_f1(pred_cat, gold_cat, CATEGORIES)

    # --- 크기 ---
    q = embed([r["question"] for r in test])
    refs = {
        "이전 226문장": (embed([it["text"] for it in legacy]), torch.tensor([SIZES.index(it["size"]) for it in legacy])),
        "v4 336문장": (embed([r["question"] for r in ref_v4]), torch.tensor([SIZES.index(r["tier"]) for r in ref_v4])),
    }
    table, preds = [], {}
    for name, (ref, lab) in refs.items():
        for k in KS:
            p = knn(q, ref, lab, k)
            preds[(name, k)] = p
            table.append((f"{name}, k={k}", tier_metrics(p, gold, length)))
    baseline = tier_metrics(torch.zeros_like(gold), gold, length)

    # 현재 서비스 규칙 (kNN + probe 혼합)
    ref_emb, ref_lab = refs["v4 336문장"]
    probe = C.fit_probe(ref_emb, ref_lab)
    main_pred = C.choose_size(C.size_probs(q, ref_emb, ref_lab, probe))
    service_name = f"서비스: kNN k={C.K_NEIGHBORS} x{C.KNN_WEIGHT} + probe x{1 - C.KNN_WEIGHT:.1f}"
    table.append(("참고: 대형 문턱 0.55", tier_metrics(threshold_rule(C.size_probs(q, ref_emb, ref_lab, probe)), gold, length)))
    table.append((service_name, tier_metrics(main_pred, gold, length)))
    tests = [
        ("이전 서비스(이전 참조 kNN) vs 현재 서비스", preds[("이전 226문장", MAIN_K)] == gold, main_pred == gold),
        (f"v4 kNN 단독 k={MAIN_K} vs 현재 서비스", preds[("v4 336문장", MAIN_K)] == gold, main_pred == gold),
    ]

    # 대조 문장 (표면 단서 점검)
    contrast = read_jsonl(HERE / "data" / "contrast_v4.jsonl")
    cq = embed([r["question"] for r in contrast])
    cg = torch.tensor([SIZES.index(r["tier"]) for r in contrast])
    stress = [
        (f"v4 kNN 단독 k={MAIN_K}", knn(cq, ref_emb, ref_lab, MAIN_K)),
        ("probe 단독", (cq * C._PROBE_SCALE @ probe[0] + probe[1]).argmax(1)),
        ("참고: 대형 문턱 0.55", threshold_rule(C.size_probs(cq, ref_emb, ref_lab, probe))),
        (service_name, C.choose_size(C.size_probs(cq, ref_emb, ref_lab, probe))),
    ]

    # --- 최종 라우팅 (회사와 크기가 모두 맞아야 정답) ---
    route_ok = [company(pc) == company(gc) and int(pt) == int(gt)
                for pc, gc, pt, gt in zip(pred_cat, gold_cat, main_pred, gold)]

    # --- 보고서 ---
    L = [f"# 라우터 평가 결과 (평가셋 v4 test {len(test)}문항)", ""]
    L += [f"- 구성: 14 카테고리 x 3 크기 x 2 길이, 칸마다 test 2문항 (크기별 {len(test) // 3}문항)",
          f"- kNN 참조: 이전 {len(legacy)}문장 vs v4 {len(ref_v4)}문장 (test와 겹치지 않음)", ""]
    L += ["## 1. 카테고리 (mmBERT)", "",
          "| top-1 정확도 | macro-F1 | 회사 단위 정확도 |", "|---|---|---|",
          f"| {cat_acc:.1f}% | {cat_f1:.1f}% | {comp_acc:.1f}% |", ""]
    L += ["| 카테고리 | 정확도 | 가장 많이 헷갈린 예측 |", "|---|---|---|"]
    for cat in CATEGORIES:
        idx = [i for i, g in enumerate(gold_cat) if g == cat]
        acc = sum(pred_cat[i] == cat for i in idx) / len(idx) * 100
        wrong = Counter(pred_cat[i] for i in idx if pred_cat[i] != cat).most_common(1)
        L.append(f"| {cat} | {acc:.0f}% | {f'{wrong[0][0]} ({wrong[0][1]})' if wrong else '-'} |")
    L.append("")

    cols = list(baseline)
    L += ["## 2. 크기 (kNN)", "", "| 참조, K | " + " | ".join(cols) + " |", "|" + "---|" * (len(cols) + 1)]
    L.append("| 전부 small (기준선) | " + " | ".join(fmt(baseline[c_]) for c_ in cols) + " |")
    for name, m in table:
        bold = name.startswith("서비스")
        cells = " | ".join(fmt(m[c_]) for c_ in cols)
        L.append(f"| **{name}** | {cells} |" if bold else f"| {name} | {cells} |")
    L.append("")
    for tname, a_ok, b_ok in tests:
        b, c, pval = mcnemar_exact(a_ok, b_ok)
        L.append(f"- McNemar ({tname}): 앞쪽만 맞힘 {b}, 뒤쪽만 맞힘 {c}, p = {pval:.4f}")
    L.append("")

    L += ["### 대조 문장 84개 (어려워 보이는 small/medium, 쉬운 말의 large)", "",
          "| 규칙 | 일치율 | small 재현율 | medium 재현율 | large 재현율 |", "|---|---|---|---|---|"]
    for sname, sp in stress:
        rec = lambda c_: ((cg == c_) & (sp == c_)).sum().item() / int((cg == c_).sum()) * 100
        L.append(f"| {sname} | {(sp == cg).float().mean().item() * 100:.1f}% | {rec(0):.0f}% | {rec(1):.0f}% | {rec(2):.0f}% |")
    L.append("")

    L += [f"### 혼동 행렬 (현재 서비스 규칙, 행=정답, 열=예측)", "", "| | small | medium | large |", "|---|---|---|---|"]
    for gi, gname in enumerate(SIZES):
        L.append(f"| {gname} | " + " | ".join(str(int(((gold == gi) & (main_pred == pi)).sum())) for pi in range(3)) + " |")
    L += ["", "### 카테고리별 크기 일치율 (현재 서비스 규칙)", "", "| 카테고리 | 일치율 |", "|---|---|"]
    for cat in CATEGORIES:
        idx = torch.tensor([g == cat for g in gold_cat])
        L.append(f"| {cat} | {(main_pred[idx] == gold[idx]).float().mean().item() * 100:.0f}% |")

    L += ["", "## 3. 최종 라우팅 (회사와 크기 모두 정답)", "",
          f"- {sum(route_ok)}/{len(test)} = {sum(route_ok) / len(test) * 100:.1f}% (현재 서비스 규칙)", ""]

    Path(dst).write_text("\n".join(L) + "\n", encoding="utf-8")
    print("\n".join(L))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
