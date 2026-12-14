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
- **QA 통과율**: `41/41 (100%)` | **미해결 티켓**: `🚨 DEFECT: 0건` | `🧐 REFACTOR: 3건` ([`verification.md`](./verification.md))
<!-- AUTO:DOMAIN_HEADER:END -->
- **관련 문서**: [`architecture.md`](./architecture.md) | [`spec.md`](./spec.md) | [`verification.md`](./verification.md) | [`decisions.md`](./decisions.md)

---

## 🎯 1. 도메인 개요 (Overview)

2단계 온디맨드 AI 비평(UniPercept 8B 3-Way 채점 + 단일 패스 통합 지각 앵커 ➔ Gemma 4 12B-it 지각 앵커 기반 한국어 직접 심층 비평), 미학 주도형 EXIF 적응적 종합 평점 모델, 정량 평점(`overall`/`iaa`/`iqa`/`ista`) 및 영문 원문(`critique_en`) DB 정규화, 캡션/태그 수동 편집, 3단계 실측 텔레메트리 Polling/취소/삭제, 포트폴리오 종합 총평 및 에디토리얼 매거진(Markdown/PDF) 내보내기를 담당하는 도메인입니다.

---

## 🗺️ 2. 계층별 구현 로드맵 (Layer-Chunked Roadmap)

### 🚀 Active Iteration: 3단계 수직 타임라인 로딩 UI (ADR-07) `[As-Is]`
- [x] **Step 1 [Schema & Types]**: `schemas.py` · `critique_status.py` · `src/types/critique.ts`에 `total_steps=3` 및 `active_section(0..3)` · `skipped_steps` 선택 필드 계약 추가
  - 📂 구현: [`schemas.py :: CritiqueStatusResponse`](../../../backend/app/schemas.py), [`critique_status.py :: CritiqueStatusManager`](../../../backend/app/services/critique_status.py), [`critique.ts :: CritiqueStatus`](../../../src/types/critique.ts) | 🧪 테스트: [`test_critique_status_telemetry.py`](../../../backend/tests/test_critique_status_telemetry.py) (`PASS`)
- [x] **Step 2 [Backend Pipeline & Telemetry]**: `critique_telemetry.py`(`current_section_index`) · `mlx_adapters.py` · `unipercept_adapter.py` · `chat_service.py` 3단계 통일 및 백엔드 테스트 정합화
  - 📂 구현: [`critique_telemetry.py :: CritiqueSectionMilestoneDetector`](../../../backend/app/services/critique_telemetry.py), [`mlx_adapters.py :: GemmaAdapter`](../../../backend/app/services/mlx_adapters.py), [`unipercept_adapter.py :: UniPerceptAdapter`](../../../backend/app/services/unipercept_adapter.py), [`chat_service.py :: ChatService`](../../../backend/app/services/chat_service.py) | 🧪 테스트: [`test_critique_telemetry.py`](../../../backend/tests/test_critique_telemetry.py#L758-L871), [`test_gemma_stream_telemetry.py`](../../../backend/tests/test_gemma_stream_telemetry.py#L580-L797) (`PASS`)
- [x] **Step 3 [Frontend Helpers & State]**: `critiqueStatusHelpers.ts`에 타임라인 단계 상태(`done`/`active`/`pending`/`skipped`) 및 Step 3 섹션 체크리스트 해석 뷰모델 헬퍼 추가
  - 📂 구현: [`critiqueStatusHelpers.ts :: buildCritiqueTimelineViewModel`](../../../src/utils/critiqueStatusHelpers.ts) | 🧪 테스트: [`critiqueTimelineHelpers.test.mjs`](../../../tests/frontend/critiqueTimelineHelpers.test.mjs) (`PASS`)
- [x] **Step 4 [UI & Integration]**: `CritiqueProgressWidget.tsx` 3단계 수직 타임라인 아코디언 구현, `PhotoCritiqueView.tsx` 단일 중단 버튼, `GlobalCritiqueToast.tsx` 현행 복원 및 실컴포넌트 UI 검증 완료
  - 📂 구현: [`CritiqueProgressWidget.tsx :: CritiqueProgressWidget`](../../../src/components/critique/CritiqueProgressWidget.tsx), [`PhotoCritiqueView.tsx :: PhotoCritiqueView`](../../../src/components/detail/PhotoCritiqueView.tsx), [`GlobalCritiqueToast.tsx :: GlobalCritiqueToast`](../../../src/components/critique/GlobalCritiqueToast.tsx) | 🧪 테스트: [`critiqueTelemetryUi.test.mjs`](../../../tests/frontend/critiqueTelemetryUi.test.mjs#L1695-L2067) (`PASS`)

### ✅ Previous Baseline (As-Is 기구현 완료)
- [x] 실측 모델 텔레메트리 기반 비평 진행률 추적, `vit_embeds` 1회 재사용 및 토큰 단위 즉시 중단 (`ADR-06`, 상세: [`iter-02`](./archive/iter-02-resolved-tickets.md))
  - 📂 구현: [`critique_telemetry.py`](../../../backend/app/services/critique_telemetry.py), [`critique_status.py`](../../../backend/app/services/critique_status.py), [`useCritiqueStatusPolling.ts`](../../../src/hooks/useCritiqueStatusPolling.ts), [`GlobalCritiqueToast.tsx`](../../../src/components/critique/GlobalCritiqueToast.tsx) | 🧪 테스트: [`test_critique_telemetry.py`](../../../backend/tests/test_critique_telemetry.py), [`test_gemma_stream_telemetry.py`](../../../backend/tests/test_gemma_stream_telemetry.py) (`PASS`)
- [x] UniPercept 단일 패스 지각 앵커 + Gemma 4 한국어 직접 심층 비평 하이브리드 파이프라인 & 한/영 토글 UI (`ADR-05`, 상세: [`iter-01`](./archive/iter-01-resolved-tickets.md))
  - 📂 구현: [`chat_service.py`](../../../backend/app/services/chat_service.py), [`mlx_adapters.py`](../../../backend/app/services/mlx_adapters.py), [`unipercept_adapter.py`](../../../backend/app/services/unipercept_adapter.py), [`OriginalEnglishCritiqueCard.tsx`](../../../src/components/critique/OriginalEnglishCritiqueCard.tsx) | 🧪 테스트: [`test_unipercept.py`](../../../backend/tests/test_unipercept.py), [`test_critique_cancellation.py`](../../../backend/tests/test_critique_cancellation.py) (`PASS`)
- [x] `ai_analysis` 테이블, 온디맨드 비평/Polling/취소/삭제/총평 라우터(`/api/chat/*`), 4종 평점 DB 정규화 & 아카이브 정렬
- [x] EXIF 적응형 4대 가중치, 미학적 탁월성 보너스 연산 모듈, 점수 가이드 모달 및 에디토리얼 매거진(MD/PDF) 내보내기

---

## 🔄 3. Latest Session Handoff (최근 세션 인계 노트)

- **직전 완료 작업**: `2026-12-14 / clean-code-auditor / ADR-07 전 계층(Backend·Frontend) 클린코드 품질 감사 완료 및 REFACTOR-15~17 발행 (debugging 전환)` — `🔴 Must Fix 0건`, `🟡 Should Fix 3건`(`REFACTOR-15`: `_resolve_active_section` Step 3/비정상 `sub_phase` 스코핑 & Gemma 2차 정돈 `85%–96%` UI 문구 역행; `REFACTOR-16`: `critiqueStatusHelpers.ts` 849줄 타임라인 모듈 SRP 분리·0-caller 데드 포매터 정리·`CritiqueProgressWidget` `AnimatePresence` 직접 자식 `key`/exit 여백/접근성 위생; `REFACTOR-17`: 텔레메트리 백엔드 테스트 격리 및 BE/FE 경계·오류·마운트 전환 커버리지 보강). `GlobalCritiqueToast`(`260px` Out-of-Scope)·`PhotoCritiqueView` 단일 `중단` 버튼·`App.css` 디자인 토큰 100% 일원화·`backend/app/` 잔존 `total_steps=4` 0건 통과 확인.
- **검증 완료된 테스트 실행 명령어**:
  - `node --test tests/frontend/critiqueTelemetryUi.test.mjs tests/frontend/critiqueTimelineHelpers.test.mjs` (`18 passed`)
  - `node --test tests/frontend/*.test.mjs` (`140 passed`)
  - `npx tsc --noEmit && npm run build` (`PASS`, `src/` `any` `0건`)
  - `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`307 passed`)
- **다음 세션 포커스 및 주의사항 (Caveats)**:
  - 최우선 해결 대상: `REFACTOR-15` ➔ `REFACTOR-16` ➔ `REFACTOR-17` 순으로 `systematic-debugger` 1티켓 1세션 해결 후 동적 QA 진입.
  - 실행 추천 프롬프트: `"03_ai_critique 도메인의 REFACTOR-15 티켓 해결해줘"`
