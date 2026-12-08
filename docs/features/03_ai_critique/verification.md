> 🧭 [Master Hub](../../README.md) / [03_ai_critique](./README.md) / **QA** · [Arch](./architecture.md) · [Spec](./spec.md) · [ADR](./decisions.md)

# 🧪 [03_ai_critique] Verification & Ticket Logs

- **검증 상태**: `🟢 Sign-Off (모든 인수 조건 및 결함/리팩토링 티켓 해결 완료)`
- **인수 조건 통과율**: `23 / 23 (100%)`
- **미해결 티켓**: `🚨 DEFECT: 0건` | `🧐 REFACTOR: 0건`

---

## 🎯 1. Given-When-Then 인수 조건 (Acceptance Criteria)

### AC 1. 2단계 온디맨드 AI 비평 생성 및 Polling 상태 추적 `[As-Is]`
* **Given:** 갤러리에서 특정 사진의 상세 패널을 열고 `[AI 비평 생성]`을 요청했을 때,
* **When:** 백엔드에서 `UniPercept 8B` 또는 `Gemma 4` 비평 추론이 진행되면,
* **Then:**
  1. 프론트엔드가 `GET /api/chat/critique/status/{photo_id}` JSON Polling을 통해 실시간 진행 단계(`step`, `progress`)를 프로그레스 위젯과 전역 토스트에 표시해야 한다.
  2. 생성이 완료되면 결과가 SQLite `ai_analysis.critique` 컬럼에 영구 캐싱되어 재진입 시 즉시 열람되어야 한다.
  3. `UniPercept 8B` 추론 완료 직후 모델 가중치가 즉시 메모리에서 언로드되어야 한다.

### AC 2. 에디토리얼 문서 모달 열람 및 Markdown/PDF 내보내기 `[As-Is]`
* **Given:** 비평이 생성된 사진에서 `[매거진 문서 보기]` 모달(`CritiqueDocumentModal`)을 열었을 때,
* **When:** `[Markdown 저장]` 또는 `[PDF 저장]` 버튼을 클릭하면,
* **Then:** 촬영 EXIF 메타데이터와 비평 본문이 결합된 `.md` 또는 `.pdf` 파일이 클라이언트 사이드에서 생성되어 로컬 디스크에 다운로드되어야 한다.

### AC 3. 정량 평점(`overall`/`iaa`/`iqa`/`ista`)·영문 원문 DB 정규화 및 평점순 정렬 `[As-Is]`
* **Given:** `UniPercept 8B` 6-Way 앙상블 비평이 생성되거나 기존 비평 DB가 마이그레이션될 때,
* **When:** 비평 저장 또는 `GET /api/chat/critiques?sort_by=overall_score`가 호출되면,
* **Then:**
  1. `ai_analysis` 테이블의 `overall_score`, `iaa_score`, `iqa_score`, `ista_score` 및 `critique_en` 컬럼에 정규화된 값들이 저장(또는 기존 텍스트에서 자동 백필)되어야 한다.
  2. 비평 아카이브 탭(`CritiqueView.tsx`)에서 `[최신순 / 종합평점순 / 미학점수순]` 정렬 전환 및 한/영 원문 즉시 토글이 동작해야 한다.

### AC 4. 미학 주도형 EXIF 적응적 종합 평점 및 점수 가이드 모달 `[As-Is]`
* **Given:** 특정 사진의 비평이 생성되거나 마이그레이션이 실행될 때,
* **When:** `calculate_overall_vr_score`가 호출되거나 프론트엔드에서 `[?] 점수 산출 가이드` 버튼이 클릭되면,
* **Then:**
  1. 사진의 EXIF(조리개 F값, ISO)에 따라 [인물/감성], [풍경/건축], [야경/스트리트], [표준] 4대 적응형 가중치가 적용되어야 한다.
  2. $\text{IAA} \ge 75$ 및 $\text{IAA} > \text{IQA}$ 조건에서 미학적 탁월성 보너스($\Delta_{\text{aesthetic}}$)가 정확히 산출 및 가산되어야 한다.
  3. 기존 DB 사진들의 `overall_score`가 `run_migrations()`에서 새 수식으로 일괄 자동 재계산(Backfill)되어야 한다.
  4. 프론트엔드 스코어보드 헤더의 `[?] 점수 산출 가이드` 클릭 시 `ScoringGuideModal`이 오픈되어 4대 가중치 표와 보너스 공식이 안내되어야 한다.

### AC 5. UniPercept 지각 앵커 + Gemma 4 직접 심층 비평 하이브리드 파이프라인 `[As-Is]`
* **Given:** 사용자가 특정 사진에 대해 UniPercept 기반 AI 비평 생성을 요청했을 때,
* **When:** 백엔드에서 2단계 하이브리드 파이프라인이 실행되면,
* **Then:**
  1. UniPercept 8B가 VR 3-Way 채점과 단일 패스 통합 지각 VQA(3~4문장 영문 앵커)를 생성하고 10초 이내에 메모리에서 100% 즉시 언로드되어야 한다.
  2. VQA 생성 시 `repetition_penalty=1.0` 및 샘플링이 적용되어 어휘 붕괴(Word Salad, 깨진 특수문자, 중국어 잔여물) 없이 자연스러운 영문 진단문(`critique_en`)이 도출되어야 한다.
  3. Gemma 4 12B가 사진 픽셀, EXIF, UniPercept 점수, 영문 지각 앵커를 입력받아 스코어보드, 한 줄 총평, 3대 표준 헤더(미학/결함/실전조언)를 갖춘 고품질 한국어 비평문(`critique`)을 직결 생성해야 한다.
  4. 전체 비평 생성 시간이 20~30초 이내로 완료되고 DB `ai_analysis` 테이블에 정상 영구 캐싱되어야 한다.

---

## 🧪 2. 테스트 시나리오 매트릭스 (Test Matrix)

| ID | 구분 | 시나리오 요약 | 관련 AC | 검증 결과 (`⏳` / `PASS` / `FAIL`) | 비고 (티켓·테스트 링크) |
| :--- | :---: | :--- | :---: | :---: | :--- |
| `TC-CRT-01` | Happy | 온디맨드 비평 생성 및 캐싱 (Polling 진행률 표시 후 `ai_analysis.critique` 저장) | `AC-01` | `PASS` | - |
| `TC-CRT-02` | Happy | 에디토리얼 MD/PDF 내보내기 (EXIF 포함 정형화된 문서 파일 생성) | `AC-02` | `PASS` | - |
| `TC-CRT-03` | Boundary | 비평 추론 도중 취소 (`POST /critique/cancel/{id}` 호출 및 즉시 중단) | `AC-01` | `PASS` | - |
| `TC-CRT-04` | Happy | 정량 평점 DB 정규화 및 아카이브 정렬 (4종 점수 컬럼 저장 및 고득점 순 반환) | `AC-03` | `PASS` | - |
| `TC-CRT-05` | Boundary | 기존 비평 텍스트 자동 백필 (`run_migrations()`에서 4종 점수 컬럼 자동 백필) | `AC-03` | `PASS` | - |
| `TC-CRT-06` | Happy | EXIF 적응형 가중치 및 미학 보너스 검증 (F1.4 인물, F8 풍경, ISO 3200 스트리트 모드별 계산) | `AC-04` | `PASS` | - |
| `TC-CRT-07` | Boundary | EXIF 누락/비정상값 시 표준 폴백 및 0~100 클램핑 | `AC-04` | `PASS` | - |
| `TC-CRT-08` | Happy | 기존 DB 사진 `overall_score` 자동 재계산 백필 (`run_migrations()` EXIF 조인 재산출) | `AC-04` | `PASS` | - |
| `TC-CRT-09` | Happy | 점수 가이드 모달 열람 및 닫기 (`ScoringGuideModal` 열림, ESC/닫기 동작) | `AC-04` | `PASS` | - |
| `TC-CRT-10` | Boundary | 비평 취소 시 VLM 즉시 강제 언로드 및 GPU 동기화 (Gemma/UniPercept 즉시 언로드 및 MPS 반환) | `AC-01` | `PASS` | Fixed in `DEFECT-02` |
| `TC-CRT-11` | Happy | UniPercept 단일 패스 지각 앵커 추출 및 어휘 붕괴 방지 (150토큰 영문 도출, 붕괴 0건) | `AC-05` | `PASS` | Fixed in `DEFECT-03` |
| `TC-CRT-12` | Happy | Gemma 4 지각 앵커 기반 직결 심층 비평 생성 (3대 표준 헤더 + 한 줄 총평 완성) | `AC-05` | `PASS` | - |
| `TC-CRT-13` | Boundary | UniPercept VQA 오류 시 Gemma 4 자율 비평 폴백 (예외 발생 시 Gemma 직접 비평 전환) | `AC-05` | `PASS` | - |
| `TC-CRT-14` | Boundary | Headless 비-MPS `torch.mps` 가드 및 `mlx_vlm` 스텁 호환 (`clear_mps_cache` Segfault 차단) | `-` | `PASS` | Fixed in `REFACTOR-08` |
| `TC-CRT-15` | Happy | 비평 진행률 단조 증가, 점수 가이드 버튼 및 포털 모달 동작 (`createPortal`/`Escape` 격리) | `AC-04` | `PASS` | Fixed in `REFACTOR-08` |
| `TC-CRT-16` | Boundary | `GemmaAdapter` 취소 후 12GB 지연 재적재 및 언로드 우회 차단 | `AC-01` | `PASS (Fixed in DEFECT-04)` | [`test_critique_cancellation.py`](../../../backend/tests/test_critique_cancellation.py#L378-L642) |
| `TC-CRT-17` | Boundary | 비평 취소 직후 재시도 시 세대 토큰 격리로 고아 OS 워커 부활 및 40GB 이중 적재 차단 | `AC-01` | `PASS (Fixed in DEFECT-05)` | [`test_critique_cancellation.py`](../../../backend/tests/test_critique_cancellation.py#L646-L1082) |
| `TC-CRT-18` | Boundary | `extractScoreboard`/`parse_scoreboard_scores`/`parseMarkdownToBlocks` 폴백 본문 보존, 개행 교차 탈취·볼드/소수점·콜론 헤딩 정상 파싱 | `AC-05` | `PASS (Fixed in DEFECT-06)` | [`critiqueMarkdownParser.test.mjs`](../../../tests/frontend/critiqueMarkdownParser.test.mjs) · [`test_critique_score_normalization.py`](../../../backend/tests/test_critique_score_normalization.py#L64-L127) |
| `TC-CRT-19` | Negative | 비평 취소 시 ASGI `CancelledError` 정상 응답 변환, `GlobalCritiqueToast` 에러/취소 정확 표시 및 `pollAndRecoverCritique` 백엔드 오류 즉시 전파 | `AC-01` | `PASS (Fixed in DEFECT-07)` | [`test_critique_cancellation.py`](../../../backend/tests/test_critique_cancellation.py#L1078-L1251) · [`critiqueStatusAndToast.test.mjs`](../../../tests/frontend/critiqueStatusAndToast.test.mjs) |
| `TC-CRT-20` | Negative | `UniPerceptAdapter` VR 전면 실패·Tokenizer 누락 시 Gemma 폴백 전파 및 `NaN`/`Inf` 비유한 점수 JSON 500 크래시 차단 | `AC-05` | `PASS (Fixed in DEFECT-08)` | [`test_unipercept.py`](../../../backend/tests/test_unipercept.py#L652-L878) · [`test_ensemble_math.py`](../../../backend/tests/test_ensemble_math.py#L116-L132) · [`test_critique_score_normalization.py`](../../../backend/tests/test_critique_score_normalization.py#L330-L394) |
| `TC-CRT-21` | Boundary | `load_unipercept_components` 모델별 스냅샷 캐시 검사 (전역 HF 폴더 존재만으로 `local_files_only=True` 강제 금지) | `AC-05` | `PASS (Fixed in DEFECT-09)` | [`test_unipercept.py`](../../../backend/tests/test_unipercept.py#L881-L1035) |
| `TC-CRT-22` | Happy | A4 PDF 내보내기 "통합 한 줄 총평" 포함 및 코드 블록 라이트 테마 배경 복원 | `AC-02` | `PASS (Fixed in DEFECT-10)` | [`critiqueExportTemplate.test.mjs`](../../../tests/frontend/critiqueExportTemplate.test.mjs) |
| `TC-CRT-23` | Boundary | 다중 비평 `AbortController` `photoId`별 격리, 오류 상태 분리, `CritiqueView` 삭제 시 `photoDetail` 무효화 및 `list_critiques([])` 빈 결과 반환 | `AC-01` | `PASS (Fixed in DEFECT-11)` | [`critiqueDetailLifecycle.test.mjs`](../../../tests/frontend/critiqueDetailLifecycle.test.mjs) · [`test_critique_repository_and_api.py`](../../../backend/tests/test_critique_repository_and_api.py#L478-L505) |

---

## 🚨 3. 결함 리포트 (Defect Logs)

### [DEFECT-01] 비평 취소(중지) 요청 시 VLM 모델 메모리 미해제 및 지연 잔류 결함
- **현재 상태**: 🟢 RESOLVED — `_unload_critique_models(force=True)`, `task.cancel()`, `torch.mps.synchronize()` 적용으로 1차 조치 완료 (UniPercept 워커 스레드 레이스는 `DEFECT-02`로 후속 추적)

### [DEFECT-02] 비평 중단(취소) 시 `asyncio.to_thread` 워커 스레드 레이스 및 재로드로 인한 UniPercept 28GB 메모리 미해제 결함
- **현재 상태**: 🟢 RESOLVED — `_acquire_model_for_request` 취소 선검증, 워커 `finally` 직접 언로드 및 `CritiqueCancelledException` 재전파 적용 완료 (`TC-CRT-10`) | 회귀: PASS

### [DEFECT-03] `transformers 5.x` `return_dict` 인자 충돌로 인한 UniPercept VQA 모드 100% 실패 및 에러 은폐 결함
- **현재 상태**: 🟢 RESOLVED — `.eval()` 호출, `language_model.generate` 직접 호출 우회 및 VQA 예외 전파 적용 완료 (`TC-CRT-11`) | 회귀: PASS

### [DEFECT-04] `GemmaAdapter` 취소 후 12GB 모델 지연 재적재 및 즉시 언로드 우회(메모리 누수)
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`mlx_adapters.py`](../../../backend/app/services/mlx_adapters.py#L107-L241), [`mlx_adapters.py`](../../../backend/app/services/mlx_adapters.py#L265-L321), [`mlx_adapters.py`](../../../backend/app/services/mlx_adapters.py#L412-L434), [`base_model.py`](../../../backend/app/services/base_model.py#L91-L156), [`test_critique_cancellation.py`](../../../backend/tests/test_critique_cancellation.py#L378-L642)
  - **원인 및 조치**: `GemmaAdapter`의 `_acquire_model_request(photo_id)`/`_release_model_request(photo_id)`/`_ensure_model_ready_for_generation(photo_id)`에 `GPU_LOCK -> self.lock` 단방향 락 하의 로드 전·후 취소 가드(`_abort_if_cancelled_after_load_locked`, `active_requests == 0` 즉시 언로드 또는 `pending_unload = True` 지연)와 해제 시 `is_cancelled` 즉시 언로드를 적용하고, `format_and_structure_critique` `len < 20` 조기 리턴 선검증, `_resolve_image_input` 후 취소 체크, `BaseKeepAliveModel._has_loaded_components_locked()` 부분 컴포넌트 잔류 방지 및 동시 요청 `pending_unload` 보존을 보강함 (`TC-CRT-16`).
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/test_critique_cancellation.py -v` (`19 passed`), `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`200 passed`)

### [DEFECT-05] 비평 취소 직후 재시도 시 고아 OS 워커 스레드 부활(Zombie Resurrection) 및 28GB+12GB(40GB) 이중 적재 OOM 위험
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`critique_status.py`](../../../backend/app/services/critique_status.py#L18-L270), [`base_model.py`](../../../backend/app/services/base_model.py#L174-L214), [`chat_service.py`](../../../backend/app/services/chat_service.py#L92-L471), [`unipercept_adapter.py`](../../../backend/app/services/unipercept_adapter.py#L50-L600), [`unipercept_runtime.py`](../../../backend/app/services/unipercept_runtime.py#L203-L227), [`mlx_adapters.py`](../../../backend/app/services/mlx_adapters.py#L73-L459), [`test_critique_cancellation.py`](../../../backend/tests/test_critique_cancellation.py#L646-L1082)
  - **원인 및 조치**: `CritiqueStatusManager`에 단조 증가 `run_id`·`threading.Event` 취소 토큰·`ContextVar` 전파(`start_run`/`reset`/`request_cancel_run`/`resolve_run_id`)와 `invoke_with_optional_kwargs`를 도입해 재시도 `reset()` 이후에도 구 세대 좀비 워커의 `check_cancelled` 차단 및 상태 역행 덮어쓰기(`cancelled`/`error`/`processing`)를 원천 봉쇄함. `ChatService._get_or_create_critique_task`/`cancel_critique`를 `_critique_tasks_lock` 하에서 원자적으로 직렬화해 취소 직후 재시도가 종료 중인 태스크에 편승하지 않게 교정하고, `base_model.acquire_gpu_excluding_peer`로 28GB UniPercept↔12GB Gemma 상호 배타적 언로드(40GB 이중 적재 OOM 방지)를 강제하며 `compute_official_vr_score`에 `photo_id`/`run_id` 전달을 보강함(`TC-CRT-17`).
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/test_critique_cancellation.py -v` (`25 passed`), `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`206 passed`)

### [DEFECT-06] `extractScoreboard` 탐욕 매칭으로 폴백 비평·도입 문단 증발, `parse_scoreboard_scores` 개행 교차 점수 탈취·볼드/소수점·콜론 헤딩 파싱 실패
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`critiqueMarkdownParser.ts`](../../../src/utils/critiqueMarkdownParser.ts#L29-L115), [`ai_parser.py`](../../../backend/app/services/ai_parser.py#L38-L98), [`PhotoCritiqueView.tsx`](../../../src/components/detail/PhotoCritiqueView.tsx#L58-L67), [`PhotoCritiqueView.tsx`](../../../src/components/detail/PhotoCritiqueView.tsx#L215-L229), [`critiqueMarkdownParser.test.mjs`](../../../tests/frontend/critiqueMarkdownParser.test.mjs), [`test_critique_score_normalization.py`](../../../backend/tests/test_critique_score_normalization.py#L64-L127)
  - **원인 및 조치**: Devil's Advocate 교차 검증 반례를 반영해 ① `extractScoreboard`와 `parse_scoreboard_scores`의 스코어보드 경계를 헤더 + 연속 불릿 라인(`[-*•]`, 헤더 직후 빈 줄은 스코어 불릿 선행 시에만 허용)으로 제한해 평문 폴백 비평·도입 문단 증발을 차단하고 전 지표 `null` 시 JS `scores: null` 반환 및 볼드 래핑 폴백 배지(`**[품질/미학 점수: ...]**`) 완전 제거를 적용함, ② 라인 단위 매칭(`^[-*•][ \t]*\*{0,2}(지표)[^\n:]*?:[* \t]*([0-9]+(?:\.[0-9]+)?)`)과 JS `parseFloat`로 개행 교차 탈취·라인 내 키워드 오탐·볼드/소수점(`**86**점`, `85.9점`) 누락을 해소함, ③ `tryParseHeadingBlock`에서 `#{1,4}[ \t]+` 제목 내 콜론(`:`)을 허용하면서 `#해시태그`/`2024.12.08:` 오탐을 차단하고, ④ `PhotoCritiqueView`에서 `sectionCount === 0`이어도 `hasFallbackBody`(`remainingText.trim().length > 0` + 비-총평 블록) 또는 `critiqueEn` 존재 시 `hideScoreboard`/`hideExecutiveSummary` 가드와 함께 폴백 본문을 정상 렌더링함(`TC-CRT-18`).
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/test_critique_score_normalization.py -v` (`13 passed`), `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`211 passed`), `node --test tests/frontend/*.test.mjs` (`47 passed`), `npx tsc --noEmit && npm run build` (`PASS`)

### [DEFECT-07] 비평 취소 시 미처리 `asyncio.CancelledError` ASGI 탈출 + `GlobalCritiqueToast` 거짓 완료 표시 + `pollAndRecoverCritique` 52초 무한 폴링
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정/신설 파일**: [`chat_service.py`](../../../backend/app/services/chat_service.py#L358-L497), [`critiqueStatusHelpers.ts`](../../../src/utils/critiqueStatusHelpers.ts), [`useCritiqueStatusPolling.ts`](../../../src/hooks/useCritiqueStatusPolling.ts), [`GlobalCritiqueToast.tsx`](../../../src/components/critique/GlobalCritiqueToast.tsx#L65-L166), [`usePhotoDetail.ts`](../../../src/hooks/usePhotoDetail.ts#L210-L226), [`test_critique_cancellation.py`](../../../backend/tests/test_critique_cancellation.py#L770-L1251), [`critiqueStatusAndToast.test.mjs`](../../../tests/frontend/critiqueStatusAndToast.test.mjs)
  - **원인 및 조치**: Devil's Advocate 교차 반례 검증을 반영해 ① `chat_service.py` `_run_critique_pipeline`의 `except asyncio.CancelledError:` 및 `generate_photo_critique`의 `task.cancelled() and is_cancelled(photo_id, run_id=run_id)` 가드에서 사용자 취소 시 `_handle_pipeline_cancellation` (`force=False`로 동시 재시도 `pending_unload` 오염 방지 및 재취소 가드) 후 `_build_cancelled_response(engine_used)`(`200 OK status="cancelled"`)를 반환하고 루프 종료·클라이언트 슬립 단절(`caller_task.cancel()`)은 `CancelledError`를 그대로 전파하도록 분리함, ② `critiqueStatusHelpers.ts`에 `resolveCritiqueToastViewState`(`error`→`cancelled`→`completed`→`processing` 우선순위, 에러 시 `status.message`·`#ef4444`·`0%`, 취소 시 중단 안내·`0%`, `GlobalCritiqueToast` `isTerminal` 기반 닫기/중단 분리)를 도입해 거짓 완료 토스트를 차단함, ③ `pollAndRecoverCritiqueWith`에서 `api.getCritiqueStatus` 네트워크 조회만 `try/catch`로 격리해 `status === 'error'`(`CritiqueRecoveryError`) 및 빈 `completed` 결과를 즉시 재전파하고 연속 `idle` 3회 시 조기 종료하며, `recoverInterruptedCritique`로 `cancelled`/`aborted` 시 기존 비평 본문 보존 및 오류 문구 오표시를 차단함(`TC-CRT-19`).
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/test_critique_cancellation.py backend/tests/test_critique_sleep_recovery.py backend/tests/test_critique_service_save.py -v` (`40 passed`), `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`215 passed`), `node --test tests/frontend/*.test.mjs` (`51 passed`), `npx tsc --noEmit && npm run build` (`PASS`)

### [DEFECT-08] `UniPerceptAdapter` VR 전면 실패·Tokenizer 누락 시 가짜 `70.0` 반환으로 Gemma 폴백 무력화 및 `NaN`/`Inf` 500 크래시
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`unipercept_runtime.py`](../../../backend/app/services/unipercept_runtime.py#L36-L97), [`unipercept_adapter.py`](../../../backend/app/services/unipercept_adapter.py#L59-L77), [`unipercept_adapter.py`](../../../backend/app/services/unipercept_adapter.py#L228-L287), [`unipercept_adapter.py`](../../../backend/app/services/unipercept_adapter.py#L368-L473), [`scoring.py`](../../../backend/app/services/scoring.py#L13-L93), [`critique_db_helpers.py`](../../../backend/app/services/critique_db_helpers.py#L10-L17), [`ai_parser.py`](../../../backend/app/services/ai_parser.py#L57-L66), [`test_unipercept.py`](../../../backend/tests/test_unipercept.py#L652-L878), [`test_ensemble_math.py`](../../../backend/tests/test_ensemble_math.py#L116-L132), [`test_critique_score_normalization.py`](../../../backend/tests/test_critique_score_normalization.py#L330-L394)
  - **원인 및 조치**: Devil's Advocate 교차 검증 반례를 반영해 ① `unipercept_runtime.py` `_load_optional_aux_components`·`_load_fallback_unipercept`에서 `AutoTokenizer`를 `AutoModel`보다 선행 로드하고 실패/`None` 시 `RuntimeError`를 즉시 전파(28GB 이중 할당 차단, `AutoProcessor`만 선택 유지), ② `unipercept_adapter.py` `compute_official_vr_score`에서 `model is None or tokenizer is None` 시 `RuntimeError` 발생 및 `_run_vr_forward_pass` `try...finally` 텐서/MPS 캐시 해제 보강, `_compute_single_vr_domain_score`·`_run_vr_domains`·`generate_vr_scores`에서 `NonFiniteScoreError(RuntimeError)`(`ValueError` 404 오인 차단)로 `NaN`/`Inf`/`bool`/`None` 즉시 실패 전파, 단일(1/3) 일반 예외만 `70.0` 부분 폴백 허용하고 과반/전면(>=2/3) 실패 시 2번째 실패에서 즉시 `RuntimeError` 발생으로 `ChatService` Gemma 4 자율 폴백 복구, ③ `scoring.py` `_validate_finite_score`/`_coerce_finite_optic`으로 `NaN`/`Inf`/`bool` 점수 `ValueError` 차단 및 비유한 EXIF Mode D 폴백 적용, `critique_db_helpers.py` `_coerce_score_float`·`ai_parser.py` `_extract_float_score`에 `math.isfinite()` 가드로 DB 오염 및 `JSONResponse` 500 크래시 차단(`TC-CRT-20`).
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/test_unipercept.py backend/tests/test_ensemble_math.py backend/tests/test_critique_score_normalization.py -v` (`42 passed`), `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`222 passed`)

### [DEFECT-09] `load_unipercept_components()` 전역 HF 캐시 폴더 존재만으로 `local_files_only=True` 강제 → 미캐시 UniPercept 영구 로드 실패
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`unipercept_runtime.py`](../../../backend/app/services/unipercept_runtime.py#L76-L129), [`test_unipercept.py`](../../../backend/tests/test_unipercept.py#L881-L1035)
  - **원인 및 조치**: 전역 `~/.cache/huggingface/hub` 존재 여부 검사를 제거하고 `_has_cached_model_snapshot()`에서 `is_local_path` 또는 지연 임포트한 `huggingface_hub.try_to_load_from_cache(model_id, "config.json")`의 문자열 경로 실존 여부(`_CACHED_NO_EXIST` 배제)로만 `local_files_only=True`를 결정하도록 교정함. 또한 `_load_components_with_kwargs()`로 1차/폴백 로드를 통합하고, 원격 `repo_id`(`not is_local_path`)에서 불완전 로컬 캐시(`local_files_only=True`) 로드가 실패할 경우 `extra_kwargs={}` 원격 다운로드로 자동 재시도해 영구 열화를 방지함(`TC-CRT-21`).
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/test_unipercept.py backend/tests/test_refactor_06_hygiene.py -v` (`27 passed`), `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`224 passed`)

### [DEFECT-10] A4 PDF 내보내기 "통합 한 줄 총평" 영구 누락 및 코드 블록 흑백 역전(`#111827` on `#09090b`)
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정/신설 파일**: [`critiquePrintTemplate.ts`](../../../src/utils/critiquePrintTemplate.ts#L113-L296), [`critiqueExporter.ts`](../../../src/utils/critiqueExporter.ts#L117-L166), [`critiqueMarkdownParser.ts`](../../../src/utils/critiqueMarkdownParser.ts#L237-L243), [`useCritiqueDocumentModal.ts`](../../../src/hooks/useCritiqueDocumentModal.ts#L205-L214), [`CritiqueBlockItem.tsx`](../../../src/components/critique/CritiqueBlockItem.tsx#L194-L203), [`CritiqueDocumentModal.tsx`](../../../src/components/critique/CritiqueDocumentModal.tsx#L27-L38), [`critiqueExportTemplate.test.mjs`](../../../tests/frontend/critiqueExportTemplate.test.mjs)
  - **원인 및 조치**: `CritiqueDocumentArticle`가 `hideExecutiveSummary`로 `#critique-rendered-body`에서 총평을 제거한 뒤 `generatePrintHtml`에 총평 슬롯이 없어 PDF에서 누락되던 결함에 대해, `generatePrintHtml`에 `summary?: string | null` 파라미터와 `escapeHtml(trimmedSummary)` 기반 `.executive-summary` 매스트헤드 블록(`buildExecutiveSummaryHtml`)을 신설하고 `useCritiqueDocumentModal`의 `mastheadSummary.summary` 전달 및 `exportCritiqueToPdf` 미전달 시 `extractExecutiveSummary(critiqueText)` 폴백 추출을 연동해 DOM XSS 차단과 함께 총평 출력을 복원함. 또한 `CritiqueBlockItem`의 `code_block` 래퍼에 명시적 `critique-code-block` 클래스를 부여해 `html2canvas` 환경의 `:has()` 미지원 위험을 제거하고, `PRINT_REPORT_CSS` 및 `CritiqueDocumentModal` `@media print`에 `.critique-code-block`(`#f3f4f6 !important` 배경·`#e5e7eb !important` 테두리·`#111827 !important` 텍스트) 및 `pre` 다크 잉크 규칙을 분리 적용해 흑백 역전을 차단함(`TC-CRT-22`).
  - **회귀 테스트 결과**: `node --test tests/frontend/critiqueExportTemplate.test.mjs` (`4 passed`), `node --test tests/frontend/*.test.mjs` (`55 passed`), `npx tsc --noEmit && npm run build` (`PASS`)

### [DEFECT-11] `usePhotoDetail` 단일 `AbortController` 공유로 다중 비평 자가 중단/오취소 + `CritiqueView` 삭제 캐시 미무효화 + `list_critiques([])` 필터 무시
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정/신설 파일**: [`critiqueRequestHelpers.ts`](../../../src/utils/critiqueRequestHelpers.ts), [`critiqueStatusHelpers.ts`](../../../src/utils/critiqueStatusHelpers.ts#L20-L243), [`usePhotoDetail.ts`](../../../src/hooks/usePhotoDetail.ts#L45-L290), [`useAppStore.ts`](../../../src/store/useAppStore.ts#L258-L273), [`CritiqueErrorBanner.tsx`](../../../src/components/critique/CritiqueErrorBanner.tsx), [`PhotoCritiqueView.tsx`](../../../src/components/detail/PhotoCritiqueView.tsx#L25-L160), [`DetailPanel.tsx`](../../../src/components/DetailPanel.tsx#L25-L240), [`CritiqueView.tsx`](../../../src/components/CritiqueView.tsx#L35-L42), [`photo_repository.py`](../../../backend/app/repositories/photo_repository.py#L447-L457), [`critiqueDetailLifecycle.test.mjs`](../../../tests/frontend/critiqueDetailLifecycle.test.mjs), [`test_critique_repository_and_api.py`](../../../backend/tests/test_critique_repository_and_api.py#L478-L505)
  - **원인 및 조치**: Devil's Advocate 교차 검증 반례를 반영해 ① `critiqueRequestHelpers.ts`를 신설하고 공유 `activeCritiqueAbortControllers`(`Map<string, AbortController>`)·`timersByPhoto` Map·`controllersByPhoto.get(photoId) === abortController` 세대 소유권 가드·`useAppStore.getState().generatingCritiquePhotoIds` 동기 가드를 적용해 사진 A→B 비평 요청 시 자가 중단/오취소 및 `GlobalCritiqueToast` 취소 직후 재시도 상태 파괴를 원천 차단함, ② `critiqueErrors: Record<string, string>`와 `CritiqueErrorBanner.tsx`를 분리해 실패 문구의 `critique` 본문 오염을 제거하고 시작/성공/취소/삭제/절전 복귀 시 해당 `photoId` 에러를 정리함(`usePhotoDetail.ts` 300줄·`PhotoCritiqueView.tsx` 285줄 유지), ③ `clearPhotoDetailCritiqueCache`로 `CritiqueView`·`usePhotoDetail` 삭제 시 `['photoDetail', photoId]` 캐시를 즉시 `null` 패치 후 `['critiques']`·`['photoDetail', photoId]`·`['photos']`를 무효화하고, ④ `PhotoRepository.list_critiques`에서 `photo_ids is not None` 및 공백 제거 후 빈 목록 조기 `return []`를 적용해 빈 필터 시 전체 반환 결함을 교정함(`TC-CRT-23`).
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/test_critique_repository_and_api.py -v` (`13 passed`), `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`225 passed`), `node --test tests/frontend/*.test.mjs` (`60 passed`), `npx tsc --noEmit && npm run build` (`PASS`)

---

## 🧐 4. 코드 품질 감사 리포트 (Audit & Refactoring Logs)

### [REFACTOR-01] `CritiqueDocumentModal.tsx` 및 비평 UI 거대 컴포넌트 SRP 모듈 분할
- **현재 상태**: 🟢 RESOLVED — `critiqueParser.tsx`, `critiqueExporter.ts`, `useModalZoomPan.ts` 등 13개 전문 서브 모듈로 분할하여 주요 비평 UI 경량화 완료

### [REFACTOR-02] 비평 추론 어댑터 내 Silent Fail(`except: pass`) 제거 및 장문 메서드 분리
- **현재 상태**: 🟢 RESOLVED — `chat_service.py`, `mlx_adapters.py`, `unipercept_adapter.py`의 빈 `except: pass` 로깅 보강 및 프롬프트/VQA 헬퍼 분리 완료

### [REFACTOR-03] 프론트엔드 비평 Polling 타이머 증식·빈 `catch` 제거, `ApiClient` 우회/타입(`any`) 및 캐시 키 버그 교정
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`useCritiqueStatusPolling.ts`](../../../src/hooks/useCritiqueStatusPolling.ts), [`activePhotoList.ts`](../../../src/utils/activePhotoList.ts), [`PhotoCritiqueView.tsx`](../../../src/components/detail/PhotoCritiqueView.tsx), [`GlobalCritiqueToast.tsx`](../../../src/components/critique/GlobalCritiqueToast.tsx), [`usePhotoDetail.ts`](../../../src/hooks/usePhotoDetail.ts), [`usePhotoDetailQuery.ts`](../../../src/hooks/usePhotoDetailQuery.ts), [`useAppStore.ts`](../../../src/store/useAppStore.ts#L223-L239), [`api.ts`](../../../src/services/api.ts), [`photo.ts`](../../../src/types/photo.ts#L56-L97), [`critique.ts`](../../../src/types/critique.ts#L54-L63), [`CritiqueView.tsx`](../../../src/components/CritiqueView.tsx#L52-L64)
  - **원인 및 조치**: ① `useCritiqueStatusPolling` 훅을 신설해 `PhotoCritiqueView`(288줄)와 `GlobalCritiqueToast`(212줄)의 중복 Polling을 일원화하고 `inFlight`·`clearScheduledTimer`·`document.visibilityState === 'hidden'` 가드로 `focus`/`visibilitychange` 타이머 증식을 차단함, ② `clearJobTimerRef`/`dismissTimerRef` 및 `generatingCritiquePhotoIds` 확인으로 3.5s/4s 토스트 자동 닫힘 재분석 레이스를 차단함, ③ `activePhotoList.ts`의 `getActivePhotoList`로 `queryKey: ['critiques']` 접두어·최신 `dataUpdatedAt` 조회를 적용하고 `usePhotoDetail`↔`usePhotoDetailQuery` 순환 참조 및 `PhotoDetail`·`api.ts` 비평 `Promise<any>`·`useAppStore.cancelActiveCritique` 직접 `fetch`·빈 `catch` 3곳을 모두 해소함(`usePhotoDetail.ts` 285줄·`PhotoCritiqueView.tsx` 288줄 경량화).
  - **회귀 테스트 결과**: `npx tsc --noEmit && npm run build` (`PASS`), `./venv/bin/pytest backend/tests/test_critique_repository_and_api.py backend/tests/test_critique_cancellation.py -q` (샌드박스 비-MPS no-op 호환, `24 passed`)

### [REFACTOR-04] `CritiqueDocumentModal` Hooks 순서 위반 런타임 크래시·전역 키 가로채기 및 PDF XSS/인라인 색상 역전 교정
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`CritiqueDocumentModal.tsx`](../../../src/components/critique/CritiqueDocumentModal.tsx#L82-L165), [`CritiqueDocumentModal.tsx`](../../../src/components/critique/CritiqueDocumentModal.tsx#L371-L395), [`critiqueExporter.ts`](../../../src/utils/critiqueExporter.ts#L22-L34), [`critiqueExporter.ts`](../../../src/utils/critiqueExporter.ts#L202-L345), [`critiqueExporter.ts`](../../../src/utils/critiqueExporter.ts#L497-L500)
  - **원인 및 조치**: ① `CritiqueDocumentModal.tsx`에서 `critiqueText` 및 `mastheadData = useMemo(...)`를 조건부 `if (!critiqueDocumentPhotoId) return null;` 위로 이동하여 모달 오픈 시 Rules of Hooks 위반 런타임 크래시를 100% 해소하고, `critiqueDocumentPhotoId` 변경 시 `imgError`·복사·내보내기·줌/패닝(`handleResetZoom`) 상태를 초기화하는 `useEffect`를 추가하며, 전역 `keydown`(`Escape`/`Cmd+W`) 리스너는 `if (!critiqueDocumentPhotoId && !isPopout) return;` 가드로 활성 상태에서만 등록되도록 교정, ② `critiqueExporter.ts`에 `escapeHtml()` 헬퍼를 도입하여 `generatePrintHtml`의 파일명·날짜·이미지 URL·EXIF 메타데이터·점수 및 `exportCritiqueToPdf` 폴백 본문을 전수 이스케이프해 DOM XSS를 차단하고, `.focal-pdf-report-container .critique-body`(및 모달 `@media print`) 하위에 다크 테마 인라인 텍스트 색상(`#fff`, `#f4f4f5`, `#e4e4e7`, `#d4d4d8`)을 덮어쓰는 고대비 다크 잉크 컬러(`#111827`, `#374151` `!important`)와 `button { display: none !important; }`를 적용하여 PDF 가독성 및 인쇄 무결성 확보.
  - **회귀 테스트 결과**: `npx tsc --noEmit && npm run build` (`PASS`), `./venv/bin/pytest backend/tests/ -v` (`118 passed`) (`PASS`)

### [REFACTOR-05] 메타데이터 수정 시 비평 필드 유실·삭제 후 좀비 상태 부활·취소 스레드 경계 수정 및 `PhotoRepository` 캡슐화
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`models.py`](../../../backend/app/models.py#L80-L169), [`photos.py`](../../../backend/app/api/photos.py#L125-L148), [`chat.py`](../../../backend/app/api/chat.py#L89-L98), [`chat_service.py`](../../../backend/app/services/chat_service.py#L4-L30), [`chat_service.py`](../../../backend/app/services/chat_service.py#L84-L154), [`chat_service.py`](../../../backend/app/services/chat_service.py#L390-L410), [`critique_status.py`](../../../backend/app/services/critique_status.py#L55-L80), [`photo_repository.py`](../../../backend/app/repositories/photo_repository.py#L160-L270), [`photo.py`](../../../backend/app/services/photo.py#L202-L207), [`test_api_photos.py`](../../../backend/tests/test_api_photos.py#L33-L84), [`test_critique_repository_and_api.py`](../../../backend/tests/test_critique_repository_and_api.py#L304-L344), [`test_critique_cancellation.py`](../../../backend/tests/test_critique_cancellation.py#L187-L241)
  - **원인 및 조치**: ① `models.AIAnalysis`에 `to_dict()` 및 `empty_dict()` 직렬화 헬퍼를 도입하고 `patch_photo_metadata`(`PATCH /api/photos/{id}/metadata`)에서 이를 사용해 캡션/태그 수정 시 `critique`, `critique_en` 및 4종 평점(`overall_score`, `iaa_score`, `iqa_score`, `ista_score`), `critique_updated_at` 전체 11개 필드가 유실 없이 보존 반환되도록 수정, ② `delete_photo_critique`(`DELETE /api/chat/critique/{photo_id}`)에서 DB 비평 초기화 직후 `critique_status_manager.clear(photo_id)`를 호출하여 인메모리 캐시에서 삭제된 비평이 좀비 상태로 부활하는 결함 차단, ③ `ChatService._cancel_task_threadsafe`를 도입하여 워커 스레드에서 `cancel_critique` 호출 시 실행 중인 이벤트 루프가 있으면 `loop.call_soon_threadsafe(task.cancel)`로 스레드 경계 안전하게 취소를 스케줄링하고 `MagicMock`이나 비실행 루프에서는 `task.cancel()`로 안전 폴백 처리, ④ `PhotoRepository`에 `get_ai_analysis`, `update_caption_and_tags`, `upsert_critique`, `list_critiques(sort_by=..., photo_ids=...)`를 캡슐화하여 `ChatService`, `CritiqueStatusManager`, `services/photo.py`의 직접 ORM 쿼리 우회를 제거.
  - **회귀 테스트 결과**: `./venv/bin/pytest backend/tests/ -v` (`119 passed`), `npx tsc --noEmit && npm run build` (`PASS`)

### [REFACTOR-06] UniPercept Eager Import(Rule 2.5)·추론 예외 삼킴(폴백 무력화/DB 오염)·RAW 저해상도 디코딩 및 `GPU_LOCK`/메모리 누수 교정
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`image.py`](../../../backend/app/utils/image.py#L13-L87), [`unipercept_utils.py`](../../../backend/app/services/unipercept_utils.py#L1-L60), [`unipercept_adapter.py`](../../../backend/app/services/unipercept_adapter.py#L1-L1212), [`mlx_adapters.py`](../../../backend/app/services/mlx_adapters.py#L235-L515), [`chat_service.py`](../../../backend/app/services/chat_service.py#L205-L445), [`critique_status.py`](../../../backend/app/services/critique_status.py#L8-L125), [`test_refactor_06_hygiene.py`](../../../backend/tests/test_refactor_06_hygiene.py#L1-L170)
  - **원인 및 조치**: ① `unipercept_utils.py` 및 `unipercept_adapter.py`에서 `torch`, `torchvision`, `transformers` 상단 Eager Import를 제거하고 `_LazyTorchProxy` 및 `patch_transformers_tied_weights()`를 도입하여 서버 부팅 지연 원천 차단(Rule 2.5), UniPercept 체크포인트 탐색 경로에 하드코딩된 경로 대신 `config.CONFIG_DIR` 격리 적용(Rule 2.6), ② `GemmaAdapter` 추론 메서드(`generate_deep_critique`, `_execute_perceptual_critique_generation`, `generate_critique_summary`) 및 `generate_perceptual_anchor_vqa`에서 실패 시 에러 안내 문자열을 반환하여 DB에 정상 비평(`completed`)으로 오염 저장되던 Silent Fail을 제거하고 예외를 명시적으로 `raise`하여 `ChatService`의 `status="error"` 전이 및 ADR-05 자율 비평 폴백(`TC-CRT-13`) 정상 보장, ③ `load_pil_image`에 `min_dimension` 인자를 추가하고 `_RAW_DECODE_SEMAPHORE = threading.Semaphore(MAX_CONCURRENT_DECODES=3)`로 동시 RAW 디코딩 메모리 폭증을 차단하며(Rule 2.3), `GemmaAdapter` 내부의 CPU RAW 디코딩을 `GPU_LOCK` 외부로 분리(Rule 2.4), `generate_full_ensemble_critique`에서 1024px 고해상도 디코딩 이미지를 1회 생성하여 VR 채점과 VQA 지각 앵커 간 공유 및 `ChatService` Gemma 연계 시 재디코딩 낭비 해소, ④ `ChatService.generate_photo_critique`에 `task.add_done_callback(_cleanup_task)`를 등록하여 클라이언트 슬립/연결 해제 시 `_critique_tasks` 고아 누수를 원천 방지하고 `CritiqueStatusManager`에 `max_history=100` 및 완료/취소 상태 선별 축출 정책을 적용해 인메모리 누수 차단.
  - **회귀 테스트 결과**: `./venv/bin/pytest backend/tests/ -v` (`125 passed`), `npx tsc --noEmit && npm run build` (`PASS`)

### [REFACTOR-07] 허수 단위 테스트(`test_ensemble_math.py`, `TC-CRT-12/13`) 프로덕션 실검증 전환 및 `/api/chat/*` 라우트 커버리지 보강
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`test_ensemble_math.py`](../../../backend/tests/test_ensemble_math.py#L1-L105), [`test_unipercept.py`](../../../backend/tests/test_unipercept.py#L1-L550), [`test_critique_repository_and_api.py`](../../../backend/tests/test_critique_repository_and_api.py#L340-L460), [`conftest.py`](../../../backend/tests/conftest.py#L64-L70)
  - **원인 및 조치**: ① `test_ensemble_math.py`에서 자체 로컬 함수를 전면 제거하고 실제 프로덕션 모듈인 `services.scoring`의 4대 광학 가중치 모드(`resolve_perceptual_weights`), 미학 보너스 공식(`calculate_aesthetic_bonus`), 융합/클램핑(`calculate_overall_vr_score`)을 100% 실검증하도록 개편, ② `test_unipercept.py`의 `app.services.*` 임포트를 `services.*`로 일원화하고, `TC-CRT-12`를 실제 `GemmaAdapter.generate_perceptual_critique` 메서드 및 토크나이저/생성기 파이프라인 실실행으로 개편, `TC-CRT-13`은 상위 파이프라인 통째 모킹을 걷어내고 `UniPerceptAdapter.generate_full_ensemble_critique` 실행 중 VQA 실패 시 예외 전파 및 `_execute_gemma_critique_pipeline` 자동 폴백 흐름을 실검증, ③ `test_critique_repository_and_api.py`에 `POST /api/chat/critique`(200/404), `GET /api/chat/critique/status/{id}`, `POST /api/chat/critique-summary`(200/400) 3대 엔드포인트의 통합 호출 및 응답 스키마 실검증 추가.
  - **회귀 테스트 결과**: `./venv/bin/pytest backend/tests/ -v` (`132 passed`), `npx tsc --noEmit && npm run build` (`PASS`)

### [REFACTOR-08] ADR-05 레거시 코드·비대 파일 경량화, Headless MPS Segfault 방어 및 프로그레스/`ScoringGuideModal` 보강
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정/신설 파일**: [`base_model.py`](../../../backend/app/services/base_model.py), [`critique_prompts.py`](../../../backend/app/services/critique_prompts.py), [`ai_parser.py`](../../../backend/app/services/ai_parser.py), [`siglip_adapter.py`](../../../backend/app/services/siglip_adapter.py), [`mlx_adapters.py`](../../../backend/app/services/mlx_adapters.py), [`unipercept_runtime.py`](../../../backend/app/services/unipercept_runtime.py), [`unipercept_adapter.py`](../../../backend/app/services/unipercept_adapter.py), [`critique_db_helpers.py`](../../../backend/app/services/critique_db_helpers.py), [`chat_service.py`](../../../backend/app/services/chat_service.py), [`critique_status.py`](../../../backend/app/services/critique_status.py), [`database.py`](../../../backend/app/database.py), [`conftest.py`](../../../backend/tests/conftest.py), [`test_mps_guard.py`](../../../backend/tests/test_mps_guard.py), [`test_unipercept.py`](../../../backend/tests/test_unipercept.py), [`critiquePrintTemplate.ts`](../../../src/utils/critiquePrintTemplate.ts), [`critiqueExportHelpers.ts`](../../../src/utils/critiqueExportHelpers.ts), [`critiqueExporter.ts`](../../../src/utils/critiqueExporter.ts), [`critiqueMarkdownParser.ts`](../../../src/utils/critiqueMarkdownParser.ts), [`critiqueParser.tsx`](../../../src/utils/critiqueParser.tsx), [`ScoringGuideContent.tsx`](../../../src/components/critique/ScoringGuideContent.tsx), [`ScoringGuideModal.tsx`](../../../src/components/critique/ScoringGuideModal.tsx), [`ScoreHudStrip.tsx`](../../../src/components/critique/ScoreHudStrip.tsx), [`CritiqueDocumentArticle.tsx`](../../../src/components/critique/CritiqueDocumentArticle.tsx), [`CritiqueProgressWidget.tsx`](../../../src/components/critique/CritiqueProgressWidget.tsx), [`GlobalCritiqueToast.tsx`](../../../src/components/critique/GlobalCritiqueToast.tsx), [`CritiqueCardHeader.tsx`](../../../src/components/critique/CritiqueCardHeader.tsx), [`CritiqueCard.tsx`](../../../src/components/critique/CritiqueCard.tsx), [`CritiqueToolbarExportMenu.tsx`](../../../src/components/critique/CritiqueToolbarExportMenu.tsx), [`CritiqueDocumentToolbar.tsx`](../../../src/components/critique/CritiqueDocumentToolbar.tsx), [`useCritiqueDocumentModal.ts`](../../../src/hooks/useCritiqueDocumentModal.ts), [`CritiqueDocumentModal.tsx`](../../../src/components/critique/CritiqueDocumentModal.tsx)
  - **원인 및 조치**: ① `base_model.py`에 `clear_mps_cache(synchronize=False)`(`torch.backends.mps.is_available()` 가드) 및 `clear_mlx_cache()`를 신설해 `base_model.py`·`unipercept_adapter.py`·`mlx_adapters.py`·`chat_service.py` 전역을 일원화하고 `conftest.py`에 `__spec__` 포함 헤드리스 `mlx`/`mlx_vlm` 스텁과 `test_mps_guard.py` 5종을 보강해 비-MPS Segfault를 원천 차단함(기존 모킹 계약 100% 호환), ② `chat_service.py` `MagicMock` 분기·인자 순서 역전 버그 및 `unipercept_adapter.py` 중복 `_release_model_for_request` 호출·폐기된 2단계 번역/3-Way VQA/사문화 파서를 제거하고 `critique_prompts.py`·`siglip_adapter.py`·`unipercept_runtime.py`·`critique_db_helpers.py`로 SRP 분할(수정/신설 백엔드 11개 파일 함수 `<=30줄`·`data/info/temp/res`·`except: pass` 0건), ③ `critiqueExporter.ts`·`CritiqueDocumentModal.tsx`·`ScoringGuideModal.tsx`·`critiqueParser.tsx`·`CritiqueDocumentToolbar.tsx`·`CritiqueCard.tsx`를 모두 300줄 이하(`<= 298줄`)로 분할하고 `CritiqueProgressWidget`/`GlobalCritiqueToast`/`unipercept_adapter`의 `15%->10%` 역행 및 `[1/6]` 라벨 교정, `ScoreHudStrip`/`CritiqueDocumentArticle` 점수 가이드 버튼 연결 및 `ScoringGuideModal` `createPortal`·캡처 단계 `Escape` 격리·`'얕은 심도'` 오탈자 수정을 완료함.
  - **회귀 테스트 결과**: `./venv/bin/pytest backend/tests/ -q` (`151 passed`), `./venv/bin/pytest backend/tests/test_mps_guard.py backend/tests/test_unipercept.py backend/tests/test_critique_cancellation.py backend/tests/test_refactor_06_hygiene.py -v` (`37 passed`), `npx tsc --noEmit && npm run build` (`PASS`), `check_wiki_health.py docs` (`exit 0`)
