---
domain: 03_ai_critique
title: On-Demand AI Critique & Editorial Export
status: debugging
depends_on: [00_core_foundation, 01_indexing_storage]
exposes: [AIAnalysisScores, CritiqueAPI, ScoringModule, CritiqueViews]
---
> 🧭 [Master Hub](../../README.md) / **03_ai_critique** · [Arch](./architecture.md) · [Spec](./spec.md) · [QA](./verification.md) · [ADR](./decisions.md)

# 🤖 [03_ai_critique] On-Demand AI Critique & Editorial Export

<!-- AUTO:DOMAIN_HEADER:START -->
- **현재 상태 (Lifecycle)**: `🩹 Debugging`
- **구현 진척도**: `[■■■■] 4/4` Steps
- **QA 통과율**: `15/23 (65%)` | **미해결 티켓**: `🚨 DEFECT: 8건` | `🧐 REFACTOR: 0건` ([`verification.md`](./verification.md))
<!-- AUTO:DOMAIN_HEADER:END -->
- **관련 문서**: [`architecture.md`](./architecture.md) | [`spec.md`](./spec.md) | [`verification.md`](./verification.md) | [`decisions.md`](./decisions.md)

---

## 🎯 1. 도메인 개요 (Overview)

2단계 온디맨드 AI 비평(UniPercept 8B 3-Way 채점 + 단일 패스 통합 지각 앵커 ➔ Gemma 4 12B-it 지각 앵커 기반 한국어 직접 심층 비평), 미학 주도형 EXIF 적응적 종합 평점 모델, 정량 평점(`overall`/`iaa`/`iqa`/`ista`) 및 영문 원문(`critique_en`) DB 정규화, 캡션/태그 수동 편집, 백그라운드 비평 상태 Polling/취소/삭제, 포트폴리오 종합 총평 및 에디토리얼 매거진(Markdown/PDF) 내보내기를 담당하는 도메인입니다.

---

## 🗺️ 2. 계층별 구현 로드맵 (Layer-Chunked Roadmap)

### 🚀 Active Iteration: UniPercept 지각 앵커 + Gemma 4 직접 심층 비평 하이브리드 파이프라인
- [x] **Step 1 [Schema & Types]**: `[N/A - 기존 DB 컬럼(critique, critique_en, 4종 평점) 및 프론트엔드 타입 100% 호환 재사용]`
- [x] **Step 2 [Data Access & API]**: `[N/A - 기존 POST /api/chat/critique 및 응답 스키마 100% 호환]`
- [x] **Step 3 [Domain Service & Logic]**: 단일 패스 지각 앵커 프롬프트 및 Gemma 4 직접 비평 서비스 파이프라인 구현 완료
  - 📂 구현: [`chat_service.py`](../../../backend/app/services/chat_service.py), [`mlx_adapters.py`](../../../backend/app/services/mlx_adapters.py), [`unipercept_adapter.py`](../../../backend/app/services/unipercept_adapter.py), [`ai_parser.py`](../../../backend/app/services/ai_parser.py) | 🧪 테스트: [`test_unipercept.py`](../../../backend/tests/test_unipercept.py), [`test_refactor_06_hygiene.py`](../../../backend/tests/test_refactor_06_hygiene.py) (`TC-CRT-11~13` PASS, 125 passed)
- [x] **Step 4 [UI & Integration]**:
  - 프론트엔드 한/영 원문 토글 카드([`OriginalEnglishCritiqueCard.tsx`](../../../src/components/critique/OriginalEnglishCritiqueCard.tsx)), AST 파서 헤더/테마 보강([`critiqueParser.tsx`](../../../src/utils/critiqueParser.tsx)) 및 마크다운 내보내기 연계([`critiqueExporter.ts`](../../../src/utils/critiqueExporter.ts)) 점검
  - 🧪 검증: `npx tsc --noEmit`, `npm run build` 및 백엔드 125종 전체 회귀 PASS

### ✅ Previous Baseline (As-Is 기구현 완료)
- [x] `ai_analysis` 테이블, 비평 요청/응답/상태 스키마 및 프론트엔드 `CritiqueStatus` 타입
- [x] 온디맨드 비평 생성/Polling/취소/삭제/총평 라우터(`/api/chat/*`) 및 캡션/태그 수동 편집
- [x] UniPercept 3대 정량 평점 및 영문 원문 DB 정규화 & 아카이브 정렬
- [x] EXIF 적응형 4대 가중치, 미학적 탁월성 보너스 연산 모듈 및 점수 가이드 모달
- [x] 상세 패널 비평 뷰, 전체 비평 대시보드, 에디토리얼 매거진 모달/독립 팝아웃 창 및 내보내기

---

## 🔄 3. Latest Session Handoff (최근 세션 인계 노트)

- **직전 완료 작업**: `2026-12-01 / deep-bug-hunter / DEFECT-04~11 (P0 3, P1 5) 발견 및 등록`
- **신규 발견 결함 (`DEFECT-04~11`, `🟡 OPEN`)**:
  - `DEFECT-04` (`P0`): [`mlx_adapters.py`](../../../backend/app/services/mlx_adapters.py#L107-L122) `GemmaAdapter` 취소 후 12GB 지연 재적재 및 언로드 우회 메모리 누수.
  - `DEFECT-05` (`P0`): [`chat_service.py`](../../../backend/app/services/chat_service.py#L263-L345)·[`critique_status.py`](../../../backend/app/services/critique_status.py#L111-L137) 취소 직후 재시도 시 고아 OS 워커 부활 및 40GB 이중 적재 OOM 위험.
  - `DEFECT-06` (`P0`): [`critiqueMarkdownParser.ts`](../../../src/utils/critiqueMarkdownParser.ts#L29-L94)·[`ai_parser.py`](../../../backend/app/services/ai_parser.py#L60-L77) 스코어보드 탐욕 매칭(폴백 비평 증발)·개행 교차 탈취·볼드/소수점/콜론 헤딩 파싱 실패.
  - `DEFECT-07` (`P1`): [`chat_service.py`](../../../backend/app/services/chat_service.py#L278-L285)·[`GlobalCritiqueToast.tsx`](../../../src/components/critique/GlobalCritiqueToast.tsx#L67-L69)·[`useCritiqueStatusPolling.ts`](../../../src/hooks/useCritiqueStatusPolling.ts#L127-L139) 취소 `CancelledError` ASGI 탈출, 거짓 완료 토스트 및 52초 무한 폴링.
  - `DEFECT-08` (`P1`): [`unipercept_adapter.py`](../../../backend/app/services/unipercept_adapter.py#L226-L320)·[`scoring.py`](../../../backend/app/services/scoring.py#L58-L61)·[`critique_db_helpers.py`](../../../backend/app/services/critique_db_helpers.py#L9-L16) VR 실패 시 가짜 `70.0` 반환(폴백 무력화) 및 `NaN`/`Inf` 500 크래시.
  - `DEFECT-09` (`P1`): [`unipercept_runtime.py`](../../../backend/app/services/unipercept_runtime.py#L67-L88) 전역 HF 캐시 폴더 존재만으로 `local_files_only=True` 강제 → 미캐시 로드 실패.
  - `DEFECT-10` (`P1`): [`CritiqueDocumentArticle.tsx`](../../../src/components/critique/CritiqueDocumentArticle.tsx#L62-L73)·[`critiquePrintTemplate.ts`](../../../src/utils/critiquePrintTemplate.ts#L136-L143) PDF 한 줄 총평 영구 누락 및 코드 블록 흑백 역전.
  - `DEFECT-11` (`P1`): [`usePhotoDetail.ts`](../../../src/hooks/usePhotoDetail.ts#L188-L258)·[`CritiqueView.tsx`](../../../src/components/CritiqueView.tsx#L34-L39)·[`photo_repository.py`](../../../backend/app/repositories/photo_repository.py#L447) 다중 비평 자가 중단/오취소, `photoDetail` 캐시 미무효화 및 `list_critiques([])` 필터 무시.
- **검증 완료된 테스트 실행 명령어**:
  - `./venv/bin/pytest backend/tests/test_mps_guard.py backend/tests/test_unipercept.py backend/tests/test_critique_cancellation.py backend/tests/test_refactor_06_hygiene.py -v`
  - `npx tsc --noEmit && npm run build`
- **다음 세션 포커스 및 추천 실행 프롬프트**:
  - 최우선 P0 티켓 순차 해결 (`systematic-debugger`): `"03_ai_critique 도메인의 DEFECT-04 티켓 해결해줘"` (`DEFECT-04~06` P0 3건 우선 처리, 기존 `DEFECT-01~03` & `REFACTOR-01~08` 해결 내역은 [`verification.md`](./verification.md) 참조).
