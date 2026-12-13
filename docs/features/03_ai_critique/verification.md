> 🧭 [Master Hub](../../README.md) / [03_ai_critique](./README.md) / **QA** · [Arch](./architecture.md) · [Spec](./spec.md) · [ADR](./decisions.md)

# 🧪 [03_ai_critique] Verification & Ticket Logs

- **검증 상태**: `🟢 Sign-Off (전수 검증 & 클린코드 감사 완료 · Open 0건)`
- **인수 조건 통과율**: `36 / 36 (100%)`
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

### AC 6. 실측 모델 텔레메트리 기반 비평 진행률 추적 및 토큰 단위 즉시 중단 `[As-Is]`
* **Given:** 사용자가 사진 비평을 요청해 `UniPercept 14B` 및/또는 `Gemma 4 12B` 추론이 진행 중일 때,
* **When:** 프론트엔드가 `400ms` 주기로 `GET /api/chat/critique/status/{photo_id}`를 폴링하거나 사용자가 `[중단]` 버튼을 클릭하면,
* **Then:**
  1. `UniPercept` 가중치 적재(`loaded_items/total_items`), `vit_embeds` 1회 인코딩 공유, 3-Way VR 완료 점수(`live_scores`), VQA/Gemma `generated_tokens`·`tokens_per_sec`·`prompt_tokens`·`elapsed_sec`가 가짜 타이머 없이 실측 반영되어야 한다.
  2. `Gemma 4` 생성 중 백엔드 내부 버퍼의 섹션 헤더(`한 줄 총평` → `## 1.` → `## 2.` → `## 3.`) 감지 시 미완성 원문 텍스트 노출 없이 상태 문구만 즉시 전환되어야 한다.
  3. 로컬 EMA 기반 예상 토큰 수로 진행률(`%`)이 단조 보정되며, 취소 요청 시 `StoppingCriteria` 및 `stream_generate` 루프가 다음 토큰 직전에 즉시 중단되어야 한다.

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
| `TC-CRT-24` | Happy | `set_tqdm_hook` 기반 UniPercept 가중치 텐서 적재량(`loaded_items/total_items`) 실시간 보고 및 `finally` 이전 훅 원복 | `AC-06` | `PASS` | [`test_critique_telemetry.py`](../../../backend/tests/test_critique_telemetry.py) |
| `TC-CRT-25` | Happy | `vit_embeds` 1회 추출 공유, VR 3-Way(`IAA`/`IQA`/`ISTA`) `live_scores` 단계별 갱신 및 `finally` 텐서 해제 | `AC-06` | `PASS` | [`test_critique_telemetry.py`](../../../backend/tests/test_critique_telemetry.py) |
| `TC-CRT-26` | Happy | UniPercept VQA `BaseStreamer` 토큰 수/`tok/s` 쓰로틀링 갱신 및 `StoppingCriteria` 취소 시 즉시 중단 | `AC-06` | `PASS` | [`test_critique_telemetry.py`](../../../backend/tests/test_critique_telemetry.py) |
| `TC-CRT-27` | Happy | Gemma 4 `mlx_vlm.stream_generate` 토큰·속도 계측, 서버 사이드 4단계 섹션 마일스톤 전환(원문 미노출) 및 루프 즉시 중단 | `AC-06` | `PASS` | [`test_gemma_stream_telemetry.py`](../../../backend/tests/test_gemma_stream_telemetry.py) |
| `TC-CRT-28` | Boundary | 로컬 EMA 파일 미존재/손상 시 기본값(`220`/`1400`) 폴백 및 예상치 초과 시 상한 점근 클램핑(단조 증가) | `AC-06` | `PASS` | [`test_critique_telemetry.py`](../../../backend/tests/test_critique_telemetry.py) |
| `TC-CRT-29` | Happy | 프론트엔드 `400ms` 폴링, `CritiqueProgressWidget` 실측 텔레메트리/중간 점수 칩 렌더링 및 `GlobalCritiqueToast` 속도 요약 연동 | `AC-06` | `PASS` | [`critiqueTelemetryUi.test.mjs`](../../../tests/frontend/critiqueTelemetryUi.test.mjs) |
| `TC-CRT-30` | Negative | `engine="gemma4"` 단독 폴백 및 텔레메트리 필드 미포함 구응답 하위 호환 무오류 렌더링 | `AC-06` | `PASS` | [`critiqueTelemetryUi.test.mjs`](../../../tests/frontend/critiqueTelemetryUi.test.mjs) · [`test_gemma_stream_telemetry.py`](../../../backend/tests/test_gemma_stream_telemetry.py) |
| `TC-CRT-31` | Boundary | 재분석/재시도 시 `reset()` DB 폴백 공백 및 선행 폴링 레이스 차단 (`400ms` 폴링 유지·토스트 중단 정상) | `AC-06` | `PASS (Fixed in DEFECT-12)` | [`test_critique_status_telemetry.py`](../../../backend/tests/test_critique_status_telemetry.py#L344-L458) · [`critiqueTelemetryUi.test.mjs`](../../../tests/frontend/critiqueTelemetryUi.test.mjs#L423-L604) |
| `TC-CRT-32` | Boundary | 다중 비평·인덱싱·종합요약 동시 실행 시 15초 초과 피어 모델 대기 (`acquire_gpu_excluding_peer` 강등/500 차단) | `AC-01` | `PASS (Fixed in DEFECT-13)` | [`test_critique_cancellation.py`](../../../backend/tests/test_critique_cancellation.py#L1269-L1723) |
| `TC-CRT-33` | Boundary | 비평 취소/오류/어댑터 정리 시 `GPU_LOCK` 하의 MPS/MLX 캐시 직렬화 (`SigLIP2` 동시 실행 보호) | `AC-01` | `PASS (Fixed in DEFECT-14)` | [`test_critique_cancellation.py`](../../../backend/tests/test_critique_cancellation.py#L1717-L1899) |
| `TC-CRT-34` | Negative | Gemma 4 빈 출력 시 스코어보드 껍데기 저장 차단 및 `raw_en`/`critique_draft` 폴백 보존 | `AC-05` | `PASS (Fixed in DEFECT-15)` | [`test_gemma_stream_telemetry.py`](../../../backend/tests/test_gemma_stream_telemetry.py#L442-L577) |
| `TC-CRT-35` | Negative | UniPercept VR 2/3 또는 VQA 실패 후 Gemma 단독 폴백 시 가짜 `70.0`·폐기 `live_scores` 초기화 | `AC-06` | `PASS (Fixed in DEFECT-16)` | [`test_critique_telemetry.py`](../../../backend/tests/test_critique_telemetry.py#L477-L686) |
| `TC-CRT-36` | Negative | 추론 단계 `ValueError` 발생 시 `status="error"` 전환·강제 언로드·HTTP `500` 반환 (52.5초 좀비 폴링 차단) | `AC-01` | `PASS (Fixed in DEFECT-17)` | [`test_critique_repository_and_api.py`](../../../backend/tests/test_critique_repository_and_api.py#L506-L571) |

---

## 🚨 3. 결함 리포트 (Defect Logs)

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
### [DEFECT-01] 비평 취소(중지) 요청 시 VLM 모델 메모리 미해제 및 지연 잔류 결함
- **현재 상태**: 🟢 RESOLVED — `_unload_critique_models(force=True)`, `task.cancel()`, `torch.mps.synchronize()` 적용 (`DEFECT-02` 후속)
### [DEFECT-02] 비평 중단(취소) 시 `asyncio.to_thread` 워커 스레드 레이스 및 재로드로 인한 UniPercept 28GB 메모리 미해제 결함
- **현재 상태**: 🟢 RESOLVED — `_acquire_model_for_request` 취소 선검증, 워커 `finally` 직접 언로드 및 `CritiqueCancelledException` 재전파 (`TC-CRT-10`)
### [DEFECT-03] `transformers 5.x` `return_dict` 인자 충돌로 인한 UniPercept VQA 모드 100% 실패 및 에러 은폐 결함
- **현재 상태**: 🟢 RESOLVED — `.eval()` 호출, `language_model.generate` 직접 호출 우회 및 VQA 예외 전파 (`TC-CRT-11`)
### [DEFECT-04] `GemmaAdapter` 취소 후 12GB 모델 지연 재적재 및 즉시 언로드 우회(메모리 누수)
- **현재 상태**: 🟢 RESOLVED (`TC-CRT-16`, `pytest` 200 passed — 상세: [`iter-01-resolved-tickets.md`](./archive/iter-01-resolved-tickets.md))
### [DEFECT-05] 비평 취소 직후 재시도 시 고아 OS 워커 스레드 부활(Zombie Resurrection) 및 28GB+12GB(40GB) 이중 적재 OOM 위험
- **현재 상태**: 🟢 RESOLVED (`TC-CRT-17`, `pytest` 206 passed — 상세: [`iter-01-resolved-tickets.md`](./archive/iter-01-resolved-tickets.md))
### [DEFECT-06] `extractScoreboard` 탐욕 매칭으로 폴백 비평·도입 문단 증발, `parse_scoreboard_scores` 개행 교차 점수 탈취·볼드/소수점·콜론 헤딩 파싱 실패
- **현재 상태**: 🟢 RESOLVED (`TC-CRT-18`, `pytest` 211 / `node --test` 47 passed — 상세: [`iter-01-resolved-tickets.md`](./archive/iter-01-resolved-tickets.md))
### [DEFECT-07] 비평 취소 시 미처리 `asyncio.CancelledError` ASGI 탈출 + `GlobalCritiqueToast` 거짓 완료 표시 + `pollAndRecoverCritique` 52초 무한 폴링
- **현재 상태**: 🟢 RESOLVED (`TC-CRT-19`, `pytest` 215 / `node --test` 51 passed — 상세: [`iter-01-resolved-tickets.md`](./archive/iter-01-resolved-tickets.md))
### [DEFECT-08] `UniPerceptAdapter` VR 전면 실패·Tokenizer 누락 시 가짜 `70.0` 반환으로 Gemma 폴백 무력화 및 `NaN`/`Inf` 500 크래시
- **현재 상태**: 🟢 RESOLVED (`TC-CRT-20`, `pytest` 222 passed — 상세: [`iter-01-resolved-tickets.md`](./archive/iter-01-resolved-tickets.md))
### [DEFECT-09] `load_unipercept_components()` 전역 HF 캐시 폴더 존재만으로 `local_files_only=True` 강제 → 미캐시 UniPercept 영구 로드 실패
- **현재 상태**: 🟢 RESOLVED (`TC-CRT-21`, `pytest` 224 passed — 상세: [`iter-01-resolved-tickets.md`](./archive/iter-01-resolved-tickets.md))
### [DEFECT-10] A4 PDF 내보내기 "통합 한 줄 총평" 영구 누락 및 코드 블록 흑백 역전(`#111827` on `#09090b`)
- **현재 상태**: 🟢 RESOLVED (`TC-CRT-22`, `node --test` 55 passed — 상세: [`iter-01-resolved-tickets.md`](./archive/iter-01-resolved-tickets.md))
### [DEFECT-11] `usePhotoDetail` 단일 `AbortController` 공유로 다중 비평 자가 중단/오취소 + `CritiqueView` 삭제 캐시 미무효화 + `list_critiques([])` 필터 무시
- **현재 상태**: 🟢 RESOLVED (`TC-CRT-23`, `pytest` 225 / `node --test` 60 passed — 상세: [`iter-01-resolved-tickets.md`](./archive/iter-01-resolved-tickets.md))

---

## 🧐 4. 코드 품질 감사 리포트 (Audit & Refactoring Logs)

> 1차 이터레이션(`DEFECT-04~11`, `REFACTOR-03~08`) 상세 내역은 [`archive/iter-01-resolved-tickets.md`](./archive/iter-01-resolved-tickets.md)에 아카이빙됨.

### [REFACTOR-01] `CritiqueDocumentModal.tsx` 및 비평 UI 거대 컴포넌트 SRP 모듈 분할
- **현재 상태**: 🟢 RESOLVED — `critiqueParser.tsx`, `critiqueExporter.ts`, `useModalZoomPan.ts` 등 13개 전문 서브 모듈로 분할하여 주요 비평 UI 경량화 완료
### [REFACTOR-02] 비평 추론 어댑터 내 Silent Fail(`except: pass`) 제거 및 장문 메서드 분리
- **현재 상태**: 🟢 RESOLVED — `chat_service.py`, `mlx_adapters.py`, `unipercept_adapter.py`의 빈 `except: pass` 로깅 보강 및 프롬프트/VQA 헬퍼 분리 완료
### [REFACTOR-03] 프론트엔드 비평 Polling 타이머 증식·빈 `catch` 제거, `ApiClient` 우회/타입(`any`) 및 캐시 키 버그 교정
- **현재 상태**: 🟢 RESOLVED (`useCritiqueStatusPolling` 일원화 및 타입 정합화 — 상세: [`iter-01-resolved-tickets.md`](./archive/iter-01-resolved-tickets.md))
### [REFACTOR-04] `CritiqueDocumentModal` Hooks 순서 위반 런타임 크래시·전역 키 가로채기 및 PDF XSS/인라인 색상 역전 교정
- **현재 상태**: 🟢 RESOLVED (Hooks 순서·XSS·PDF 다크 잉크 복원 — 상세: [`iter-01-resolved-tickets.md`](./archive/iter-01-resolved-tickets.md))
### [REFACTOR-05] 메타데이터 수정 시 비평 필드 유실·삭제 후 좀비 상태 부활·취소 스레드 경계 수정 및 `PhotoRepository` 캡슐화
- **현재 상태**: 🟢 RESOLVED (`AIAnalysis.to_dict()`·`PhotoRepository` 캡슐화 — 상세: [`iter-01-resolved-tickets.md`](./archive/iter-01-resolved-tickets.md))
### [REFACTOR-06] UniPercept Eager Import(Rule 2.5)·추론 예외 삼킴(폴백 무력화/DB 오염)·RAW 저해상도 디코딩 및 `GPU_LOCK`/메모리 누수 교정
- **현재 상태**: 🟢 RESOLVED (`_LazyTorchProxy`·예외 전파·RAW 세마포어 — 상세: [`iter-01-resolved-tickets.md`](./archive/iter-01-resolved-tickets.md))
### [REFACTOR-07] 허수 단위 테스트(`test_ensemble_math.py`, `TC-CRT-12/13`) 프로덕션 실검증 전환 및 `/api/chat/*` 라우트 커버리지 보강
- **현재 상태**: 🟢 RESOLVED (프로덕션 실검증 132 passed — 상세: [`iter-01-resolved-tickets.md`](./archive/iter-01-resolved-tickets.md))
### [REFACTOR-08] ADR-05 레거시 코드·비대 파일 경량화, Headless MPS Segfault 방어 및 프로그레스/`ScoringGuideModal` 보강
- **현재 상태**: 🟢 RESOLVED (`clear_mps_cache` 가드·SRP 분할 151 passed — 상세: [`iter-01-resolved-tickets.md`](./archive/iter-01-resolved-tickets.md))

### [REFACTOR-09] 프론트엔드 재분석 시 스탈 폴링 상태 플래시·`photoId` 전환 오폴링 및 토스트 `progress` 비유한/초과 가드 누락 교정
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`PhotoCritiqueView.tsx`](../../../src/components/detail/PhotoCritiqueView.tsx#L88-L103) · [`useCritiqueStatusPolling.ts`](../../../src/hooks/useCritiqueStatusPolling.ts#L148-L228) · [`critiqueStatusHelpers.ts :: normalizeCritiqueProgress, resolveCritiqueToastViewState`](../../../src/utils/critiqueStatusHelpers.ts#L35-L275)
  - **원인 및 조치**: `PhotoCritiqueView`가 `activeCritiqueJob.runKey`를 `photoId` 일치 조건부로 읽어 `useCritiqueStatusPolling`에 전달하고, `useCritiqueStatusPolling`이 `!enabled || !photoId` 시 `setStatusEntry(null)`·`pollerKeyRef.current = null`로 직전 완료 스탈 플래시를 차단하며, `prevInFlightRef`(`{ key, inFlight }`) 및 `pollerKeyRef.current === activeKey` 가드로 `photoId` 전환(`A->B`)·`isRequestInFlight` 해제 중첩 시 오폴링/누락을 방지함. 또한 `normalizeCritiqueProgress` 공유 헬퍼로 `Number.isFinite` 및 `0..100` 정수 클램핑을 적용해 `NaN`/`Infinity`/음수/`>100` 방어.
  - **회귀 테스트 결과**: `node --test tests/frontend/*.test.mjs` (`126 passed`, [`critiqueStatusAndToast.test.mjs`](../../../tests/frontend/critiqueStatusAndToast.test.mjs) `REFACTOR-09.1` · [`critiqueTelemetryUi.test.mjs`](../../../tests/frontend/critiqueTelemetryUi.test.mjs) `REFACTOR-09.2~09.3` Red ➔ Green) · `npx tsc --noEmit && npm run build` (`PASS`) · `src/` `any` (`0건`) · `pytest` (`289 passed`)

### [REFACTOR-10] 토스트 중복 400ms 폴링·정리 타이머 경합(`3500ms` vs `4000ms`), `AnimatePresence` exit 무효화, `api.getCritiqueStatus` 인코딩/`AbortSignal` 및 삭제 오류 미노출 정비
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`GlobalCritiqueToast.tsx`](../../../src/components/critique/GlobalCritiqueToast.tsx#L171-L288) · [`critiqueRequestHelpers.ts`](../../../src/utils/critiqueRequestHelpers.ts#L1-L445) · [`useCritiqueStatusPolling.ts`](../../../src/hooks/useCritiqueStatusPolling.ts#L23-L270) · [`api.ts :: getCritiqueStatus`](../../../src/services/api.ts#L324-L334) · [`critiqueSlice.ts`](../../../src/store/slices/critiqueSlice.ts#L42-L60) · [`usePhotoDetail.ts`](../../../src/hooks/usePhotoDetail.ts#L195-L246) · [`CritiqueView.tsx`](../../../src/components/CritiqueView.tsx#L35-L140)
  - **원인 및 조치**: `GlobalCritiqueToast` 폴링을 `Boolean(activeJobPhotoId && !isDetailOpen)`로 게이팅하고 `useCritiqueStatusPolling`의 `runKey` 기반 `cachedStatusByRunKey` 공유로 패널 닫힘 직후 `5%` 가짜 플래시·중복 폴링을 제거했으며, `<AnimatePresence>` 내부 조건부 렌더링(`key` 포함)과 `CritiqueToastCard` 분리로 `exit` 애니메이션을 복원함. 또한 `activeCritiqueCleanupTimers` + `CRITIQUE_JOB_CLEANUP_DELAY_MS(4000ms)` + `scheduleOwnedPhotoJobCleanupTimer`/`isOwnedCritiqueJob`으로 `3500ms` vs `4000ms` 경합 및 `runKey` 소유권 위반을 일원화 해소하고, `api.getCritiqueStatus`에 `encodeURIComponent(photoId)`·`AbortSignal`(폴러 `stop()` 중단 연동)을 적용하며, `executeCritiqueDeletion`(`onSetError`) 및 `CritiqueView`(`deleteError` + `CritiqueErrorBanner`)로 삭제 오류를 UI에 노출함.
  - **회귀 테스트 결과**: `node --test tests/frontend/*.test.mjs` (`130 passed`, [`critiqueTelemetryUi.test.mjs`](../../../tests/frontend/critiqueTelemetryUi.test.mjs) `REFACTOR-10.1~10.2` · [`critiqueDetailLifecycle.test.mjs`](../../../tests/frontend/critiqueDetailLifecycle.test.mjs) `REFACTOR-10.4~10.5` Red ➔ Green) · `npx tsc --noEmit && npm run build` (`PASS`) · `src/` `any` (`0건`) · `pytest` (`289 passed`)

### [REFACTOR-11] 백엔드 텔레메트리·DB 헬퍼·런타임 방어코딩(`except TypeError: pass`, 비유한 점수, `"Z"` UTC 파싱, `low_cpu_mem_usage`, `HF_HUB_CACHE`, `BaseKeepAliveModel` 언로드) 보강
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`critique_telemetry.py :: _resolve_tqdm_total, _TqdmTelemetryProxy.update`](../../../backend/app/services/critique_telemetry.py#L259-L320) · [`schemas.py :: AIAnalysisSchema, CritiqueRequest, CritiqueResponse, CritiqueItemResponse, CritiqueStatusResponse`](../../../backend/app/schemas.py#L60-L240) · [`critique_status.py :: _query_db_critique_fallback, CritiqueStatusManager`](../../../backend/app/services/critique_status.py#L144-L387) · [`critique_db_helpers.py :: normalize_updated_at`](../../../backend/app/services/critique_db_helpers.py#L74-L85) · [`base_model.py :: BaseKeepAliveModel`](../../../backend/app/services/base_model.py#L158-L214) · [`unipercept_runtime.py :: _load_fallback_unipercept, _resolve_hf_hub_cache_dir, resolve_conversation_template`](../../../backend/app/services/unipercept_runtime.py#L59-L206)
  - **원인 및 조치**: `_resolve_tqdm_total`의 `except TypeError: pass`를 `logger.debug`로 전환하고 `_TqdmTelemetryProxy.update`에 `math.isfinite(float(increment))` 선행 가드를 적용해 `NaN`/`Inf` 크래시를 차단함. `schemas.py` 4종 평점에 `allow_inf_nan=False` 및 `CritiqueRequest.engine` `Optional[Literal["unipercept", "gemma4", "gemma"]]` 제약을 적용하고 `CritiqueStatusManager`에 `max(1, max_history)`와 `update()`/`_query_db_critique_fallback()` `_sanitize_finite_float` 정제를 추가함. `normalize_updated_at`의 `"Z"`/`"z"` 접미사를 `"+00:00"`으로 정규화해 Python 3.10 UTC 파싱을 복구하고, `BaseKeepAliveModel._unload_model_locked`의 `_on_unload()` 예외 격리·`_keep_alive_loop` `try...finally` `timer_active=False` 보장(`GOTCHA-04` 준수) 및 `unipercept_runtime.py` 폴백 `low_cpu_mem_usage=True`·`HF_HUB_CACHE`/`HF_HOME` 기반 탐색을 적용함.
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`295 passed`, `REFACTOR-11` 6종 Red ➔ Green) · `node --test tests/frontend/*.test.mjs` (`130 passed`) · `npx tsc --noEmit && npm run build` (`PASS`)

### [REFACTOR-12] 백엔드 `engine_used`·빈 출력 계약 정합화 및 어댑터 수명주기·스코어보드 중복·장문 함수(`Rule 4.1`) 통합 리팩토링
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`chat_service.py`](../../../backend/app/services/chat_service.py) · [`mlx_adapters.py`](../../../backend/app/services/mlx_adapters.py) · [`unipercept_adapter.py`](../../../backend/app/services/unipercept_adapter.py) · [`base_model.py`](../../../backend/app/services/base_model.py) · [`critiqueScoreHelpers.ts`](../../../src/utils/critiqueScoreHelpers.ts) · [`CritiqueContentRenderer.tsx`](../../../src/components/critique/CritiqueContentRenderer.tsx) · [`PhotoCritiqueView.tsx`](../../../src/components/detail/PhotoCritiqueView.tsx) · [`useCritiqueStatusPolling.ts`](../../../src/hooks/useCritiqueStatusPolling.ts)
  - **원인 및 조치**: `chat_service.py`에서 `engine_outcome` 추적으로 `engine=None` ➔ `"unipercept"` 정규화 및 UniPercept→Gemma 폴백 시 `"gemma4"` 보고를 교정하고 `_build_scoreboard_header`를 제거해 `ai_parser.format_score_info_text`로 통합함. `mlx_adapters.py` `generate_deep_critique` 빈 출력 `RuntimeError` 차단 및 `_finalize_stream_telemetry` 공백 출력 EMA 스킵 가드를 추가함. `BaseKeepAliveModel`에 `_acquire_with_peer_exclusion`/`_release_request_slot`을 추출해 두 어댑터의 중복 수명주기 상태 머신을 통합하고(`GOTCHA-04`/`GOTCHA-13` 및 기존 메서드 시그니처 보존), 백엔드 4개 파일 장문/고중첩 함수를 `Rule 4.1` 기준으로 분할함. 프론트엔드는 `critiqueScoreHelpers.ts :: resolveCritiqueScores, resolveCritiqueEnglishText`로 4종 점수 정규화를 일원화하고 `PhotoCritiqueView`·`useCritiqueStatusPolling`을 소형 헬퍼로 분할함.
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`298 passed`, [`test_refactor_12_critique_cleanup.py`](../../../backend/tests/test_refactor_12_critique_cleanup.py) Red ➔ Green) · `node --test tests/frontend/*.test.mjs` (`132 passed`, [`critiqueScoreHelpers.test.mjs`](../../../tests/frontend/critiqueScoreHelpers.test.mjs) Red ➔ Green) · `npx tsc --noEmit && npm run build` (`PASS`) · `src/` `any` (`0건`)

### [REFACTOR-13] 비평 백엔드·프론트엔드 단위 테스트 실효성 보강(데드 스파이·과모킹 해소 및 정적 문자열 검사 실실행 전환)
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`test_critique_cancellation.py`](../../../backend/tests/test_critique_cancellation.py#L346-L1042) · [`test_critique_repository_and_api.py`](../../../backend/tests/test_critique_repository_and_api.py#L593-L645) · [`critiqueTelemetryUi.test.mjs`](../../../tests/frontend/critiqueTelemetryUi.test.mjs) · [`critiqueStatusAndToast.test.mjs`](../../../tests/frontend/critiqueStatusAndToast.test.mjs) · [`critiqueDetailLifecycle.test.mjs`](../../../tests/frontend/critiqueDetailLifecycle.test.mjs)
  - **원인 및 조치**: `test_critique_cancellation.py` `DEFECT-02` Case 3에 `PIL.Image.new("RGB", (8, 8))` 및 최소 텐서/임베딩 스텁을 적용해 실제 획득/해제/취소 언로드 본문을 실행·검증하고, `DEFECT-05`의 데드 헬퍼(`controlled_vr_score`/`guarded_vqa`/`vqa_router`) 제거·`worker1_resurrected`/`gemma_loads` 실단언을 완수함. 또한 `test_critique_repository_and_api.py`에 `"Z"` UTC 저장-조회 라운드트립 및 `POST /api/chat/critique` `engine=None`/생략 경계 테스트를 추가하고, 프론트엔드 3개 테스트 파일의 `.includes(...)` 정적 문자열 검사를 `PhotoCritiqueView`·`GlobalCritiqueToast`·`CritiqueView`·`DetailPanel`·`useCritiqueStatusPolling`·`usePhotoDetail`·`useAppStore` 실렌더/실훅 실행 및 `CritiqueProgressWidget` `NaN`/`Infinity`/`-10`/`150` `progress` SSR 경계 단언으로 전환함(`src/` 무변경).
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`299 passed`) · `node --test tests/frontend/*.test.mjs` (`132 passed`) · `npx tsc --noEmit && npm run build` (`PASS`) · `src/` `any` (`0건`)

### [REFACTOR-14] `03_ai_critique` 코드 위생(`res`/`err`/`e`/`k`/`v` 네이밍, 데드 프롭/플래그, CSS 디자인 토큰 일원화)
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`App.css`](../../../src/App.css) · [`CritiqueProgressWidget.tsx`](../../../src/components/critique/CritiqueProgressWidget.tsx) · [`GlobalCritiqueToast.tsx`](../../../src/components/critique/GlobalCritiqueToast.tsx) · [`CritiqueErrorBanner.tsx`](../../../src/components/critique/CritiqueErrorBanner.tsx) · [`PhotoCritiqueView.tsx`](../../../src/components/detail/PhotoCritiqueView.tsx) · [`critiqueStatusHelpers.ts`](../../../src/utils/critiqueStatusHelpers.ts) · [`api.ts`](../../../src/services/api.ts) · [`unipercept_adapter.py`](../../../backend/app/services/unipercept_adapter.py) · [`mlx_adapters.py`](../../../backend/app/services/mlx_adapters.py) · [`test_adaptive_scoring.py`](../../../backend/tests/test_adaptive_scoring.py) · [`test_critique_telemetry.py`](../../../backend/tests/test_critique_telemetry.py) · [`test_critique_cancellation.py`](../../../backend/tests/test_critique_cancellation.py) · [`test_unipercept.py`](../../../backend/tests/test_unipercept.py) · [`critiqueTelemetryUi.test.mjs`](../../../tests/frontend/critiqueTelemetryUi.test.mjs) · [`critiqueStatusAndToast.test.mjs`](../../../tests/frontend/critiqueStatusAndToast.test.mjs)
  - **원인 및 조치**: `CritiqueProgressWidget`의 미사용 `photoId` 프롭을 호출처(`PhotoCritiqueView`, `critiqueTelemetryUi.test.mjs`)와 함께 제거하고 `normalizeCritiqueProgress`로 소수 `progress`를 정수 반올림함. `App.css`에 `--bg-track`·`--status-danger-light/text/subtle/border`·`--text-on-accent` 토큰을 추가해 `CritiqueProgressWidget`·`GlobalCritiqueToast`·`CritiqueErrorBanner`·`PhotoCritiqueView`·`critiqueStatusHelpers`의 하드코딩 색상을 CSS 변수로 일원화하고, `api.ts`(`res`/`err`→`response`/`errorMessage`)·`PhotoCritiqueView`(`e`→`event`)·`unipercept_adapter.py`(`{k: v}`→`{key: value}`) 네이밍을 정제함. `unipercept_adapter.py`의 데드 `_mock_vqa_mode`·미사용 `max_retries`·`not hasattr(self.model, "chat")` 파일 가드 우회를 제거하고 기존 테스트(`test_adaptive_scoring.py`, `test_critique_telemetry.py`, `test_critique_cancellation.py`)를 임시 파일 기반으로 정합화했으며, `mlx_adapters.py` 이중 `logger`+`print` 정리 및 비평 테스트 `critique_status_manager.clear()` 자동 정리를 보강함.
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`300 passed`) · `node --test tests/frontend/*.test.mjs` (`132 passed`) · `npx tsc --noEmit && npm run build` (`PASS`) · `src/` `any` (`0건`)
