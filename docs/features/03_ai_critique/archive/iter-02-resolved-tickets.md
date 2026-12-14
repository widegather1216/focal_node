> 🧭 [Master Hub](../../../README.md) / [03_ai_critique](../README.md) / [QA](../verification.md) / **Archive: Iter 02**

# 📦 [Archive: Iter 02] 03_ai_critique Resolved Tickets (`DEFECT-12~17`, `REFACTOR-09~14`)

> ADR-06 2차 이터레이션 Sign-Off 완료 시점(`2026-12-13`)까지 해결(`🟢 RESOLVED`)된 결함 및 리팩토링 티켓의 상세 해결 내역 아카이브입니다.

---

## 🚨 1. 결함 해결 상세 내역 (`DEFECT-12` ~ `DEFECT-17`)

### [DEFECT-12] 재분석("다시 분석")·재시도 시 `reset()` DB 폴백 공백 + 선행 폴링 레이스로 400ms 폴링 영구 중단 및 토스트 중단 불가
- **현재 상태**: 🟢 RESOLVED — `critique_status.py` `start_run()` 분리, `_load_photo_metadata_or_clear` 404 격리, `ActiveCritiqueJob.runKey`·`isCritiquePostPending`·`createCritiqueStatusPoller` 인과 장벽 적용 (`TC-CRT-31`, `pytest` 277 / `node --test` 123 passed)

### [DEFECT-13] `acquire_gpu_excluding_peer` 15초 하드 타임아웃으로 정상 동시 실행(>15s) 시 500 크래시 및 UniPercept → Gemma-only 사일런트 강등
- **현재 상태**: 🟢 RESOLVED — `base_model.py` `timeout_seconds=None`·50ms 슬라이스 락/취소 체크·`_state_cond`/`_peer_waiters` 양보 및 `GemmaAdapter` 비-GPU 전/후처리 외부 이전 적용 (`TC-CRT-32`, `pytest` 283 passed)

### [DEFECT-14] `GPU_LOCK` 미보유 상태에서 `torch.mps.synchronize()`/`empty_cache()`/`mx.clear_cache()` 동시 호출 (Metal 직렬화 위반)
- **현재 상태**: 🟢 RESOLVED — `chat_service.py` `_clear_device_caches()`, `unipercept_adapter.py`, `mlx_adapters.py`의 모든 MPS/MLX 캐시 정리를 `with GPU_LOCK:` 내부로 직렬화 (`TC-CRT-33`, `pytest` 284 passed)

### [DEFECT-15] Gemma 4 빈 출력 시 스코어보드 헤더 강제 전치로 `raw_en`/`critique_draft` 폴백 및 빈 비평 가드 무력화
- **현재 상태**: 🟢 RESOLVED — `_execute_perceptual_critique_generation`·`_run_gemma_perceptual_stage` 빈 출력 가드 및 `_execute_document_structuring_generation` `len(output) <= 30` 보존 가드 적용 (`TC-CRT-34`, `pytest` 286 passed)

### [DEFECT-16] UniPercept 중도 실패 후 Gemma 4 단독 폴백 시 가짜 `70.0` 및 폐기된 `live_scores`가 `completed`까지 잔류 오염
- **현재 상태**: 🟢 RESOLVED — `_run_vr_domains` 실패 임계치 선검사·가짜 `70.0` `live_scores` 발행 차단 및 Gemma 폴백/완료 `live_scores=None` 초기화 적용 (`TC-CRT-35`, `pytest` 288 passed)

### [DEFECT-17] 추론 중 `ValueError`가 `except ValueError: raise`로 빠져 `status="error"`·강제 언로드 누락 및 52.5초 좀비 복구 폴링 유발
- **현재 상태**: 🟢 RESOLVED — `PhotoNotFoundError(ValueError)` 신설 및 `_run_critique_pipeline`·`chat.py` `get_photo_critique` 404 분기 한정으로 추론 `ValueError` HTTP `500`·`status="error"` 교정 (`TC-CRT-36`, `pytest` 289 passed)

---

## 🧐 2. 클린코드 리팩토링 해결 상세 내역 (`REFACTOR-09` ~ `REFACTOR-14`)

### [REFACTOR-09] 프론트엔드 재분석 시 스탈 폴링 상태 플래시·`photoId` 전환 오폴링 및 토스트 `progress` 비유한/초과 가드 누락 교정
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`PhotoCritiqueView.tsx`](../../../../src/components/detail/PhotoCritiqueView.tsx#L88-L103) · [`useCritiqueStatusPolling.ts`](../../../../src/hooks/useCritiqueStatusPolling.ts#L148-L228) · [`critiqueStatusHelpers.ts :: normalizeCritiqueProgress, resolveCritiqueToastViewState`](../../../../src/utils/critiqueStatusHelpers.ts#L35-L275)
  - **원인 및 조치**: `PhotoCritiqueView`가 `activeCritiqueJob.runKey`를 `photoId` 일치 조건부로 읽어 `useCritiqueStatusPolling`에 전달하고, `useCritiqueStatusPolling`이 `!enabled || !photoId` 시 `setStatusEntry(null)`·`pollerKeyRef.current = null`로 직전 완료 스탈 플래시를 차단하며, `prevInFlightRef`(`{ key, inFlight }`) 및 `pollerKeyRef.current === activeKey` 가드로 `photoId` 전환(`A->B`)·`isRequestInFlight` 해제 중첩 시 오폴링/누락을 방지함. 또한 `normalizeCritiqueProgress` 공유 헬퍼로 `Number.isFinite` 및 `0..100` 정수 클램핑을 적용해 `NaN`/`Infinity`/음수/`>100` 방어.
  - **회귀 테스트 결과**: `node --test tests/frontend/*.test.mjs` (`126 passed`, [`critiqueStatusAndToast.test.mjs`](../../../../tests/frontend/critiqueStatusAndToast.test.mjs) `REFACTOR-09.1` · [`critiqueTelemetryUi.test.mjs`](../../../../tests/frontend/critiqueTelemetryUi.test.mjs) `REFACTOR-09.2~09.3` Red ➔ Green) · `npx tsc --noEmit && npm run build` (`PASS`) · `src/` `any` (`0건`) · `pytest` (`289 passed`)

### [REFACTOR-10] 토스트 중복 400ms 폴링·정리 타이머 경합(`3500ms` vs `4000ms`), `AnimatePresence` exit 무효화, `api.getCritiqueStatus` 인코딩/`AbortSignal` 및 삭제 오류 미노출 정비
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`GlobalCritiqueToast.tsx`](../../../../src/components/critique/GlobalCritiqueToast.tsx#L171-L288) · [`critiqueRequestHelpers.ts`](../../../../src/utils/critiqueRequestHelpers.ts#L1-L445) · [`useCritiqueStatusPolling.ts`](../../../../src/hooks/useCritiqueStatusPolling.ts#L23-L270) · [`api.ts :: getCritiqueStatus`](../../../../src/services/api.ts#L324-L334) · [`critiqueSlice.ts`](../../../../src/store/slices/critiqueSlice.ts#L42-L60) · [`usePhotoDetail.ts`](../../../../src/hooks/usePhotoDetail.ts#L195-L246) · [`CritiqueView.tsx`](../../../../src/components/CritiqueView.tsx#L35-L140)
  - **원인 및 조치**: `GlobalCritiqueToast` 폴링을 `Boolean(activeJobPhotoId && !isDetailOpen)`로 게이팅하고 `useCritiqueStatusPolling`의 `runKey` 기반 `cachedStatusByRunKey` 공유로 패널 닫힘 직후 `5%` 가짜 플래시·중복 폴링을 제거했으며, `<AnimatePresence>` 내부 조건부 렌더링(`key` 포함)과 `CritiqueToastCard` 분리로 `exit` 애니메이션을 복원함. 또한 `activeCritiqueCleanupTimers` + `CRITIQUE_JOB_CLEANUP_DELAY_MS(4000ms)` + `scheduleOwnedPhotoJobCleanupTimer`/`isOwnedCritiqueJob`으로 `3500ms` vs `4000ms` 경합 및 `runKey` 소유권 위반을 일원화 해소하고, `api.getCritiqueStatus`에 `encodeURIComponent(photoId)`·`AbortSignal`(폴러 `stop()` 중단 연동)을 적용하며, `executeCritiqueDeletion`(`onSetError`) 및 `CritiqueView`(`deleteError` + `CritiqueErrorBanner`)로 삭제 오류를 UI에 노출함.
  - **회귀 테스트 결과**: `node --test tests/frontend/*.test.mjs` (`130 passed`, [`critiqueTelemetryUi.test.mjs`](../../../../tests/frontend/critiqueTelemetryUi.test.mjs) `REFACTOR-10.1~10.2` · [`critiqueDetailLifecycle.test.mjs`](../../../../tests/frontend/critiqueDetailLifecycle.test.mjs) `REFACTOR-10.4~10.5` Red ➔ Green) · `npx tsc --noEmit && npm run build` (`PASS`) · `src/` `any` (`0건`) · `pytest` (`289 passed`)

### [REFACTOR-11] 백엔드 텔레메트리·DB 헬퍼·런타임 방어코딩(`except TypeError: pass`, 비유한 점수, `"Z"` UTC 파싱, `low_cpu_mem_usage`, `HF_HUB_CACHE`, `BaseKeepAliveModel` 언로드) 보강
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`critique_telemetry.py :: _resolve_tqdm_total, _TqdmTelemetryProxy.update`](../../../../backend/app/services/critique_telemetry.py#L259-L320) · [`schemas.py :: AIAnalysisSchema, CritiqueRequest, CritiqueResponse, CritiqueItemResponse, CritiqueStatusResponse`](../../../../backend/app/schemas.py#L60-L240) · [`critique_status.py :: _query_db_critique_fallback, CritiqueStatusManager`](../../../../backend/app/services/critique_status.py#L144-L387) · [`critique_db_helpers.py :: normalize_updated_at`](../../../../backend/app/services/critique_db_helpers.py#L74-L85) · [`base_model.py :: BaseKeepAliveModel`](../../../../backend/app/services/base_model.py#L158-L214) · [`unipercept_runtime.py :: _load_fallback_unipercept, _resolve_hf_hub_cache_dir, resolve_conversation_template`](../../../../backend/app/services/unipercept_runtime.py#L59-L206)
  - **원인 및 조치**: `_resolve_tqdm_total`의 `except TypeError: pass`를 `logger.debug`로 전환하고 `_TqdmTelemetryProxy.update`에 `math.isfinite(float(increment))` 선행 가드를 적용해 `NaN`/`Inf` 크래시를 차단함. `schemas.py` 4종 평점에 `allow_inf_nan=False` 및 `CritiqueRequest.engine` `Optional[Literal["unipercept", "gemma4", "gemma"]]` 제약을 적용하고 `CritiqueStatusManager`에 `max(1, max_history)`와 `update()`/`_query_db_critique_fallback()` `_sanitize_finite_float` 정제를 추가함. `normalize_updated_at`의 `"Z"`/`"z"` 접미사를 `"+00:00"`으로 정규화해 Python 3.10 UTC 파싱을 복구하고, `BaseKeepAliveModel._unload_model_locked`의 `_on_unload()` 예외 격리·`_keep_alive_loop` `try...finally` `timer_active=False` 보장(`GOTCHA-04` 준수) 및 `unipercept_runtime.py` 폴백 `low_cpu_mem_usage=True`·`HF_HUB_CACHE`/`HF_HOME` 기반 탐색을 적용함.
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`295 passed`, `REFACTOR-11` 6종 Red ➔ Green) · `node --test tests/frontend/*.test.mjs` (`130 passed`) · `npx tsc --noEmit && npm run build` (`PASS`)

### [REFACTOR-12] 백엔드 `engine_used`·빈 출력 계약 정합화 및 어댑터 수명주기·스코어보드 중복·장문 함수(`Rule 4.1`) 통합 리팩토링
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`chat_service.py`](../../../../backend/app/services/chat_service.py) · [`mlx_adapters.py`](../../../../backend/app/services/mlx_adapters.py) · [`unipercept_adapter.py`](../../../../backend/app/services/unipercept_adapter.py) · [`base_model.py`](../../../../backend/app/services/base_model.py) · [`critiqueScoreHelpers.ts`](../../../../src/utils/critiqueScoreHelpers.ts) · [`CritiqueContentRenderer.tsx`](../../../../src/components/critique/CritiqueContentRenderer.tsx) · [`PhotoCritiqueView.tsx`](../../../../src/components/detail/PhotoCritiqueView.tsx) · [`useCritiqueStatusPolling.ts`](../../../../src/hooks/useCritiqueStatusPolling.ts)
  - **원인 및 조치**: `chat_service.py`에서 `engine_outcome` 추적으로 `engine=None` ➔ `"unipercept"` 정규화 및 UniPercept→Gemma 폴백 시 `"gemma4"` 보고를 교정하고 `_build_scoreboard_header`를 제거해 `ai_parser.format_score_info_text`로 통합함. `mlx_adapters.py` `generate_deep_critique` 빈 출력 `RuntimeError` 차단 및 `_finalize_stream_telemetry` 공백 출력 EMA 스킵 가드를 추가함. `BaseKeepAliveModel`에 `_acquire_with_peer_exclusion`/`_release_request_slot`을 추출해 두 어댑터의 중복 수명주기 상태 머신을 통합하고(`GOTCHA-04`/`GOTCHA-13` 및 기존 메서드 시그니처 보존), 백엔드 4개 파일 장문/고중첩 함수를 `Rule 4.1` 기준으로 분할함. 프론트엔드는 `critiqueScoreHelpers.ts :: resolveCritiqueScores, resolveCritiqueEnglishText`로 4종 점수 정규화를 일원화하고 `PhotoCritiqueView`·`useCritiqueStatusPolling`을 소형 헬퍼로 분할함.
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`298 passed`, [`test_refactor_12_critique_cleanup.py`](../../../../backend/tests/test_refactor_12_critique_cleanup.py) Red ➔ Green) · `node --test tests/frontend/*.test.mjs` (`132 passed`, [`critiqueScoreHelpers.test.mjs`](../../../../tests/frontend/critiqueScoreHelpers.test.mjs) Red ➔ Green) · `npx tsc --noEmit && npm run build` (`PASS`) · `src/` `any` (`0건`)

### [REFACTOR-13] 비평 백엔드·프론트엔드 단위 테스트 실효성 보강(데드 스파이·과모킹 해소 및 정적 문자열 검사 실실행 전환)
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`test_critique_cancellation.py`](../../../../backend/tests/test_critique_cancellation.py#L346-L1042) · [`test_critique_repository_and_api.py`](../../../../backend/tests/test_critique_repository_and_api.py#L593-L645) · [`critiqueTelemetryUi.test.mjs`](../../../../tests/frontend/critiqueTelemetryUi.test.mjs) · [`critiqueStatusAndToast.test.mjs`](../../../../tests/frontend/critiqueStatusAndToast.test.mjs) · [`critiqueDetailLifecycle.test.mjs`](../../../../tests/frontend/critiqueDetailLifecycle.test.mjs)
  - **원인 및 조치**: `test_critique_cancellation.py` `DEFECT-02` Case 3에 `PIL.Image.new("RGB", (8, 8))` 및 최소 텐서/임베딩 스텁을 적용해 실제 획득/해제/취소 언로드 본문을 실행·검증하고, `DEFECT-05`의 데드 헬퍼(`controlled_vr_score`/`guarded_vqa`/`vqa_router`) 제거·`worker1_resurrected`/`gemma_loads` 실단언을 완수함. 또한 `test_critique_repository_and_api.py`에 `"Z"` UTC 저장-조회 라운드트립 및 `POST /api/chat/critique` `engine=None`/생략 경계 테스트를 추가하고, 프론트엔드 3개 테스트 파일의 `.includes(...)` 정적 문자열 검사를 `PhotoCritiqueView`·`GlobalCritiqueToast`·`CritiqueView`·`DetailPanel`·`useCritiqueStatusPolling`·`usePhotoDetail`·`useAppStore` 실렌더/실훅 실행 및 `CritiqueProgressWidget` `NaN`/`Infinity`/`-10`/`150` `progress` SSR 경계 단언으로 전환함(`src/` 무변경).
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`299 passed`) · `node --test tests/frontend/*.test.mjs` (`132 passed`) · `npx tsc --noEmit && npm run build` (`PASS`) · `src/` `any` (`0건`)

### [REFACTOR-14] `03_ai_critique` 코드 위생(`res`/`err`/`e`/`k`/`v` 네이밍, 데드 프롭/플래그, CSS 디자인 토큰 일원화)
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`App.css`](../../../../src/App.css) · [`CritiqueProgressWidget.tsx`](../../../../src/components/critique/CritiqueProgressWidget.tsx) · [`GlobalCritiqueToast.tsx`](../../../../src/components/critique/GlobalCritiqueToast.tsx) · [`CritiqueErrorBanner.tsx`](../../../../src/components/critique/CritiqueErrorBanner.tsx) · [`PhotoCritiqueView.tsx`](../../../../src/components/detail/PhotoCritiqueView.tsx) · [`critiqueStatusHelpers.ts`](../../../../src/utils/critiqueStatusHelpers.ts) · [`api.ts`](../../../../src/services/api.ts) · [`unipercept_adapter.py`](../../../../backend/app/services/unipercept_adapter.py) · [`mlx_adapters.py`](../../../../backend/app/services/mlx_adapters.py) · [`test_adaptive_scoring.py`](../../../../backend/tests/test_adaptive_scoring.py) · [`test_critique_telemetry.py`](../../../../backend/tests/test_critique_telemetry.py) · [`test_critique_cancellation.py`](../../../../backend/tests/test_critique_cancellation.py) · [`test_unipercept.py`](../../../../backend/tests/test_unipercept.py) · [`critiqueTelemetryUi.test.mjs`](../../../../tests/frontend/critiqueTelemetryUi.test.mjs) · [`critiqueStatusAndToast.test.mjs`](../../../../tests/frontend/critiqueStatusAndToast.test.mjs)
  - **원인 및 조치**: `CritiqueProgressWidget`의 미사용 `photoId` 프롭을 호출처(`PhotoCritiqueView`, `critiqueTelemetryUi.test.mjs`)와 함께 제거하고 `normalizeCritiqueProgress`로 소수 `progress`를 정수 반올림함. `App.css`에 `--bg-track`·`--status-danger-light/text/subtle/border`·`--text-on-accent` 토큰을 추가해 `CritiqueProgressWidget`·`GlobalCritiqueToast`·`CritiqueErrorBanner`·`PhotoCritiqueView`·`critiqueStatusHelpers`의 하드코딩 색상을 CSS 변수로 일원화하고, `api.ts`(`res`/`err`→`response`/`errorMessage`)·`PhotoCritiqueView`(`e`→`event`)·`unipercept_adapter.py`(`{k: v}`→`{key: value}`) 네이밍을 정제함. `unipercept_adapter.py`의 데드 `_mock_vqa_mode`·미사용 `max_retries`·`not hasattr(self.model, "chat")` 파일 가드 우회를 제거하고 기존 테스트(`test_adaptive_scoring.py`, `test_critique_telemetry.py`, `test_critique_cancellation.py`)를 임시 파일 기반으로 정합화했으며, `mlx_adapters.py` 이중 `logger`+`print` 정리 및 비평 테스트 `critique_status_manager.clear()` 자동 정리를 보강함.
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`300 passed`) · `node --test tests/frontend/*.test.mjs` (`132 passed`) · `npx tsc --noEmit && npm run build` (`PASS`) · `src/` `any` (`0건`)
