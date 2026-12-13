---
domain: 03_ai_critique
title: On-Demand AI Critique & Editorial Export
status: debugging
depends_on: [00_core_foundation, 01_indexing_storage]
exposes: [AIAnalysisScores, CritiqueAPI, ScoringModule, CritiqueViews, CritiqueTelemetry]
---
> 🧭 [Master Hub](../../README.md) / **03_ai_critique** · [Arch](./architecture.md) · [Spec](./spec.md) · [QA](./verification.md) · [ADR](./decisions.md)

# 🤖 [03_ai_critique] On-Demand AI Critique & Editorial Export

<!-- AUTO:DOMAIN_HEADER:START -->
- **현재 상태 (Lifecycle)**: `🩹 Debugging`
- **구현 진척도**: `[■■■■] 4/4` Steps
- **QA 통과율**: `36/36 (100%)` | **미해결 티켓**: `🚨 DEFECT: 0건` | `🧐 REFACTOR: 6건` ([`verification.md`](./verification.md))
<!-- AUTO:DOMAIN_HEADER:END -->
- **관련 문서**: [`architecture.md`](./architecture.md) | [`spec.md`](./spec.md) | [`verification.md`](./verification.md) | [`decisions.md`](./decisions.md)

---

## 🎯 1. 도메인 개요 (Overview)

2단계 온디맨드 AI 비평(UniPercept 8B 3-Way 채점 + 단일 패스 통합 지각 앵커 ➔ Gemma 4 12B-it 지각 앵커 기반 한국어 직접 심층 비평), 미학 주도형 EXIF 적응적 종합 평점 모델, 정량 평점(`overall`/`iaa`/`iqa`/`ista`) 및 영문 원문(`critique_en`) DB 정규화, 캡션/태그 수동 편집, 백그라운드 비평 상태 Polling/취소/삭제, 포트폴리오 종합 총평 및 에디토리얼 매거진(Markdown/PDF) 내보내기를 담당하는 도메인입니다.

---

## 🗺️ 2. 계층별 구현 로드맵 (Layer-Chunked Roadmap)

### 🚀 Active Iteration: 실측 모델 텔레메트리 기반 비평 진행률 추적 & 즉시 중단 (ADR-06) `[As-Is 구현 완료]`
- [x] **Step 1 [Schema & Types]**: `schemas.py` `CritiqueStatusResponse`·`CritiqueLiveScores`, `critique_status.py` 텔레메트리 필드 및 `elapsed_sec` 지원, `src/types/critique.ts` `CritiqueStatus`·`CritiqueSubPhase`·`CritiqueLiveScores` 확장
  - 📂 구현: [`schemas.py :: CritiqueStatusResponse, CritiqueLiveScores, CritiqueSubPhase`](../../../backend/app/schemas.py), [`critique_status.py :: CritiqueStatusManager`](../../../backend/app/services/critique_status.py), [`critique.ts :: CritiqueStatus, CritiqueSubPhase, CritiqueLiveScores`](../../../src/types/critique.ts), [`api.ts`](../../../src/services/api.ts) | 🧪 테스트: [`test_critique_status_telemetry.py`](../../../backend/tests/test_critique_status_telemetry.py) (`PASS`)
- [x] **Step 2 [Telemetry Core & UniPercept]**: `backend/app/services/critique_telemetry.py` 신설(로컬 EMA 보정기·쓰로틀러·섹션 마일스톤 감지기·`BaseStreamer`/`StoppingCriteria`·`set_tqdm_hook`), `unipercept_runtime.py` 가중치 적재 실측, `unipercept_adapter.py` `vit_embeds` 1회 재사용·VR `live_scores`·VQA 토큰 스트리밍/즉시 중단
  - 📂 구현: [`critique_telemetry.py :: CritiqueTelemetryEmaStore, CritiqueSectionMilestoneDetector, hf_tqdm_progress_hook, create_vqa_token_streamer, create_cancellation_stopping_criteria`](../../../backend/app/services/critique_telemetry.py), [`unipercept_runtime.py :: load_unipercept_components`](../../../backend/app/services/unipercept_runtime.py), [`unipercept_adapter.py :: UniPerceptAdapter`](../../../backend/app/services/unipercept_adapter.py) | 🧪 테스트: [`test_critique_telemetry.py`](../../../backend/tests/test_critique_telemetry.py) (`PASS`)
- [x] **Step 3 [Gemma Stream & Orchestration]**: `mlx_adapters.py` `mlx_vlm.stream_generate()` 전환·Keep-alive 적재 구분·서버 사이드 섹션 마일스톤/즉시 중단, `chat_service.py` 실행 시작 시각·EMA 완료 기록 및 `gemma4` 폴백 연동
  - 📂 구현: [`mlx_adapters.py :: GemmaAdapter`](../../../backend/app/services/mlx_adapters.py), [`chat_service.py :: ChatService`](../../../backend/app/services/chat_service.py) | 🧪 테스트: [`test_gemma_stream_telemetry.py`](../../../backend/tests/test_gemma_stream_telemetry.py) (`PASS`)
- [x] **Step 4 [UI & Integration]**: `useCritiqueStatusPolling.ts` `400ms` 폴링, `critiqueStatusHelpers.ts` 토스트 요약, `CritiqueProgressWidget.tsx` 실측 텔레메트리/중간 점수 칩, `GlobalCritiqueToast.tsx` 연동 및 프론트엔드 단위 테스트
  - 📂 구현: [`useCritiqueStatusPolling.ts :: DEFAULT_CRITIQUE_POLL_INTERVAL_MS, useCritiqueStatusPolling`](../../../src/hooks/useCritiqueStatusPolling.ts), [`critiqueStatusHelpers.ts`](../../../src/utils/critiqueStatusHelpers.ts), [`CritiqueProgressWidget.tsx`](../../../src/components/critique/CritiqueProgressWidget.tsx), [`GlobalCritiqueToast.tsx`](../../../src/components/critique/GlobalCritiqueToast.tsx) | 🧪 테스트: [`critiqueTelemetryUi.test.mjs`](../../../tests/frontend/critiqueTelemetryUi.test.mjs) (`PASS`)

### ✅ Previous Baseline (As-Is 기구현 완료)
- [x] UniPercept 단일 패스 지각 앵커 + Gemma 4 한국어 직접 심층 비평 하이브리드 파이프라인 & 한/영 토글 UI (`ADR-05`)
  - 📂 구현: [`chat_service.py`](../../../backend/app/services/chat_service.py), [`mlx_adapters.py`](../../../backend/app/services/mlx_adapters.py), [`unipercept_adapter.py`](../../../backend/app/services/unipercept_adapter.py), [`OriginalEnglishCritiqueCard.tsx`](../../../src/components/critique/OriginalEnglishCritiqueCard.tsx) | 🧪 테스트: [`test_unipercept.py`](../../../backend/tests/test_unipercept.py), [`test_critique_cancellation.py`](../../../backend/tests/test_critique_cancellation.py) (`PASS`)
- [x] `ai_analysis` 테이블, 온디맨드 비평/Polling/취소/삭제/총평 라우터(`/api/chat/*`), 4종 평점 DB 정규화 & 아카이브 정렬
- [x] EXIF 적응형 4대 가중치, 미학적 탁월성 보너스 연산 모듈, 점수 가이드 모달 및 에디토리얼 매거진(MD/PDF) 내보내기

---

## 🔄 3. Latest Session Handoff (최근 세션 인계 노트)

- **직전 완료 작업**: `2026-12-13 / clean-code-auditor / 03_ai_critique 전수 클린코드 품질 감사 완료 (ADR-06 및 DEFECT-12~17 포함)` — 3계층 병렬 `research` 서브에이전트 감사 및 읽기 전용 정적 분석·회귀 테스트 검증 후 `REFACTOR-09` (`🔴 Must Fix` 1건), `REFACTOR-10~13` (`🟡 Should Fix` 4건), `REFACTOR-14` (`🟢 Nitpick` 1건) 총 6건의 티켓을 [`verification.md`](./verification.md)에 발행함.
- **남은 Open 티켓 요약 (`verification.md` 참조)**:
  - `REFACTOR-09` (`🔴 Must Fix`): 재분석 시 `useCritiqueStatusPolling`/`PhotoCritiqueView` 스탈 폴링 상태 플래시·`photoId` 전환 오폴링 및 `resolveCritiqueToastViewState` 비유한/초과 `progress` 가드 누락
  - `REFACTOR-10` (`🟡 Should Fix`): `GlobalCritiqueToast` 중복 400ms 폴링·`3500ms` vs `4000ms` 타이머 경합·`AnimatePresence` exit 무효화, `api.getCritiqueStatus` 인코딩/`AbortSignal` 및 삭제 오류 미노출
  - `REFACTOR-11` (`🟡 Should Fix`): 백엔드 `except TypeError: pass` 제거·비유한 점수/평점 가드·`"Z"` UTC 파싱·`low_cpu_mem_usage`·`HF_HUB_CACHE`·`BaseKeepAliveModel` 언로드 안전성 보강
  - `REFACTOR-12` (`🟡 Should Fix`): `engine_used` 누락/폴백 정합화, `generate_deep_critique` 빈 출력 조기 거부, 어댑터 수명주기·스코어보드 중복 및 >30줄 함수(`Rule 4.1`) 통합 리팩토링
  - `REFACTOR-13` (`🟡 Should Fix`): `test_critique_cancellation.py` 데드 스파이/과모킹 해소 및 프론트엔드 `.includes(...)` 정적 문자열 검사 실실행 전환
  - `REFACTOR-14` (`🟢 Nitpick`): `res`/`err`/`e`/`k`/`v` 네이밍, 데드 `photoId`/`_mock_vqa_mode`/`max_retries` 제거 및 CSS 디자인 토큰 일원화
- **기존 검증 기준 명령어**:
  - `npx tsc --noEmit` (`PASS`) · `grep -rnE ":\s*any\b|\bas\s+any\b" src/` (`0건`)
  - `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`289 passed`)
  - `node --test tests/frontend/*.test.mjs` (`123 passed`)
- **다음 세션 포커스 및 추천 실행 프롬프트**:
  - `"03_ai_critique 도메인의 REFACTOR-09 티켓 해결해줘"`
