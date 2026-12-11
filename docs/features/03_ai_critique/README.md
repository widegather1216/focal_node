---
domain: 03_ai_critique
title: On-Demand AI Critique & Editorial Export
status: implementing
depends_on: [00_core_foundation, 01_indexing_storage]
exposes: [AIAnalysisScores, CritiqueAPI, ScoringModule, CritiqueViews, CritiqueTelemetry]
---
> 🧭 [Master Hub](../../README.md) / **03_ai_critique** · [Arch](./architecture.md) · [Spec](./spec.md) · [QA](./verification.md) · [ADR](./decisions.md)

# 🤖 [03_ai_critique] On-Demand AI Critique & Editorial Export

<!-- AUTO:DOMAIN_HEADER:START -->
- **현재 상태 (Lifecycle)**: `🛠️ Implementing (2/4)`
- **구현 진척도**: `[■■□□] 2/4` Steps
- **QA 통과율**: `27/30 (90%)` | **미해결 티켓**: `🚨 DEFECT: 0건` | `🧐 REFACTOR: 0건` ([`verification.md`](./verification.md))
<!-- AUTO:DOMAIN_HEADER:END -->
- **관련 문서**: [`architecture.md`](./architecture.md) | [`spec.md`](./spec.md) | [`verification.md`](./verification.md) | [`decisions.md`](./decisions.md)

---

## 🎯 1. 도메인 개요 (Overview)

2단계 온디맨드 AI 비평(UniPercept 8B 3-Way 채점 + 단일 패스 통합 지각 앵커 ➔ Gemma 4 12B-it 지각 앵커 기반 한국어 직접 심층 비평), 미학 주도형 EXIF 적응적 종합 평점 모델, 정량 평점(`overall`/`iaa`/`iqa`/`ista`) 및 영문 원문(`critique_en`) DB 정규화, 캡션/태그 수동 편집, 백그라운드 비평 상태 Polling/취소/삭제, 포트폴리오 종합 총평 및 에디토리얼 매거진(Markdown/PDF) 내보내기를 담당하는 도메인입니다.

---

## 🗺️ 2. 계층별 구현 로드맵 (Layer-Chunked Roadmap)

### 🚀 Active Iteration: 실측 모델 텔레메트리 기반 비평 진행률 추적 & 즉시 중단 (ADR-06) `[To-Be]`
- [x] **Step 1 [Schema & Types]**: `schemas.py` `CritiqueStatusResponse`·`CritiqueLiveScores`, `critique_status.py` 텔레메트리 필드 및 `elapsed_sec` 지원, `src/types/critique.ts` `CritiqueStatus`·`CritiqueSubPhase`·`CritiqueLiveScores` 확장
  - 📂 구현: [`schemas.py :: CritiqueStatusResponse, CritiqueLiveScores, CritiqueSubPhase`](../../../backend/app/schemas.py), [`critique_status.py :: CritiqueStatusManager`](../../../backend/app/services/critique_status.py), [`critique.ts :: CritiqueStatus, CritiqueSubPhase, CritiqueLiveScores`](../../../src/types/critique.ts), [`api.ts`](../../../src/services/api.ts) | 🧪 테스트: [`test_critique_status_telemetry.py`](../../../backend/tests/test_critique_status_telemetry.py) (`PASS`)
- [x] **Step 2 [Telemetry Core & UniPercept]**: `backend/app/services/critique_telemetry.py` 신설(로컬 EMA 보정기·쓰로틀러·섹션 마일스톤 감지기·`BaseStreamer`/`StoppingCriteria`·`set_tqdm_hook`), `unipercept_runtime.py` 가중치 적재 실측, `unipercept_adapter.py` `vit_embeds` 1회 재사용·VR `live_scores`·VQA 토큰 스트리밍/즉시 중단
  - 📂 구현: [`critique_telemetry.py :: CritiqueTelemetryEmaStore, CritiqueSectionMilestoneDetector, hf_tqdm_progress_hook, create_vqa_token_streamer, create_cancellation_stopping_criteria`](../../../backend/app/services/critique_telemetry.py), [`unipercept_runtime.py :: load_unipercept_components`](../../../backend/app/services/unipercept_runtime.py), [`unipercept_adapter.py :: UniPerceptAdapter`](../../../backend/app/services/unipercept_adapter.py) | 🧪 테스트: [`test_critique_telemetry.py`](../../../backend/tests/test_critique_telemetry.py) (`PASS`)
- [ ] **Step 3 [Gemma Stream & Orchestration]**: `mlx_adapters.py` `mlx_vlm.stream_generate()` 전환·Keep-alive 적재 구분·서버 사이드 섹션 마일스톤/즉시 중단, `chat_service.py` 실행 시작 시각·EMA 완료 기록 및 `gemma4` 폴백 연동
  - 📂 대상: [`mlx_adapters.py`](../../../backend/app/services/mlx_adapters.py), [`chat_service.py`](../../../backend/app/services/chat_service.py)
- [ ] **Step 4 [UI & Integration]**: `useCritiqueStatusPolling.ts` `400ms` 폴링, `critiqueStatusHelpers.ts` 토스트 요약, `CritiqueProgressWidget.tsx` 실측 텔레메트리/중간 점수 칩, `GlobalCritiqueToast.tsx` 연동 및 백엔드·프론트엔드 단위 테스트
  - 📂 대상: [`useCritiqueStatusPolling.ts`](../../../src/hooks/useCritiqueStatusPolling.ts), [`critiqueStatusHelpers.ts`](../../../src/utils/critiqueStatusHelpers.ts), [`CritiqueProgressWidget.tsx`](../../../src/components/critique/CritiqueProgressWidget.tsx), [`GlobalCritiqueToast.tsx`](../../../src/components/critique/GlobalCritiqueToast.tsx)

### ✅ Previous Baseline (As-Is 기구현 완료)
- [x] UniPercept 단일 패스 지각 앵커 + Gemma 4 한국어 직접 심층 비평 하이브리드 파이프라인 & 한/영 토글 UI (`ADR-05`)
  - 📂 구현: [`chat_service.py`](../../../backend/app/services/chat_service.py), [`mlx_adapters.py`](../../../backend/app/services/mlx_adapters.py), [`unipercept_adapter.py`](../../../backend/app/services/unipercept_adapter.py), [`OriginalEnglishCritiqueCard.tsx`](../../../src/components/critique/OriginalEnglishCritiqueCard.tsx) | 🧪 테스트: [`test_unipercept.py`](../../../backend/tests/test_unipercept.py), [`test_critique_cancellation.py`](../../../backend/tests/test_critique_cancellation.py) (`PASS`)
- [x] `ai_analysis` 테이블, 온디맨드 비평/Polling/취소/삭제/총평 라우터(`/api/chat/*`), 4종 평점 DB 정규화 & 아카이브 정렬
- [x] EXIF 적응형 4대 가중치, 미학적 탁월성 보너스 연산 모듈, 점수 가이드 모달 및 에디토리얼 매거진(MD/PDF) 내보내기

---

## 🔄 3. Latest Session Handoff (최근 세션 인계 노트)

- **직전 완료 작업**: `2026-12-11 / clean-code-developer / 03_ai_critique Step 2 [Telemetry Core & UniPercept] 구현 완료` (`critique_telemetry.py` 신설: `CritiqueTelemetryEmaStore`·`TelemetryThrottler`·`CritiqueSectionMilestoneDetector`·`hf_tqdm_progress_hook`·지연 `BaseStreamer`/`StoppingCriteria` 팩토리 및 단조 점근 진행률 헬퍼 구현; `unipercept_runtime.py` `set_tqdm_hook` 가중치 실측 및 `CritiqueCancelledException` 즉시 전파; `unipercept_adapter.py` `_load_model_locked` 적재 진행률, `vit_embeds` 1회 추출/재사용·`finally` 정리, VR `18..30%` `live_scores` 단계별 보고, VQA `BaseStreamer`·`StoppingCriteria`·EMA 기록 연동 완료; 신규 [`test_critique_telemetry.py`](../../../backend/tests/test_critique_telemetry.py) `6 passed` · `pytest` `272 passed`)
- **생성/수정된 핵심 파일**:
  - [`critique_telemetry.py`](../../../backend/app/services/critique_telemetry.py) · [`unipercept_runtime.py`](../../../backend/app/services/unipercept_runtime.py) · [`unipercept_adapter.py`](../../../backend/app/services/unipercept_adapter.py) · [`test_critique_telemetry.py`](../../../backend/tests/test_critique_telemetry.py)
- **주요 구현 주의사항 (Caveats)**:
  - Step 3 `mlx_adapters.py`에서 `mlx_vlm.generate()`를 `mlx_vlm.stream_generate()`로 전환할 때, `CritiqueSectionMilestoneDetector`를 인스턴스화해 청크를 누적하고 상태 문구(`58/64/76/86` 바닥값)만 갱신하며 미완성 원문은 절대 프론트엔드에 노출하지 말 것.
  - `mlx_adapters.py`의 `stream_generate()` 루프 매 이터레이션에서 `critique_status_manager.check_cancelled()`를 확인해 취소 시 즉시 `break` 및 모델 언로드하고, 정상 완료 시에만 `telemetry_ema_store.record_token_count(EMA_KEY_GEMMA_OUTPUT, ...)`를 호출할 것.
  - `chat_service.py`에서는 파이프라인 진입 시 `critique_status_manager.set_run_started_at(photo_id, run_id=effective_run_id)`로 시작 시각을 앵커링하고, Gemma 단독 폴백(`engine="gemma4"`)도 동일 계약을 적용할 것.
- **검증 완료된 테스트 실행 명령어**:
  - `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/test_critique_telemetry.py -v` (`6 passed`)
  - `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`272 passed`, 현 `03_ai_critique` `TC-CRT-01~26, 28` PASS / `TC-CRT-27, 29, 30` Pending)
  - `node --test tests/frontend/*.test.mjs` (`117 passed`)
  - `npx tsc --noEmit && npm run build` (`PASS`)
- **다음 세션 포커스 및 추천 실행 프롬프트**:
  - `"03_ai_critique 도메인 Step 3 개발 진행해줘"` (`mlx_adapters.py` `mlx_vlm.stream_generate()` 전환·Keep-alive 적재 구분·섹션 마일스톤/즉시 중단, `chat_service.py` 실행 시작 시각·EMA 완료 기록 및 `gemma4` 폴백 연동 착수).
