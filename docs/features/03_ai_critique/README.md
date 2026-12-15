---
domain: 03_ai_critique
title: On-Demand AI Critique & Editorial Export
status: auditing
depends_on: [00_core_foundation, 01_indexing_storage]
exposes: [AIAnalysisScores, CritiqueAPI, ScoringModule, CritiqueViews, CritiqueTelemetry]
---
> 🧭 [Master Hub](../../README.md) / **03_ai_critique** · [Arch](./architecture.md) · [Spec](./spec.md) · [QA](./verification.md) · [ADR](./decisions.md)

# 🤖 [03_ai_critique] On-Demand AI Critique & Editorial Export

<!-- AUTO:DOMAIN_HEADER:START -->
- **현재 상태 (Lifecycle)**: `🧐 Auditing`
- **구현 진척도**: `[■■■■] 4/4` Steps
- **QA 통과율**: `51/51 (100%)` | **미해결 티켓**: `🚨 DEFECT: 0건` | `🧐 REFACTOR: 0건` ([`verification.md`](./verification.md))
<!-- AUTO:DOMAIN_HEADER:END -->
- **관련 문서**: [`architecture.md`](./architecture.md) | [`spec.md`](./spec.md) | [`verification.md`](./verification.md) | [`decisions.md`](./decisions.md)

---

## 🎯 1. 도메인 개요 (Overview)

2단계 온디맨드 AI 비평(UniPercept 8B 3-Way 채점 + 단일 패스 통합 지각 앵커 ➔ Gemma 4 12B-it 지각 앵커 기반 한국어 직접 심층 비평), 미학 주도형 EXIF 적응적 종합 평점 모델, 정량 평점(`overall`/`iaa`/`iqa`/`ista`) 및 영문 원문(`critique_en`) DB 정규화, 캡션/태그 수동 편집, 3단계 실측 텔레메트리 Polling/취소/삭제, 포트폴리오 종합 총평 및 에디토리얼 매거진(Markdown/PDF) 내보내기를 담당하는 도메인입니다.

---

## 🗺️ 2. 계층별 구현 로드맵 (Layer-Chunked Roadmap)

### 🚀 Active Iteration: 크리틱 로딩 UI 고도화 & 스튜디오 디자인 폴리싱 (ADR-08) `[As-Is 완료]`
- [x] **Step 1 [Schema & Status Tracking]**: `schemas.py` · `critique_status.py` · `src/types/critique.ts`에 `polishing` · `step_durations` · `model_cache_hit` 추가 및 `_resolve_active_section` 방어·백엔드 테스트 격리 보강 (`REFACTOR-15`/`17` 통합)
  - 📂 구현: [`schemas.py :: CritiqueStatusResponse`](../../../backend/app/schemas.py), [`critique_status.py :: CritiqueStatusManager`](../../../backend/app/services/critique_status.py), [`critique.ts :: CritiqueStatus`](../../../src/types/critique.ts) | 🧪 테스트: [`test_critique_status_telemetry.py`](../../../backend/tests/test_critique_status_telemetry.py) (`PASS`)
- [x] **Step 2 [Backend Pipeline Integration]**: `chat_service.py` · `mlx_adapters.py` `sub_phase="polishing"`(`85%–96%`) 및 `model_cache_hit` 송출 연동과 텔레메트리 백엔드 테스트 보강 (`REFACTOR-15`/`17` 통합)
  - 📂 구현: [`chat_service.py :: _execute_gemma_critique_pipeline`](../../../backend/app/services/chat_service.py), [`mlx_adapters.py :: GemmaAdapter`](../../../backend/app/services/mlx_adapters.py) | 🧪 테스트: [`test_critique_telemetry.py`](../../../backend/tests/test_critique_telemetry.py), [`test_gemma_stream_telemetry.py`](../../../backend/tests/test_gemma_stream_telemetry.py) (`PASS`)
- [x] **Step 3 [Frontend Timeline Helpers & SRP Split]**: `src/utils/critiqueTimelineHelpers.ts` 분리·데드 포매터 제거(`REFACTOR-16`) 및 ETA·분량·중립/강조 `종합` 칩·`loadingRatio`·`step_durations`·`polishing` 뷰모델 구현 (`REFACTOR-15`/`17` 통합)
  - 📂 구현: [`critiqueTimelineHelpers.ts :: buildCritiqueTimelineViewModel`](../../../src/utils/critiqueTimelineHelpers.ts), [`critiqueStatusHelpers.ts :: resolveCritiqueToastViewState`](../../../src/utils/critiqueStatusHelpers.ts) | 🧪 테스트: [`critiqueTimelineHelpers.test.mjs`](../../../tests/frontend/critiqueTimelineHelpers.test.mjs) (`PASS`)
- [x] **Step 4 [UI Polish & Integration]**: `CritiqueProgressWidget.tsx` · `App.css` 1px 수직 레일·아이콘 축 통일·리세스 표면·좌측 2px 액센트/대기 쉬머·2px 미니 바·단일줄 `tabular-nums` 메타·칩 pop-in·`AnimatePresence` `key`/접근성 보강 (`REFACTOR-16`/`17` 통합)
  - 📂 구현: [`CritiqueProgressWidget.tsx :: CritiqueProgressWidget`](../../../src/components/critique/CritiqueProgressWidget.tsx), [`App.css :: critique-wait-shimmer`](../../../src/App.css#L256-L278) | 🧪 테스트: [`critiqueTelemetryUi.test.mjs`](../../../tests/frontend/critiqueTelemetryUi.test.mjs) (`PASS`)

### ✅ Previous Baseline (As-Is 기구현 완료)
- [x] 3단계 수직 타임라인 아코디언 로딩 UI (`total_steps=3`, `active_section`, `skipped_steps`, `ADR-07`) 및 실측 텔레메트리(`ADR-06`, 상세: [`iter-02`](./archive/iter-02-resolved-tickets.md))
  - 📂 구현: [`CritiqueProgressWidget.tsx`](../../../src/components/critique/CritiqueProgressWidget.tsx), [`critique_telemetry.py`](../../../backend/app/services/critique_telemetry.py), [`critique_status.py`](../../../backend/app/services/critique_status.py), [`useCritiqueStatusPolling.ts`](../../../src/hooks/useCritiqueStatusPolling.ts) | 🧪 테스트: [`critiqueTelemetryUi.test.mjs`](../../../tests/frontend/critiqueTelemetryUi.test.mjs), [`test_critique_status_telemetry.py`](../../../backend/tests/test_critique_status_telemetry.py) (`PASS`)
- [x] UniPercept 단일 패스 지각 앵커 + Gemma 4 한국어 직접 심층 비평 하이브리드 파이프라인 & 한/영 토글 UI (`ADR-05`, 상세: [`iter-01`](./archive/iter-01-resolved-tickets.md))
  - 📂 구현: [`chat_service.py`](../../../backend/app/services/chat_service.py), [`mlx_adapters.py`](../../../backend/app/services/mlx_adapters.py), [`unipercept_adapter.py`](../../../backend/app/services/unipercept_adapter.py), [`OriginalEnglishCritiqueCard.tsx`](../../../src/components/critique/OriginalEnglishCritiqueCard.tsx) | 🧪 테스트: [`test_unipercept.py`](../../../backend/tests/test_unipercept.py), [`test_critique_cancellation.py`](../../../backend/tests/test_critique_cancellation.py) (`PASS`)
- [x] `ai_analysis` 테이블, 온디맨드 비평/Polling/취소/삭제/총평 라우터(`/api/chat/*`), 4종 평점 DB 정규화 & 아카이브 정렬
- [x] EXIF 적응형 4대 가중치, 미학적 탁월성 보너스 연산 모듈, 점수 가이드 모달 및 에디토리얼 매거진(MD/PDF) 내보내기

---

## 🔄 3. Latest Session Handoff (최근 세션 인계 노트)

- **직전 완료 작업**: `2026-12-15 / systematic-debugger / DEFECT-22 (P1) 해결 완료 (TC-CRT-51 PASS, DEFECT-18~22 전수 해결)` — [`critique_telemetry.py`](../../../backend/app/services/critique_telemetry.py#L315-L326)(`_TqdmTelemetryProxy.update(self, n: int | float = 1)`) 시그니처를 표준 `tqdm.tqdm.update(self, n=1)`과 일치시키고, 기존 `bool` 제외·`math.isfinite` 비유한 숫자 무시 가드·`self._inner.update(n)`·`self._loaded += int(n)` / `self._emit()` 로직을 유지해 `pbar.update(n=...)` 호출 `TypeError`를 해소함 (`QA 51/51 (100%)`, 미해결 `DEFECT/REFACTOR` `0건`).
- **검증 완료된 테스트 실행 명령어**:
  - `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/test_critique_telemetry.py backend/tests/test_critique_status_telemetry.py -q` (`42 passed`, `test_tc_crt_51_tqdm_proxy_update_accepts_n_kwarg_and_preserves_guards` 포함)
  - `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/test_critique_telemetry.py backend/tests/test_critique_status_telemetry.py backend/tests/test_gemma_stream_telemetry.py -q` (`53 passed`)
- **다음 세션 포커스 및 주의사항 (Caveats)**:
  - `DEFECT-18~22` 전수 해결 및 QA `51/51 (100%)`를 달성하여 `🧐 Auditing` 단계로 전환되었습니다. `clean-code-auditor`로 `03_ai_critique` 도메인 전체 변경분에 대한 클린코드·아키텍처 품질 감사를 진행하십시오.
  - 실행 추천 프롬프트: `"03_ai_critique 도메인 클린코드 품질 감사 진행해줘"`
