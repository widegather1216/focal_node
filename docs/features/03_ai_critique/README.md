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
- **QA 통과율**: `31/36 (86%)` | **미해결 티켓**: `🚨 DEFECT: 5건` | `🧐 REFACTOR: 0건` ([`verification.md`](./verification.md))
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

- **직전 완료 작업**: `2026-12-11 / systematic-debugger / DEFECT-12 (P0) 해결 완료` — 백엔드 `CritiqueStatusManager.start_run()`을 `reset()`/`clear()`의 DB 폴백·초기화 계약과 분리해 `self._lock` 하에서 초기 `status="processing"`(`step=0`, `progress=0`) 엔트리를 원자적으로 선기록하고, `chat_service.py`에서 신규 실행 진입 시 `start_run()` 호출 및 `_load_photo_metadata_or_clear`로 404 `ValueError`만 격리 `clear()`하도록 교정함. 프론트엔드는 `critiqueSlice.ts`(`ActiveCritiqueJob.runKey`) 및 `critiqueRequestHelpers.ts`(`isCritiquePostPending`·단조 `runKey`)를 도입하고, `useCritiqueStatusPolling.ts`(`createCritiqueStatusPoller` 인과 장벽·`activeKey` 렌더 시점 1프레임 잔류 차단·`notifyRequestSettled` 즉시 재폴링)와 `PhotoCritiqueView.tsx`·`GlobalCritiqueToast.tsx` 연동을 통해 선행/지연 구 세대 터미널 오인 종료 및 3.5초 유예 내 동일 `photoId` 재시도 고착을 해소함.
- **남은 Open 티켓 요약 (`verification.md` 참조)**:
  - `DEFECT-13` (P0): `acquire_gpu_excluding_peer` 15초 하드 타임아웃으로 정상 동시 실행(>15s) 시 500 크래시 및 Gemma-only 사일런트 강등
  - `DEFECT-14` (P1): `GPU_LOCK` 미보유 상태에서 `torch.mps.synchronize()`/`empty_cache()`/`mx.clear_cache()` 동시 호출
  - `DEFECT-15` (P1): Gemma 4 빈 출력 시 스코어보드 헤더 강제 전치로 `raw_en`/`critique_draft` 폴백 및 빈 비평 가드 무력화
  - `DEFECT-16` (P1): UniPercept 중도 실패 후 Gemma 4 단독 폴백 시 가짜 `70.0` 및 폐기 `live_scores` 잔류 오염
  - `DEFECT-17` (P1): 추론 중 `ValueError`가 `except ValueError: raise`로 빠져 `status="error"`·언로드 누락 및 52.5초 좀비 폴링 유발
- **주요 주의사항 (Caveats)**:
  - `reset()`/`clear()` 기존 계약(`test_critique_sleep_recovery.py` DB 폴백, `test_critique_cancellation.py`, `test_critique_status_telemetry.py`) 및 `TC-CRT-19.1`/`TC-CRT-29~30` 계약을 100% 보존함.
  - `spec.md` DB/API 스키마 변경 없이 해결됨.
- **기존 검증 기준 명령어**:
  - `node --test tests/frontend/*.test.mjs` (`123 passed`)
  - `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`277 passed`)
  - `npx tsc --noEmit && npm run build` (`PASS`) · `src/` TypeScript `any` `0건`
- **다음 세션 포커스 및 추천 실행 프롬프트**:
  - `"03_ai_critique 도메인의 DEFECT-13 티켓 해결해줘"`.
