> 🧭 [Master Hub](../../README.md) / [03_ai_critique](./README.md) / **Arch** · [Spec](./spec.md) · [QA](./verification.md) · [ADR](./decisions.md)

# [Architecture] 03. On-Demand AI Critique & Editorial Export

---

## 🏛️ 1. 2단계 온디맨드 AI 비평, 정규화 저장 및 에디토리얼 내보내기 흐름도

```mermaid
flowchart TD
    UI["PhotoCritiqueView / CritiqueView / GlobalCritiqueToast"] -->|POST /api/chat/critique| ChatRouter["backend/app/api/chat.py"]
    UI -.->|JSON Polling 400ms: GET /critique/status/{id}| ChatRouter
    UI -.->|취소: POST /critique/cancel/{id}| ChatRouter
    ChatSvc -->|3단계 진행률: total_steps=3, active_section, skipped_steps| UI
    
    ChatRouter --> ChatSvc["ChatService & critique_status.py"]
    ChatSvc --> Telemetry["critique_telemetry.py\n(tqdm_hook · BaseStreamer · 섹션 마일스톤 · 로컬 EMA)"]
    Telemetry --> ChatSvc
    ChatSvc --> GPULock["GPU_LOCK (Metal 직렬화)"]
    
    GPULock -->|1단계: engine='unipercept'| UniPercept["UniPerceptAdapter (PyTorch MPS)\n가중치 적재 실측 + vit_embeds 1회 공유\n3-Way VR 채점(live_scores) + VQA BaseStreamer/StoppingCriteria"]
    UniPercept -->|2단계: 지각 앵커 기반 직접 심층 비평| Gemma4["GemmaAdapter (Gemma 4 12B-it MLX)\nstream_generate() 토큰·속도 계측 & 서버 섹션 감지\n한국어 마크다운 리포트 완성 & 60초 Keep-alive"]
    GPULock -->|단독: engine='gemma4'| Gemma4
    
    ChatSvc -->|정규화 저장: critique + critique_en + 4종 평점| PhotoRepo["PhotoRepository\n(SQLite ai_analysis 테이블)"]
    UI -->|모달/팝아웃 열람 및 MD/PDF 생성| DocModal["CritiqueDocumentModal.tsx\n(html2canvas + jsPDF + save_binary_file IPC)"]
```

---

## 🏗️ 2. 도메인 파일 트리 및 단일 책임 (SRP)

> 상태 태그: `[기존]` (ADR-05~ADR-08 전 계층 구현 완료)

- **Backend / Core (`backend/app/`)**:
  - `[기존]` [`models.py`](../../../backend/app/models.py): `AIAnalysis`에 `overall_score`, `iaa_score`, `iqa_score`, `ista_score`, `critique_en` 컬럼
  - `[기존]` [`schemas.py`](../../../backend/app/schemas.py): `CritiqueSubPhase` `"polishing"` 추가 및 `step_durations` · `model_cache_hit` 선택 필드 계약 (`total_steps=3`, `active_section`, `skipped_steps` 유지)
  - `[기존]` [`database.py`](../../../backend/app/database.py): `run_migrations()`의 EXIF 조인 기반 `overall_score` 적응형 재계산 백필·`COALESCE` 하위 점수 보존 및 `sanitize_finite_float` 비유한 숫자 정제 로직
  - `[기존]` [`chat.py`](../../../backend/app/api/chat.py): 비평 생성/Polling/취소/삭제(`ChatService.delete_critique` 위임)/총평 및 평점 정렬·비유한 정제(`_to_critique_item_response`) 지원 얇은 컨트롤러 라우터
  - `[기존]` [`base_model.py`](../../../backend/app/services/base_model.py): `GPU_LOCK` 기반 어댑터 베이스 및 비-MPS 안전 캐시 가드(`clear_mps_cache`/`clear_mlx_cache`)
  - `[기존]` [`scoring.py`](../../../backend/app/services/scoring.py): EXIF 적응형 4대 가중치, 미학적 탁월성 보너스 및 종합 평점 산출 순수 연산 모듈
  - `[기존]` [`critique_prompts.py`](../../../backend/app/services/critique_prompts.py): ADR-05 Gemma 4/UniPercept 프롬프트 상수 및 EXIF 컨텍스트 포매터
  - `[기존]` [`critique_db_helpers.py`](../../../backend/app/services/critique_db_helpers.py): 재진입 RWLock(`_CritiqueMutationRWLock`, Read→Write 업그레이드 `RuntimeError` 가드·대기 중단 시 리더 깨우기)·단일 사진 락(`photo_critique_mutation_lock` refcount 예외 안전)·커밋 전 삭제/세대 검증(`_assert_persistence_allowed`)·`sanitize_finite_float` 재사용 및 비평 DB 저장/조회 헬퍼
  - `[기존]` [`critique_telemetry.py`](../../../backend/app/services/critique_telemetry.py): 로컬 EMA 보정기·쓰로틀러·`CritiqueSectionMilestoneDetector.current_section_index`(`0..3`)·지연 `BaseStreamer`/`StoppingCriteria`·`set_tqdm_hook` 헬퍼
  - `[기존]` [`chat_service.py`](../../../backend/app/services/chat_service.py): 3단계(`total_steps=3`) 진행률, `gemma4` 폴백 `skipped_steps=[1, 2]`, 2차 문서 정돈 `sub_phase="polishing"`(`85%`) 오케스트레이션 및 비평/폴더 삭제 퍼사드(`delete_critique`·`critique_deletion_write_lock`·`photo_deletion_write_lock`·`invalidate_critiques_for_deleted_photos_locked`·`finalize_deleted_photo_critiques`, `try/finally` 언로드 보장)
  - `[기존]` [`critique_status.py`](../../../backend/app/services/critique_status.py): `total_steps=3`, `step_durations` 단조 계측·`model_cache_hit` 관리 및 `_resolve_active_section` Step 3/비정상 `sub_phase` 방어 강화
  - `[기존]` [`ai_parser.py`](../../../backend/app/services/ai_parser.py): Gemma JSON 출력 파서 및 활성 프롬프트 재노출 모듈
  - `[기존]` [`siglip_adapter.py`](../../../backend/app/services/siglip_adapter.py): SigLIP 2 임베딩/제로샷 태깅 전담 어댑터
  - `[기존]` [`mlx_adapters.py`](../../../backend/app/services/mlx_adapters.py): `mlx_vlm.stream_generate()` 기반 `active_section` 송출, `model_cache_hit` 보고 및 문서 정돈 `sub_phase="polishing"`(`85%–96%`) 연동
  - `[기존]` [`unipercept_runtime.py`](../../../backend/app/services/unipercept_runtime.py): `set_tqdm_hook` 기반 가중치 텐서 적재량 실측 보고 및 이전 훅 원복
  - `[기존]` [`unipercept_adapter.py`](../../../backend/app/services/unipercept_adapter.py): `vit_embeds` 1회 공유·VR `live_scores`·VQA 스트리밍 및 `total_steps=3` 상태 보고
  - `[기존]` [`unipercept_utils.py`](../../../backend/app/services/unipercept_utils.py): UniPercept 단일 패치(448x448) 이미지 전처리 및 점수 토큰 매핑 유틸리티
- **Frontend / Client (`src/`)**:
  - `[기존]` [`critique.ts`](../../../src/types/critique.ts): `CritiqueSubPhase` `'polishing'` 및 `step_durations`, `model_cache_hit` 선택 필드 포함
  - `[기존]` [`activePhotoList.ts`](../../../src/utils/activePhotoList.ts): 활성 탭(비평 `['critiques']` prefix / 갤러리) 기반 사진 목록 캐시 추출 유틸
  - `[기존]` [`critiqueMarkdownParser.ts`](../../../src/utils/critiqueMarkdownParser.ts): 마크다운 AST 블록 파서, 6-Way 스코어보드/한 줄 총평 추출 및 텍스트 정제 유틸
  - `[기존]` [`critiqueParser.tsx`](../../../src/utils/critiqueParser.tsx): 인라인 마크다운 강조 렌더러 및 AST 파서 재노출 모듈
  - `[기존]` [`critiquePrintTemplate.ts`](../../../src/utils/critiquePrintTemplate.ts): XSS 이스케이프 HTML 인쇄 템플릿 및 Markdown 내보내기 직렬화
  - `[기존]` [`critiqueExportHelpers.ts`](../../../src/utils/critiqueExportHelpers.ts): Tauri 저장 다이얼로그/IPC, 이미지 디코딩 대기 및 A4 캔버스 PDF 슬라이싱
  - `[기존]` [`critiqueExporter.ts`](../../../src/utils/critiqueExporter.ts): Markdown/PDF 내보내기 진입점 및 진행 상태 오케스트레이션
  - `[기존]` [`critiqueTimelineHelpers.ts`](../../../src/utils/critiqueTimelineHelpers.ts): 3단계 수직 타임라인 뷰모델, ETA, `generated / ~expected tok`, 중립/강조 `종합` 칩, `loadingRatio`, `step_durations` 및 Step 3 4분기 해석 전담 모듈 (`critiqueStatusHelpers.ts`에서 SRP 분리)
  - `[기존]` [`critiqueStatusHelpers.ts`](../../../src/utils/critiqueStatusHelpers.ts): 토스트 상태 뷰 해석, 진행률 클램핑 및 연결 복구 헬퍼 전담 (타임라인 분리 및 데드 포매터 제거)
  - `[기존]` [`critiqueScoreHelpers.ts`](../../../src/utils/critiqueScoreHelpers.ts): 4종 평점(`overall`/`iaa`/`iqa`/`ista`) 및 영문 원문(`critique_en`) 정규화·선택 공유 헬퍼
  - `[기존]` [`critiqueRequestHelpers.ts`](../../../src/utils/critiqueRequestHelpers.ts): `photoId`별 `AbortController`/타이머 격리, 비평 요청/취소/삭제 오케스트레이션 및 에러 맵
  - `[기존]` [`useCritiqueStatusPolling.ts`](../../../src/hooks/useCritiqueStatusPolling.ts): 기본 Polling 주기를 `400ms`로 단축(단일 타이머·`inFlight`·`visibility` 가드 유지)
  - `[기존]` [`useCritiqueDocumentModal.ts`](../../../src/hooks/useCritiqueDocumentModal.ts): 문서 뷰어 모달 상태·단축키·내보내기/팝아웃 오케스트레이션 훅
  - `[기존]` [`usePhotoDetail.ts`](../../../src/hooks/usePhotoDetail.ts): 상세 패널 상태, 비평 요청/취소/삭제 및 재분석 제어 훅
  - `[기존]` [`usePhotoDetailQuery.ts`](../../../src/hooks/usePhotoDetailQuery.ts): 단일 사진 상세 정보 TanStack Query 훅
  - `[기존]` [`useModalZoomPan.ts`](../../../src/hooks/useModalZoomPan.ts): 모달 캔버스 휠 확대/축소 및 드래그 패닝 제어 훅
  - `[기존]` [`CritiqueView.tsx`](../../../src/components/CritiqueView.tsx) · [`CritiqueErrorBanner.tsx`](../../../src/components/critique/CritiqueErrorBanner.tsx) · [`PhotoAiAnalysisView.tsx`](../../../src/components/detail/PhotoAiAnalysisView.tsx)
  - `[기존]` [`PhotoCritiqueView.tsx`](../../../src/components/detail/PhotoCritiqueView.tsx): 헤더 단일 `중단` 버튼 유지 및 위젯 중복 `onCancel` 미전달
  - `[기존]` [`CritiqueCardHeader.tsx`](../../../src/components/critique/CritiqueCardHeader.tsx) · [`CritiqueCard.tsx`](../../../src/components/critique/CritiqueCard.tsx) · [`CritiqueSummaryCard.tsx`](../../../src/components/critique/CritiqueSummaryCard.tsx) · [`CritiqueHeader.tsx`](../../../src/components/critique/CritiqueHeader.tsx)
  - `[기존]` [`CritiqueContentRenderer.tsx`](../../../src/components/critique/CritiqueContentRenderer.tsx) · [`CritiqueScoreboardCard.tsx`](../../../src/components/critique/CritiqueScoreboardCard.tsx) · [`ExecutiveSummaryCard.tsx`](../../../src/components/critique/ExecutiveSummaryCard.tsx) · [`OriginalEnglishCritiqueCard.tsx`](../../../src/components/critique/OriginalEnglishCritiqueCard.tsx) · [`CritiqueBlockItem.tsx`](../../../src/components/critique/CritiqueBlockItem.tsx)
  - `[기존]` [`ScoreHudStrip.tsx`](../../../src/components/critique/ScoreHudStrip.tsx) · [`ScoringGuideContent.tsx`](../../../src/components/critique/ScoringGuideContent.tsx) · [`ScoringGuideModal.tsx`](../../../src/components/critique/ScoringGuideModal.tsx)
  - `[기존]` [`CritiqueProgressWidget.tsx`](../../../src/components/critique/CritiqueProgressWidget.tsx): 1px 수직 타임라인 레일·아이콘 축 통일·리세스 표면·좌측 2px 액센트/대기 쉬머·2px 미니 바·단일줄 `tabular-nums` 메타·칩 pop-in·`AnimatePresence` 직접 자식 `key`/접근성 폴리싱
  - `[기존]` [`App.css`](../../../src/App.css): 대기 구간 미세 쉬머(`.critique-wait-shimmer`) 키프레임 및 유틸리티 클래스 추가
  - `[기존]` [`GlobalCritiqueToast.tsx`](../../../src/components/critique/GlobalCritiqueToast.tsx): 백그라운드 비평 진행 토스트(Out-of-Scope — 현행 유지)
  - `[기존]` [`CritiqueToolbarExportMenu.tsx`](../../../src/components/critique/CritiqueToolbarExportMenu.tsx) · [`CritiqueDocumentToolbar.tsx`](../../../src/components/critique/CritiqueDocumentToolbar.tsx) · [`CritiqueDocumentPhotoViewer.tsx`](../../../src/components/critique/CritiqueDocumentPhotoViewer.tsx) · [`CritiqueDocumentArticle.tsx`](../../../src/components/critique/CritiqueDocumentArticle.tsx) · [`CritiqueExportProgressOverlay.tsx`](../../../src/components/critique/CritiqueExportProgressOverlay.tsx) · [`CritiqueDocumentModal.tsx`](../../../src/components/critique/CritiqueDocumentModal.tsx)

---

## 🤝 3. 타 도메인 참조 및 경계 계약 (Cross-Domain Dependencies)

* **참조하는 외부 도메인 (Inbound/Read)**:
  - [`00_core_foundation`](../00_core_foundation/README.md): `GPU_LOCK`, [`ai_factory.py`](../../../backend/app/services/ai_factory.py)(`get_gemma_adapter`), Tauri `save_binary_file` 및 `reveal_in_finder` IPC 참조.
  - [`01_indexing_storage`](../01_indexing_storage/README.md): [`PhotoRepository`](../../../backend/app/repositories/photo_repository.py)를 통해 `ai_analysis` 레코드 읽기/쓰기 수행.
* **외부 도메인에 노출하는 계약 (Outbound/Expose)**:
  - [`01_indexing_storage`](../01_indexing_storage/README.md): [`folder_manager.py`](../../../backend/app/services/folder_manager.py)의 폴더/일괄/단일 사진 삭제 시 [`ChatService`](../../../backend/app/services/chat_service.py) 삭제 퍼사드(`critique_deletion_write_lock`, `photo_deletion_write_lock`, `invalidate_critiques_for_deleted_photos_locked`, `finalize_deleted_photo_critiques`)를 노출하여 내부 모듈 직접 역참조 없이 활성 비평 취소·삭제 세대 증가·상태 정리·모델 언로드를 조율합니다.
  - [`02_search_curation`](../02_search_curation/README.md): `ai_analysis`의 정규화 평점 컬럼(`overall_score`, `iaa_score`, `iqa_score`, `ista_score`)을 노출하여 점수 기반 검색 및 스마트 앨범 조건 설정을 지원합니다.
  - [`04_studio_ui_analytics`](../04_studio_ui_analytics/README.md): 우측 상세 패널([`DetailPanel.tsx`](../../../src/components/DetailPanel.tsx)) 내 탭 뷰(`PhotoCritiqueView`, `PhotoAiAnalysisView`) 및 전역 플로팅 토스트(`GlobalCritiqueToast`)를 제공합니다.

---

## 🔒 4. 도메인 아키텍처 제약 규칙

1. **비평 엔진 상호 배타적 메모리 수명주기**:
   - `UniPercept 8B`는 3-Way VR 채점 및 단일 패스 통합 지각 VQA 직후 `finally` 블록에서 즉시 가중치를 언로드하고 `torch.mps.synchronize()` 및 `empty_cache()`를 실행한 뒤 `Gemma 4` 직접 비평 작성 단계로 진입해야 합니다.
   - `Gemma 4 (MLX)`는 연속 요청 최적화를 위해 60초 Keep-alive 후 언로드하며, 비평 도중 사용자 취소 또는 예외 발생 시에는 두 모델 모두 즉시 언로드(`_unload_critique_models`)합니다.
2. **정량 평점 및 한/영 원문 정규화 원칙**:
   - 산출된 6-Way 앙상블 평점(`overall_score`, `iaa_score`, `iqa_score`, `ista_score`)과 UniPercept 영문 원문(`critique_en`)은 문자열 파싱에 의존하지 않도록 전용 DB 컬럼에 분리 저장하며, 기존 사용자의 데이터를 위해 기동 마이그레이션 시 레거시 비평 본문에서 점수를 자동 추출해 백필합니다.
3. **실측 텔레메트리 무왜곡 & GPU 비동기 무간섭 원칙**:
   - 가짜 타이머로 `%`를 인위 증가시키지 않으며, VR 단일 도메인 forward pass 내부에 레이어별 `torch.mps.synchronize()` 훅을 걸어 Metal GPU 파이프라인을 정체시키지 않습니다.
   - 서버 사이드 섹션 감지 결과만 상태 문구로 전달하고 미완성 원문은 프론트엔드에 노출하지 않으며, `set_tqdm_hook` 원복 및 `vit_embeds` 해제를 `finally` 블록에 강제합니다.
   - `critique_telemetry.py`의 `BaseStreamer`/`StoppingCriteria` 생성 시 `transformers`를 추론 시점에만 지연 임포트하여 서버 기동 지연(Rule 2.5)을 방지합니다.
