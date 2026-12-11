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
- **현재 상태 (Lifecycle)**: `🛠️ Implementing (3/4)`
- **구현 진척도**: `[■■■□] 3/4` Steps
- **QA 통과율**: `28/30 (93%)` | **미해결 티켓**: `🚨 DEFECT: 0건` | `🧐 REFACTOR: 0건` ([`verification.md`](./verification.md))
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
- [x] **Step 3 [Gemma Stream & Orchestration]**: `mlx_adapters.py` `mlx_vlm.stream_generate()` 전환·Keep-alive 적재 구분·서버 사이드 섹션 마일스톤/즉시 중단, `chat_service.py` 실행 시작 시각·EMA 완료 기록 및 `gemma4` 폴백 연동
  - 📂 구현: [`mlx_adapters.py :: GemmaAdapter`](../../../backend/app/services/mlx_adapters.py), [`chat_service.py :: ChatService`](../../../backend/app/services/chat_service.py) | 🧪 테스트: [`test_gemma_stream_telemetry.py`](../../../backend/tests/test_gemma_stream_telemetry.py) (`PASS`)
- [ ] **Step 4 [UI & Integration]**: `useCritiqueStatusPolling.ts` `400ms` 폴링, `critiqueStatusHelpers.ts` 토스트 요약, `CritiqueProgressWidget.tsx` 실측 텔레메트리/중간 점수 칩, `GlobalCritiqueToast.tsx` 연동 및 백엔드·프론트엔드 단위 테스트
  - 📂 대상: [`useCritiqueStatusPolling.ts`](../../../src/hooks/useCritiqueStatusPolling.ts), [`critiqueStatusHelpers.ts`](../../../src/utils/critiqueStatusHelpers.ts), [`CritiqueProgressWidget.tsx`](../../../src/components/critique/CritiqueProgressWidget.tsx), [`GlobalCritiqueToast.tsx`](../../../src/components/critique/GlobalCritiqueToast.tsx)

### ✅ Previous Baseline (As-Is 기구현 완료)
- [x] UniPercept 단일 패스 지각 앵커 + Gemma 4 한국어 직접 심층 비평 하이브리드 파이프라인 & 한/영 토글 UI (`ADR-05`)
  - 📂 구현: [`chat_service.py`](../../../backend/app/services/chat_service.py), [`mlx_adapters.py`](../../../backend/app/services/mlx_adapters.py), [`unipercept_adapter.py`](../../../backend/app/services/unipercept_adapter.py), [`OriginalEnglishCritiqueCard.tsx`](../../../src/components/critique/OriginalEnglishCritiqueCard.tsx) | 🧪 테스트: [`test_unipercept.py`](../../../backend/tests/test_unipercept.py), [`test_critique_cancellation.py`](../../../backend/tests/test_critique_cancellation.py) (`PASS`)
- [x] `ai_analysis` 테이블, 온디맨드 비평/Polling/취소/삭제/총평 라우터(`/api/chat/*`), 4종 평점 DB 정규화 & 아카이브 정렬
- [x] EXIF 적응형 4대 가중치, 미학적 탁월성 보너스 연산 모듈, 점수 가이드 모달 및 에디토리얼 매거진(MD/PDF) 내보내기

---

## 🔄 3. Latest Session Handoff (최근 세션 인계 노트)

- **직전 완료 작업**: `2026-12-11 / clean-code-developer / 03_ai_critique Step 3 [Gemma Stream & Orchestration] 구현 완료` (`mlx_adapters.py` `_emit_gemma_loading_status`·`_acquire_model_request`·`_ensure_model_ready_for_generation` 콜드 로드 vs 60초 Keep-alive 구분, `_run_mlx_vlm_stream_generation`·`_consume_mlx_stream` 기반 `mlx_vlm.stream_generate()` 전환·`is_draft` 스킵·`CritiqueSectionMilestoneDetector` 4단계 마일스톤(원문 미노출)·매 토큰 `is_cancelled()` 즉시 중단/언로드·정상 완료 시 `EMA_KEY_GEMMA_OUTPUT` 기록 및 비평 메서드(`generate_perceptual_critique`/`generate_deep_critique`/`format_and_structure_critique`) 전환; `chat_service.py` `_run_critique_pipeline` `set_run_started_at` 앵커링 및 `engine="gemma4"` Step 1·2 스킵, `_execute_gemma_critique_pipeline` `50%`→`85%` 정합화, `_finalize_critique_success` Step 4 `sub_phase="saving"`(`98%`)→`completed`(`100%`) 보고 연동 완료; 신규 [`test_gemma_stream_telemetry.py`](../../../backend/tests/test_gemma_stream_telemetry.py) `4 passed` · `pytest` `276 passed`)
- **생성/수정된 핵심 파일**:
  - [`mlx_adapters.py`](../../../backend/app/services/mlx_adapters.py) · [`chat_service.py`](../../../backend/app/services/chat_service.py) · [`conftest.py`](../../../backend/tests/conftest.py) · [`test_gemma_stream_telemetry.py`](../../../backend/tests/test_gemma_stream_telemetry.py) · [`test_unipercept.py`](../../../backend/tests/test_unipercept.py) · [`test_refactor_06_hygiene.py`](../../../backend/tests/test_refactor_06_hygiene.py) · [`test_critique_cancellation.py`](../../../backend/tests/test_critique_cancellation.py)
- **주요 구현 주의사항 (Caveats)**:
  - Step 4 프론트엔드에서는 `useCritiqueStatusPolling.ts`의 기본 폴링 주기를 `1200ms` → `400ms`로 단축하되 기존 `inFlight`·`visibility`·절전 복귀 가드를 반드시 유지할 것.
  - `CritiqueProgressWidget.tsx` 및 `GlobalCritiqueToast.tsx`(`critiqueStatusHelpers.ts`)는 텔레메트리 선택 필드(`sub_phase`, `model_name`, `loaded_items`/`total_items`, `generated_tokens`/`expected_tokens`, `tokens_per_sec`, `prompt_tokens`/`prompt_tps`, `elapsed_sec`, `live_scores`)가 누락된 구응답에서도 기존 4단계 UI로 안전 폴백(`TC-CRT-30`)해야 함.
  - `GemmaAdapter`가 생성 중에는 `sub_phase="generating"`과 마일스톤 상태 문구만 전달하고 미완성 원문은 노출하지 않으므로, UI는 `status.message`·속도·토큰·점수 칩 위주로 렌더링할 것.
- **검증 완료된 테스트 실행 명령어**:
  - `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/test_gemma_stream_telemetry.py -v` (`4 passed`)
  - `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`276 passed`, 현 `03_ai_critique` `TC-CRT-01~28` PASS / `TC-CRT-29, 30` Pending)
  - `node --test tests/frontend/*.test.mjs` (`117 passed`)
  - `npx tsc --noEmit && npm run build` (`PASS`)
- **다음 세션 포커스 및 추천 실행 프롬프트**:
  - `"03_ai_critique 도메인 Step 4 개발 진행해줘"` (`useCritiqueStatusPolling.ts` `400ms` 폴링, `critiqueStatusHelpers.ts` 토스트 요약, `CritiqueProgressWidget.tsx` 실측 텔레메트리/중간 점수 칩, `GlobalCritiqueToast.tsx` 연동 및 프론트엔드 단위 테스트 착수).
