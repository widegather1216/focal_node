---
domain: 03_ai_critique
title: On-Demand AI Critique & Editorial Export
status: planning
depends_on: [00_core_foundation, 01_indexing_storage]
exposes: [AIAnalysisScores, CritiqueAPI, ScoringModule, CritiqueViews, CritiqueTelemetry]
---
> 🧭 [Master Hub](../../README.md) / **03_ai_critique** · [Arch](./architecture.md) · [Spec](./spec.md) · [QA](./verification.md) · [ADR](./decisions.md)

# 🤖 [03_ai_critique] On-Demand AI Critique & Editorial Export

<!-- AUTO:DOMAIN_HEADER:START -->
- **현재 상태 (Lifecycle)**: `📐 Planning`
- **구현 진척도**: `[□□□□] 0/4` Steps
- **QA 통과율**: `23/30 (77%)` | **미해결 티켓**: `🚨 DEFECT: 0건` | `🧐 REFACTOR: 0건` ([`verification.md`](./verification.md))
<!-- AUTO:DOMAIN_HEADER:END -->
- **관련 문서**: [`architecture.md`](./architecture.md) | [`spec.md`](./spec.md) | [`verification.md`](./verification.md) | [`decisions.md`](./decisions.md)

---

## 🎯 1. 도메인 개요 (Overview)

2단계 온디맨드 AI 비평(UniPercept 8B 3-Way 채점 + 단일 패스 통합 지각 앵커 ➔ Gemma 4 12B-it 지각 앵커 기반 한국어 직접 심층 비평), 미학 주도형 EXIF 적응적 종합 평점 모델, 정량 평점(`overall`/`iaa`/`iqa`/`ista`) 및 영문 원문(`critique_en`) DB 정규화, 캡션/태그 수동 편집, 백그라운드 비평 상태 Polling/취소/삭제, 포트폴리오 종합 총평 및 에디토리얼 매거진(Markdown/PDF) 내보내기를 담당하는 도메인입니다.

---

## 🗺️ 2. 계층별 구현 로드맵 (Layer-Chunked Roadmap)

### 🚀 Active Iteration: 실측 모델 텔레메트리 기반 비평 진행률 추적 & 즉시 중단 (ADR-06) `[To-Be]`
- [ ] **Step 1 [Schema & Types]**: `schemas.py` `CritiqueStatusResponse`·`CritiqueLiveScores`, `critique_status.py` 텔레메트리 필드 및 `elapsed_sec` 지원, `src/types/critique.ts` `CritiqueStatus`·`CritiqueSubPhase`·`CritiqueLiveScores` 확장
  - 📂 대상: [`schemas.py`](../../../backend/app/schemas.py), [`critique_status.py`](../../../backend/app/services/critique_status.py), [`critique.ts`](../../../src/types/critique.ts)
- [ ] **Step 2 [Telemetry Core & UniPercept]**: `backend/app/services/critique_telemetry.py` 신설(로컬 EMA 보정기·쓰로틀러·섹션 마일스톤 감지기·`BaseStreamer`/`StoppingCriteria`·`set_tqdm_hook`), `unipercept_runtime.py` 가중치 적재 실측, `unipercept_adapter.py` `vit_embeds` 1회 재사용·VR `live_scores`·VQA 토큰 스트리밍/즉시 중단
  - 📂 대상: `backend/app/services/critique_telemetry.py` (`신규`), [`unipercept_runtime.py`](../../../backend/app/services/unipercept_runtime.py), [`unipercept_adapter.py`](../../../backend/app/services/unipercept_adapter.py)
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

- **직전 완료 작업**: `2026-12-10 / interactive-feature-planner / ADR-06 실측 모델 텔레메트리 기반 비평 진행률 추적 & 즉시 중단 기획 추가 완료` (`set_tqdm_hook` 가중치 적재 실측, `vit_embeds` 1회 공유, VR `live_scores` 중간 점수, `BaseStreamer`/`StoppingCriteria` & `mlx_vlm.stream_generate()` 토큰/속도 계측, 원문 미노출 서버 사이드 4단계 섹션 마일스톤 감지, 로컬 EMA 진행률 보정 및 `400ms` Polling UI 스펙을 `spec.md`·`architecture.md`·`decisions.md`·`verification.md` `AC-06`/`TC-CRT-24~30`에 반영하고 1차 resolved 티켓 상세를 `archive/iter-01-resolved-tickets.md`로 아카이빙함)
- **주요 구현 주의사항 (Caveats)**:
  - `critique_telemetry.py`의 `BaseStreamer`/`StoppingCriteria`는 반드시 추론 호출 시점에 `transformers`를 지연 임포트(Rule 2.5)하고, `load_unipercept_components`의 `set_tqdm_hook` 원복 및 `vit_embeds` 해제는 `finally` 블록에 강제할 것.
  - VR 단일 도메인 forward pass 내부에 레이어별 `torch.mps.synchronize()`를 걸지 말 것(Metal 파이프라인 정체 방지) 및 미완성 비평 원문은 프론트엔드에 노출하지 말 것.
  - `400ms` 폴링 전환 시 `useCritiqueStatusPolling`의 단일 타이머·`inFlight`·`visibility` 가드를 100% 보존할 것.
- **검증 완료된 테스트 실행 명령어**:
  - `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`225 passed` baseline, 현 `03_ai_critique` `TC-CRT-01~23` PASS / `TC-CRT-24~30` Pending)
  - `node --test tests/frontend/*.test.mjs` (`60 passed` baseline)
  - `npx tsc --noEmit && npm run build` (`PASS`)
- **다음 세션 포커스 및 추천 실행 프롬프트**:
  - `"03_ai_critique 도메인 Step 1 개발 진행해줘"` (`schemas.py`, `critique_status.py`, `src/types/critique.ts` 텔레메트리 타입 확장 착수).
