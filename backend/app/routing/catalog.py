"""9개 모델 카탈로그(models.json)와 라우팅 정책."""

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Literal, get_args

Company = Literal["openai", "google", "anthropic"]
Size = Literal["small", "medium", "large"]


@dataclass(frozen=True)
class ModelSpec:
    model_id: str
    company: Company
    size: Size
    display_name: str


_MODELS_FILE = Path(__file__).with_name("models.json")


def _load_catalog() -> dict[tuple[Company, Size], ModelSpec]:
    """models.json에서 9개 모델을 읽는다. 회사 x 크기 조합이 하나라도 빠지거나
    중복되면 기동 시점에 바로 실패시킨다(잘못된 설정으로 요청 중에 KeyError가
    나는 것보다 낫다)."""
    entries = json.loads(_MODELS_FILE.read_text(encoding="utf-8"))["models"]
    catalog: dict[tuple[Company, Size], ModelSpec] = {}
    for e in entries:
        key = (e["company"], e["size"])
        if key[0] not in get_args(Company) or key[1] not in get_args(Size):
            raise ValueError(f"models.json: 알 수 없는 회사/크기 {key}")
        if key in catalog:
            raise ValueError(f"models.json: 중복된 회사/크기 {key}")
        catalog[key] = ModelSpec(e["model_id"], e["company"], e["size"], e["display_name"])
    missing = [(c, sz) for c in get_args(Company) for sz in get_args(Size) if (c, sz) not in catalog]
    if missing:
        raise ValueError(f"models.json: 빠진 회사/크기 {missing}")
    return catalog


MODEL_CATALOG: dict[tuple[Company, Size], ModelSpec] = _load_catalog()

# --- 라우팅 정책 1: task_category(14개 MMLU-Pro 카테고리) -> 회사 ---
# 분류기(llm-semantic-router/mmbert32k-intent-classifier-merged)가 반환하는
# id2label 문자열을 그대로 키로 쓴다. 배정 근거는 개발계획서 2.3.
CATEGORY_TO_COMPANY: dict[str, Company] = {
    # Claude 강점: 코딩, 기술 문서, 논리적 분석, 법률
    "computer science": "anthropic",
    "engineering": "anthropic",
    "philosophy": "anthropic",
    "law": "anthropic",

    # Gemini 강점: 과학 추론(GPQA), 의학과 생명과학
    "biology": "google",
    "chemistry": "google",
    "physics": "google",
    "health": "google",

    # GPT 강점: 범용 지식, 수학, 경영과 사회과학. 분류가 애매한 질문의 기본값
    "math": "openai",
    "economics": "openai",
    "business": "openai",
    "history": "openai",
    "psychology": "openai",
    "other": "openai",
}

FALLBACK_COMPANY: Company = "openai"

COMPLEXITY_SMALL_MAX = 0.4
COMPLEXITY_MEDIUM_MAX = 0.80

DEFAULT_MANUAL_SIZE: Size = "medium"


def get_model(company: Company, size: Size) -> ModelSpec:
    return MODEL_CATALOG[(company, size)]
