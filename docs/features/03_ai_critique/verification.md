> 🧭 [Master Hub](../../README.md) / [03_ai_critique](./README.md) / **QA** · [Arch](./architecture.md) · [Spec](./spec.md) · [ADR](./decisions.md)

# 🧪 [03_ai_critique] Verification & Ticket Logs

- **검증 상태**: `🩹 Debugging (클린코드 감사 완료 · REFACTOR-18~22 5건 오픈)`
- **인수 조건 통과율**: `51 / 51 (100%)`
- **미해결 티켓**: `🚨 DEFECT: 0건` | `🧐 REFACTOR: 5건`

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
| `TC-CRT-47` | Negative | UniPercept 로드/추론 실패 폴백 및 `finally` 정리 시 중첩 `except` 프레임 피닝·`del` 값 전달 무효화 없이 대형 모델·MPS 텐서 즉시 해제 | `AC-01` | `PASS (Fixed in DEFECT-18)` | [`test_unipercept.py`](../../../backend/tests/test_unipercept.py#L1138-L1500) |
| `TC-CRT-48` | Boundary | 비평 진행 중 `DELETE /api/chat/critique/{id}` 및 폴더 삭제 시 활성 태스크 취소·언로드·좀비 DB 부활 차단 및 FE 스토어/토스트 정리 | `AC-01` | `PASS (Fixed in DEFECT-19)` | [`test_critique_cancellation.py`](../../../backend/tests/test_critique_cancellation.py#L2001-L2313) · [`test_critique_repository_and_api.py`](../../../backend/tests/test_critique_repository_and_api.py#L652-L717) · [`critiqueDetailLifecycle.test.mjs`](../../../tests/frontend/critiqueDetailLifecycle.test.mjs#L1056-L1196) · [`folderDeletion.test.mjs`](../../../tests/frontend/folderDeletion.test.mjs#L198-L341) |
| `TC-CRT-49` | Negative | 기존 비평 보유 사진 재분석 실패·서버 재시작 시 구 DB 폴백(`critique_updated_at` 미갱신) 거짓 성공 위장 차단 | `AC-01` | `PASS (Fixed in DEFECT-20)` | [`critiqueStatusAndToast.test.mjs`](../../../tests/frontend/critiqueStatusAndToast.test.mjs#L721-L1096) |
| `TC-CRT-50` | Negative | SQLite 비유한(`inf`/`-inf`) 점수 레코드 존재 시 `/critiques`·`/photos/{id}` HTTP 500·적응형 백필 롤백 차단 및 `_backfill_critique_scores` `COALESCE` 보존 | `AC-03` | `PASS (Fixed in DEFECT-21)` | [`test_critique_repository_and_api.py`](../../../backend/tests/test_critique_repository_and_api.py#L720-L819) · [`test_critique_score_normalization.py`](../../../backend/tests/test_critique_score_normalization.py#L397-L541) |
| `TC-CRT-51` | Boundary | `_TqdmTelemetryProxy.update(n=...)` 표준 `tqdm.tqdm.update(n=1)` 키워드 인자 호환 | `AC-06` | `PASS (Fixed in DEFECT-22)` | [`test_critique_telemetry.py`](../../../backend/tests/test_critique_telemetry.py#L899-L984) |

---

## 🚨 3. 결함 리포트 (Defect Logs)

> **아카이빙 요약 (`DEFECT-01~17` 전수 🟢 RESOLVED)**:
> - **초기 이터레이션 (`DEFECT-01~03`)**: VLM 취소 시 모델 메모리 해제·`asyncio.to_thread` 취소 경합(`TC-CRT-10`)·`transformers 5.x` `InternVLChatModel.chat()` 우회(`TC-CRT-11`) 해결 완료.
> - **1차 감사·헌팅 (`DEFECT-04~11`)**: 상세 내역 [`archive/iter-01-resolved-tickets.md`](./archive/iter-01-resolved-tickets.md) 아카이빙 완료 (`TC-CRT-16~23`).
> - **2차 헌팅 (`DEFECT-12~17`)**: 상세 내역 [`archive/iter-02-resolved-tickets.md`](./archive/iter-02-resolved-tickets.md) 아카이빙 완료 (`TC-CRT-31~36`).

### [DEFECT-18] UniPercept 로드·추론 실패 폴백 시 중첩 `except` 프레임 피닝 및 `finally` `del` 무효화로 대형 모델(28GB×2+56GB×2)·MPS 텐서 누수
- **현재 상태**: 🟢 RESOLVED — `except` 외부 폴백 + `clear_exception_frames` + 호출자 `finally` 로컬 텐서 선해제 ([`base_model.py`](../../../backend/app/services/base_model.py#L95-L116), [`unipercept_runtime.py`](../../../backend/app/services/unipercept_runtime.py#L60-L216), [`chat_service.py`](../../../backend/app/services/chat_service.py#L238-L275), [`unipercept_adapter.py`](../../../backend/app/services/unipercept_adapter.py#L648-L999) | `TC-CRT-47` `PASS`, `pytest` `83 passed`)

### [DEFECT-19] 진행 중 비평 삭제(`DELETE /api/chat/critique/{id}`·폴더 삭제) 시 활성 태스크 미취소로 재요청 하이재킹·언로드 우회·좀비 DB 부활·좀비 토스트 발생
- **현재 상태**: 🟢 RESOLVED — 활성 취소/언로드·재진입 RWLock·삭제 세대/커밋 경계 검증 및 FE 삭제 대상 스토어 동기 정리 ([`chat.py`](../../../backend/app/api/chat.py#L89-L106), [`folder_manager.py`](../../../backend/app/services/folder_manager.py#L58-L426), [`critique_db_helpers.py`](../../../backend/app/services/critique_db_helpers.py#L18-L270), [`folderDeletion.ts`](../../../src/utils/folderDeletion.ts#L130-L337) | `TC-CRT-48` `PASS`, `pytest` `193+56 passed`, `node --test` `147 passed`)

### [DEFECT-20] 기존 비평 보유 사진 재분석 실패·백엔드 재시작 시 DB 폴백에 의한 거짓 성공 위장 (`Silent Degradation`)
- **현재 상태**: 🟢 RESOLVED — `baselineUpdatedAt`·`requestStartedAtMs` 스냅샷 및 naive UTC 정규화 기반 stale DB 폴백 거부 ([`critiqueStatusHelpers.ts`](../../../src/utils/critiqueStatusHelpers.ts#L233-L390), [`critiqueRequestHelpers.ts`](../../../src/utils/critiqueRequestHelpers.ts#L285-L399), [`usePhotoDetail.ts`](../../../src/hooks/usePhotoDetail.ts#L204-L225) | `TC-CRT-49` `PASS`, `node --test` `149 passed`)

### [DEFECT-21] SQLite 비유한(`Inf`) 점수 레코드의 API HTTP 500·적응형 백필 롤백 및 `_backfill_critique_scores` 기존 하위 점수 `NULL` 덮어쓰기
- **현재 상태**: 🟢 RESOLVED — `sanitize_finite_float` 정제·행별 유한성 가드·`COALESCE` 백필 보존 ([`database.py`](../../../backend/app/database.py#L117-L207), [`models.py`](../../../backend/app/models.py#L41-L175), [`chat.py`](../../../backend/app/api/chat.py#L47-L72) | `TC-CRT-50` `PASS`, `pytest` `43+112+52 passed`)

### [DEFECT-22] `_TqdmTelemetryProxy.update` 파라미터명(`increment`)이 표준 `tqdm.tqdm.update(n=1)` 시그니처와 충돌
- **현재 상태**: 🟢 RESOLVED — 파라미터명 `n` 일치 및 `bool`/비유한 가드 유지 ([`critique_telemetry.py`](../../../backend/app/services/critique_telemetry.py#L315-L326) | `TC-CRT-51` `PASS`, `pytest` `42 passed`)

---

## 🧐 4. 코드 품질 감사 리포트 (Audit & Refactoring Logs)

> **아카이빙 요약 (`REFACTOR-01~14` 전수 🟢 RESOLVED)**:
> - **초기 리팩토링 (`REFACTOR-01~02`)**: `CritiqueDocumentModal` 13개 서브 모듈 SRP 분할 및 어댑터 `except: pass` 제거·헬퍼 분리 완료.
> - **1차·2차 감사 (`REFACTOR-03~14`)**: 상세 내역 [`archive/iter-01-resolved-tickets.md`](./archive/iter-01-resolved-tickets.md) · [`archive/iter-02-resolved-tickets.md`](./archive/iter-02-resolved-tickets.md) 아카이빙 완료. (`REFACTOR-15~17`은 `ADR-08` Step 1~4에 통합 해결 예정)

### [REFACTOR-15] Step 3 상태 정합성 보강 (`_resolve_active_section` Step 3/비정상 `sub_phase` 스코핑 및 Gemma 2차 정돈 UI 문구 역행 교정)
- **현재 상태**: 🟢 RESOLVED — `ADR-08` Step 1~3 완료 (`sub_phase="polishing"` 연동 및 [`critiqueTimelineHelpers.ts :: resolveCritiqueStep3Detail`](../../../src/utils/critiqueTimelineHelpers.ts) 폴백 교정 | `TC-CRT-42~43` `PASS`)

### [REFACTOR-16] 프론트엔드 타임라인 모듈 SRP 분리·데드 텔레메트리 export 정리 및 `CritiqueProgressWidget` `AnimatePresence` 직접 자식 `key`/exit 여백 교정
- **현재 상태**: 🟢 RESOLVED — `ADR-08` Step 3~4 완료 ([`critiqueTimelineHelpers.ts`](../../../src/utils/critiqueTimelineHelpers.ts) SRP 분리·데드 포매터 제거 및 [`CritiqueProgressWidget.tsx`](../../../src/components/critique/CritiqueProgressWidget.tsx) 접근성·`key` 보강 | `TC-CRT-43~45` `PASS`)

### [REFACTOR-17] ADR-07 백엔드·프론트엔드 테스트 격리(`critique_status_manager` 정리) 및 경계·오류 분기 커버리지 보강
- **현재 상태**: 🟢 RESOLVED — `ADR-08` Step 1~4 완료 (`autouse`/`finally` 격리, 경계·오류 분기 및 실마운트·단일 `중단` 클릭 검증 보강 | `TC-CRT-42~46` `PASS`)

### [REFACTOR-18] 프론트엔드 취소 시 `activeCritiquePhotoPaths` 누수, `AnimatePresence` Exit 불능 및 정적 문자열 허수 테스트 제거
- **심각도**: 🔴 Must Fix (즉시 조치·QA/Sign-Off 진입 차단)
- **위치**: [`critiqueRequestHelpers.ts :: abortCritiqueControllerForPhoto / finalizeCritiqueRequest`](../../../src/utils/critiqueRequestHelpers.ts#L169-L179) ([L338-L343](../../../src/utils/critiqueRequestHelpers.ts#L338-L343)), [`CritiqueProgressWidget.tsx :: TimelineStepItem`](../../../src/components/critique/CritiqueProgressWidget.tsx#L197-L209), [`CritiqueView.tsx`](../../../src/components/CritiqueView.tsx#L168-L184), [`folderDeletion.test.mjs :: TC-IDX-29.1`](../../../tests/frontend/folderDeletion.test.mjs#L41-L54), [`critiqueTelemetryUi.test.mjs :: TC-CRT-45`](../../../tests/frontend/critiqueTelemetryUi.test.mjs#L2085-L2089)
- **위반 규칙**: 리소스/상태 수명주기 누수 · Framer Motion `<AnimatePresence>` 계약 · 허수 테스트 금지
- **발견된 문제**: 취소 시 `abortCritiqueControllerForPhoto`가 컨트롤러를 선삭제해 `finalizeCritiqueRequest`의 `activeCritiquePhotoPaths.delete`가 미도달(영구 누수 + 관련 테스트 0건), `CritiqueProgressWidget`의 `<AnimatePresence>`가 `isActive` 분기 내부에 있어 exit 애니메이션 불능(`CritiqueSummaryCard`도 `key`/조건부 마운트 없이 내부 `return null`), `TC-IDX-29.1`·`TC-CRT-45`에 `fs.readFileSync` + `.includes(...)` 정적 문자열 매칭 잔존(`FolderList` 실마운트 0건).
- **권장 개선안**: `abortCritiqueControllerForPhoto`에서 `activeCritiquePhotoPaths.delete` 동시 수행 + 회귀 테스트 추가, `<AnimatePresence>` 유지 컨테이너 내부 배치 및 직접 자식 조건부 렌더링+`key` 적용, `FolderList` 실마운트 및 rAF 기반 `TimelineStepExpanded` exit 검증으로 교체.
- **현재 상태**: 🟡 OPEN (`systematic-debugger` 위임 대기)

### [REFACTOR-19] 비평/폴더 삭제 컨트롤러 침범·언로드 `try/finally` 누락·크로스도메인 역의존 정리 및 `_CritiqueMutationRWLock` 방어
- **심각도**: 🔴 Must Fix (즉시 조치·QA/Sign-Off 진입 차단)
- **위치**: [`chat.py :: delete_photo_critique`](../../../backend/app/api/chat.py#L89-L106), [`folder_manager.py :: execute_folder_deletion`](../../../backend/app/services/folder_manager.py#L58-L96) ([L380-L425](../../../backend/app/services/folder_manager.py#L380-L425)), [`critique_db_helpers.py :: _CritiqueMutationRWLock / photo_critique_mutation_lock / _coerce_score_float`](../../../backend/app/services/critique_db_helpers.py#L53-L68) ([L130-L152](../../../backend/app/services/critique_db_helpers.py#L130-L152)), [`architecture.md`](../../../docs/features/03_ai_critique/architecture.md#L38-L89), [`spec.md`](../../../docs/features/03_ai_critique/spec.md#L63-L66)
- **위반 규칙**: Controller SRP · Cross-Domain 경계 · 동시성 락 안전성 · Rule 4.1(46줄/3단계) · 위키-코드 Drift
- **발견된 문제**: `delete_photo_critique`가 저수준 락·세대·Repo·언로드를 직접 조립하며 DB 삭제 예외 시 `unload_critique_models` `try/finally` 누락, `folder_manager.py`가 `03_ai_critique` 내부 3개 모듈을 직접 역참조하며 삭제/취소/언로드 3중 중복(`execute_folder_deletion` 46줄/3단계), `_CritiqueMutationRWLock.acquire_write` Read→Write 셀프 데드락/예외 시 `notify_all()` 누락·`photo_critique_mutation_lock` refcount 누수 여지·`_coerce_score_float` 중복, `architecture.md`/`spec.md` Drift.
- **권장 개선안**: `ChatService` 단일 퍼사드(`delete_critique`·삭제 사진 비평 무효화) 도입 및 `try/finally` 언로드 보장, `execute_folder_deletion` 헬퍼 분할(<=30줄), RWLock 업그레이드 `RuntimeError` 가드·`notify_all()`·refcount `try` 보강·`sanitize_finite_float` 재사용, `architecture.md`/`spec.md` 동기화.
- **현재 상태**: 🟡 OPEN (`systematic-debugger` 위임 대기)

### [REFACTOR-20] 백엔드 AI 어댑터 메모리 정리 순서(`GOTCHA-14`), 불리언 텐서 헬퍼 계약 및 UniPercept 로더 DRY 정제
- **심각도**: 🟡 Should Fix (권장 조치)
- **위치**: [`mlx_adapters.py :: _clear_mlx_cache_locked`](../../../backend/app/services/mlx_adapters.py#L288-L293) ([L523-L785](../../../backend/app/services/mlx_adapters.py#L523-L785)), [`chat_service.py :: _clear_device_caches`](../../../backend/app/services/chat_service.py#L60-L64), [`unipercept_adapter.py :: _cleanup_ensemble_resources`](../../../backend/app/services/unipercept_adapter.py#L943-L998), [`unipercept_runtime.py :: _load_fallback_unipercept`](../../../backend/app/services/unipercept_runtime.py#L71-L106)
- **위반 규칙**: `GOTCHA-14` 해제 순서 일관성 · Rule 4.1(36줄/DRY) · Rule 4.2 명확한 계약
- **발견된 문제**: `_clear_mlx_cache_locked`/`_clear_device_caches`에서 `clear_*_cache()` 후 `gc.collect()` 호출 및 MLX OOM `except RuntimeError` 5곳 `clear_exception_frames` 누락, `_cleanup_ensemble_resources`/`_release_pixel_values` 텐서명 파라미터 `bool` 혼용 및 `clear_mps_cache` 2회 연속 호출, `_load_fallback_unipercept`(36줄) 토크나이저/모델 로드 중복.
- **권장 개선안**: `gc.collect()` 선행 + MLX OOM `clear_exception_frames` 일관화, `_cleanup_ensemble_resources(had_vit_embeds: bool, had_pixel_values: bool, ...)` 계약 명확화 및 단일 `_clear_mps_cache_locked()`, `unipercept_runtime.py` 공용 로더 헬퍼 추출.
- **현재 상태**: 🟡 OPEN (`systematic-debugger` 위임 대기)

### [REFACTOR-21] 백엔드 테스트 전역 상태·EMA 디스크 격리 통합 및 프론트엔드 `FolderList`/`CritiqueView` 계층·타이머·토큰 위생
- **심각도**: 🟡 Should Fix (권장 조치)
- **위치**: [`conftest.py`](../../../backend/tests/conftest.py) (연동: [`test_gemma_stream_telemetry.py`](../../../backend/tests/test_gemma_stream_telemetry.py#L94-L150), [`test_unipercept.py`](../../../backend/tests/test_unipercept.py), [`test_critique_repository_and_api.py`](../../../backend/tests/test_critique_repository_and_api.py)), [`FolderList.tsx`](../../../src/components/sidebar/FolderList.tsx#L5) ([L60-L82](../../../src/components/sidebar/FolderList.tsx#L60-L82), [L177-L210](../../../src/components/sidebar/FolderList.tsx#L177-L210)), [`folderDeletion.ts :: applyFolderDeletionToStoreState`](../../../src/utils/folderDeletion.ts#L224-L294), [`CritiqueView.tsx`](../../../src/components/CritiqueView.tsx#L84-L115) ([L223](../../../src/components/CritiqueView.tsx#L223))
- **위반 규칙**: 테스트 격리성 · 계층/SRP · 타이머 수명주기 · `App.css` 디자인 토큰 & 접근성
- **발견된 문제**: `test_gemma_stream_telemetry.py` 3개 테스트가 실제 `~/.config/focal_node_dev/critique_telemetry_ema.json`을 덮어쓰며 `critique_status_manager` 정리가 파일별 중복/누락(`_deletion_generations`·`_run_deletion_generations` 미정리, `Image.to_list_response_dict` 비유한 단언 누락), `FolderList.tsx` `useAppStore.getState()` 직접 변이·32줄 인라인 핸들러·하드코딩 색상·`type="button"` 누락 및 `applyFolderDeletionToStoreState`(41줄) 전역 맵 암묵 결합, `CritiqueView.tsx` 복사 타이머 미정리·clipboard Promise 미처리·`type="button"` 누락.
- **권장 개선안**: `conftest.py` 통합 `autouse` 픽스처(`critique_status_manager` 전 레지스트리 + `telemetry_ema_store._storage_path` `tmp_path`) 및 `to_list_response_dict` 테스트 추가; `FolderList` 핸들러/prop 주입 분리·`--status-danger-*` 토큰·`type="button"`, `applyFolderDeletionToStoreState` 경로 맵 주입 옵션 분리, `CritiqueView` `useRef` 타이머 정리·clipboard `try/catch`·`type="button"` 적용.
- **현재 상태**: 🟡 OPEN (`systematic-debugger` 위임 대기)

### [REFACTOR-22] 백엔드·프론트엔드 잔여 데드 코드, Rule 4.2 네이밍, 타입 표기 및 경미 위생 일괄 정리
- **심각도**: 🟢 Nitpick (통합 위생 정리)
- **위치**: [`critiqueRequestHelpers.ts :: schedulePhotoJobCleanupTimer`](../../../src/utils/critiqueRequestHelpers.ts#L210-L223), [`critique_status.py :: get_deletion_generation / _mark_cancelled_locked`](../../../backend/app/services/critique_status.py#L366-L368) ([L609-L624](../../../backend/app/services/critique_status.py#L609-L624)), [`mlx_adapters.py`](../../../backend/app/services/mlx_adapters.py#L510-L636), [`models.py`](../../../backend/app/models.py#L14), [`chat.py`](../../../backend/app/api/chat.py#L20-L119), [`folder_manager.py`](../../../backend/app/services/folder_manager.py#L121-L248), [`unipercept_adapter.py`](../../../backend/app/services/unipercept_adapter.py#L28-L119), [`chat_service.py`](../../../backend/app/services/chat_service.py#L88-L689), [`CritiqueView.tsx`](../../../src/components/CritiqueView.tsx#L119), [`useCritiqueStatusPolling.ts`](../../../src/hooks/useCritiqueStatusPolling.ts#L218)
- **위반 규칙**: Dead Code 제거 · Rule 4.2 네이밍(`res`/`e`/`q`/`data`/`val`) · PEP 484 `Optional` · 매직 넘버
- **발견된 문제**: 호출부 0건 데드 심볼(`schedulePhotoJobCleanupTimer`, `get_deletion_generation`)·`_mark_cancelled_locked` 15필드 중복, `mlx_adapters.py` `Optional` 누락·`_resolve_image_input` 중복, `unipercept_adapter.py` 미사용 `acquire_gpu_excluding_peer` import, `chat_service.py` `_has_active_requests`/`_cleanup_done_task` 중복, `folder_manager.py` `900` 매직 넘버·`Optional[Session]` 누락, `critique_telemetry.py` `logger`/`print` 혼용 및 모호 변수명 잔존.
- **권장 개선안**: 데드 심볼/미사용 import 삭제, `Optional` 및 상수(`CHROMA_ID_CHUNK_SIZE`) 일원화, Rule 4.2 네이밍 정제.
- **현재 상태**: 🟡 OPEN (`systematic-debugger` 위임 대기)
