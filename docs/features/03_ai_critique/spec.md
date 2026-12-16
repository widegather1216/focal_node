> 🧭 [Master Hub](../../README.md) / [03_ai_critique](./README.md) / **Spec** · [Arch](./architecture.md) · [QA](./verification.md) · [ADR](./decisions.md)

# [Spec & Contracts] 03. On-Demand AI Critique & Editorial Export

---

## 💾 1. 데이터베이스 스키마 및 적응형 평점 명세 (`backend/app/models.py`, `services/scoring.py`)

### 1.1. `[As-Is 기구현]` `ai_analysis` 테이블
```sql
CREATE TABLE ai_analysis (
    image_id VARCHAR(64) PRIMARY KEY REFERENCES images(id) ON DELETE CASCADE,
    caption VARCHAR,                         -- Gemma 4 생성 상세 설명
    tags VARCHAR,                            -- JSON 문자열 배열 ('["street", "night"]')
    aesthetic_tags VARCHAR,                  -- 전문 미적/스타일 태그 JSON 배열
    is_user_edited BOOLEAN DEFAULT 0 NOT NULL, -- 사용자의 캡션/태그 수동 편집 여부
    critique VARCHAR,                        -- UniPercept 8B / Gemma 4 한국어 심층 비평 전문
    critique_updated_at DATETIME,            -- 비평 최종 생성/갱신 일시 (UTC)
    overall_score FLOAT,                     -- 6-Way 지각 앙상블 종합 평점 (0.0 ~ 100.0, idx_ai_analysis_overall_score 인덱스)
    iaa_score FLOAT,                         -- 미학 및 구도 평점 (idx_ai_analysis_iaa_score 인덱스)
    iqa_score FLOAT,                         -- 화질 및 선명도 평점
    ista_score FLOAT,                        -- 구조 및 질감 평점
    critique_en TEXT                         -- UniPercept 8B VQA 영문 비평 앵커 원문
);
```

### 1.2. `[As-Is 기구현]` 미학 주도형 EXIF 적응적 종합 평점 모델 수식
* **EXIF 기반 4대 모드 동적 가중치 분배 (`resolve_perceptual_weights`)**:
  - [모드 A] 浅심도 인물/감성 ($F \le 2.8$): $w_{\text{iaa}} = 0.65, \; w_{\text{iqa}} = 0.25, \; w_{\text{ista}} = 0.10$
  - [모드 B] 팬포커스 풍경/건축 ($F \ge 5.6$): $w_{\text{iaa}} = 0.45, \; w_{\text{iqa}} = 0.30, \; w_{\text{ista}} = 0.25$
  - [모드 C] 야경/스트리트 스냅 ($\text{ISO} \ge 1600$): $w_{\text{iaa}} = 0.70, \; w_{\text{iqa}} = 0.20, \; w_{\text{ista}} = 0.10$
  - [모드 D] 일반 스냅 (표준 모드) (그 외 및 EXIF 누락): $w_{\text{iaa}} = 0.55, \; w_{\text{iqa}} = 0.30, \; w_{\text{ista}} = 0.15$
* **기저 점수**: $S_{\text{base}} = (w_{\text{iaa}} \cdot \text{IAA}) + (w_{\text{iqa}} \cdot \text{IQA}) + (w_{\text{ista}} \cdot \text{ISTA})$
* **미학적 탁월성 보너스 (`calculate_aesthetic_bonus`)**:
  $$\Delta_{\text{aesthetic}} = (\text{IAA} - \text{IQA}) \times 0.25 \times (\text{IAA} / 100) \quad (\text{단, } \text{IAA} > \text{IQA} \text{ and } \text{IAA} \ge 75)$$
* **최종 클램핑**: $\text{overall\_score} = \min(100, \; \max(0, \; \text{round}(S_{\text{base}} + \Delta_{\text{aesthetic}})))$
* **자동 백필 정책**: `run_migrations()`에서 `iaa_score IS NOT NULL`인 기존 레코드를 EXIF 메타데이터와 조인하여 새 수식으로 자동 재계산 완료.

---

## 🤖 2. 온디맨드 2단계 하이브리드 비평 파이프라인 명세 `[As-Is 기구현]`

### 2.1. Stage 1: UniPercept 8B (초고속 정량 채점 & 지각 앵커 추출, ~10초)
1. **VR 3-Way 채점**: IAA, IQA, ISTA 각 0~100점 Logit 기대값 산출 및 EXIF 적응형 종합 점수 계산.
2. **단일 패스 통합 지각 VQA (`UNIPERCEPT_VQA_SINGLE_PASS_PROMPT`)**: 미학적 강점/구도 결함, 광학 화질 저하, 표면 질감을 유기적으로 연결한 3~4문장(약 150~200토큰)의 영문 핵심 지각 앵커(`critique_en`) 추출.
3. **디코딩 파라미터 안정화**: `repetition_penalty=1.0`, `do_sample=True`, `temperature=0.7`, `top_p=0.9`로 어휘 붕괴(Word Salad, 문법 왜곡, 특수문자 깨짐) 원천 차단.
4. **즉시 언로드**: 추론 완료 직후 `finally` 블록에서 UniPercept 모델 언로드, `torch.mps.synchronize()` 및 MPS 캐시 100% 즉시 반환.

### 2.2. Stage 2: Gemma 4 12B (지각 앵커 기반 한국어 심층 비평 직접 직결, ~15초)
1. **직접 생성 및 살 덧붙이기 (Enrichment)**: 사진 픽셀 + EXIF + UniPercept VR 점수 + 영문 지각 앵커를 종합하여 셔터/조리개/초점거리 조작, 조명 각도, 라이트룸 보정 커브/HSL 조정 등 실전 조언을 풍부하게 확장.
2. **3단계 표준 리포트 양식 엄수**:
   - 최상단 `[6-Way 앙상블 비평 스코어보드]`
   - 스코어보드 직후 `> **한 줄 총평**: ...`
   - `## 1. [시각적 미학 및 EXIF 광학 진단]`
   - `## 2. [구도 및 화질 결함과 왜곡 위치 지적]`
   - `## 3. [현장 재촬영 및 보정 실전 기술 조언]`
3. **자율 폴백 (Safety Net)**: UniPercept VQA 실패 시 Gemma 4 자율 비평 파이프라인으로 무중단 자동 전환.

---

## 🌐 3. 백엔드 REST API 계약 (`/api/chat`, `/api/photos`) `[As-Is 기구현]`

* `POST /api/chat/critique`: `{ "photo_id": "sha256...", "engine"?: "unipercept" | "gemma4" }` ➔ `CritiqueResponse` (4종 점수, 심층비평문, 영문앵커 반환)
* `GET /api/chat/critique/status/{photo_id}`: 비동기 3단계 진행률(`step`, `total_steps=3`, `active_section`, `skipped_steps`, `progress`, `status`) Polling
* `POST /api/chat/critique/cancel/{photo_id}`: 진행 중인 비평 생성 즉시 중단 및 모델 강제 언로드 (`force=True`)
* `DELETE /api/chat/critique/{photo_id}`: `ChatService.delete_critique` 위임 — `photo_critique_mutation_lock` 하에서 활성 비평 취소(`unload=False`), `deletion_generation` 증가, 비평 텍스트·영문 원문·4종 평점 `NULL` 초기화, 인메모리 상태 정리 및 DB 예외 시에도 `try/finally` 모델 강제 언로드(`force=True`) 보장
* `GET /api/chat/critiques?sort_by=recent|overall_score|iaa_score`: 평점순 정렬 지원 비평 목록 반환
* `POST /api/chat/critique-summary`: 다중 사진 포트폴리오 에디토리얼 종합 총평 생성

---

## 💻 4. 프론트엔드 타입 및 UI 계약 (`src/types/critique.ts`) `[As-Is 기구현]`

```typescript
export interface CritiqueItem {
  photo_id: string;
  file_name: string;
  file_path: string;
  capture_date?: string | null;
  camera_model?: string | null;
  lens_model?: string | null;
  f_number?: number | null;
  shutter_speed?: string | null;
  iso?: number | null;
  critique: string;
  critique_en?: string | null;    // UniPercept 영문 원문 지각 앵커
  overall_score?: number | null;  // 종합 평점 (0~100)
  iaa_score?: number | null;      // 미학 평점 (0~100)
  iqa_score?: number | null;      // 화질 평점 (0~100)
  ista_score?: number | null;     // 구조/질감 평점 (0~100)
  critique_updated_at?: string | null;
}
```

### 4.1. 한/영 원문 토글 및 마크다운 AST 렌더러 (`CritiqueContentRenderer.tsx`)
* `OriginalEnglishCritiqueCard.tsx`: UniPercept 8B VQA 영문 앵커 토글 렌더러 (`RAW EN` 배지).
* `critiqueParser.tsx`: 6-Way 스코어보드 추출, `determineThemeType` 테마 분류(`aesthetic`/`defect`/`advice`/`camera`/`structure`), 인라인 볼드/코드 렌더링.

### 4.2. 에디토리얼 내보내기 & 팝아웃 (`CritiqueDocumentModal.tsx`)
* Tauri 멀티윈도우 팝아웃(`/?popout=critique&photoId=...`) 및 Markdown/PDF 내보내기 지원.
* 마크다운 내보내기(`exportCritiqueToMarkdown`) 시 영문 원문(`critique_en`) 부록 자동 첨부.

### 4.3. 점수 산출 기준 안내 모달 (`ScoringGuideModal.tsx`)
* `CritiqueContentRenderer.tsx` 스코어보드 헤더 우측의 `[?] 점수 산출 가이드` 버튼 클릭 시 오픈.

---

## 🟢 5. [As-Is 기구현] 실측 모델 텔레메트리 기반 비평 진행률 추적 & 즉시 중단 명세 (ADR-06)

### 5.1. API 상태 응답 & 프론트엔드 타입 확장 (`schemas.py::CritiqueStatusResponse`, `src/types/critique.ts::CritiqueStatus`)
기존 `step`, `total_steps`, `message`, `progress`, `status` 계약은 100% 유지하며, 아래 `Optional` 텔레메트리 필드를 추가합니다(미전달/DB 폴백 시 `None`/`undefined`로 하위 호환).
* `sub_phase`: `Optional[CritiqueSubPhase]` (`"loading_model" | "vision_encode" | "scoring" | "prefill" | "generating" | "saving"`)
* `model_name`: `Optional[str] = None` (`"UniPercept 14B"` | `"Gemma 4 12B"` — UI 표시명 기준, 내부 식별자는 `unipercept`/`gemma4` 유지)
* `loaded_items`: `Optional[int] = None` (가중치 적재 완료 텐서 수 또는 VR 채점 완료 수)
* `total_items`: `Optional[int] = None` (전체 텐서 수 또는 VR 총 항목 수 `3`)
* `generated_tokens`: `Optional[int] = None` (현재 생성 단계의 실제 누적 토큰 수)
* `expected_tokens`: `Optional[int] = None` (로컬 EMA 보정 기준 예상 출력 토큰 수)
* `tokens_per_sec`: `Optional[float] = None` (실시간 토큰 생성 속도, `tok/s`)
* `prompt_tokens`: `Optional[int] = None` (입력 프롬프트 + 이미지 패치 토큰 수)
* `prompt_tps`: `Optional[float] = None` (Prefill 처리 속도, `tok/s`)
* `elapsed_sec`: `Optional[float] = None` (현재 비평 실행 누적 경과 시간, 초)
* `live_scores`: `Optional[CritiqueLiveScores] = None` (TS `{ iaa?: number; iqa?: number; ista?: number; overall?: number }`)

### 5.2. 백엔드 단계별 실측 계측, `vit_embeds` 1회 재사용 & 토큰 단위 즉시 중단
1. **Step 1-A (`loading_model`, UniPercept 14B)**: `load_unipercept_components`에서 `transformers.utils.logging.set_tqdm_hook()` 컨텍스트 매니저로 실제 파라미터 텐서 적재량(`loaded_items / total_items`)을 `150~200ms` 쓰로틀링으로 보고합니다(`finally`에서 이전 훅 반드시 원복).
2. **Step 1-B (`vision_encode`)**: `UniPerceptAdapter.generate_full_ensemble_critique`에서 `extract_feature(pixel_values)`를 1회만 실행하여 `vit_embeds`(약 24MB)를 VR 채점 3회(IAA/IQA/ISTA)와 VQA 1회에 공유하고, `finally`에서 `del vit_embeds` 및 `clear_mps_cache`로 즉시 해제합니다.
3. **Step 1-C (`scoring`, VR 3-Way)**: IAA → IQA → ISTA 각 도메인 완료 시 `loaded_items`(`1..3 / 3`) 및 `live_scores`에 실제 점수를 즉시 반영합니다.
4. **Step 2 (`prefill` → `generating`, UniPercept VQA)**: `language_model.generate()`에 커스텀 `BaseStreamer` + `StoppingCriteria`를 주입하여 첫 토큰 수신 전 `prefill`, 생성 중 `generated_tokens`·`tokens_per_sec`를 `150~200ms` 간격으로 갱신하고, `is_cancelled(photo_id, run_id)` 감지 시 다음 토큰 직전에 즉시 중단합니다.
5. **Step 3 (`loading_model` → `prefill` → `generating`, Gemma 4 12B)**: 60초 Keep-alive 캐시 히트 시 `loading_model`을 스킵하고, 콜드 로드 시 `"Gemma 4 12B 메모리 적재 중"`을 표시합니다. `mlx_vlm.generate()`를 `mlx_vlm.stream_generate()`로 전환해 `GenerationResult`에서 `prompt_tokens`, `prompt_tps`, `generation_tokens`, `generation_tps`를 직접 수집합니다. 서버 사이드 내부 버퍼에서 출력 헤더(`한 줄 총평` → `## 1.` → `## 2.` → `## 3.`) 출현을 감지해 상태 문구만 즉시 전환합니다(미완성 원문은 프론트엔드 미노출):
   - `한 줄 총평 정리 중` → `[1/3] 시각적 미학 및 EXIF 광학 진단 작성 중` → `[2/3] 구도 및 화질 결함·왜곡 분석 작성 중` → `[3/3] 현장 재촬영 및 보정 솔루션 작성 중`
   - 매 토큰 이터레이션마다 `check_cancelled()`를 확인하여 취소 시 즉시 `break` 및 모델 언로드를 수행합니다.
6. **Gemma 단독 폴백 (`engine="gemma4"`)**: Step 1·2를 생략하고 Step 3(`stream_generate` 텔레메트리 + 섹션 마일스톤) 계약을 동일하게 적용합니다.

### 5.3. 로컬 EMA 보정, 실측 기반 프로그레스 산출 & Out-of-Scope
* **로컬 EMA 학습 (`backend/app/services/critique_telemetry.py`)**: `CONFIG_DIR/critique_telemetry_ema.json`에 완료된 UniPercept VQA 토큰 수(초기값 `220`)와 Gemma 4 출력 토큰 수(초기값 `1400`)를 EMA($\alpha = 0.3$)로 저장합니다(파일 미존재/손상/권한 오류 시 기본값 폴백, 비평 실패 전파 금지).
* **구간 가중치 & 단조 증가 정책**: Step 1 `0~30%`(적재 `0~15%`, 비전 인코딩 `15~18%`, VR 3-Way `18~30%`), Step 2 `30~50%`(VQA 토큰/EMA, 상한 `49%` 점근), Step 3 `50~100%`(모델 전환/적재 `50~55%`, 생성 토큰/EMA + 섹션 마일스톤, 상한 `96%` 점근, `98~100%` DB 저장 `sub_phase="saving"` 및 완료 `step=3`). 적재/Prefill 대기 중에는 가짜 타이머로 `%`를 인위 상승시키지 않고 `elapsed_sec`와 `sub_phase`만 정직하게 갱신합니다.
* **명시적 제외 범위 (Out-of-Scope)**: 미완성 비평 본문 실시간 타이핑 미리보기, SSE 별도 스트리밍 채널 도입, VR 단일 도메인 forward pass 내부의 레이어별 `torch.mps.synchronize()` 강제 동기화.

### 5.4. 프론트엔드 Polling & UI 상태 계약
* `useCritiqueStatusPolling.ts`: 기본 Polling 주기를 `1200ms` → `400ms`로 단축하되 기존 `inFlight`·`visibility`·절전 복귀 가드를 100% 유지합니다.
* `CritiqueProgressWidget.tsx`: `buildCritiqueTimelineViewModel(status)` 기반 3단계 수직 타임라인 아코디언(`1. 시각 채점` → `2. 지각 앵커` → `3. 심층 비평`)으로 세부 단계·실측 텔레메트리(`model_name`, 텐서/Prefill/속도)·인라인 `live_scores` 칩 및 Step 3 4개 섹션 체크리스트를 렌더링합니다(텔레메트리 누락 구응답 및 `step=4` 레거시 입력은 3단계 타임라인으로 안전 폴백).
* `GlobalCritiqueToast.tsx` & `critiqueStatusHelpers.ts`: 진행 중 상태에서 세부 단계 문구와 속도/진행량 요약(`X.X tok/s` 등)을 표시하고, 기존 터미널 우선순위(`error` → `cancelled` → `completed` → `processing`)를 100% 유지합니다.

---

## 🟢 6. [As-Is 기구현] 3단계 수직 타임라인 로딩 UI 및 구조화 섹션 계약 (ADR-07)

### 6.1. API 상태 응답 & 프론트엔드 타입 변경 (`schemas.py :: CritiqueStatusResponse`, `critique_status.py :: CritiqueStatusManager`, `src/types/critique.ts :: CritiqueStatus`)
* **`total_steps` 3단계 통일 (`4` → `3`)**: `idle`/`processing`/`saving`/`completed`/`cancelled`/`error` 전 경로 및 DB 폴백(`_query_db_critique_fallback`)의 `total_steps`를 `3`으로 통일합니다. 저장(`98%`, `sub_phase="saving"`)과 완료(`100%`) 모두 `step=3, total_steps=3`으로 보고합니다.
* **`active_section: Optional[int] = None`** (TS `active_section?: number | null`):
  - `0`=`한 줄 총평`, `1`=`미학 · EXIF 광학 진단`, `2`=`구도 · 화질 결함 분석`, `3`=`재촬영 · 보정 솔루션`
  - Step 3 생성 진입 전(`loading_model`/`prefill`)이나 Step 1·2·터미널 상태에서는 `None`이며, `CritiqueStatusManager`는 `bool`을 제외한 `0 <= int <= 3`만 허용해 정제합니다.
* **`skipped_steps: Optional[List[int]] = None`** (TS `skipped_steps?: number[] | null`):
  - Gemma 단독 폴백(`engine="gemma4"` 또는 UniPercept 실패 폴백) 시 `[1, 2]`, 일반 앙상블 시 `None`.
  - `CritiqueStatusManager`는 `1..3` 유효 정수를 중복 제거·오름차순 정렬해 정제하며, `live_scores`와 동일하게 활성 런 동안 유지되고 `cancelled`/`error`/신규 런 시 `None`으로 초기화됩니다.

### 6.2. 백엔드 파이프라인 연동
* [`critique_telemetry.py`](../../../backend/app/services/critique_telemetry.py) (`CritiqueSectionMilestoneDetector`): `current_section_index: Optional[int]`(초기 `None` → `0..3` 단조 증가) 프로퍼티를 노출합니다.
* [`mlx_adapters.py`](../../../backend/app/services/mlx_adapters.py): `stream_generate` 상태 송출 시 `total_steps=3` 및 `active_section=state.detector.current_section_index`(미사용 시 `None`)를 전달합니다.
* [`unipercept_adapter.py`](../../../backend/app/services/unipercept_adapter.py) · [`chat_service.py`](../../../backend/app/services/chat_service.py) · [`critique_status.py`](../../../backend/app/services/critique_status.py): 모든 `update()` 호출을 `total_steps=3`으로 통일하고, `_emit_saving_critique_status`·`_emit_completed_critique_status`를 `step=3, total_steps=3`으로 전환하며, `_execute_gemma_critique_pipeline` 진입 시 `skipped_steps=[1, 2], live_scores=None`을 명시 기록합니다.

### 6.3. 프론트엔드 수직 타임라인 아코디언 UI 계약 (`CritiqueProgressWidget.tsx`, `critiqueStatusHelpers.ts`, `PhotoCritiqueView.tsx`)
* **레이아웃·토큰 제약**: `DetailPanel`(`420px`) 및 위젯 가용 폭(`~316px`)을 유지하고 [`App.css`](../../../src/App.css) 기존 디자인 토큰만 사용합니다.
* **상단 요약 바 & 프로그레스 바**: 좌측 스피너 + `AI 비평 분석 중`, 우측 `{progress}%` · `{mm:ss}`(경과 시간 존재 시), 하단 `4px` 단조 프로그레스 바(`--accent-focal`).
* **3단계 수직 타임라인 (`1. 시각 채점`, `2. 지각 앵커`, `3. 심층 비평`)**:
  - `done`: 1줄 압축 (`✓` + 단계명; Step 1은 우측에 `IAA`·`IQA`·`ISTA` 라이브 칩 인라인, Step 2는 `완료`).
  - `skipped` (`skipped_steps` 포함): 흐린 `-` 아이콘 + 단계명 + 우측 `생략` 라벨.
  - `pending`: 1줄 압축 (`○` + 흐린 단계명).
  - `active` (활성 단계만 `framer-motion` 펼침):
    1. **Step 1 (`시각 채점`)**: 우측 모델명/메트릭(`UniPercept 14B · 25/100 텐서` 등) + 펼침 영역(서브 단계 `가중치 적재` / `이미지 특징 인코딩` / `3-Way 점수 채점` + 산출된 라이브 칩).
    2. **Step 2 (`지각 앵커`)**: 우측 모델명/속도(`UniPercept 14B · 18.5 tok/s`) + 펼침 영역(`프롬프트 분석 (Prefill N tok)` 또는 `영문 지각 앵커 추출 (N tok)`).
    3. **Step 3 (`심층 비평`)**: 우측 모델명/속도(`Gemma 4 12B · 44.3 tok/s`) + 펼침 영역 3분기 — (a) `loading_model`/`prefill` 또는 `active_section == null`: 준비 상태 1줄만 표시(`Gemma 4 12B 메모리 적재 중` / `프롬프트 분석 중 · Prefill N tok` / `비평 작성 준비 중`), (b) `generating` & `active_section ∈ 0..3`: 4개 섹션 미니 체크리스트(`한 줄 총평` · `미학 · EXIF 광학 진단` · `구도 · 화질 결함 분석` · `재촬영 · 보정 솔루션`; `< k` `✓`, `=== k` `⟳` + `(N tok)`, `> k` `○`; 레거시 `active_section` 누락 시 `message` 키워드 폴백), (c) `saving` (`98%`): 4개 모두 `✓` + `결과 저장 중...`.
* **단일 `중단` 버튼 (`PhotoCritiqueView.tsx`)**: 헤더의 `중단` 버튼 1개만 유지하고 `<CritiqueProgressWidget status={status} />`로 중복 `onCancel` 전달을 제거합니다(단독 호출 호환을 위해 위젯 `onCancel?: () => void` 선택 프롭은 유지).

### 6.4. 5대 UI 상태 & 명시적 제외 범위 (Out-of-Scope)
* **5대 UI 상태 & 폴백**: `status === null` 또는 텔레메트리 없는 구응답은 Step 1 활성 + `"AI 모델 추론 진행 중"`으로 폴백(`NaN`/`undefined` 0건)하고, `step === 4` 레거시 입력은 Step 3으로 클램핑합니다. 에러/취소/완료 상태 전환은 기존 `CritiqueErrorBanner`/`CritiqueOverviewBody` 계약을 유지합니다.
* **Out-of-Scope**: `GlobalCritiqueToast`(`260px`) 현행 유지(기존 레이아웃 보존), DB 스키마·`400ms` Polling·취소 세대 토큰 구조 무변경, 미완성 원문 타이핑 노출 금지.

---

## 🟢 7. [As-Is 기구현] 크리틱 로딩 UI 텔레메트리 고도화 & 스튜디오 디자인 폴리싱 (ADR-08, `REFACTOR-15~17` 통합)

### 7.1. 백엔드 스키마·상태 관리·파이프라인 계약 (`schemas.py`, `critique_status.py`, `chat_service.py`, `mlx_adapters.py`, `src/types/critique.ts`)
* **`CritiqueSubPhase` `"polishing"` 추가**: Gemma 2차 문서 정돈 패스(`85%–96%`, `chat_service.py` `85%` 및 `mlx_adapters.py` `_run_document_structuring_stream`)가 `"generating"` 대신 `sub_phase="polishing"`을 송출해 Step 3 UI 문구 역행(`REFACTOR-15`)을 원천 차단합니다.
* **`CritiqueStatusResponse` / `CritiqueStatus` 신규 선택 필드 2종** (구응답·DB 폴백 시 `None`/`undefined`):
  - `step_durations: Optional[Dict[str, float]] = None` (TS `Record<string, number> | null`): 키 `"1" | "2" | "3"`, 값 유한 비음수 초(소수점 1자리). `CritiqueStatusManager`가 단조 시계로 단계 전환(`1→2`, `2→3`) 및 `completed` 진입 시 자동 산출·유지(방어 복사)하며, `cancelled`/`error`/신규 런 시 `None`으로 초기화합니다.
  - `model_cache_hit: Optional[bool] = None` (TS `boolean | null`): Gemma 4 60초 Keep-alive 캐시 적중 시 `True`, 콜드 로드 시 `False`를 송출하며 `cancelled`/`error`/신규 런 시 초기화합니다.
* **`_resolve_active_section` 방어 강화 (`REFACTOR-15`)**: `status in TERMINAL_STATUSES | {"idle"}`, `step != 3`, 또는 원본 `extra.get("sub_phase") is not None and sub_phase != "generating"` 시 무조건 `None`을 반환합니다.

### 7.2. 프론트엔드 타임라인 뷰모델 & SRP 분리 (`src/utils/critiqueTimelineHelpers.ts`, `src/utils/critiqueStatusHelpers.ts`)
* **SRP 분리 & 데드 코드 제거 (`REFACTOR-16`)**: `critiqueStatusHelpers.ts`(849줄)에서 타임라인 로직을 전용 `src/utils/critiqueTimelineHelpers.ts`로 분리하고 `src/` 호출부 0건인 `formatCritiquePhaseMetric`·`formatCritiqueTelemetryLine`(및 내부 `formatGeneratingMetric`/`formatPrefillMetric`)을 제거하며, 모든 함수를 ~30줄 이내로 유지합니다.
* **ETA 산출 (`formatCritiqueEtaLabel`)**: `sub_phase === 'generating'` & `generated_tokens >= 10` & `expected_tokens > 0` & `tokens_per_sec > 0` 조건에서만 잔여 초 `Math.round((expected - generated) / tps)`를 계산해 `~{N}초 남음`(`>=60s` 시 `~{M}분 {S}초 남음`)을 반환하고, `generated_tokens >= expected_tokens` 시 `"마무리 중"`, 블로킹 대기(`loading_model`/`vision_encode`/`prefill`/`polishing`/`saving`) 및 비유한·누락 입력 시 `null`을 반환합니다.
* **토큰 분량 · 점수 칩 위계 · 적재 비율 · 소요시간**:
  - **토큰 분량**: Step 2 본문 및 Step 3 펼침 상단 서브라벨에 `"{generated} / ~{expected} tok"`(예상치 누락·비유한 시 `"{generated} tok"`)를 표시해 체크리스트 각 행은 섹션 상태와 활성 라벨만 간결하게 유지합니다.
  - **라이브 점수 칩 위계**: `extractCritiqueLiveScoreChips`는 `IAA`/`IQA`/`ISTA`(`variant: 'neutral'`)에 더해 `live_scores.overall` 존재 시 `종합` 칩(`variant: 'accent'`)을 반환합니다.
  - **적재 비율 & 단계 소요시간**: Step 1 `loading_model` 시 `loadingRatio`(`0..1` 클램핑)를 산출하고, 완료 단계에 `step_durations[String(step)]`가 유효하면 `"11.2s"`/`"1m 05s"` 배지를 반환(누락 시 `"완료"`)합니다.
* **Step 3 4분기 (`preparing` | `checklist` | `polishing` | `saving`)**: `preparing` 시 `model_cache_hit === true`면 `"메모리 캐시 유지"` 힌트를 부기하고, `activeIdx === null` 폴백 문구는 `critiqueStatus?.message?.trim() || '비평 작성 준비 중'`을 사용합니다. `polishing`(`85%–96%`)은 4섹션 모두 `✓` + `"문서 양식 정돈 중..."`, `saving`(`98%`)은 4섹션 모두 `✓` + `"결과 저장 중..."`을 반환합니다.

### 7.3. 스튜디오 디자인·모션·접근성 폴리싱 (`CritiqueProgressWidget.tsx`, `App.css`)
* **1px 수직 타임라인 레일 & 아이콘 축 통일**: 접힌 행/활성 카드 전 단계 아이콘을 동일 `16px` 수직축에 정렬(5px 지그재그 제거)하고, 단계 사이를 1px 레일(완료 `--status-success`, 나머지 `--border-subtle`)로 연결합니다.
* **리세스 표면 & 액센트 · 대기 쉬머 · 미니 바**: `widgetCard`에서 플로팅용 `var(--shadow-nav)` 및 불필요한 `marginBottom: 14px`를 제거해 깔끔한 리세스 표면으로 정돈하고, 활성 카드 좌측 `2px --accent-focal` 바를 배치합니다. `loading_model`/`vision_encode`/`prefill` 대기 구간에는 `App.css` `.critique-wait-shimmer`를, Step 1 `loading_model` 내부에는 `loadingRatio` 기반 `2px` 텐서 적재 미니 바를 렌더링합니다.
* **단일줄 `tabular-nums` 메타 · 칩 위계 · 모션/접근성 (`REFACTOR-16`)**: 헤더 우측에는 단일줄 수치(`25/100 텐서`, `44.3 tok/s`)만 `fontVariantNumeric: 'tabular-nums'` 고정폭으로 배치하고 모델명은 펼침 상단 서브라벨로 내립니다. `neutral` 칩(`--bg-elevated`/`--border-subtle`)과 `종합` 칩(`--accent-focal-subtle`/`--accent-focal-glow`)에 순차 pop-in을 적용하고, `<TimelineStepExpanded key={...} />` 직접 자식 `key`·exit 여백 점프 제거·체크리스트 첫 줄 아이콘 정렬·`type="button"`·`role="progressbar"`(`aria-value*`)를 적용합니다.

### 7.4. Out-of-Scope & 폴백 불변식
* `GlobalCritiqueToast`(`260px`) 현행 유지, `PhotoCritiqueView` 헤더 단일 `중단` 버튼 유지, DB 스키마·`400ms` Polling·취소 세대 토큰 무변경, 미완성 원문 타이핑 노출 금지 및 신규 필드 누락/비유한 입력 시 `NaN`/`undefined` 0건 폴백을 보장합니다.

---

## 🟡 8. [To-Be] 향후 변경사항

현재 예정된 추가 변경사항 없음.
