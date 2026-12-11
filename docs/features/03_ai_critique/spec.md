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
* `GET /api/chat/critique/status/{photo_id}`: 비동기 4단계 진행률(`step`, `progress`, `status`) Polling
* `POST /api/chat/critique/cancel/{photo_id}`: 진행 중인 비평 생성 즉시 중단 및 모델 강제 언로드 (`force=True`)
* `DELETE /api/chat/critique/{photo_id}`: 비평 텍스트 및 4종 평점 `NULL` 초기화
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
* **구간 가중치 & 단조 증가 정책**: Step 1 `0~30%`(적재 `0~15%`, 비전 인코딩 `15~18%`, VR 3-Way `18~30%`), Step 2 `30~50%`(VQA 토큰/EMA, 상한 `49%` 점근), Step 3 `50~98%`(모델 전환/적재 `50~55%`, 생성 토큰/EMA + 섹션 마일스톤, 상한 `96%` 점근), Step 4 `98~100%`(DB 저장 및 완료). 적재/Prefill 대기 중에는 가짜 타이머로 `%`를 인위 상승시키지 않고 `elapsed_sec`와 `sub_phase`만 정직하게 갱신합니다.
* **명시적 제외 범위 (Out-of-Scope)**: 미완성 비평 본문 실시간 타이핑 미리보기, SSE 별도 스트리밍 채널 도입, VR 단일 도메인 forward pass 내부의 레이어별 `torch.mps.synchronize()` 강제 동기화.

### 5.4. 프론트엔드 Polling & UI 상태 계약
* `useCritiqueStatusPolling.ts`: 기본 Polling 주기를 `1200ms` → `400ms`로 단축하되 기존 `inFlight`·`visibility`·절전 복귀 가드를 100% 유지합니다.
* `CritiqueProgressWidget.tsx`: 현재 세부 단계 문구 + 실측 텔레메트리 행(`model_name`, 적재 시 `loaded/total 텐서`, Prefill 시 `Prefill N tok`, 생성 시 `N tok · X.X tok/s`, 공통 `mm:ss` 경과시간) + VR 완료 `live_scores` 컴팩트 칩(`IAA`, `IQA`, `ISTA`)을 렌더링합니다. 텔레메트리 필드가 없는 구응답은 기존 4단계 UI로 안전 폴백합니다.
* `GlobalCritiqueToast.tsx` & `critiqueStatusHelpers.ts`: 진행 중 상태에서 세부 단계 문구와 속도/진행량 요약(`X.X tok/s` 등)을 표시하고, 기존 터미널 우선순위(`error` → `cancelled` → `completed` → `processing`)를 100% 유지합니다.

---

## 🟡 [To-Be]

현재 예정된 추가 변경사항 없음
