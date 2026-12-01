# 라우터 평가 (평가셋 v2, v3, v4)

> 현재 서비스 참조와 평가는 **평가셋 v4** 기준이다. 아래 6장(평가셋)과 7장(판단 규칙 개선)을 먼저 본다. 1~5장은 v2, v3 기록이다.

Auto 모드 라우터의 두 판단을 100문항 평가셋으로 측정한다.

- **카테고리 → 회사**: mmBERT (`llm-semantic-router/mmbert32k-intent-classifier-merged`)
- **복잡도 → 크기**: multilingual-e5-large 임베딩

결과: [results/router_eval.md](results/router_eval.md)

## 1. 평가셋

`../complexity/results/complexity_eval_results_final.csv`의 100문항을 그대로 쓴다. 실패 사례를 찾을 수 있도록 다섯 출처로 나눠 구성했다.

| 출처 | 문항 | 의도 |
|---|---|---|
| curated | 42 | 14개 분야를 고르게 담은 기본 문항 |
| boundary | 20 | small과 medium 경계가 애매한 업무 요청 |
| real_usage | 14 | 직접 써 보며 나온 실제 질문 |
| extra | 14 | 부족한 유형 보강 |
| trap | 10 | 짧지만 어려운 질문 (길이 편향 점검) |

## 2. 라벨 v1 → v2

v1 라벨(소형 모델 judge, 기준표 없음)을 오류 분석해 보니, **정보가 부족한 요청**("이 코드 왜 안 돼?")과 **추론이 어려운 질문**이 같은 높은 점수를 받고 있었다. 그래서 기준표를 만들어 다시 채점했다.

- **기준표** (`rejudge_v2.py` 안에 있음)
  - 추론 깊이만 1~5점으로 평가한다. 주제의 전문성과 질문 길이는 기준이 아니다.
  - 정보가 부족한 요청은 `needs_context=true`로 따로 표시한다. 점수는 정보가 평범하게 주어졌다고 가정한 작업 난이도로 매긴다.
- **judge**: GPT-6.1 Sol로 **2회 독립 채점**했다. 두 번의 채점은 점수가 95/100, 3단계가 98/100 일치했다.
- **크기 라벨**: 1회차 점수를 쓴다. 1~2점은 small, 3점은 medium, 4~5점은 large다.
- **파일**
  - `results/eval_set_v2.csv`: v1과 v2 점수, needs_context, 판단 근거
  - `results/rejudge_raw.json`: judge 원본 응답

## 3. 결과 요약 (stratified 5-fold × 10회 교차검증)

| 방식 | 3단계 일치율 | large 재현율 | 과잉 상향 |
|---|---|---|---|
| 전부 small (기준선) | 69.0% | 0% | 0 |
| 기존 서비스 (sigmoid 점수, 0.4/0.80) | 71.0% | 16.7% | 13 |
| **kNN k=11 (현재 서비스)** | **80.5%** | **77.5%** | **1.2** |

- 기존 방식은 대형 경계가 지나치게 보수적이었다. 어려운 질문 대부분을 medium으로 보냈다.
- kNN은 라벨된 참조 문장들과의 유사도로 투표하므로 medium 라벨도 활용할 수 있다.
- 카테고리는 70문항 기준으로 회사 단위 77%, 14개 분야 top-3 81%다.

**한계**
- 짧지만 어려운 질문(trap)은 임베딩 유사도로 잡기 어렵다.
- judge가 LLM이라 라벨에 잡음이 있을 수 있다.

## 4. 길이 편향 발견과 평가셋 v3

kNN을 적용한 뒤 실제 업무 요청으로 시연해 보니, "예시 엑셀 만들어줘"처럼 **길지만 쉬운 요청 대부분이 large**로 갔다.

**원인 분석**
- 참조 데이터의 평균 길이가 small 11.5자, large 47자였다. 어려움 예시 22개는 전부 50자 이상이다.
- v2 평가셋에서도 30자 이상 문항 15개 중 small이 0개였다.
- 그래서 kNN이 난이도 대신 **질문 길이**를 배웠다. 평가셋에도 같은 치우침이 있어서 교차검증으로는 드러나지 않았다.

**평가셋 v3** (`build_v3.py`, 결과 `results/eval_set_v3.csv`)
- 6개 칸(짧음/김 × 쉬움/보통/어려움)에서 업무 요청 144개를 생성했다.
- 라벨은 같은 기준표로 judge가 2회 채점한 점수다. 생성할 때 붙인 칸 이름은 라벨로 쓰지 않는다.
- 무작위로 나눠 **aug 80개**는 참조 보강용, **test 64개**는 검증 전용으로 쓴다. test는 서비스 참조에 넣지 않는다.

**참조 구성 비교** (`compare_refs.py`, 결과 `results/compare_refs.md`)

| 참조 구성 (k=11) | v3 test 일치율 | 긴 쉬운 요청 → small | v3 과잉 상향 | v3 large 재현율 | v2 CV 일치율 | v2 CV large 재현율 |
|---|---|---|---|---|---|---|
| 전부 small (기준선) | 39.1% | 100% | 0 | 0% | 69.0% | 0% |
| v2 + 예시46 (이전) | 50.0% | 17% | 12 | 100% | 80.5% | 77.5% |
| v2 + aug | 60.9% | 92% | 1 | 83.3% | 80.9% | 50.8% |
| **v2 + 예시46 + aug (적용)** | **59.4%** | **83%** | **3** | **88.9%** | **80.8%** | **79.2%** |

`v2 + aug`가 v3에서는 조금 더 좋지만, v2의 large 재현율이 51%로 떨어진다. 그래서 두 평가셋에서 모두 균형이 맞는 `v2 + 예시46 + aug`를 적용했다.

**한계**
- v3 일치율이 59%다. 실사용형 요청에서는 medium 판별이 여전히 어렵다.
- 짧지만 어려운 질문은 계속 small로 간다.

## 5. 서비스 반영과 주의

(v4 이전 기준) 서비스 참조는 v2 100문항(`eval_v2`), v3 aug 80문항(`v3_aug`), 예시 46개를 합친 226문장이었다. 지금은 `data/legacy_reference_v3.json`에 보관하고, 서비스는 v4 reference 336문장을 쓴다.

따라서 **서비스 코드를 v2나 v3 aug에 그대로 돌린 점수는 성능이 아니다.** 성능은 v2 교차검증과 v3 test로만 잰다. 다음 개선은 v3 test를 건드리지 않고 새 문항(v4)으로 확인한다.

## 6. 평가셋 v4 (현재)

v2, v3의 한계였던 크기 불균형(small 135 / medium 33 / large 58)과 카테고리 편중을 없애려고 새로 만들었다. 기준표: [RUBRIC_v4.md](RUBRIC_v4.md)

- **구성:** mmBERT 14개 카테고리 x 3 크기 x 2 길이 = 84칸, 칸마다 6문항으로 모두 504문항이다.
  - test: 칸마다 2문항, 168문항. 평가 전용이다.
  - reference: 칸마다 4문항, 336문장. 서비스 kNN 참조(`backend/app/routing/complexity_reference.jsonl`)로 쓴다.
- **크기 기준:** 충분히 잘 답하는 가장 작은 모델이다.
  - small = Luna: 한 단계로 답이 나온다.
  - medium = Sol: 2~4단계 추론이나 알려진 방법을 적용한다.
  - large = Astra: 증명, 서로 얽힌 여러 제약, 정량 trade-off 같은 긴 추론이 필요하다.
  - Astra를 부르는 기준을 높게 잡았다.
- **길이 교차:** 긴 small과 짧은 large를 모든 카테고리에 넣어서 길이 편향을 점검한다.
- **파일**
  - `data/dataset_v4.jsonl`: 열은 id, split, category, tier, length, subtopic, question, reason이다.
  - `data/legacy_reference_v3.json`: 이전 참조 226문장의 보관본이다.
- **평가:** `evaluate_v4.py`가 다음을 측정한다.
  - mmBERT 카테고리 정확도: top-1, macro-F1, 회사 단위
  - kNN 크기 일치율: 이전 참조 대 v4 참조, k = 5/7/11/15. McNemar 정확 검정 포함
  - 최종 라우팅 정답률

**한계**
- 라벨은 기준표로 붙인 값이다. 실제 Luna, Sol, Astra 답변을 채점해서 확인하지는 않았다.
- 같은 길이 칸 안에서도 large 문장이 평균적으로 더 길다. short는 small 19자, medium 35자, large 42자, long은 136자, 137자, 215자다.
- "증명", "유도"는 거의 large에만, "뭐야", "알려줘"는 주로 small에 나온다. 이런 표현 단서를 kNN이 배울 수 있다.

## 7. 판단 규칙 개선: kNN + linear probe 혼합

자세한 내용: [experiments_v4.md](experiments_v4.md)

- **튜닝 방법:** reference 336문장의 층화 4-fold 교차검증(dev)과, 표면 단서를 뒤집은 대조 문장 84개(`data/contrast_v4.jsonl`)로 규칙을 골랐다. test는 마지막에 한 번만 확인했다.
- **채택한 규칙:** kNN(k=11) 득표 비율 0.7 + 로지스틱 회귀(probe) 확률 0.3

| 규칙 | dev 교차검증 | 대조 문장 | test |
|---|---|---|---|
| kNN 단독 k=11 | 75.7% | 58.3% | 75.6% |
| probe 단독 | 82.4% | 54.8% | 85.7% |
| **kNN 0.7 + probe 0.3 (서비스)** | **82.2%** | **61.9%** | **83.3%** |

- probe 단독은 test가 가장 높지만, 쉬운 말로 된 Astra 질문을 29%만 잡아서 쓰지 않았다.
- 대조 문장을 참조에 넣는 보강은 dev를 떨어뜨려서 넣지 않았다.

## 재현

```bash
# 0) 평가셋 v4 평가 (API 키 불필요)
docker cp notebooks/eval backend:/tmp/eval
docker exec -w /app -e PYTHONPATH=/app -e HF_HUB_OFFLINE=1 backend \
  python /tmp/eval/evaluate_v4.py /tmp/eval/data/dataset_v4.jsonl /tmp/eval/router_eval_v4.md
docker cp backend:/tmp/eval/router_eval_v4.md notebooks/eval/results/router_eval_v4.md

# 1) 라벨링 (OPENAI_API_KEY 필요, 약 200회 호출)
docker cp notebooks/eval backend:/tmp/eval
docker cp notebooks/complexity/results/complexity_eval_results_final.csv backend:/tmp/eval/eval_v1.csv
docker exec -w /app -e PYTHONPATH=/app backend python /tmp/eval/rejudge_v2.py /tmp/eval/eval_v1.csv /tmp/eval/rejudge_raw.json

# 2) 평가 (API 키 불필요)
docker exec -w /app -e PYTHONPATH=/app -e HF_HUB_OFFLINE=1 backend \
  python /tmp/eval/evaluate_router.py /tmp/eval/results/eval_set_v2.csv /tmp/eval/router_eval.md
docker cp backend:/tmp/eval/router_eval.md notebooks/eval/results/router_eval.md

# 3) 평가셋 v3 생성·채점 (OPENAI_API_KEY 필요, 약 300회 호출)
docker exec -w /app -e PYTHONPATH=/app backend python /tmp/eval/build_v3.py /tmp/eval/results/eval_set_v3.csv

# 4) 참조 구성 비교 (API 키 불필요)
docker exec -w /app -e PYTHONPATH=/app -e HF_HUB_OFFLINE=1 backend \
  python /tmp/eval/compare_refs.py /tmp/eval/results/eval_set_v2.csv /tmp/eval/results/eval_set_v3.csv /tmp/eval/compare_refs.md
```

`eval_set_v2.csv`는 `rejudge_raw.json`과 v1 CSV를 합쳐 만든다. 열은 question, source, category_hint, judge_v1, judge_v2_run1, judge_v2_run2, needs_context, tier_v1, tier_v2, reason_v2다.
