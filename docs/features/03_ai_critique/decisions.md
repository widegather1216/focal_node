> 🧭 [Master Hub](../../README.md) / [03_ai_critique](./README.md) / **ADR** · [Arch](./architecture.md) · [Spec](./spec.md) · [QA](./verification.md)

# [Decisions (ADR)] 03. On-Demand AI Critique & Editorial Export

---

### [ADR-01] 2단계 지연 분석 파이프라인 (경량 인덱싱 태깅과 심층 비평의 분리)
- **배경**: 1단계 폴더 인덱싱 시점에 수천 장의 사진에 대해 무거운 다중 패스 심층 비평(UniPercept 8B 6-Pass 채점/비평 + Gemma 4 2-Pass 번역/구조화)까지 전수 실행하면 초기 인덱싱이 수십 시간 지연됨.
- **결정**: 1단계 인덱싱에서는 검색에 필수적인 SigLIP 2 임베딩/제로샷 힌트와 Gemma 4 경량 캡션/태그(`generate_caption_and_tags`)만 추출하고, 고비용 심층 비평은 사용자가 선택한 사진에 대해서만 온디맨드로 수행한 뒤 `ai_analysis`에 영구 캐싱함.
- **영향**: 초기 인덱싱 속도를 유지하면서도 필요한 사진에 최고 품질의 2-모델 협업 전문 비평 제공.

### [ADR-02] 클라이언트 사이드 에디토리얼 PDF/Markdown 생성
- **배경**: 백엔드에서 PDF 렌더링 라이브러리(wkhtmltopdf 등)를 번들링하면 PyInstaller 용량 증가 및 OS 폰트 의존성 문제가 발생함.
- **결정**: 프론트엔드 `CritiqueDocumentModal`에서 브라우저 네이티브 폰트와 `jsPDF`를 활용하여 클라이언트 사이드로 PDF/Markdown을 생성함.
- **영향**: 사이드카 바이너리 경량화 및 화면에 보이는 매거진 타이포그래피와 동일한 PDF 출력 품질 확보.

### [ADR-03] 6-Way 정량 평점(`overall`/`iaa`/`iqa`/`ista`) 및 영문 원문(`critique_en`)의 DB 컬럼 정규화
- **배경**: UniPercept가 산출한 정밀 실수 점수를 `ai_analysis.critique` 텍스트 상단에 문자열로만 합쳐 저장하면, 프론트엔드가 취약한 정규식 파싱에 의존해야 하고 SQL 레벨에서 점수 기반 필터링이나 고득점 정렬이 불가능함.
- **결정**: `ai_analysis` 테이블에 `overall_score`, `iaa_score`, `iqa_score`, `ista_score` (`FLOAT`, 인덱스) 및 `critique_en` (`TEXT`) 컬럼을 정규화하여 분리 저장하고, 기존 사용자 DB는 `run_migrations()`에서 자동 파싱 백필을 수행함.
- **영향**: `02_search_curation` 도메인의 최소 평점 기반 스마트 앨범 필터링 및 비평 아카이브 고득점 정렬을 SQL 인덱스로 고속 수행 가능.

### [ADR-04] 미학 주도형 EXIF 적응적 종합 평점 모델(Adaptive Perceptual Scoring) 및 점수 가이드 모달 채택
- **배경**: 기존 단순 고정 선형 가중합(`0.4*iaa + 0.3*iqa + 0.3*ista`)은 UniPercept ISTA가 '구조/표면 질감 풍부도(Texture Richness)'를 측정한다는 특성을 간과하여, 배경 보케가 들어간 감성 인물 사진이나 미니멀리즘 풍경 사진이 텍스처 결핍으로 인해 부당하게 70점대로 감점되고, 반대로 약간의 모션 블러/노이즈가 있더라도 예술성과 구도가 뛰어난 감성 스냅이 기계적 화질(IQA) 감점으로 B컷 취급을 받는 심각한 왜곡이 발생함.
- **결정**:
  1. **EXIF 광학 적응형 4대 가중치**: 조리개($F$) 및 $\text{ISO}$ 메타데이터를 기반으로 [인물/감성($F \le 2.8$)], [풍경/건축($F \ge 5.6$)], [야경/스트리트($\text{ISO} \ge 1600$)], [표준 데일리] 4개 모드로 가중치를 동적 재배분하여 얕은 심도 사진의 질감 감점을 원천 차단함.
  2. **미학적 탁월성 보너스($\Delta_{\text{aesthetic}}$)**: $\text{IAA} \ge 75$ 및 $\text{IAA} > \text{IQA}$ 조건에서 미학과 화질 격차의 25% 비율을 감성 상쇄 보너스로 환급하여 명작 감성 스냅을 보호함.
  3. **기존 DB 자동 백필**: 기동 시 `run_migrations()`에서 `image_metadata`와 조인하여 이미 평점이 존재하는 사진들의 `overall_score`를 새 수식으로 일괄 자동 재계산함.
  4. **스코어보드 UI 유지 및 점수 가이드 모달**: 스코어보드 본체는 기존 4개 프로그레스 바 UI를 100% 깔끔하게 유지하고, 상단에 `[?] 점수 산출 가이드` 버튼을 두어 `ScoringGuideModal`에서 사진학적 기준과 수식을 투명하게 안내함.

### [ADR-05] UniPercept 단일 패스 앵커 + Gemma 4 지각 기반 직접 비평 아키텍처 채택
- **배경**:
  1. UniPercept 8B는 지각 수준(IAA/IQA/ISTA) 채점에 특화되어 있으나, 장문의 학술 비평문을 생성(VQA)하도록 강제하면 Greedy Search(`do_sample=False`) + 높은 `repetition_penalty(1.2)`로 인해 어휘 붕괴(Word Salad, 문법 파괴, 특수문자 깨짐)가 발생하고, 비평문 대신 사물 속성 분해표 수준의 딱딱한 데이터셋 라벨만 나열되는 결함이 발생함.
  2. VQA 3회 + Gemma 4 2단계 번역으로 총 8번의 대형 AI 모델 추론이 순차 실행되어 사진 1장당 3~5분이 소요되는 극심한 지연과 28GB 메모리 스왑이 발생함.
- **결정**:
  1. **UniPercept 역할 집중**: 모델 본래의 최고 강점인 VR 3-Way 채점과 1회의 '단일 패스 통합 지각 VQA(미학/화질/질감의 유기적 3~4문장 앵커 추출)'만 수행하고 즉시 언로드함. 디코딩 파라미터를 `repetition_penalty=1.0`, `do_sample=True`, `temperature=0.7`로 정상화하여 어휘 붕괴를 원천 방지함.
  2. **Gemma 4 지각 앵커 기반 직결 생성**: 기존의 기계적 2단계 번역(Step 1 직역 + Step 2 감수)을 폐지하고, Gemma 4가 [사진 픽셀 + EXIF + UniPercept VR 점수 + UniPercept 영문 지각 앵커]를 직접 종합하여 고품질 한국어 리포트(3대 헤더 + 한 줄 총평)를 완성함.
  3. **실전 촬영/보정 솔루션 확장**: UniPercept의 시각적 판단을 100% 뼈대로 수용하되, Gemma 4의 사진학 전문 지식을 활용하여 셔터/조리개/초점거리 조작, 라이팅 앵글, 라이트룸 컬러 커브/HSL 조정 등 실전 조언을 풍부하게 살붙임.
- **영향**:
  - 비평 생성 전체 시간: 기존 3~5분 ➔ **20~30초**로 대폭 단축.
  - UniPercept 어휘 붕괴 및 사물 분해표 나열 문제 100% 원천 해결.
  - UniPercept의 뛰어난 미학/화질 감지력과 Gemma 4의 유려한 한국어 문장력/사진학 지식의 시너지 극대화.
  - 기존 DB 스키마, REST API, 프론트엔드 UI 100% 하위 호환 유지.

---

### [ADR-06] 실측 모델 텔레메트리 기반 비평 진행률 추적, 서버 사이드 섹션 마일스톤 감지 및 `vit_embeds` 1회 재사용
- **배경**:
  1. 기존 비평 진행률(`CritiqueStatus`)은 `5% → 12% → 22% → 32% → 50% → 75% → 100%` 고정 상수만 보고하며, 전체 시간의 대부분을 차지하는 UniPercept 가중치 적재(`AutoModel.from_pretrained`), VQA 생성(`language_model.generate`), Gemma 4 생성(`mlx_vlm.generate`)이 모두 블로킹 호출이어서 수십 초 동안 UI가 정지된 것처럼 보이고 중단 버튼 반응도 늦어짐.
  2. 비평 본문은 스코어보드·한 줄 총평·3대 테마 카드로 조립되는 에디토리얼 문서이므로, 미완성 마크다운 원문을 생으로 타이핑 노출하기보다 현재 모델이 어느 섹션/단계를 어느 속도와 분량으로 처리 중인지 정직하게 보여주는 UI가 적합함.
  3. 또한 `extract_feature(pixel_values)`가 IAA·IQA·ISTA·VQA에서 매번 중복 호출되어 불필요한 비전 인코딩 비용이 발생함.
- **결정**:
  1. **기존 JSON Polling 확장 (`400ms`)**: 별도 SSE 채널 없이 `CritiqueStatusResponse`에 `sub_phase`, `model_name`, `loaded_items`/`total_items`, `generated_tokens`/`expected_tokens`, `tokens_per_sec`, `prompt_tokens`/`prompt_tps`, `elapsed_sec`, `live_scores` 선택 필드를 추가하고 프론트엔드 Polling 주기를 `400ms`로 단축함.
  2. **실측 계측 & 토큰 단위 즉시 중단**: UniPercept 가중치 적재는 `transformers.utils.logging.set_tqdm_hook()`으로, VQA는 `BaseStreamer` + `StoppingCriteria`로, Gemma 4는 `mlx_vlm.stream_generate()`로 교체해 실제 적재량·토큰 수·`tok/s`를 `150~200ms` 쓰로틀링 수집하고 매 토큰 취소 체크로 즉시 중단함.
  3. **원문 미노출 서버 사이드 섹션 감지 & 로컬 EMA 보정**: Gemma 4 출력 버퍼의 `한 줄 총평` → `## 1.` → `## 2.` → `## 3.` 헤더 출현을 백엔드에서만 감지해 상태 문구를 자동 전환하고, `CONFIG_DIR/critique_telemetry_ema.json`의 EMA(초기값 `220`/`1400`)로 진행률 바를 보정함.
  4. **`vit_embeds` 1회 공유 & 레이어별 MPS 동기화 배제**: `extract_feature()`를 초반 1회만 호출해 VR/VQA에 공유 후 `finally`에서 해제하며, VR 1회 forward pass 내부의 레이어별 `torch.mps.synchronize()` 훅은 GPU 파이프라인 정체 방지를 위해 배제함.
- **영향**:
  - 가짜 애니메이션 없이 실제 모델 적재량·토큰·`tok/s`·중간 VR 점수·작성 섹션을 실시간 시각화하고 중단 반응성을 즉시 수준으로 개선 (`UniPercept` UI 표시명은 `InternViT-6B + Qwen2.5-8B` 합산 파라미터 기준 `"UniPercept 14B"`로 표기).
  - `vit_embeds` 4회 중복 인코딩 제거로 스코어링·앵커 추출 속도 향상.
  - 선택 필드 기반 확장으로 기존 DB 폴백·테스트·클라이언트와 100% 하위 호환 유지.

---

### [ADR-07] 3단계 통일(평론 완성 제거) 및 수직 타임라인 아코디언 크리틱 로딩 UI 채택
- **배경**:
  1. 기존 4단계 중 `4. 평론 완성`은 DB 저장(`98%`, 수 ms) 직후 즉시 완료 화면으로 전환되어 로딩 단계로서 실효성이 없으며, 좁은 `DetailPanel`(`420px`, 내부 가용 폭 `~316px`) 공간을 불필요하게 점유함.
  2. `CritiqueProgressWidget` 상단 1줄에 스피너·긴 섹션 문구(`"[1/3] 시각적 미학 및 EXIF 광학 진단 작성 중"` 등)·`3 / 4` 배지·중복 `중단` 버튼이 공존해 메시지 영역이 `~168px`로 협소해지고 `text-overflow: ellipsis`로 잘려 현재 작성 구간을 파악하기 어려움.
- **결정**:
  1. **백엔드·프론트 3단계(`total_steps=3`) 통일**: `1. 시각 채점` → `2. 지각 앵커` → `3. 심층 비평` 3단계로 정리하고, DB 저장(`98%`, `sub_phase="saving"`)과 완료(`100%`)를 Step 3 마무리(`step=3, total_steps=3`)로 편입함.
  2. **구조화 섹션/생략 계약 추가**: `CritiqueStatusResponse`/`CritiqueStatus`에 선택 필드 `active_section: Optional[int]`(`0..3`) 및 `skipped_steps: Optional[List[int]]`(Gemma 단독 폴백 시 `[1, 2]`)를 추가하여 문자열 파싱 의존을 제거하고 레거시 폴백 호환을 유지함.
  3. **수직 타임라인 아코디언 UI & 단일 `중단` 버튼**: 완료 단계는 1줄 압축(Step 1은 `IAA`/`IQA`/`ISTA` 칩 인라인), 생략 단계는 `- · 생략`으로 구분, 활성 단계만 펼쳐 세부 진행을 표시함(Step 3은 적재/Prefill 동안 준비 1줄, 생성 중 4개 섹션 체크리스트, 저장 `98%` 시 4개 모두 `✓` + `결과 저장 중...`). `PhotoCritiqueView` 헤더의 `중단` 버튼 1개만 유지하고 `GlobalCritiqueToast`(`260px`)는 현행 유지(Out-of-Scope).
- **영향**:
  - `420px` 패널 폭을 유지한 채 섹션 텍스트 잘림 0% 달성 및 현재/완료/남은 비평 섹션의 즉각적 가시성 확보.
  - `skipped_steps` 도입으로 Gemma 단독 폴백 시 Step 1·2의 거짓 완료(`✓`) 오표시 원천 방지.

---

### [ADR-08] 크리틱 로딩 UI 텔레메트리 고도화(ETA · 분량 · 종합 칩 · 단계 소요시간 · 캐시 적중) 및 스튜디오 디자인 폴리싱
- **배경**:
  1. 백엔드가 이미 EMA `expected_tokens`·`tokens_per_sec`·`live_scores.overall`·`loaded_items/total_items`를 송출하고 있음에도 UI는 단순 누적 토큰과 3개 동색 칩만 노출해 대기 분량/남은 시간 감각과 시각 위계가 약함.
  2. 현재 `CritiqueProgressWidget`은 접힌 행(`padding: 3px 6px`)과 활성 카드(`border: 1px` + `padding: 8px 10px`) 간 아이콘 5px 좌우 지그재그, 리세스 영역 내 과잉 `var(--shadow-nav)` 및 하단 14px 데드 여백, 좁은 `~288px` 폭에서의 `headerMeta` 2줄 줄바꿈 위험, Gemma 2차 문서 정돈(`85%–96%`) 시 `'비평 작성 준비 중'` 역행(`REFACTOR-15`) 및 `AnimatePresence` 직접 자식 `key`/exit 6px 점프(`REFACTOR-16`)가 잔존함.
- **결정**:
  1. **백엔드 텔레메트리 확장 & 방어 강화**: `sub_phase`에 `"polishing"` 추가, `CritiqueStatusResponse`/`CritiqueStatus`에 선택 필드 `step_durations` (`"1"|"2"|"3"`→초, `CritiqueStatusManager` 단조 시계 자동 산출) 및 `model_cache_hit` (`bool`) 추가, `_resolve_active_section` Step 3/비정상 `sub_phase` 억제(`REFACTOR-15`).
  2. **프론트엔드 SRP 분리 & 뷰모델 고도화**: `critiqueStatusHelpers.ts`에서 `src/utils/critiqueTimelineHelpers.ts`를 분리하고 0-caller 데드 포매터를 제거(`REFACTOR-16`). 생성 구간(`generated_tokens >= 10`·`expected_tokens > 0`·`tokens_per_sec > 0`) 한정 ETA(`~18초 남음`/`마무리 중`), `615 / ~1,400 tok` 분량 표기, 중립 3칩(`IAA`·`IQA`·`ISTA`) + Leica Red `종합` 칩 위계, Step 1 `loadingRatio` 2px 미니 바, 완료 단계 소요시간(`11.2s`/`6.8s`), Step 3 4분기(`preparing`/`checklist`/`polishing`/`saving`) + `"메모리 캐시 유지"` 힌트 구현.
  3. **스튜디오 디자인 폴리싱 & 테스트 보강**: 1px 수직 타임라인 레일 및 동일 `16px` 아이콘 수직축 통일, `widgetCard` 그림자/하단 여백 정리, 활성 카드 좌측 2px `--accent-focal` 바 + `vision_encode`/`prefill`/`loading_model` 대기 쉬머(`.critique-wait-shimmer`), 헤더 우측 단일줄 고정폭(`tabular-nums`) 메타, 칩 pop-in, `AnimatePresence` 직접 자식 `key`/부드러운 exit/첫 줄 체크리스트 아이콘 정렬/`type="button"`/`role="progressbar"` 적용 및 `REFACTOR-17` 테스트 격리·커버리지 통합.
- **영향**:
  - `420px` `DetailPanel` 및 `GlobalCritiqueToast`(`260px` Out-of-Scope) 계약을 보존하면서 스튜디오급 정렬·가독성·체감 반응성과 `REFACTOR-15~17` 클린코드 부채를 단일 4단계 이터레이션으로 동시 해소.
