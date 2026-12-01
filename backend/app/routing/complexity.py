"""E5 임베딩 + 라벨된 참조 문장 kNN으로 질문 크기(small/medium/large)를 판단한다.

참조 데이터: complexity_reference.jsonl (평가셋 v4의 reference split 336문장)
- 14개 카테고리(mmBERT, MMLU-Pro) x 3 크기 x 2 길이(short/long), 칸마다 4문장으로 비율을 맞췄다.
- 크기 기준(notebooks/eval/RUBRIC_v4.md): 충분히 잘 답하는 가장 작은 모델.
  small = Luna(한 단계 답), medium = Sol(2~4단계 추론, 알려진 방법 적용),
  large = Astra(긴 추론, 증명, 서로 얽힌 여러 제약, 정량 trade-off). 길이와 전문 용어는 기준이 아니다.
- 길이와 크기를 교차시켜(긴 small, 짧은 large 포함) kNN이 "길면 어렵다"를 배우지 않게 했다.
- 평가셋 v4의 test split 168문항은 검증 전용이라 여기 넣지 않는다.

판단 규칙 (kNN + linear probe 혼합)
- kNN: 질문과 코사인 유사도가 가장 높은 참조 문장 K_NEIGHBORS개가 유사도만큼 자기 크기에 투표한다.
- probe: 참조 임베딩으로 학습한 3클래스 로지스틱 회귀(기동 때 1~2초 학습)의 확률.
- 최종 확률 = KNN_WEIGHT x 득표 비율 + (1 - KNN_WEIGHT) x probe 확률.
- 크기는 최종 확률이 가장 높은 쪽으로 고른다 (choose_size). 대형 문턱(0.55)을 두면 Astra 호출은
  줄지만 대형 재현율이 94.6%에서 80.4%로 떨어져, 어려운 질문을 놓치지 않는 쪽을 택해 문턱을 두지 않는다
  (notebooks/eval/experiments_v4.md 10~12장).
- 선택 근거(notebooks/eval/README.md 7장): 참조 336문장 층화 4-fold 교차검증과 표면 단서 점검용
  대조 문장 84개에서 함께 균형이 가장 좋았다. v4 test 일치율 kNN 단독 75.6% -> 83.3%.
  probe 단독은 test가 더 높았지만(85.7%) '쉬운 말로 된 어려운 질문'을 크게 놓쳐(재현율 29%) 쓰지 않는다.

이전 참조(v2 100 + v3 aug 80 + 예시 46, 226문장)는 크기 비율이 small 135 / medium 33 /
large 58로 치우쳐 있었다. 보관본: notebooks/eval/data/legacy_reference_v3.json

반환값은 기존 인터페이스(0~1 점수 + catalog.py 임계값 0.4/0.80)를 유지하도록
고른 크기의 구간 안으로 매핑한다. 구간 안 위치는 최종 확률로 정해, 같은 크기
안에서도 '더 어려울수록 큰 점수'가 된다."""

import json
from pathlib import Path

import torch
import torch.nn.functional as F
from torch import Tensor
from transformers import AutoModel, AutoTokenizer

MODEL_NAME = "intfloat/multilingual-e5-large"

# 투표에 참여하는 최근접 참조 문장 수, 득표 비율의 가중치, probe L2 계수.
# v4 참조 교차검증과 대조 문장 점검으로 골랐다(notebooks/eval/experiments_v4.md).
K_NEIGHBORS = 11
KNN_WEIGHT = 0.7
PROBE_L2 = 1e-3
_PROBE_SCALE = 10.0  # 정규화 임베딩(코사인 범위)을 키워 로지스틱 회귀가 잘 수렴하게 한다

_SIZES = ("small", "medium", "large")
_REFERENCE_FILE = Path(__file__).with_name("complexity_reference.jsonl")

_tokenizer = None
_model = None
_ref_emb: Tensor | None = None
_probe: tuple[Tensor, Tensor] | None = None
_ref_label: Tensor | None = None


def _average_pool(last_hidden_states: Tensor, attention_mask: Tensor) -> Tensor:
    last_hidden = last_hidden_states.masked_fill(
        ~attention_mask[..., None].bool(), 0.0
    )
    return last_hidden.sum(dim=1) / attention_mask.sum(dim=1)[..., None]


def _embed(texts: list[str]) -> Tensor:
    prefixed = [f"query: {t}" for t in texts]
    batch = _tokenizer(
        prefixed, max_length=512, padding=True, truncation=True, return_tensors="pt"
    )
    with torch.no_grad():
        outputs = _model(**batch)
    embeddings = _average_pool(outputs.last_hidden_state, batch["attention_mask"])
    return F.normalize(embeddings, p=2, dim=1)


def _load_reference() -> tuple[list[str], list[int]]:
    """참조 문장과 크기 인덱스(0 small / 1 medium / 2 large)."""
    lines = _REFERENCE_FILE.read_text(encoding="utf-8").splitlines()
    items = [json.loads(line) for line in lines if line.strip()]
    texts = [it["question"] for it in items]
    labels = [_SIZES.index(it["tier"]) for it in items]
    return texts, labels


def fit_probe(ref_emb: Tensor, ref_label: Tensor, l2: float = PROBE_L2) -> tuple[Tensor, Tensor]:
    """참조 임베딩으로 3클래스 로지스틱 회귀를 학습한다(가중치 0에서 시작하는 LBFGS라 결정적)."""
    weight = torch.zeros(ref_emb.shape[1], len(_SIZES), requires_grad=True)
    bias = torch.zeros(len(_SIZES), requires_grad=True)
    opt = torch.optim.LBFGS([weight, bias], max_iter=200, line_search_fn="strong_wolfe")
    x = ref_emb * _PROBE_SCALE

    def closure():
        opt.zero_grad()
        loss = F.cross_entropy(x @ weight + bias, ref_label) + l2 * (weight**2).sum()
        loss.backward()
        return loss

    with torch.enable_grad():
        opt.step(closure)
    return weight.detach(), bias.detach()


def knn_shares(query_emb: Tensor, ref_emb: Tensor, ref_label: Tensor, k: int = K_NEIGHBORS) -> Tensor:
    """크기별 유사도 가중 득표 비율 (질문 수, 3)."""
    top = (query_emb @ ref_emb.T).topk(min(k, ref_emb.shape[0]), dim=1)
    votes = torch.zeros(query_emb.shape[0], len(_SIZES))
    for i in range(query_emb.shape[0]):
        votes[i].index_add_(0, ref_label[top.indices[i]], top.values[i].clamp(min=0))
    total = votes.sum(1, keepdim=True)
    return torch.where(total > 0, votes / total.clamp(min=1e-9), torch.tensor([1.0, 0.0, 0.0]))


def size_probs(query_emb: Tensor, ref_emb: Tensor, ref_label: Tensor, probe: tuple[Tensor, Tensor]) -> Tensor:
    """kNN 득표 비율과 probe 확률을 섞은 크기 확률 (질문 수, 3). 평가 스크립트도 이 함수를 쓴다."""
    weight, bias = probe
    p_probe = torch.softmax(query_emb * _PROBE_SCALE @ weight + bias, dim=1)
    return KNN_WEIGHT * knn_shares(query_emb, ref_emb, ref_label) + (1 - KNN_WEIGHT) * p_probe


def choose_size(probs: Tensor) -> Tensor:
    """크기 확률 (질문 수, 3)에서 확률이 가장 높은 크기 인덱스를 고른다."""
    return probs.argmax(dim=1)


def load_complexity_model() -> None:
    global _tokenizer, _model, _ref_emb, _ref_label, _probe

    if _model is not None:
        return

    _tokenizer = AutoTokenizer.from_pretrained(MODEL_NAME)
    _model = AutoModel.from_pretrained(MODEL_NAME)
    _model.eval()

    texts, labels = _load_reference()
    ref_emb = torch.cat([_embed(texts[i : i + 32]) for i in range(0, len(texts), 32)])
    ref_label = torch.tensor(labels)
    _probe = fit_probe(ref_emb, ref_label)
    _ref_emb = ref_emb
    _ref_label = ref_label  # is_ready()가 보는 마지막 값이라 맨 끝에 채운다


def is_ready() -> bool:
    # 모델 객체만 보면 참조 문장 임베딩(_ref_emb) 계산 중에도 준비됨으로 보여서,
    # 그 사이 들어온 auto 요청이 complexity_score()에서 실패했다. 마지막 단계까지 확인한다.
    return _model is not None and _ref_label is not None


def complexity_score(text: str) -> float:
    """고른 크기를 catalog.py 임계값(0.4 / 0.80) 구간 안의 0~1 점수로 반환."""
    if _model is None or _ref_emb is None or _ref_label is None or _probe is None:
        raise RuntimeError("복잡도 모델이 아직 로드되지 않았습니다.")

    probs = size_probs(_embed([text]), _ref_emb, _ref_label, _probe)
    size = int(choose_size(probs)[0])
    p_small, p_medium, p_large = probs[0].tolist()

    if size == 0:
        # small 확률이 높을수록 0에 가깝게. p_small > 0이면 0.4 미만이 보장된다.
        return 0.4 * (1.0 - p_small)
    if size == 1:
        # medium 구간 안에서 large 쪽 확률 비중만큼 위로.
        ratio = p_large / (p_small + p_large) if (p_small + p_large) > 0 else 0.5
        return 0.4 + 0.399 * ratio
    return 0.8 + 0.2 * p_large
