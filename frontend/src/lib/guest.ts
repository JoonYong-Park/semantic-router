// 게스트 모드 (로그인 없이 둘러보기).
// - 서버에 요청을 보내지 않는다. apiFetch가 게스트일 때 이 파일의 guestResponse로 응답을 만든다
//   → 백엔드 인증(401)과 비용(모델 호출)에 손대지 않고, 화면만 그대로 보여 준다.
// - 조회(GET)는 아래 더미 데이터로 답하고, 쓰기(POST/PUT/PATCH/DELETE)는 403으로 막는다.
// - 플래그는 sessionStorage에 둔다: 새로고침해도 유지되고, 탭을 닫으면 사라진다.

import type {
  Conversation,
  DBMessage,
  MemoryOverview,
  Project,
  ProjectFilesOut,
  SearchResult,
  Settings,
  UsageByModel,
  UsageChartPoint,
  UsageQuota,
  UsageStats,
  User,
} from "./types";

const GUEST_KEY = "joomini_guest";
export const GUEST_READONLY_MESSAGE = "게스트 모드에서는 둘러보기만 할 수 있어요. 로그인하면 바로 사용할 수 있어요.";

export function isGuest(): boolean {
  try {
    return typeof window !== "undefined" && window.sessionStorage.getItem(GUEST_KEY) === "1";
  } catch {
    return false;
  }
}

export function enterGuest(): void {
  try {
    window.sessionStorage.setItem(GUEST_KEY, "1");
  } catch {
    // 저장이 막힌 브라우저(사생활 보호 모드 등)는 이번 화면에서만 게스트로 본다.
  }
}

export function exitGuest(): void {
  try {
    window.sessionStorage.removeItem(GUEST_KEY);
  } catch {
    // 무시
  }
}

// --- 더미 데이터 ---
// 컨셉: 장영실(게스트), 가상의 회사 "집현 테크"에서 사내 AI 어시스턴트를 만드는 AI Full-Stack 엔지니어.
// 시각은 "지금" 기준으로 만들어 날짜 구분선이 자연스럽게 보이게 한다.
// 답변은 아래 개인 지침(표 선호, 후속 질문 Q1~Q3)을 따른 모습으로 쓴다.

const now = Date.now();
const ago = (hours: number) => new Date(now - hours * 3600_000).toISOString();

const PROJECTS: Project[] = [
  {
    id: "guest-p-aws",
    name: "AWS 서버리스 스터디",
    instruction: "AWS 공식 문서 기준으로 설명하고, 비용과 제한도 함께 알려 줘.",
    max_capacity_bytes: 50 * 1024 * 1024,
    pinned: true,
    sort_order: 0,
    color: "orange",
    created_at: ago(24 * 30),
    updated_at: ago(6),
  },
  {
    id: "guest-p-assistant",
    name: "사내 AI 어시스턴트 개발",
    instruction: "사내 서비스 기준으로, 보안과 운영 관점을 꼭 포함해 줘.",
    max_capacity_bytes: 50 * 1024 * 1024,
    pinned: false,
    sort_order: 1,
    color: "blue",
    created_at: ago(24 * 21),
    updated_at: ago(28),
  },
  {
    id: "guest-p-life",
    name: "여행과 일상",
    instruction: "일정은 시간대별 표로, 이동 수단과 예상 비용도 같이 적어 줘.",
    max_capacity_bytes: 50 * 1024 * 1024,
    pinned: false,
    sort_order: 2,
    color: "green",
    created_at: ago(24 * 14),
    updated_at: ago(24 * 3),
  },
];

const CONVERSATIONS: Conversation[] = [
  { id: "guest-c-me", title: "나에 대해 기억하는 것", updated_at: ago(2), project_id: null, pinned: true, sort_order: 0 },
  { id: "guest-c-gstower", title: "GS타워 출근길 위치와 날씨", updated_at: ago(0.5), project_id: null, pinned: false, sort_order: 0 },
  { id: "guest-c-rain", title: "강수량 통계 정리", updated_at: ago(30), project_id: null, pinned: false, sort_order: 0 },
  { id: "guest-c-cognito", title: "Cognito 토큰 저장 설계", updated_at: ago(6), project_id: "guest-p-aws", pinned: false, sort_order: 0 },
  { id: "guest-c-ontology", title: "온톨로지와 지식 그래프", updated_at: ago(28), project_id: "guest-p-assistant", pinned: false, sort_order: 0 },
  { id: "guest-c-busan", title: "부산 1박 2일 일정", updated_at: ago(24 * 3), project_id: "guest-p-life", pinned: false, sort_order: 0 },
];

function msg(
  id: string,
  role: "user" | "assistant",
  content: string,
  hoursAgo: number,
  model?: [string, string, number],
): DBMessage {
  return {
    id,
    role,
    content,
    model_used: model?.[0] ?? null,
    task_category: model?.[1] ?? null,
    complexity_score: model?.[2] ?? null,
    created_at: ago(hoursAgo),
    attachments: [],
  };
}

const MESSAGES: Record<string, DBMessage[]> = {
  // 아래 답변은 같은 개인 지침, 프로젝트 지침, 메모리를 넣은 로컬 서버에서 실제 호출해 받은 결과다(로컬 키 사정으로 OpenAI 모델 답변).
  // 배지의 모델, 분야, 복잡도는 현재 라우터(kNN + 로지스틱 회귀, 설계안 회사 매핑)가 각 질문에 내리는 판단값이다.
  "guest-c-me": [
    msg("m1", "user", "내 이름이랑 나에 대해 기억하는 걸 알려줘.", 2.1),
    msg(
      "m2",
      "assistant",
      "현재 참고 정보 기준으로 기억하는 내용은 다음과 같아요.\n\n| 구분 | 기억하는 내용 |\n|---|---|\n| 이름·배경 | 장영실님이며, 부산 동래 출신이에요. |\n| 직업 | 집현 테크에서 사내 AI 어시스턴트를 개발하는 AI Full-Stack 엔지니어예요. |\n| 기술 | Python과 TypeScript를 주로 쓰고, 백엔드는 Flask, 프런트엔드는 React를 주로 사용해요. AWS Lambda, API Gateway, DynamoDB 같은 서버리스 기술도 다뤄요. |\n| 맡은 업무 | 사내 AI 어시스턴트의 모델 라우터와 로그인 기능을 맡고 있어요. 난이도에 맞는 모델을 고르는 라우터의 정확도와 평가셋을 직접 설계·개선하고 있어요. |\n| 진행 중인 고민 | 중형 모델과 대형 모델을 나누는 기준, AWS 서버리스의 비용과 cold start, Cognito·Google 로그인 연동에서 토큰 저장과 재발급 방식을 검토 중이에요. 사내 문서 RAG에 온톨로지와 지식 그래프를 적용하는 방안도 살펴보고 있어요. |\n| 취미·관심사 | 천문 관측과 시계 만들기를 즐겨요. |\n| 주변 사람·협업 | 세종님은 회사 대표로, 새로운 기술 도입에 적극적이고 누구나 쉽게 쓸 수 있는 화면과 한글 UI 품질을 중요하게 여겨요. 이천님은 인프라 팀장으로 간의대 프로젝트를 함께했고 배포 파이프라인을 리뷰해요. 이순지님은 데이터 팀 동료로, 평가셋 검수와 정밀한 계산·평가 지표를 함께 다뤄요. |\n| 가족·여행 | 아내와 부산 여행을 계획 중이고, 바다가 보이는 숙소를 좋아한다고 기억하고 있어요. |\n| 답변 선호 | 표 형식을 선호하고, 코드 예시는 짧게, 설명은 단계별로 해달라고 하셨어요. 다양한 관점이나 해결책을 제시하는 답변도 선호해요. |\n\n**Q1. 이 중에서 잘못 기억했거나 바뀐 정보가 있나요?**  \n**Q2. 앞으로 기억해두면 좋을 내용을 더 추가할까요?**  \n**Q3. 이 정보를 바탕으로 내 업무 프로필을 짧게 정리해줄 수 있나요?**",
      2,
      ["GPT-6 Luna", "other", 0.07],
    ),
  ],
  "guest-c-gstower": [
    msg("m1", "user", "오늘 역삼동 GS타워로 출근해. GS타워가 어디 있는지랑 지금 강남 날씨 좀 알려줘.", 0.6),
    msg(
      "m2",
      "assistant",
      "| 항목 | 내용 |\n|---|---|\n| **GS타워 위치** | 서울 강남구 **논현로 508**, 역삼동 679번지예요. 지하철 2호선 **역삼역 7번 출구**에서 건물 지하 연결통로로 갈 수 있습니다. |\n| **강남 현재 날씨** | 오늘 **오후 5시 기준** 대체로 맑고 **12.8°C**예요. 체감온도는 **11.3°C**, 습도 85%, 바람은 약 3m/s이며 비는 오지 않고 있습니다. |\n| **저녁 참고** | 저녁에는 대략 **11°C 안팎**으로 내려갈 전망이라 겉옷을 챙기면 좋겠습니다. |\n\n**Q1.** 역삼역에서 GS타워까지 가는 길을 더 자세히 알려줄 수 있어?  \n**Q2.** 오늘 강남의 시간대별 기온을 알려줄 수 있어?  \n**Q3.** GS타워 근처에서 점심 먹을 곳을 추천해줄 수 있어?\n\n---\n출처:\n- [1] 서울 강남구 역삼동 날씨 (네이버) (https://search.naver.com/search.naver?query=%EC%84%9C%EC%9A%B8%20%EA%B0%95%EB%82%A8%EA%B5%AC%20%EC%97%AD%EC%82%BC%EB%8F%99%20%EB%82%A0%EC%94%A8)\n- [2] Open-Meteo 날씨 예보 (https://open-meteo.com/)\n- [3] 오시는 길 | GSretail Site (http://www.gsretail.com/gsretail/ko/intro/location?uiel=Mobile)",
      0.5,
      ["GPT-6 Luna", "other", 0.13],
    ),
  ],
  "guest-c-rain": [
    msg("m1", "user", "강수량 통계 좀 내 줘. 1월 12, 2월 25, 3월 48, 4월 90, 5월 102, 6월 168, 7월 395, 8월 348, 9월 140, 10월 52, 11월 47, 12월 20(mm). 계절별 합계와 월평균.", 30.1),
    msg(
      "m2",
      "assistant",
      "계절을 **봄 3~5월, 여름 6~8월, 가을 9~11월, 겨울 12~2월**로 구분해 계산했습니다.\n\n| 계절 | 해당 월 | 강수량 합계(mm) | 월평균 강수량(mm) |\n|---|---|---:|---:|\n| 봄 | 3~5월 | 240 | 80.00 |\n| 여름 | 6~8월 | 911 | 303.67 |\n| 가을 | 9~11월 | 239 | 79.67 |\n| 겨울 | 12·1·2월 | 57 | 19.00 |\n| **연간** | **1~12월** | **1,447** | **120.58** |\n\n- **월평균**은 각 계절 합계 ÷ 3이며, 연간 월평균은 연간 합계 ÷ 12입니다.\n- 여름 강수량이 연간의 **약 63.0%**로 가장 많습니다.\n- 겨울은 제공하신 **같은 자료의 12월·1월·2월**을 합산했습니다.\n\n**Q1.** 계절별 강수량 비중도 계산해 줘.  \n**Q2.** 월별 강수량을 막대그래프로 그려 줘.  \n**Q3.** 상반기와 하반기 강수량도 비교해 줘.",
      30,
      ["GPT-6.1 Sol", "math", 0.54],
    ),
  ],
  "guest-c-cognito": [
    msg("m1", "user", "Cognito와 Google 로그인을 쓰는 React SPA를 CloudFront 하나로 서빙하고, API는 API Gateway 뒤 Lambda에 있어. Access 토큰과 Refresh 토큰을 어디에 두고 어떻게 재발급할지 설계해 줘. XSS와 CSRF를 모두 막아야 하고, 탭 여러 개가 동시에 재발급을 요청하는 경쟁 상황, Refresh 토큰이 탈취됐을 때의 대응, 로그아웃 시 즉시 무효화까지 모두 만족해야 해. 위협마다 설계가 실제로 막는지 검증해 줘.", 6.1),
    msg(
      "m2",
      "assistant",
      "## 결론: 브라우저에 토큰을 두지 않는 **동일 출처 BFF + 서버 세션**을 권장합니다\n\n현재 구조에서 API Gateway 뒤 Lambda에 BFF 기능을 추가하면 됩니다. 별도 서버나 CloudFront 배포를 추가할 필요는 없습니다.\n\n다만 요구사항의 보안 보장은 정확히 구분해야 합니다.\n\n- **XSS가 실행되어도 Access/Refresh 토큰을 JavaScript로 읽지 못하게 할 수 있습니다.** 그러나 실행 중인 XSS가 사용자 브라우저에서 API를 호출하는 것까지 HttpOnly 쿠키로 막을 수는 없습니다.\n- **로그아웃 완료 후 새 요청을 즉시 거부할 수 있습니다.** 그러나 이미 승인되어 실행 중인 작업이나 외부로 전달된 결제를 소급 취소할 수는 없습니다.\n- **Refresh Token Rotation만으로 탈취 탐지·전체 세션 폐기가 자동 보장되지는 않습니다.**\n\n이 경계를 전제로 설계하겠습니다.\n\n---\n\n## 1. 배치 구조와 토큰 저장 위치\n\n```text\n브라우저: https://app.example.com\n  │\n  └─ CloudFront 1개\n       ├─ /*        → 비공개 S3: React 정적 파일\n       ├─ /auth/*   → API Gateway → 인증/BFF Lambda\n       └─ /api/*    → API Gateway → 업무 Lambda + 공통 세션 검증\n                                      │\n                                      ├─ DynamoDB: 세션·잠금·폐기 상태\n                                      ├─ KMS / Secrets Manager\n                                      └─ Cognito ↔ Google\n```\n\n여기서 BFF는 **브라우저 대신 OAuth 토큰을 보유하고 사용하는 백엔드 역할**입니다. 모든 요청을 별도 프록시 Lambda로 한 번 더 전달할 필요는 없고, 업무 Lambda의 공통 미들웨어로 구현할 수도 있습니다.\n\n### 저장 위치\n\n| 항목 | 저장 위치 | 이유 |\n|---|---|---|\n| Cognito Access Token | 서버 세션의 암호화된 저장소 | 브라우저 XSS에 직접 노출하지 않음 |\n| Cognito Refresh Token | 서버 세션의 암호화된 저장소 | 장기 인증정보를 브라우저에서 제거 |\n| Cognito ID Token | 로그인 검증 후 필요한 클레임만 보관하거나 서버에 저장 | API 인증에 사용하지 않음 |\n| Google 토큰 | Cognito의 연동 범위에 맡김 | Google API를 사용하지 않는다면 SPA/BFF가 별도로 보유할 이유가 없음 |\n| 자체 세션 ID | 브라우저의 HttpOnly 쿠키 | 브라우저가 가진 유일한 세션 인증정보 |\n| CSRF 토큰 | React 메모리, 서버 세션과 연결 | 요청 헤더에 넣어 제출 |\n| App Client Secret | Secrets Manager, 서버에서만 접근 | Refresh Token 단독 탈취에 대한 추가 방어 |\n\n자체 세션 ID는 **CSPRNG로 생성한 256비트 이상의 난수**로 만들고, DB 조회 키에는 그 해시를 사용합니다.\n\n```http\nSet-Cookie: __Host-session=<opaque-random-id>; Path=/; Secure; HttpOnly; SameSite=Strict\n```\n\n- `Domain`을 지정하지 않습니다.\n- Access/Refresh 토큰은 `localStorage`, `sessionStorage`, IndexedDB, 브라우저 메모리 어디에도 전달하지 않습니다.\n- 쿠키 만료와 별도로 서버가 절대 만료·유휴 만료를 검사합니다.\n- 자체 업무 API가 Cognito Access Token을 필요로 하지 않는다면, **세션의 검증된 사용자 정보로 인증하고 Access Token은 불필요하게 사용하지 않습니다.**\n\n> 세션 쿠키도 탈취되면 재사용 가능한 인증정보입니다. “토큰을 서버에 둔다”는 것은 탈취 경로를 줄이는 것이지, 세션 탈취 자체를 불가능하게 만드는 것은 아닙니다.\n\n---\n\n## 2. 로그인: Cognito Confidential Client + Authorization Code + PKCE\n\nCognito App Client는 **서버 전용 confidential client**로 구성하고, Google은 Cognito의 외부 IdP로 연결합니다.\n\n| 단계 | 처리 |\n|---|---|\n| 1 | `/auth/login`에서 서버가 `state`, `nonce`, PKCE verifier를 생성 |\n| 2 | 짧은 수명의 일회용 로그인 트랜잭션에 저장하고 브라우저와 연결 |\n| 3 | Cognito → Google 로그인으로 이동 |\n| 4 | `/auth/callback`에서 로그인 트랜잭션, `state`, 만료, 일회성 여부 검증 |\n| 5 | 서버가 code + verifier + client 인증으로 Cognito 토큰 교환 |\n| 6 | ID Token의 서명, issuer, audience, 만료, nonce 등을 검증 |\n| 7 | 기존 익명/로그인 전 세션 ID를 재사용하지 않고 새 세션 발급 |\n\n**중요한 쿠키 예외:** Google/Cognito에서 돌아오는 콜백에는 `SameSite=Strict` 쿠키가 전송되지 않을 수 있습니다. 로그인 트랜잭션용으로 별도의 짧은 수명 `HttpOnly; Secure; SameSite=Lax` 쿠키를 사용하고, **최상위 GET 콜백**으로 설계합니다.\n\n콜백은 일반 API의 Origin 검사 예외지만, 대신 **브라우저에 묶인 일회용 state + PKCE + nonce** 검증이 필수입니다. 이 검증이 없으면 로그인 CSRF가 생길 수 있습니다.\n\n---\n\n## 3. 세션 상태와 매 요청 인증\n\n### DynamoDB 모델 예시\n\n| 레코드 | 주요 필드 |\n|---|---|\n| `SESSION#hash(sid)` | `userId`, `status`, `sessionEpoch`, `absoluteExpiresAt`, `idleExpiresAt`, `tokenVersion`, `accessExpiresAt`, 암호화 토큰, CSRF 정보 |\n| 동일 세션의 refresh 상태 | `refreshState`, `refreshOwner`, `refreshDeadline`, `fence` |\n| `USER#userId` | `authEpoch`, 계정 차단 상태 |\n| 폐기 작업/outbox | Cognito 폐기 대상, 재시도 상태 |\n\n유효 조건은 다음과 같습니다.\n\n```text\nsession.status == ACTIVE\nAND now < absoluteExpiresAt\nAND now < idleExpiresAt\nAND session.sessionEpoch == user.authEpoch\nAND user is not blocked\n```\n\n### 검증 원칙\n\n- `/api/*` 모든 경로에서 동일한 세션 검증을 수행합니다.\n- **DynamoDB의 강한 일관성 읽기**를 사용합니다. 세션·사용자 상태의 원자적 스냅샷이 필요하면 `TransactGetItems`를 사용합니다.\n- Lambda Authorizer를 사용한다면 **인증 결과 캐시 TTL = 0**으로 설정합니다.\n- Lambda 메모리, DAX 등의 캐시로 `ACTIVE` 판정을 재사용하지 않습니다.\n- DB 장애 시 인증을 우회하지 않고 실패 처리합니다.\n- DynamoDB TTL은 청소용입니다. 만료 판정을 TTL 삭제 여부에 맡기지 않습니다.\n\n**API Gateway의 JWT/Cognito Authorizer만으로는 즉시 로그아웃 요구사항을 만족하지 않습니다.** Cognito에서 폐기한 JWT라도 서명과 만료만 검사하면 계속 유효하게 판정될 수 있습니다.[3]\n\n따라서 이 구조에서는 **세션 쿠키를 검사하는 Lambda Authorizer 또는 Lambda 공통 미들웨어**가 인증의 기준입니다. Cognito JWT만 제출해서 우회할 수 있는 별도 경로를 남기면 안 됩니다.\n\n---\n\n## 4. 재발급: 서버가 세션별로 한 번만 수행\n\n### 권장 설정 예시\n\n| 설정 | 권장 시작점 | 의미 |\n|---|---|---|\n| Access Token 만료 | 5분 | 유출 시 노출 시간 축소 |\n| Refresh Token / 세션 절대 수명 | 8시간 | 업무용 세션 예시 |\n| 유휴 만료 | 30분 | 사용하지 않는 세션 종료 |\n| Refresh Token Rotation | 활성화 | 매 교환 시 새 Refresh Token 저장 |\n| Rotation grace period | **0초** | 교환 성공 즉시 이전 토큰 무효화 |\n| 갱신 시점 | Access Token 만료 약 60초 전 | 요청 중 만료 가능성 축소 |\n\nAWS는 rotation grace period를 0~60초로 지원합니다. 새 Refresh Token의 유효기간은 최초 Refresh Token의 남은 기간이며, 회전할 때마다 전체 수명이 연장되지는 않습니다.[1][2]\n\nBFF는 `/oauth2/token`의 refresh grant를 사용합니다. SDK 경로라면 `GetTokensFromRefreshToken`을 사용하며, rotation과 호환되지 않는 `REFRESH_TOKEN_AUTH` 흐름을 사용하지 않습니다.[1]\n\n### 여러 탭의 동시 요청 처리\n\n브라우저 탭마다 재발급하지 않고, BFF가 다음 절차를 수행합니다.\n\n| 순서 | 서버 처리 |\n|---|---|\n| 1 | 세션을 읽어 현재 Access Token이 충분히 유효하면 그대로 진행 |\n| 2 | 만료가 임박했다면 조건부 업데이트로 refresh 소유권 획득 |\n| 3 | 조건에 `ACTIVE`, 예상 `tokenVersion`, refresh 미진행 상태를 포함 |\n| 4 | 승자 Lambda 하나만 Cognito에 재발급 요청 |\n| 5 | 패자는 짧게 대기 후 세션을 다시 읽거나 재시도 가능한 응답 반환 |\n| 6 | 승자는 새 Access/Refresh Token을 **한 번의 조건부 업데이트**로 함께 저장 |\n| 7 | 저장 조건에 소유권, fence, 이전 버전, `ACTIVE` 상태 포함 |\n| 8 | 패자 요청들은 저장된 새 버전을 사용 |\n\n**재발급 시 브라우저 세션 쿠키는 바꾸지 않습니다.** 여러 응답의 `Set-Cookie` 순서가 뒤집혀 오래된 Refresh Token으로 되돌아가는 문제가 사라집니다.\n\n`BroadcastChannel`이나 Web Locks는 화면 동기화·요청 감소용으로만 사용합니다. 보안상 동시성 제어는 DynamoDB가 담당합니다.\n\n### 가장 중요한 실패 구간: Cognito 성공 후 Lambda가 죽는 경우\n\n```text\nCognito: 이전 RT 폐기 + 새 RT 발급 성공\nLambda: 응답 수신 또는 DB 저장 전에 장애\nDynamoDB: 이전 RT만 보유\n```\n\nCognito 토큰 교환과 DynamoDB 저장을 하나의 트랜잭션으로 묶을 수 없으므로, 이 구간에서 **정확히 한 번 실행과 무중단 복구를 동시에 보장할 수 없습니다.**\n\n엄격한 설계에서는 다음과 같이 처리합니다.\n\n- refresh 요청이 실행됐는지 불명확하면 이전 토큰으로 자동 재시도하지 않습니다.\n- SDK/HTTP 계층의 해당 요청 자동 재시도도 통제합니다.\n- 잠금 만료만 보고 다른 Lambda가 이전 RT로 재발급을 이어받지 않습니다.\n- 세션을 `REAUTH_REQUIRED` 또는 `REVOKED`로 전환하고 다시 로그인시킵니다.\n- 늦게 도착한 응답은 조건부 저장 실패로 버립니다. 얻은 토큰은 폐기 작업에 넘깁니다.\n\n**Fencing은 늦은 DB 쓰기는 막지만, 이미 전송된 Cognito 호출 자체를 취소하지 못합니다.** 그래서 “잠금 만료 후 무조건 재시도”는 안전하지 않습니다.\n\n가용성을 우선해 grace period를 두는 대안도 있지만, 그만큼 이전 토큰의 재사용 허용 구간이 생깁니다. 이 요구사항에는 0초와 실패 시 재로그인을 권합니다.\n\n---\n\n## 5. XSS와 CSRF 방어\n\n### XSS\n\n| 방어 | 실제 효과와 한계 |\n|---|---|\n| HttpOnly 세션 쿠키 + 서버 토큰 저장 | XSS가 쿠키와 Cognito 토큰을 직접 읽는 경로 차단 |\n| React 기본 escaping | 일반 텍스트 렌더링에서 스크립트 삽입 방지 |\n| HTML sanitization | Markdown/HTML 출력이 있다면 필수. 특히 AI 답변·사내 문서를 신뢰하지 않음 |\n| 엄격한 CSP | `unsafe-inline`, `unsafe-eval` 없이 hash/nonce 기반 실행 제한 |\n| Trusted Types | 지원 브라우저에서 위험한 DOM 삽입 경로 제한 |\n| 서드파티 JS 최소화 | 공급망을 통한 동일 출처 코드 실행 위험 축소 |\n\nSPA 정적 파일을 CDN 캐시한다면 CSP의 nonce를 응답마다 생성하는 설계와 혼용하지 말고, **빌드 산출물에 맞춘 hash 방식** 등을 선택합니다.\n\n**남는 한계:** XSS가 실제 실행되면 CSRF 토큰을 읽고, 쿠키가 자동 첨부되는 정상 API 요청을 보낼 수 있습니다. 데이터 조회·변경을 완전히 막는다고 주장하면 안 됩니다. 중요한 작업에는 작업 내용에 결합된 재인증 등 별도 통제를 추가해야 합니다.\n\n### CSRF\n\n모든 상태 변경 엔드포인트와 `/auth/refresh`, `/auth/logout`에 다음을 적용합니다.\n\n| 통제 | 구현 |\n|---|---|\n| HTTP 메서드 | 변경 작업은 POST/PUT/PATCH/DELETE. GET으로 업무 상태 변경 금지 |\n| Origin 검사 | `https://app.example.com`과 정확히 일치해야 함 |\n| Origin 누락 | 브라우저용 변경 API에서는 기본 거부 |\n| CSRF 토큰 | 세션에 연결된 난수를 `X-CSRF-Token` 헤더로 제출 |\n| 요청 형식 | JSON API는 `application/json`만 허용 |\n| Fetch Metadata | 일반 API의 `Sec-Fetch-Site: cross-site` 거부 |\n| CORS | 동일 출처 구조에서는 외부 Origin에 허용하지 않음 |\n| 쿠키 | `SameSite=Strict`를 보조 방어로 사용 |\n\nCSRF 토큰은 동일 출처의 세션 조회 응답으로 받아 React 메모리에 둡니다. 외부 사이트는 SOP/CORS 때문에 응답을 읽을 수 없어야 합니다.\n\n**SameSite만으로는 부족합니다.** 악성 형제 서브도메인은 same-site일 수 있으므로 정확한 Origin 검사와 CSRF 토큰 검증을 유지합니다.\n\n---\n\n## 6. Refresh Token 탈취 대응\n\n### 탈취 수준별로 다르게 판단해야 합니다\n\n| 상황 | 차단·탐지·대응 |\n|---|---|\n| 브라우저 XSS로 RT를 읽으려 함 | RT가 브라우저에 없으므로 직접 읽기 차단 |\n| DB의 암호화된 RT만 유출 | 애플리케이션 수준 암호화와 KMS 권한 분리로 복호화 제한 |\n| 평문 RT만 유출 | confidential client의 secret 검증이 추가 장벽. 허용한 모든 refresh 경로에서 이를 검증해야 함 |\n| RT와 Client Secret 모두 유출 | 공격자의 Cognito 재발급이 가능해짐. rotation만으로 예방 불가 |\n| 공격자가 오래된 RT 사용 | grace 0에서 교환된 이전 RT는 거부됨 |\n| 공격자가 정상 사용자보다 먼저 RT 사용 | 정상 서버의 다음 refresh 실패 등이 신호가 되지만, 즉시 탐지를 보장하지 못함 |\n| 서버 실행 권한까지 탈취 | 토큰 저장 방식만으로 방어 불가. IAM·KMS·비밀정보 침해 대응 필요 |\n\n**Cognito의 rotation 지원을 “재사용 탐지 시 전체 토큰 계열 자동 폐기”와 동일시하지 않습니다.** 공개 문서에서 확인되는 보장 이상의 동작에 의존하지 않는 설계입니다.\n\n### 의심 또는 확인된 탈취 시\n\n1. 해당 로컬 세션을 즉시 `REVOKED`로 전환합니다.\n2. 범위가 불명확하거나 Client Secret까지 노출됐다면 사용자 `authEpoch`를 증가시켜 모든 로컬 세션을 무효화합니다.\n3. Cognito `RevokeToken`을 수행합니다.\n4. 토큰 분기나 유출 범위가 불명확하면 `AdminUserGlobalSignOut` 등 사용자 전체 폐기를 수행합니다.\n5. Client Secret 침해 시 교체하고 서버 접근 경로도 차단합니다.\n6. 감사 로그·사용자 알림·재로그인을 수행합니다.\n\n우리 API는 Cognito Access Token만으로 접근할 수 없으므로, **공격자가 탈취 RT로 Access Token을 만들어도 그것만으로 업무 API에 들어오지는 못합니다.**\n\n단, 이 보장은 **같은 Cognito 토큰을 받아주는 다른 서비스까지 자동으로 확장되지 않습니다.** 다른 API나 Cognito 사용자 작업 권한도 점검하고, 불필요한 scope는 제거해야 합니다.\n\n---\n\n## 7. 로그아웃: 로컬 폐기를 먼저 확정\n\n`POST /auth/logout`은 CSRF 검증 후 다음 순서로 처리합니다.\n\n| 순서 | 작업 |\n|---|---|\n| 1 | DynamoDB에서 세션을 `REVOKED`로 변경하고 버전/fence 증가 |\n| 2 | Cognito 폐기 작업을 함께 영속화. 필요하면 트랜잭션 + outbox 사용 |\n| 3 | 로컬 폐기 커밋 후 브라우저 세션 쿠키 삭제 |\n| 4 | Cognito 폐기 실행, 실패 시 재시도 |\n| 5 | `BroadcastChannel`로 다른 탭의 UI·메모리 정리 |\n| 6 | 필요하면 Cognito 로그아웃 엔드포인트로 managed login 세션도 정리 |\n\n**로그아웃 성공의 보안 기준은 1번의 영속 커밋입니다.** Cognito 응답이나 다른 탭의 메시지 수신 여부에 의존하지 않습니다.\n\n### 재발급과 로그아웃이 겹치면?\n\n- refresh 저장은 `status == ACTIVE`일 때만 허용합니다.\n- 로그아웃이 먼저 커밋되면 refresh 응답을 저장할 수 없습니다.\n- refresh가 먼저 커밋되어도 뒤이은 로그아웃이 세션을 폐기합니다.\n- 어떤 순서에서도 refresh가 `REVOKED` 세션을 되살릴 수 없습니다.\n\n### “즉시”의 정확한 의미\n\n| 요구 범위 | 보장 방법 |\n|---|---|\n| 로그아웃 완료 후 시작한 API 요청 거부 | 매 요청 강한 일관성 상태 검사, 인증 캐시 없음 |\n| 이미 인증 검사를 통과한 DynamoDB 변경도 막기 | 업무 쓰기와 세션 상태·사용자 epoch 조건 검사를 동일 `TransactWriteItems`에 포함 |\n| 큐 작업·장기 작업 중단 | 실행 직전에 세션/epoch 재검증, 취소 상태 반영 |\n| 이미 전송한 이메일·외부 결제 취소 | 일반적인 로그아웃으로 보장 불가. 별도 취소/보상 설계 필요 |\n\nCognito 로그아웃이 Google 계정의 로그인 세션까지 종료시키지는 않습니다. 다음 Google 로그인에서 SSO가 재사용될 수 있다는 점도 UI 요구사항과 구분해야 합니다.\n\n---\n\n## 8. 위협별 검증 시나리오\n\n아래는 **설계 검증 및 테스트 계획**이며, 실제 배포 환경에서 실행한 결과는 아닙니다.\n\n| 위협/경쟁 상황 | 테스트 | 통과 기준 | 판정 |\n|---|---|---|---|\n| XSS로 토큰 탈취 | 주입 스크립트에서 저장소·쿠키 조회 | Cognito 토큰과 세션 쿠키 값을 읽을 수 없음 | 직접 탈취 경로 차단 |\n| XSS로 API 대리 호출 | 동일 출처 스크립트로 정상 API 호출 | 호출 가능성을 인정하고 CSP·입력 처리로 실행 자체 예방 | HttpOnly만으로 차단 불가 |\n| 외부 사이트 CSRF | form POST, fetch로 변경·refresh·logout 요청 | Origin/CSRF 검사 실패, 상태 변화 없음 | 차단 |\n| 악성 형제 서브도메인 | same-site인 다른 Origin에서 요청 | 정확한 Origin 검사 실패 | 차단 |\n| 로그인 CSRF | 다른 브라우저의 code/state 재사용 | 로그인 트랜잭션 결합 검증 실패 | 차단 |\n| 여러 탭 동시 refresh | 같은 버전에 대해 병렬 요청 | 정상 구간에서 Cognito refresh 1회, 나머지는 결과 공유 | 서버에서 직렬화 |\n| refresh 응답 유실 | Cognito 성공 직후 Lambda 종료 | 이전 RT 재시도 없이 세션 종료·재로그인 | 보안 유지, 가용성 손실 |\n| 오래된 RT 재사용 | 회전 완료 후 이전 RT 제출 | grace 0에서 거부 | 차단 |\n| 현재 RT + secret 탈취 | 공격자가 먼저 재발급 | Cognito 발급 가능성을 인정. 로컬 SID 없이는 업무 API 거부 | 피해 범위 제한 |\n| 세션 쿠키 탈취 | 다른 클라이언트에서 쿠키 재전송 | 유효 세션 동안 재사용 가능, 폐기 후 거부 | 탈취 자체는 별도 위험 |\n| 로그아웃 후 JWT 재사용 | 남아 있는 Access Token으로 API 호출 | JWT 단독 인증 경로가 없어 거부 | 차단 |\n| 로그아웃 후 쿠키 재사용 | 삭제 전 쿠키를 보관해 요청 | `REVOKED` 확인 후 거부 | 차단 |\n| 로그아웃과 refresh 경쟁 | 응답·DB 쓰기 순서 강제 변경 | 세션 부활 없음 | 조건부 쓰기로 차단 |\n| 인증 상태 DB 장애 | DynamoDB 읽기 실패 주입 | 인증 우회 없이 실패 | Fail closed |\n| CDN 캐시 혼선 | 사용자 A/B의 인증 응답 비교 | 세션·토큰·개인정보 응답 캐시 공유 없음 | 캐시 설정으로 차단 |\n\n---\n\n## 9. CloudFront 설정·비용·제한\n\n### 반드시 필요한 CloudFront 설정\n\n| 항목 | 설정 |\n|---|---|\n| `/auth/*`, `/api/*` | 캐싱 비활성화, 최소 TTL 0 |\n| 인증 응답 | `Cache-Control: no-store` |\n| Origin 전달 | 필요한 Cookie, Origin, CSRF, Content-Type, Fetch Metadata 헤더 전달 |\n| 콜백 | `code`, `state` 쿼리 전달 |\n| SPA fallback | 정적 파일 경로에만 적용. API 401/403을 `index.html`로 바꾸지 않음 |\n| 로그 | Cookie, Authorization, 토큰 응답, callback code를 저장하지 않도록 필터링 |\n| API 직접 접근 | `execute-api` 등 우회 경로에도 동일 인증 적용. 가능하면 기본 엔드포인트 비활성화 |\n| 정적 Origin | S3 비공개 + OAC |\n\n### 비용과 운영상 대가\n\n| 구성 | 비용·제한 | 선택 |\n|---|---|---|\n| 매 API 세션 조회 | DynamoDB 읽기 비용·지연 증가 | 즉시 폐기를 위해 유지 |\n| 사용자 전체 폐기 epoch 검사 | 추가 읽기 또는 트랜잭션 읽기 비용 | 전체 로그아웃 요구 시 필요 |\n| Lambda Authorizer | 추가 Lambda 호출·cold start 가능 | 업무 Lambda 공통 미들웨어 방식과 비교 |\n| 조건부 refresh·잠금 | DynamoDB 쓰기·경합 비용 | 세션 단위로 제한 |\n| KMS 애플리케이션 암호화 | 암복호화 비용·지연, 권한 관리 | 토큰을 사용하는 순간만 복호화 |\n| Cognito refresh | 토큰 엔드포인트 요청량·쿼터 영향 | 요청 시 갱신, 세션별 중복 제거, 갱신 시점 분산 |\n| 인증 캐시 금지 | CDN/Authorizer 캐시 절감 효과를 못 얻음 | 즉시 무효화와 교환 관계 |\n| 다중 리전 | 일반적인 비동기 복제만으로는 즉시 폐기 보장 부족 | 초기에는 세션의 권위 있는 리전을 하나로 고정 |\n\n**최종 권장안은 “브라우저에는 불투명 세션 쿠키만, 토큰은 서버에만, refresh는 서버에서 직렬화, 폐기는 매 요청 상태 검사”입니다.** 보안 요구사항 때문에 상태 저장과 조회 비용을 받아들이는 설계이며, 순수한 stateless JWT 검증으로는 같은 보장을 만들 수 없습니다.\n\n---\n\n**Q1. 이 설계를 DynamoDB 키 구조와 조건부 업데이트 표현식까지 구체화해 줄 수 있을까?**\n\n**Q2. Flask Lambda와 React에서 로그인·CSRF·로그아웃을 구현하는 최소 코드를 보여 줄 수 있을까?**\n\n**Q3. 재발급 응답 유실과 로그아웃 경쟁 상황을 검증하는 통합 테스트를 어떻게 작성하면 될까?**\n\n---\n출처:\n- [1] AWS — Refresh tokens: rotation, 갱신 방식, 유효기간 (https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-the-refresh-token.html)\n- [2] AWS — RefreshTokenRotationType: grace period 0~60초와 0초의 의미 (https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_RefreshTokenRotationType.html)\n- [3] AWS — Ending user sessions with token revocation: 폐기된 JWT와 오프라인 검증의 한계 (https://docs.aws.amazon.com/cognito/latest/developerguide/token-revocation.html)",
      6,
      ["Claude Fable 5.1", "computer science", 0.9],
    ),
  ],
  "guest-c-ontology": [
    msg("m1", "user", "사내 문서 검색에 쓰는 RAG에 온톨로지 기반 지식 그래프를 붙이면 벡터 검색만 쓸 때보다 뭐가 좋아지는지 비교해서 설명해 줘.", 28.1),
    msg(
      "m2",
      "assistant",
      "**벡터 검색이 “질문과 의미가 비슷한 문서”를 찾는 데 강하다면, 온톨로지 기반 지식 그래프는 “회사 안의 개념과 관계를 따라 근거를 찾는 것”을 보완합니다.**  \n사내 문서 검색에서는 벡터 검색을 대체하기보다, **벡터 검색 + 그래프 탐색을 결합**하는 방식이 실용적입니다.\n\n## 1. 무엇이 달라지나요?\n\n여기서 **온톨로지**는 `직원·팀·프로젝트·시스템·정책` 같은 개념과 관계의 정의이고, **지식 그래프**는 그 정의에 따라 실제 사내 정보를 연결한 데이터입니다.\n\n예를 들면 다음처럼 구성합니다.\n\n`로그인 서비스 → 인증 제공자 → Cognito`  \n`로그인 서비스 → 담당 팀 → 플랫폼팀`  \n`인증 정책 문서 → 적용 대상 → 로그인 서비스`\n\n| 비교 항목 | 벡터 검색 중심 RAG | 온톨로지·지식 그래프 결합 RAG |\n|---|---|---|\n| 검색 기준 | 질문과 문서 청크의 의미적 유사도 | 의미적 유사도 + 개념·속성·관계 |\n| 특히 잘하는 질문 | “Cognito 로그인 설정 방법 알려줘” | “Cognito를 쓰는 서비스와 각 담당 팀은?” |\n| 여러 문서 연결 | 관련 청크가 모두 검색돼야 하며, 연결은 주로 LLM에 의존 | 명시된 관계를 따라 여러 문서의 정보를 연결 |\n| 용어 통일 | 약어·별칭이 다르면 검색이 흔들릴 수 있음 | `통합 로그인`, `SSO` 등을 같은 개념으로 정규화 가능 |\n| 동명이인·동일 명칭 | 주변 문맥에 의존 | 엔터티 ID와 유형으로 구분 가능 |\n| 근거 설명 | 인용한 문서·청크 제시 | 문서 인용 + 어떤 관계를 따라 답했는지 제시 |\n| 정보 갱신 | 바뀐 문서를 재색인 | 문서뿐 아니라 엔터티·관계·온톨로지도 갱신 필요 |\n| 비용·복잡도 | 상대적으로 낮고 시작하기 쉬움 | 추출·정합성 검증·그래프 운영 비용 추가 |\n\n> 벡터 검색만으로도 메타데이터 필터, 하이브리드 검색, 재순위화를 붙이면 상당히 개선할 수 있습니다. 그래프의 고유한 가치는 특히 **명시적 관계와 여러 단계 연결이 필요한 질문**에서 큽니다.\n\n## 2. 사내 검색에서 체감할 수 있는 이점\n\n| 이점 | 예시 질문 | 그래프가 보완하는 부분 |\n|---|---|---|\n| **문서 간 연결 검색** | “인증 정책 변경으로 영향을 받는 서비스와 담당자는?” | `정책 → 적용 서비스 → 담당 팀·담당자`를 연결해 근거 후보를 찾음 |\n| **검색 누락 완화** | “통합 로그인 장애 대응 문서 찾아줘” | 질문에 없는 `SSO`, `Cognito`, 관련 서비스 이름까지 검색 대상을 확장 |\n| **정확한 대상 구분** | “Atlas 운영 정책은?” | 프로젝트 Atlas와 제품 Atlas를 구분하고, 모호하면 사용자에게 확인 |\n| **구조화된 집계** | “플랫폼팀이 운영하는 서비스는 몇 개야?” | 검증된 관계에 대해 그래프 쿼리로 집계 가능. 단, 데이터 완전성이 전제 |\n| **근거 추적** | “왜 이 서비스를 영향 대상으로 판단했어?” | 적용 정책·의존 관계와 그 출처를 함께 설명 |\n| **일관성 점검** | “폐기된 시스템을 참조하는 운영 문서는?” | 시스템 상태와 문서의 참조 관계를 비교해 정비 후보 탐색 |\n\n다만 **관계가 있다는 사실만으로 영향까지 확정되지는 않습니다.** 예를 들어 정책의 적용 조건이나 예외가 문서 본문에 있다면, 해당 문서를 함께 검색해 확인해야 합니다.\n\n## 3. 무조건 좋아지는 것은 아닙니다\n\n| 한계·위험 | 실무 대응 |\n|---|---|\n| 잘못 추출한 관계가 답변에 전파됨 | 관계마다 출처 청크, 추출 시각, 신뢰도, 검수 상태를 저장 |\n| 오래된 담당자·정책이 남음 | 유효 기간과 버전을 관리하고, 원문 삭제·권한 변경을 그래프에도 반영 |\n| 단순 검색에 그래프 탐색이 과함 | 질문 유형에 따라 벡터 검색만 사용하거나 그래프 탐색을 추가 |\n| 스키마 설계·유지 비용이 큼 | 처음부터 전사 지식을 모델링하지 말고 핵심 업무 영역부터 시작 |\n| 빠진 관계 때문에 목록·집계가 불완전함 | “현재 등록된 정보 기준”임을 표시하고 데이터 커버리지를 측정 |\n\n**그래프를 붙인다고 환각이 자동으로 줄어들지는 않습니다.** 검증된 관계와 원문 근거를 사용하면 줄일 여지가 있지만, 잘못된 그래프는 오히려 더 그럴듯한 오답을 만들 수 있습니다.\n\n## 4. 영실님 환경에 맞는 권장 구조\n\n```text\n질문 → 사용자 권한 확인 → 질문 유형 라우팅\n                         ├─ 벡터·키워드 검색\n                         └─ 엔터티 식별 + 권한 내 그래프 탐색\n            → 근거 병합·재순위화 → 권한 재검증 → 답변·출처\n```\n\n| 관점 | 권장 사항 |\n|---|---|\n| **검색** | 설명·매뉴얼 질문은 벡터 중심, 담당·의존·적용 관계 질문은 그래프를 추가 |\n| **보안** | 노드뿐 아니라 **관계와 출처 문서에도 접근 정책** 적용. 그래프 탐색 중 비인가 정보를 배제 |\n| **정보 노출 방지** | 비공개 프로젝트는 이름·존재 여부·관계·집계 건수도 노출되지 않도록 설계 |\n| **권한 상속** | 서로 다른 문서에서 얻은 관계를 합칠 때도 각 근거의 접근 정책을 보존. 단순 합집합으로 권한을 넓히지 않기 |\n| **운영** | 문서 변경 이벤트 기반으로 재추출하고, 삭제·권한 변경 전파 지연을 모니터링 |\n| **비용·지연** | 탐색 깊이와 반환 노드 수 제한. 캐시는 사용자·권한 범위를 구분하고 권한 변경 시 무효화 |\n| **추적성** | 답변에 사용한 문서 버전과 관계 경로를 기록하되, 로그에도 민감정보 보호 적용 |\n\n특히 준비 중인 PoC에서는 **노드별 권한 설계를 먼저 하되, 관계와 파생 정보의 권한까지 함께 정의하는 것**이 중요합니다.\n\n## 5. PoC는 이렇게 비교하면 좋습니다\n\n처음에는 `팀·서비스·정책·문서`와 `담당한다·의존한다·적용된다·설명한다` 정도로 범위를 좁히는 것을 권합니다.\n\n| 비교 실험 | 확인할 지표 |\n|---|---|\n| 벡터 + 메타데이터 필터 | 기본 검색 성능 |\n| 벡터·키워드 하이브리드 + 재순위화 | 그래프 없이 가능한 개선 폭 |\n| 위 구성 + 온톨로지·그래프 | 관계형 질문에서 그래프가 추가로 주는 개선 폭 |\n\n평가셋은 **단순 설명형 / 용어·대상 구분형 / 다단계 관계형 / 권한 제한형**으로 나누고, 정답률뿐 아니라 **근거 정확도, 누락률, 권한 누출, p95 지연, 질의당 비용**을 함께 보세요.\n\n**결론적으로**, 사내 질문에 “누가 담당하나”, “무엇에 의존하나”, “어디에 적용되나”가 많다면 그래프의 가치가 큽니다. 반대로 매뉴얼의 관련 문단을 찾는 질문이 대부분이라면, 하이브리드 검색과 재순위화를 먼저 개선하는 편이 비용 대비 유리할 수 있습니다.\n\n**Q1. 우리 사내 문서에 맞는 최소 온톨로지와 노드·관계 스키마를 어떻게 설계하면 될까?**\n\n**Q2. 문서와 그래프의 접근 권한을 일관되게 적용하려면 어떤 구조가 좋을까?**\n\n**Q3. 벡터 RAG와 그래프 결합 RAG를 비교할 평가셋을 구체적으로 만들어 줄 수 있을까?**",
      28,
      ["Claude Opus 5.5", "computer science", 0.63],
    ),
  ],
  "guest-c-busan": [
    msg("m1", "user", "고향 부산에 아내랑 1박 2일 가. 대중교통으로 다닐 일정 짜 줘. 숙소는 바다 보이는 곳으로.", 72.1),
    msg(
      "m2",
      "assistant",
      "영실님, 이번에는 **광안리에서 바다 보며 하룻밤 → 해운대·청사포 산책** 코스를 추천해요. 고향 방문인 만큼 명소를 많이 찍기보다는, 아내분과 식사하고 바다를 느긋하게 즐기도록 잡았습니다.\n\n**2인 약 40만 원**을 기준으로, 우선 **첫날 부산역 11시 도착·둘째 날 18시 이후 출발**로 가정했어요. 출발지↔부산 왕복 교통비는 별도입니다.\n\n## 1일 차 — 광안리에서 여유롭게, 밤에는 광안대교\n\n*아래 비용은 모두 2인 기준이며, 이동 시간은 도보·대기를 포함한 예상치입니다.*\n\n| 시간 | 일정 | 이동 수단·예상 시간 | 예상 비용 |\n|---|---|---|---:|\n| 11:00~12:10 | 부산역 → 광안리 숙소에 짐 맡기기 | 지하철 1호선 → 서면에서 2호선 환승 → 금련산역, 도보 포함 약 60~70분 | 교통비 전체 예산에 포함 |\n| 12:10~13:10 | 광안리에서 밀면 또는 돼지국밥 점심 | 도보 | 2.5만 원 |\n| 13:10~14:20 | 광안리 해변 산책, 바다 앞 카페 | 도보 | 1만 원 |\n| 14:20~15:00 | 민락해변 쪽으로 가볍게 걷기 | 도보, 피곤하면 생략 | 무료 |\n| 15:00~17:30 | **오션뷰 객실 체크인 후 휴식** | 도보 | 숙박 목표 18만 원 |\n| 17:30~19:00 | 저녁: 생선구이·해산물 식사 | 숙소 근처 도보 | 4.5만 원 |\n| 19:00~20:00 | 광안대교 야경 산책 | 도보 | 무료 |\n| 20:00 이후 | 숙소에서 바다 보며 쉬기 | 도보 복귀 | 간식은 예비비 사용 |\n\n**첫날은 숙소에서 보내는 시간을 넉넉히 확보하는 게 포인트예요.** 회를 드신다면 주문 전에 상차림비를 포함한 총액을 확인하면 예산 관리가 편합니다.\n\n## 2일 차 — 해운대·청사포 바다 구경\n\n| 시간 | 일정 | 이동 수단·예상 시간 | 예상 비용 |\n|---|---|---|---:|\n| 08:30~09:30 | 광안리에서 가벼운 아침 식사 | 도보 | 1.2만 원 |\n| 09:30~10:30 | 체크아웃 후 해운대로 이동, 짐 보관 | 금련산역 또는 광안역 → 2호선 해운대역, 도보 포함 약 45~60분 | 보관함 약 6천 원 |\n| 10:30~11:30 | 해운대 해변 → 미포 산책 | 도보 약 20~30분, 중간 휴식 | 무료 |\n| 11:30~12:30 | 미포 주변에서 점심 | 도보 | 1.8만 원 |\n| 12:30~14:30 | **해변열차 미포 → 청사포**, 바다 구경·카페 후 **청사포 → 미포** | 해변열차 + 도보 | 열차 2회권 2인 2.4만 원, 카페 1만 원 |\n| 14:30~15:30 | 해운대 해변 산책 후 짐 찾기 | 도보 | 무료 |\n| 15:30~17:00 | 부산역 이동 | 2호선 → 서면에서 1호선 환승, 도보 포함 약 65~80분 | 교통비 전체 예산에 포함 |\n| 17:00 이후 | 간단한 간식·귀가 준비 | 부산역 주변 | 예비비 사용 |\n\n해변열차는 **내렸다가 다시 타는 일정이라 2회권**으로 잡았습니다. 검색 자료상 1인 1.2만 원이며, 실제 운행 시간과 요금은 예약할 때 다시 확인해 주세요.\n\n## 숙소 — 광안리 해변 앞 ‘오션뷰 객실’로\n\n| 후보 | 추천 이유 | 예약할 때 확인할 점 |\n|---|---|---|\n| **켄트호텔 광안리 by 켄싱턴** | 해변 앞 위치, 부부 여행에서 객실 전망을 즐기기 좋은 후보 | 객실명에 **오션뷰**가 명시됐는지 확인. 시티뷰·전망 없는 객실과 구분 |\n| **호텔 아쿠아펠리스** | 광안리 바다와 광안대교 전망 객실을 찾을 때 비교할 후보 | 오션브릿지 등 **전망이 명시된 객실** 확인. 부대시설 이용료는 별도 확인 |\n\n**숙박비는 1박 15만~20만 원을 목표로 검색**해 보세요. 이는 실시간 판매가가 아니라 예산 배분 기준입니다. 날짜가 없어 객실 요금·잔여 객실은 확인하지 않았고, 검색된 숙소 소개 역시 최신 상태를 보장하지 않습니다.\n\n예약 요청란에는 이렇게 적으면 좋아요.\n\n> “성인 2인 부부 여행입니다. 정면 바다 전망 객실을 원하며, 가능하면 고층으로 부탁드립니다.”\n\n단, 요청사항만으로 전망이 보장되지는 않으니 **예약 상품 자체가 오션뷰여야 합니다.**\n\n## 2인 예상 예산\n\n| 항목 | 예산 |\n|---|---:|\n| 오션뷰 숙소 1박 | 18만 원 |\n| 식사 4회 | 10만 원 |\n| 카페 2회 | 2만 원 |\n| 부산 시내 대중교통 | 약 2만 원 |\n| 해변열차 2회권 × 2명 | 2.4만 원 |\n| 짐 보관 | 약 6천 원 |\n| 간식·예비비 | 3만 원 |\n| **합계** | **약 38만 원** |\n\n- **숙소가 20만 원을 넘으면:** 해변열차 대신 해운대·동백섬 무료 산책으로 바꾸면 예산을 맞추기 좋아요.\n- **동래에도 들르고 싶다면:** 둘째 날 청사포를 빼고 동래 식사로 교체하는 편이 낫습니다. 두 곳을 모두 넣으면 이동이 많아져요.\n- **짐이 크다면:** 해운대역 보관함의 크기·빈자리를 보장할 수 없으니, 유인 보관 서비스도 함께 확인해 두세요.\n\n**Q1. 여행 날짜에 맞춰 오션뷰 숙소 후보와 예산을 더 구체적으로 골라 줄래?**\n\n**Q2. 출발지와 기차 시간을 알려 주면 왕복 교통비까지 포함해서 다시 짜 줄래?**\n\n**Q3. 관광지를 조금 줄이고 동래에서 아내와 식사하는 코스로 바꿔 줄래?**\n\n---\n출처:\n- [1] 부산 여행🌊 해수욕장 앞 오션뷰 광안리 호텔 추천 | 여행 이야기 (https://allstay.com/alltrip/post/gwangalli-ocean-view-hotel)\n- [2] 부산 광안리 호텔, 광안대교 오션뷰 숙소 추천 TOP 5 - TRIP POST (https://dayoff.co.kr/whatsinmytrip/부산-광안리-호텔-광안대교-오션뷰-숙소-추천-top-5)\n- [3] 해운대 블루라인파크 - 나무위키 (https://namu.wiki/w/%ED%95%B4%EC%9A%B4%EB%8C%80%20%EB%B8%94%EB%A3%A8%EB%9D%BC%EC%9D%B8%ED%8C%8C%ED%81%AC)",
      72,
      ["GPT-6.1 Sol", "other", 0.72],
    ),
  ],
};

const USER: User = { id: "guest", email: "guest@joomini", name: "장영실(게스트)", role: "guest", avatar_updated_at: null };

const SETTINGS: Settings = {
  personal_instruction:
    "저는 AI Full-Stack 엔지니어로 사내 AI 어시스턴트를 개발하고 있습니다.\n답변 형식은 표를 선호합니다.\n다양한 관점이나 해결책을 제시하고, 답변 후에는 제가 질문하는 것처럼 표현된\n세 가지 후속 질문을 Q1, Q2, Q3으로 굵게 표기해 제시해 주세요.",
  imported_memory:
    "[기본 정보]\n- 사용자 이름은 장영실이며, 집현 테크에서 AI Full-Stack 엔지니어로 일한다.\n- 부산 동래 출신이다.\n\n[관심사 및 선호]\n- 천문 관측과 시계 만들기를 즐긴다.\n- 주력 언어는 Python과 TypeScript이고, 백엔드는 Flask, 프론트엔드는 React를 주로 쓴다.\n\n[업무 및 프로젝트]\n- 사내 AI 어시스턴트의 모델 라우터와 로그인 기능을 맡고 있다.\n- AWS 서버리스(Lambda, DynamoDB)로 서비스를 운영한다.\n\n[주요 관계]\n- 세종: 회사 대표\n- 이천: 인프라 팀장, 함께 장비 프로젝트를 진행한 동료\n- 이순지: 데이터 팀 동료\n\n[요청 사항]\n- \"코드 예시는 짧게, 설명은 단계별로 해줘\"",
};

const MEMORY: MemoryOverview = {
  global: [
    {
      category: "나",
      topics: [
        {
          id: "guest-mem-me",
          name: "장영실",
          summary: "집현 테크 AI Full-Stack 엔지니어로 사내 AI 어시스턴트를 개발한다.",
          details: ["부산 동래 출신", "답변은 표 형식을 선호", "취미는 천문 관측과 시계 만들기"],
          updated_at: ago(2),
        },
      ],
    },
    {
      category: "주제",
      topics: [
        {
          id: "guest-mem-router",
          name: "사내 AI 어시스턴트 라우터 개선",
          summary: "질문 난이도에 맞는 모델을 고르는 라우터의 정확도를 높이고 있다.",
          details: ["평가셋을 직접 설계함", "중형과 대형 모델의 경계를 가르는 것이 과제"],
          updated_at: ago(28),
        },
        {
          id: "guest-mem-cognito",
          name: "Cognito 로그인 도입",
          summary: "사내 서비스에 Cognito와 Google 로그인을 연동하고 있다.",
          details: ["토큰 저장 위치와 재발급 방식을 검토 중"],
          updated_at: ago(6),
        },
      ],
    },
    {
      category: "영역",
      topics: [
        {
          id: "guest-mem-aws",
          name: "AWS 서버리스",
          summary: "Lambda, API Gateway, DynamoDB를 주로 다룬다.",
          details: ["비용과 cold start에 관심이 많음"],
          updated_at: ago(6),
        },
        {
          id: "guest-mem-kg",
          name: "지식 그래프",
          summary: "사내 문서 RAG에 온톨로지와 지식 그래프를 붙이는 방안을 검토한다.",
          details: [],
          updated_at: ago(28),
        },
      ],
    },
    {
      category: "사람",
      topics: [
        {
          id: "guest-mem-sejong",
          name: "세종",
          summary: "회사 대표. 새 기술 도입에 적극적이고, 누구나 쉽게 쓰는 화면을 중요하게 여긴다.",
          details: ["한글 UI 품질에 엄격함"],
          updated_at: ago(24 * 5),
        },
        {
          id: "guest-mem-icheon",
          name: "이천",
          summary: "인프라 팀장. 대형 장비 프로젝트(간의대)를 함께 진행한 동료.",
          details: ["배포 파이프라인 리뷰를 맡음"],
          updated_at: ago(24 * 2),
        },
        {
          id: "guest-mem-isunji",
          name: "이순지",
          summary: "데이터 팀 동료. 정밀한 계산과 평가 지표를 담당한다.",
          details: ["평가셋 검수를 함께 함"],
          updated_at: ago(28),
        },
        {
          id: "guest-mem-wife",
          name: "아내",
          summary: "함께 부산 여행을 계획하고 있다.",
          details: ["바다가 보이는 숙소를 좋아함"],
          updated_at: ago(24 * 3),
        },
      ],
    },
  ],
  projects: [
    {
      project_id: "guest-p-aws",
      project_name: "AWS 서버리스 스터디",
      topics: [
        {
          id: "guest-pmem-aws",
          name: "학습 범위",
          summary: "Cognito 토큰 저장, Lambda cold start, DynamoDB 키 설계를 공부했다.",
          details: [],
          updated_at: ago(6),
        },
      ],
    },
    {
      project_id: "guest-p-assistant",
      project_name: "사내 AI 어시스턴트 개발",
      topics: [
        {
          id: "guest-pmem-assistant",
          name: "다음 과제",
          summary: "온톨로지 기반 사내 문서 검색 PoC를 준비한다.",
          details: ["노드별 접근 권한 설계가 먼저"],
          updated_at: ago(28),
        },
      ],
    },
    {
      project_id: "guest-p-life",
      project_name: "여행과 일상",
      topics: [
        {
          id: "guest-pmem-busan",
          name: "부산 여행",
          summary: "아내와 1박 2일, 대중교통으로 이동하고 바다 전망 숙소에 묵는다.",
          details: ["2인 예산 약 40만 원"],
          updated_at: ago(24 * 3),
        },
      ],
    },
  ],
};

// --- 사용량 예시 (서버 계산과 같은 기간 규칙: 갱신일 매달 15일, 한도 300,000 토큰) ---

const TOKEN_LIMIT = 300_000;
const BILLING_DAY = 15;
const MODEL_SHARE: [string, number][] = [
  ["GPT-6 Luna", 0.34],
  ["GPT-6.1 Sol", 0.24],
  ["Claude Opus 5.5", 0.16],
  ["Gemini 3.8 Flash", 0.12],
  ["Claude Fable 5.1", 0.09],
  ["GPT-6 Astra", 0.05],
];

const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const TODAY = dayStart(new Date(now));

/** 날짜마다 항상 같은 값이 나오는 하루 사용량 (평일은 많이, 주말은 적게, 100일 전부터 사용). */
function dailyUsage(d: Date): { input: number; output: number } {
  const daysAgo = Math.round((TODAY.getTime() - d.getTime()) / 86_400_000);
  if (daysAgo < 0 || daysAgo > 100) return { input: 0, output: 0 };
  const seed = d.getFullYear() * 372 + d.getMonth() * 31 + d.getDate();
  const r = Math.abs(Math.sin(seed * 12.9898) * 43758.5453) % 1;
  const weekend = d.getDay() === 0 || d.getDay() === 6;
  let total = weekend ? Math.round(r * 2_500) : Math.round(5_500 + r * 7_000);
  if (daysAgo === 0) total = Math.round(total * 0.45); // 오늘은 아직 진행 중
  const input = Math.round(total * 0.74);
  return { input, output: total - input };
}

function byModel(input: number, output: number): UsageByModel[] {
  if (input + output === 0) return [];
  return MODEL_SHARE.map(([model, share]) => {
    const i = Math.round(input * share);
    const o = Math.round(output * share);
    return { model, calls: Math.max(1, Math.round((i + o) / 2_400)), input: i, output: o, total: i + o };
  });
}

const fmtDay = (d: Date) => `${d.getMonth() + 1}월 ${d.getDate()}일`;

function cycleStart(): Date {
  return TODAY.getDate() >= BILLING_DAY
    ? new Date(TODAY.getFullYear(), TODAY.getMonth(), BILLING_DAY)
    : new Date(TODAY.getFullYear(), TODAY.getMonth() - 1, BILLING_DAY);
}

function quota(): UsageQuota {
  const start = cycleStart();
  const end = addDays(new Date(start.getFullYear(), start.getMonth() + 1, BILLING_DAY), -1);
  let used = 0;
  for (let d = start; d <= TODAY; d = addDays(d, 1)) {
    const u = dailyUsage(d);
    used += u.input + u.output;
  }
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return {
    limit: TOKEN_LIMIT,
    used,
    remaining: Math.max(TOKEN_LIMIT - used, 0),
    percent: Math.round((used / TOKEN_LIMIT) * 10_000) / 100,
    cycle_start: iso(start),
    cycle_end: iso(end),
    days_left: Math.round((end.getTime() - TODAY.getTime()) / 86_400_000),
  };
}

function stats(period: string): UsageStats {
  const p = (["today", "week", "month", "year"].includes(period) ? period : "week") as UsageStats["period"];
  const chart: UsageChartPoint[] = [];
  let rangeLabel: string;
  if (p === "today") {
    // 오늘 사용량을 업무 시간(9~18시)에 나눠 둔다. 아직 오지 않은 시간은 0.
    const u = dailyUsage(TODAY);
    const hoursNow = new Date(now).getHours();
    const work = [9, 10, 11, 13, 14, 15, 16, 17].filter((h) => h <= hoursNow);
    for (let h = 0; h < 24; h++) {
      const on = work.includes(h);
      chart.push({
        label: `${h}시`,
        full_label: `${h}시`,
        input: on ? Math.round(u.input / work.length) : 0,
        output: on ? Math.round(u.output / work.length) : 0,
      });
    }
    rangeLabel = `${TODAY.getFullYear()}년 ${TODAY.getMonth() + 1}월 ${TODAY.getDate()}일`;
  } else if (p === "week" || p === "month") {
    const days = p === "week" ? 7 : 30;
    const start = addDays(TODAY, -(days - 1));
    for (let i = 0; i < days; i++) {
      const d = addDays(start, i);
      const u = dailyUsage(d);
      chart.push({ label: `${d.getMonth() + 1}/${d.getDate()}`, full_label: fmtDay(d), input: u.input, output: u.output });
    }
    rangeLabel = `${fmtDay(start)} ~ ${fmtDay(TODAY)}`;
  } else {
    const months: Date[] = [];
    for (let i = 11; i >= 0; i--) months.push(new Date(TODAY.getFullYear(), TODAY.getMonth() - i, 1));
    for (const m of months) {
      let input = 0;
      let output = 0;
      for (let d = m; d.getMonth() === m.getMonth() && d <= TODAY; d = addDays(d, 1)) {
        const u = dailyUsage(d);
        input += u.input;
        output += u.output;
      }
      chart.push({ label: `${m.getMonth() + 1}월`, full_label: `${m.getFullYear()}년 ${m.getMonth() + 1}월`, input, output });
    }
    const f = (d: Date) => `${d.getFullYear()}년 ${d.getMonth() + 1}월`;
    rangeLabel = `${f(months[0])} ~ ${f(months[months.length - 1])}`;
  }
  const input = chart.reduce((s, c) => s + c.input, 0);
  const output = chart.reduce((s, c) => s + c.output, 0);
  return {
    period: p,
    range_label: rangeLabel,
    summary: { input_tokens: input, output_tokens: output, total_tokens: input + output },
    chart,
    by_model: byModel(input, output),
  };
}

function search(query: string): SearchResult[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const results: SearchResult[] = [];
  for (const conv of CONVERSATIONS) {
    const hit = (MESSAGES[conv.id] ?? []).find((m) => m.content.toLowerCase().includes(q));
    if (hit || (conv.title ?? "").toLowerCase().includes(q)) {
      const text = hit?.content ?? conv.title ?? "";
      results.push({ conversation_id: conv.id, title: conv.title, snippet: text.slice(0, 80), matched_role: hit?.role ?? "user" });
    }
  }
  return results;
}

// --- 요청 → 응답 ---

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function route(path: string, params: URLSearchParams): unknown | undefined {
  let m: RegExpMatchArray | null;
  if (path === "/conversations") return CONVERSATIONS;
  if ((m = path.match(/^\/conversations\/([^/]+)\/messages$/))) return MESSAGES[m[1]] ?? [];
  if (path === "/projects") return PROJECTS;
  if ((m = path.match(/^\/projects\/([^/]+)$/))) return PROJECTS.find((p) => p.id === m![1]);
  if ((m = path.match(/^\/projects\/([^/]+)\/files$/))) {
    const files: ProjectFilesOut = { files: [], used_bytes: 0, max_bytes: 50 * 1024 * 1024, percent: 0 };
    return files;
  }
  if (path === "/users/me") return USER;
  if (path === "/settings") return SETTINGS;
  if (path === "/settings/memory") return MEMORY;
  if (path === "/usage/quota") return quota();
  if (path === "/usage/stats") return stats(params.get("period") ?? "week");
  if (path === "/search") return search(params.get("query") ?? "");
  return undefined;
}

/** apiFetch가 게스트일 때 부른다. 서버로 나가는 요청은 없다. */
export function guestResponse(url: string, init: RequestInit = {}, apiUrl: string): Response {
  const method = (init.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    return json({ detail: GUEST_READONLY_MESSAGE }, 403);
  }
  const full = new URL(url, window.location.origin);
  const base = new URL(apiUrl, window.location.origin).pathname.replace(/\/$/, "");
  let path = full.pathname.startsWith(base) ? full.pathname.slice(base.length) || "/" : full.pathname;
  if (path.startsWith("/stream/")) path = path.slice("/stream".length); // 스트리밍 경로도 같은 더미 라우트로
  // 진행 중인 응답 이어 받기: 게스트에게는 없다.
  if (/^\/conversations\/[^/]+\/stream$/.test(path)) return new Response(null, { status: 204 });
  const body = route(path, full.searchParams);
  return body === undefined ? json({ detail: "게스트 모드에서는 볼 수 없는 항목이에요." }, 404) : json(body);
}
