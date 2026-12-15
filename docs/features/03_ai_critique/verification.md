> 🧭 [Master Hub](../../README.md) / [03_ai_critique](./README.md) / **QA** · [Arch](./architecture.md) · [Spec](./spec.md) · [ADR](./decisions.md)

# 🧪 [03_ai_critique] Verification & Ticket Logs

- **검증 상태**: `🧐 Auditing (ADR-08 Step 1~4 완료 · 클린코드 감사 대기)`
- **인수 조건 통과율**: `46 / 46 (100%)`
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

### AC 7. 3단계 수직 타임라인 아코디언 로딩 UI 및 구조화 섹션 계약 `[As-Is]`
* **Given:** 사용자가 `DetailPanel`에서 비평 생성을 요청해 백엔드가 `total_steps=3` 규격으로 앙상블(`unipercept`) 또는 단독 폴백(`gemma4`) 상태를 송출할 때,
* **When:** 프론트엔드가 `CritiqueProgressWidget`을 렌더링하고 단계 전환·적재/Prefill·섹션 생성·DB 저장(`98%`)을 거치면,
* **Then:**
  1. `평론 완성` 4단계 없이 `1. 시각 채점` → `2. 지각 앵커` → `3. 심층 비평` 3단계만 표시되며, `total_steps=3`·`active_section(0..3)`·`skipped_steps([1, 2])`가 안전하게 정제·송출되어야 한다.
  2. 완료 단계는 1줄 압축(Step 1은 `IAA`·`IQA`·`ISTA` 라이브 칩 인라인), 생략 단계는 `생략` 라벨로 구분되며, 활성 단계만 펼쳐져 Step 3 준비(1줄) → 4개 섹션 체크리스트(`한 줄 총평`·`미학 · EXIF 광학 진단`·`구도 · 화질 결함 분석`·`재촬영 · 보정 솔루션`) → 저장 `98%`(4개 모두 `✓` + `결과 저장 중...`)가 잘림 없이 표시되어야 한다.
  3. `PhotoCritiqueView`에는 헤더 `중단` 버튼 1개만 유지되고 `GlobalCritiqueToast`(`260px`)는 현행 레이아웃을 유지하며, `null`/레거시 입력에서도 `NaN`/`undefined` 없이 폴백되어야 한다.

### AC 8. 크리틱 로딩 UI 텔레메트리 고도화 및 스튜디오 디자인 폴리싱 `[As-Is]`
* **Given:** `ADR-08` 스펙에 따라 백엔드가 `sub_phase="polishing"`, `step_durations`, `model_cache_hit`, `expected_tokens`, `live_scores.overall`을 송출하고 `CritiqueProgressWidget`이 `DetailPanel`에서 렌더링될 때,
* **When:** 사용자가 Step 1(적재/인코딩/채점) → Step 2(지각 앵커) → Step 3(준비/체크리스트/정돈 `85%–96%`/저장 `98%`)를 진행하거나 Gemma 단독 폴백으로 전환되면,
* **Then:**
  1. 생성 구간(`generated_tokens >= 10`·`expected_tokens > 0`·`tokens_per_sec > 0`)에서 상단 ETA(`~18초 남음`/`마무리 중`)와 `generated / ~expected tok` 분량이 표시되며, Step 1 완료 시 중립 3칩(`IAA`·`IQA`·`ISTA`) + Leica Red 강조 `종합` 칩과 완료 단계 소요시간(`11.2s`)이 렌더링되고 `model_cache_hit=true` 시 `"메모리 캐시 유지"` 힌트가 노출되어야 한다.
  2. 1px 수직 타임라인 레일·통일된 `16px` 아이콘 수직축·리세스 표면·좌측 2px 액센트/대기 쉬머·2px 텐서 미니 바·단일줄 `tabular-nums` 메타가 적용되며, `polishing`(`85%–96%`)에서 4섹션 `✓` + `"문서 양식 정돈 중..."`으로 역행 없이 이어지고 `<TimelineStepExpanded key={...} />`·`type="button"`·`role="progressbar"`·폴백 불변식이 보장되어야 한다.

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
| `TC-CRT-37` | Happy | `total_steps=3` 통일 및 `CritiqueStatusResponse`/`CritiqueStatusManager` `active_section(0..3)`·`skipped_steps([1, 2])` 정제·유지·초기화 계약 | `AC-07` | `PASS` | [`test_critique_status_telemetry.py`](../../../backend/tests/test_critique_status_telemetry.py#L572-L843) |
| `TC-CRT-38` | Happy | `CritiqueSectionMilestoneDetector.current_section_index` 단조 증가 및 `mlx_adapters`/`unipercept_adapter`/`chat_service` `total_steps=3`·`active_section`·`skipped_steps` 송출 검증 | `AC-07` | `PASS` | [`test_critique_telemetry.py`](../../../backend/tests/test_critique_telemetry.py#L758-L871) · [`test_gemma_stream_telemetry.py`](../../../backend/tests/test_gemma_stream_telemetry.py#L580-L797) |
| `TC-CRT-39` | Happy | `CritiqueProgressWidget` 3단계 수직 타임라인 아코디언(Step 1 완료 인라인 점수 칩, Step 2/3 활성 펼침, Step 3 준비 1줄 → 4개 섹션 체크리스트 → 저장 `98%` 4개 모두 `✓`, `평론 완성` 미노출) | `AC-07` | `PASS` | [`critiqueTelemetryUi.test.mjs`](../../../tests/frontend/critiqueTelemetryUi.test.mjs#L1695-L1846) |
| `TC-CRT-40` | Boundary | `engine="gemma4"` 단독 폴백 시 Step 1·2 `생략` 표시, `PhotoCritiqueView` 단일 `중단` 버튼 및 `GlobalCritiqueToast` 현행 레이아웃 보존 | `AC-07` | `PASS` | [`critiqueTelemetryUi.test.mjs`](../../../tests/frontend/critiqueTelemetryUi.test.mjs#L1848-L1991) |
| `TC-CRT-41` | Negative | `status=null`·비유한 `progress`·`active_section`/`skipped_steps` 누락 구응답 및 `step=4` 레거시 입력에 대한 안전 폴백 (`NaN`/`undefined` 0건) | `AC-07` | `PASS` | [`critiqueTelemetryUi.test.mjs`](../../../tests/frontend/critiqueTelemetryUi.test.mjs#L1993-L2067) |
| `TC-CRT-42` | Happy | `sub_phase="polishing"` · `step_durations` 단조 계측 · `model_cache_hit` 및 `_resolve_active_section` Step 3/비정상 `sub_phase` 억제 검증 | `AC-08` | `PASS` | [`test_critique_status_telemetry.py`](../../../backend/tests/test_critique_status_telemetry.py) · [`test_gemma_stream_telemetry.py`](../../../backend/tests/test_gemma_stream_telemetry.py) |
| `TC-CRT-43` | Happy | `critiqueTimelineHelpers.ts` SRP 분리, ETA(`~18초 남음`/`마무리 중`) · `generated / ~expected tok` · 중립 3칩 + Leica Red `종합` 칩 · `loadingRatio` · `step_durations` 배지 검증 | `AC-08` | `PASS` | [`critiqueTimelineHelpers.test.mjs`](../../../tests/frontend/critiqueTimelineHelpers.test.mjs) (`REFACTOR-16`/`17` 통합) |
| `TC-CRT-44` | Happy | `CritiqueProgressWidget` 1px 수직 타임라인 레일·통일 아이콘 축·리세스 표면·좌측 2px 액센트/대기 쉬머·2px 텐서 미니 바·단일줄 `tabular-nums` 메타·Step 3 `polishing` 4섹션 `✓` 전환 렌더링 | `AC-08` | `PASS` | [`critiqueTelemetryUi.test.mjs`](../../../tests/frontend/critiqueTelemetryUi.test.mjs#L1936-L2083) |
| `TC-CRT-45` | Boundary | `AnimatePresence` 직접 자식 `key`·마운트 `step 1→2→3` 전환·단일 `중단` 버튼 클릭 호출·`type="button"`/`role="progressbar"` 접근성 및 `GlobalCritiqueToast` 현행 보존 | `AC-08` | `PASS` | [`critiqueTelemetryUi.test.mjs`](../../../tests/frontend/critiqueTelemetryUi.test.mjs#L2085-L2323) (`REFACTOR-16`/`17` 통합) |
| `TC-CRT-46` | Negative | `expected_tokens`/`tokens_per_sec`/`step_durations`/`live_scores.overall` 누락·0·`NaN`/`Inf` 및 블로킹 대기 구간 ETA 미노출·안전 폴백 (`NaN`/`undefined` 0건) | `AC-08` | `PASS` | [`critiqueTelemetryUi.test.mjs`](../../../tests/frontend/critiqueTelemetryUi.test.mjs#L2325-L2397) |

---

## 🚨 3. 결함 리포트 (Defect Logs)

> **아카이빙 요약 (`DEFECT-01~17` 전수 🟢 RESOLVED)**:
> - **초기 이터레이션 (`DEFECT-01~03`)**: VLM 취소 시 모델 메모리 해제·`asyncio.to_thread` 취소 경합(`TC-CRT-10`)·`transformers 5.x` `InternVLChatModel.chat()` 우회(`TC-CRT-11`) 해결 완료.
> - **1차 감사·헌팅 (`DEFECT-04~11`)**: 상세 내역 [`archive/iter-01-resolved-tickets.md`](./archive/iter-01-resolved-tickets.md) 아카이빙 완료 (`TC-CRT-16~23`).
> - **2차 헌팅 (`DEFECT-12~17`)**: 상세 내역 [`archive/iter-02-resolved-tickets.md`](./archive/iter-02-resolved-tickets.md) 아카이빙 완료 (`TC-CRT-31~36`).

---

## 🧐 4. 코드 품질 감사 리포트 (Audit & Refactoring Logs)

> **아카이빙 요약 (`REFACTOR-01~14` 전수 🟢 RESOLVED)**:
> - **초기 리팩토링 (`REFACTOR-01~02`)**: `CritiqueDocumentModal` 13개 서브 모듈 SRP 분할 및 어댑터 `except: pass` 제거·헬퍼 분리 완료.
> - **1차·2차 감사 (`REFACTOR-03~14`)**: 상세 내역 [`archive/iter-01-resolved-tickets.md`](./archive/iter-01-resolved-tickets.md) · [`archive/iter-02-resolved-tickets.md`](./archive/iter-02-resolved-tickets.md) 아카이빙 완료. (`REFACTOR-15~17`은 `ADR-08` Step 1~4에 통합 해결 예정)

### [REFACTOR-15] Step 3 상태 정합성 보강 (`_resolve_active_section` Step 3/비정상 `sub_phase` 스코핑 및 Gemma 2차 정돈 UI 문구 역행 교정)
- **심각도**: 🟡 Should Fix (권장 조치)
- **위치**: [`critique_status.py :: _resolve_active_section`](../../../backend/app/services/critique_status.py), [`critiqueTimelineHelpers.ts :: resolveCritiqueStep3Detail`](../../../src/utils/critiqueTimelineHelpers.ts) (연동: [`chat_service.py`](../../../backend/app/services/chat_service.py), [`mlx_adapters.py`](../../../backend/app/services/mlx_adapters.py))
- **위반 규칙**: `spec.md` Section 6.1 & 6.3 계약 정합성 (Spec Drift / Defensive Validation)
- **발견된 문제**:
  - `_resolve_active_section`이 `step`, `status == "idle"`, 원본 `extra.get("sub_phase")` 유효성을 검사하지 않아 Step 1·2 또는 미지원 문자열 `sub_phase`(정제 후 `None`)에서도 `active_section`이 `None`으로 억제되지 않음.
  - Gemma 단독 폴백 2차 문서 정돈(`85%–96%`, `active_section=None`, `message="리포트 문서 양식 다듬는 중..."`) 구간에서 `resolveCritiqueStep3Detail`이 `critiqueStatus.message`를 무시하고 `'비평 작성 준비 중'`을 하드코딩해 UI가 역행 표시됨.
- **권장 개선안 (Suggested Diff)**:
  ```text
  // critique_status.py: pass step into _resolve_active_section; return None if status in TERMINAL_STATUSES | {"idle"} or step != DEFAULT_TOTAL_STEPS or (extra.get("sub_phase") is not None and sub_phase != "generating").
  // critiqueTimelineHelpers.ts: when activeIdx === null, use statusText: critiqueStatus?.message?.trim() || '비평 작성 준비 중'.
  ```
- **현재 상태**: 🟢 RESOLVED (`ADR-08` Step 1~3 완료 — `sub_phase="polishing"` 연동 및 FE `resolveCritiqueStep3Detail` 폴백 교정 완료)

### [REFACTOR-16] 프론트엔드 타임라인 모듈 SRP 분리·데드 텔레메트리 export 정리 및 `CritiqueProgressWidget` `AnimatePresence` 직접 자식 `key`/exit 여백 교정
- **심각도**: 🟡 Should Fix (권장 조치)
- **위치**: [`critiqueStatusHelpers.ts :: formatCritiquePhaseMetric` / `buildCritiqueTimelineViewModel`](../../../src/utils/critiqueStatusHelpers.ts#L60-L125) ([L186-L614](../../../src/utils/critiqueStatusHelpers.ts#L186-L614)), [`CritiqueProgressWidget.tsx :: TimelineStepExpanded` / `TimelineStepItem` / `SummaryHeaderBar`](../../../src/components/critique/CritiqueProgressWidget.tsx#L57-L61) ([L167-L235](../../../src/components/critique/CritiqueProgressWidget.tsx#L167-L235), [L268](../../../src/components/critique/CritiqueProgressWidget.tsx#L268))
- **위반 규칙**: `.agents/AGENTS.md` Rule 4.1 (SRP / 함수 길이 ~30줄) · Dead Code 제거 · Framer Motion `AnimatePresence` 직접 자식 `key` 계약 · 접근성 위생
- **발견된 문제**:
  - `critiqueStatusHelpers.ts`가 849줄(4개 책임 혼재)로 비대화되었고 `resolveCritiqueStep3Detail`(33L)·`buildCritiqueTimelineViewModel`(35L)이 30줄을 초과하며, `formatCritiquePhaseMetric`·`formatCritiqueTelemetryLine`(및 내부 `formatGeneratingMetric`/`formatPrefillMetric`)은 `src/` 호출부 `0건`의 데드 코드로 잔존함.
  - `CritiqueProgressWidget.tsx`에서 `key`가 `<AnimatePresence>` 직접 자식 `<TimelineStepExpanded>`가 아닌 내부 `<motion.div>`에 배치되어 있고 `styles.expandedArea` 고정 `marginTop: '6px'`이 exit 시 점프하며, 취소 버튼 `type="button"`·프로그레스 바 `role="progressbar"`/`aria-value*`가 누락됨.
- **권장 개선안 (Suggested Diff)**:
  ```text
  // Extract timeline helpers (L186-614) to src/utils/critiqueTimelineHelpers.ts & prune 0-caller legacy formatters/tests.
  // Move key={`step-${stepView.step}-expanded`} onto <TimelineStepExpanded>, animate/pad 6px top offset inside clipped container, add type="button" & role="progressbar".
  ```
- **현재 상태**: 🟢 RESOLVED (`ADR-08` Step 1~4 완료 — `critiqueTimelineHelpers.ts` SRP 분리, 데드 포매터 제거, `<TimelineStepExpanded key={...} />` 직접 자식 `key`·exit 여백 점프 제거·`type="button"`·`role="progressbar"` 적용 및 `TC-CRT-45` 실마운트 검증 완료)

### [REFACTOR-17] ADR-07 백엔드·프론트엔드 테스트 격리(`critique_status_manager` 정리) 및 경계·오류 분기 커버리지 보강
- **심각도**: 🟡 Should Fix (권장 조치)
- **위치**: [`test_critique_status_telemetry.py`](../../../backend/tests/test_critique_status_telemetry.py#L572-L632), [`test_critique_telemetry.py`](../../../backend/tests/test_critique_telemetry.py#L758-L871), [`test_gemma_stream_telemetry.py`](../../../backend/tests/test_gemma_stream_telemetry.py#L580-L797), [`critiqueTimelineHelpers.test.mjs`](../../../tests/frontend/critiqueTimelineHelpers.test.mjs), [`critiqueTelemetryUi.test.mjs`](../../../tests/frontend/critiqueTelemetryUi.test.mjs#L1695-L2067)
- **위반 규칙**: 단위 테스트 격리성 및 경계/오류 분기 실효성
- **발견된 문제**:
  - 백엔드 텔레메트리 테스트 3개 파일에 `critique_status_manager` `autouse` 정리 fixture가 없고 `polish_photo`·`deep_photo`·`photo_direct/fallback/ensemble`·`start_run`이 `finally` 보호 밖에 있어 실패 시 상태가 누수될 수 있으며, `total_steps <= 0`(`ge=1`) 및 Gemma 단독 모드 오류/취소 종단 검증이 누락됨.
  - 프론트엔드 ADR-07 테스트에서 `resolveCritiqueActiveSectionIndex(null)`/비정상 `active_section`(`-1`, `4`, `1.5`, `NaN`, `'1'`), Step 2 `prefill`(토큰 미전달), Gemma 2차 정돈(`85%–96%`), 마운트 `step 1→2→3` 전환 및 단일 `중단` 버튼 클릭 호출 검증이 누락됨.
- **권장 개선안 (Suggested Diff)**:
  ```text
  // Add autouse/finally critique_status_manager cleanup + total_steps<=0 / Step 1-2 active_section suppression / error & cancel end-to-end tests in BE.
  // Add null/invalid active_section, Step 2 prefill fallback, Pass 2 polishing, and mounted step transition + cancel click assertions in FE.
  ```
- **현재 상태**: 🟢 RESOLVED (`ADR-08` Step 1~4 완료 — `autouse`/`finally` 격리, 경계/오류 분기 보강 및 `TC-CRT-42~46` 실마운트·단일 `중단` 클릭 검증 완료)
