# 🧭 Focal Node: Master Control Tower (Living Wiki Hub)

> 외부 클라우드 전송 없이 Mac Native(Apple MLX & PyTorch MPS)로 구동되는 **프라이버시 보호 로컬 사진 관리 및 AI 시맨틱 검색/비평 데스크탑 플랫폼**입니다.
> **최종 업데이트**: 2026-12-16 (by `systematic-debugger` — `03_ai_critique` `REFACTOR-22` 해결 및 `🟢 Sign-Off` 승격)

---

## 🎯 1. Current Spotlight (현재 포커스 & 다음 추천 액션)

- **Active 도메인**: [`01_indexing_storage`](./features/01_indexing_storage/README.md) · [`02_search_curation`](./features/02_search_curation/README.md) *(완료 Sign-Off: [`00_core_foundation`](./features/00_core_foundation/README.md), [`03_ai_critique`](./features/03_ai_critique/README.md), [`04_studio_ui_analytics`](./features/04_studio_ui_analytics/README.md) · 전 도메인 Open `DEFECT/REFACTOR`: `0 / 0`)*
- **현재 단계 (Stage)**: `🟢 Sign-Off 완료 (03_ai_critique REFACTOR-22 해결 · 구현 4/4 · QA 51/51 100% · Open 0/0) ➔ 다음 Active 도메인 개발 대기`
- **직전 완료 작업**: [`03_ai_critique`](./features/03_ai_critique/README.md) `REFACTOR-22` (`🟢 Nitpick`) 해결 완료 및 `🟢 Sign-Off` 승격 (데드 코드·임포트 제거 `schedulePhotoJobCleanupTimer`/`get_deletion_generation`/`acquire_gpu_excluding_peer`, `critique_status.py` `_build_status_payload` 15필드 통합, `mlx_adapters.py` `Optional` 보강·`_resolve_image_input` 중복 제거, `chat_service.py` `_has_active_requests`/`_cleanup_done_task` 재사용, `folder_manager.py` `CHROMA_ID_CHUNK_SIZE = 900`·`Optional[Session]`, `critique_telemetry.py` `logger` 통일 및 Rule 4.2 네이밍 정제 · `pytest` `335 passed` · `tsc --noEmit` & `npm run build` `PASS` · `node --test` `152 passed`)
- **👉 다음 추천 프롬프트 (복사해서 바로 실행)**:
  > `"01_indexing_storage 도메인 Step 1 개발 진행해줘"` (또는 `"02_search_curation 도메인 Step 1 개발 진행해줘"`)

---

## 📊 2. 전체 도메인 진행 현황판 (Master Progress Matrix)
> *아래 표는 `check_wiki_health.py docs --sync`가 도메인 Frontmatter·Step·매트릭스·인계 노트를 읽어 자동 갱신합니다.*

<!-- AUTO:PROGRESS_TABLE:START -->
| 도메인 | 상태 | 구현 | QA | 티켓 (`🚨D/🧐R`) | 빠른 이동 | 최근 작업 요약 |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| [`00_core_foundation`](./features/00_core_foundation/README.md) | 🟢 Sign-Off | - | - | `0 / 0` | [Arch](./features/00_core_foundation/architecture.md) · [Gotchas](./features/00_core_foundation/gotchas.md) · [Glossary](./features/00_core_foundation/glossary.md) | 전역 아키텍처 헌법 및 제약사항 |
| [`01_indexing_storage`](./features/01_indexing_storage/README.md) | 🛠️ Implementing | `[□□□□] 0/4` | `27/30 (90%)` | `0 / 0` | [Arch](./features/01_indexing_storage/architecture.md) · [Spec](./features/01_indexing_storage/spec.md) · [QA](./features/01_indexing_storage/verification.md) · [ADR](./features/01_indexing_storage/decisions.md) | 2026-12-09 / systematic-debugger / DEFECT-24 (P2) 해결 및 TC-IDX-... |
| [`02_search_curation`](./features/02_search_curation/README.md) | 🛠️ Implementing | `[□□□□] 0/4` | `18/23 (78%)` | `0 / 0` | [Arch](./features/02_search_curation/architecture.md) · [Spec](./features/02_search_curation/spec.md) · [QA](./features/02_search_curation/verification.md) · [ADR](./features/02_search_curation/decisions.md) | 2026-12-10 / systematic-debugger / DEFECT-16 (P1) 해결 완료 (schem... |
| [`03_ai_critique`](./features/03_ai_critique/README.md) | 🟢 Sign-Off | `[■■■■] 4/4` | `51/51 (100%)` | `0 / 0` | [Arch](./features/03_ai_critique/architecture.md) · [Spec](./features/03_ai_critique/spec.md) · [QA](./features/03_ai_critique/verification.md) · [ADR](./features/03_ai_critique/decisions.md) | 2026-12-16 / systematic-debugger / REFACTOR-22 (🟢 Nitpick) 해결... |
| [`04_studio_ui_analytics`](./features/04_studio_ui_analytics/README.md) | 🟢 Sign-Off | `[■■■■] 4/4` | `7/7 (100%)` | `0 / 0` | [Arch](./features/04_studio_ui_analytics/architecture.md) · [Spec](./features/04_studio_ui_analytics/spec.md) · [QA](./features/04_studio_ui_analytics/verification.md) · [ADR](./features/04_studio_ui_analytics/decisions.md) | 2026-12-10 / systematic-debugger / REFACTOR-08 해결 완료 및 04_stud... |
<!-- AUTO:PROGRESS_TABLE:END -->

*(※ 상태 범례: `📐 Planning` | `🛠️ Implementing` | `🧐 Auditing` | `🧪 QA Testing` | `🩹 Debugging` | `🟢 Sign-Off`)*
*(※ 미해결 티켓: `🚨D` = Open `DEFECT-xx` 개수, `🧐R` = Open `REFACTOR-xx` 개수)*

---

## 🗺️ 3. 전역 아키텍처 & 도메인 의존성 맵 (System Map)

<!-- AUTO:DOMAIN_MAP:START -->
- **전역 기반 문서 (`00_core_foundation`)**: [`architecture.md`](./features/00_core_foundation/architecture.md) · [`gotchas.md`](./features/00_core_foundation/gotchas.md) · [`glossary.md`](./features/00_core_foundation/glossary.md)

```mermaid
flowchart LR
    d_01_indexing_storage["01_indexing_storage"]
    d_00_core_foundation["00_core_foundation"]
    d_02_search_curation["02_search_curation"]
    d_03_ai_critique["03_ai_critique"]
    d_04_studio_ui_analytics["04_studio_ui_analytics"]
    d_01_indexing_storage --> d_00_core_foundation
    d_02_search_curation --> d_00_core_foundation
    d_02_search_curation --> d_01_indexing_storage
    d_02_search_curation --> d_03_ai_critique
    d_03_ai_critique --> d_00_core_foundation
    d_03_ai_critique --> d_01_indexing_storage
    d_04_studio_ui_analytics --> d_00_core_foundation
    d_04_studio_ui_analytics --> d_01_indexing_storage
    d_04_studio_ui_analytics --> d_02_search_curation
    d_04_studio_ui_analytics --> d_03_ai_critique
```
<!-- AUTO:DOMAIN_MAP:END -->

---

## 🕒 4. 최근 세션 타임라인 (Recent Session Changelog)

> 최근 10개 세션의 에이전트 작업 기록입니다 ([2026-11~12 초 아카이브](./archive/changelog-2026-12-early.md) · [2026-10~11 아카이브](./archive/changelog-2026-10-to-11.md)).

- **`[2026-12-16]` `[systematic-debugger]` [`03_ai_critique`]**: `REFACTOR-22` (`🟢 Nitpick`) 해결 완료 및 `🟢 Sign-Off` 승격 (미사용 `schedulePhotoJobCleanupTimer`·`get_deletion_generation`·`acquire_gpu_excluding_peer` 제거, `critique_status.py` `_build_status_payload` 15필드 통합, `mlx_adapters.py` PEP 484 `Optional`·`_resolve_image_input` 중복 제거, `chat_service.py` `_has_active_requests`/`_cleanup_done_task` 재사용, `folder_manager.py` `CHROMA_ID_CHUNK_SIZE = 900`·`Optional[Session]`, `critique_telemetry.py` `logger` 통일 및 `models.py`·`chat.py`·`unipercept_adapter.py`·`CritiqueView.tsx`·`useCritiqueStatusPolling.ts` Rule 4.2 네이밍 정제; 구현 `4/4`·QA `51/51`·Open `0/0` 달성 · `pytest` `335 passed` · `tsc --noEmit` & `npm run build` `PASS` · `node --test` `152 passed`).

- **`[2026-12-16]` `[systematic-debugger]` [`03_ai_critique`]**: `REFACTOR-21` (`🟡 Should Fix`) 해결 완료 (`CritiqueStatusManager.reset_all()` 추가 및 `conftest.py` 통합 `autouse` 픽스처 `isolate_critique_global_state`로 `telemetry_ema_store._storage_path` `tmp_path` 격리·전 레지스트리 정리·7개 테스트 파일 중복 픽스처 제거·`Image.to_list_response_dict` 비유한 정제 단위 테스트 추가, `folderDeletion.ts` `trackedPhotoPaths` 주입 분리·`resolveCritiqueSliceAfterFolderDeletion` 추출(`<=30줄`), `FolderList.tsx` `useAppStore` 제거·prop 주입(`Sidebar.tsx`)·`handleRemoveFolderClick` 분리·`--status-danger-*` 토큰·`type="button"`, `CritiqueView.tsx` `useRef` 복사 타이머·`async try/catch` 클립보드 가드·`type="button"` 적용 · `pytest` `335 passed` · `tsc && vite build` `PASS` · `node --test` `152 passed`).

- **`[2026-12-16]` `[systematic-debugger]` [`03_ai_critique`]**: `REFACTOR-20` (`🟡 Should Fix`) 해결 완료 (`mlx_adapters.py` `_clear_mlx_cache_locked()`·`clear_cache_before` `gc.collect()` 선행 및 MLX OOM `except RuntimeError` 5개 분기 `_recover_from_mlx_runtime_error`(`clear_exception_frames`+`_clear_mlx_cache_locked`) 일원화, `chat_service.py` `_clear_device_caches()` `gc.collect()` 선행, `unipercept_adapter.py` `_cleanup_ensemble_resources(had_vit_embeds: bool, ...)` 불리언 계약·단일 `_clear_mps_cache_locked(synchronize=False)` 통합 및 `_release_pixel_values` `bool` 센티넬 혼용 제거, `unipercept_runtime.py` `_load_required_tokenizer`/`_load_auto_model` 추출(`<=29줄`, `GOTCHA-14` weakref 보존) 및 회귀 테스트 3종 추가 · `pytest` `333 passed`).

- **`[2026-12-16]` `[systematic-debugger]` [`03_ai_critique`]**: `REFACTOR-19` (`🔴 Must Fix`) 해결 완료 (`ChatService` `delete_critique` `try/finally` 언로드·폴더 삭제 퍼사드 도입 및 `chat.py::delete_photo_critique` 얇은 위임, `folder_manager.py` `critique_db_helpers`/`critique_status` 역참조·중복 제거 및 `_delete_folder_records_locked` 분할, `critique_db_helpers.py` `_CritiqueMutationRWLock` Read→Write `RuntimeError` 가드·대기 중단 시 `notify_all()`·`photo_critique_mutation_lock` refcount 예외 방어·`_coerce_score_float` `sanitize_finite_float` 통합, `architecture.md`/`spec.md` Drift 동기화 및 회귀 테스트 4종 추가 · `pytest` `330 passed`).

- **`[2026-12-16]` `[systematic-debugger]` [`03_ai_critique`]**: `REFACTOR-18` (`🔴 Must Fix`) 해결 완료 (`critiqueRequestHelpers.ts` `activeCritiquePathControllers` 소유권 가드 기반 `abortCritiqueControllerForPhoto` 경로 해제로 취소 후 `!ownsRequest` 누수 및 재시도/격리 맵 오삭제 차단, `CritiqueProgressWidget.tsx` `TimelineStepItem` `<AnimatePresence mode="wait" initial={false}>` 유지 컨테이너 전환으로 `TimelineStepExpanded` exit 수명주기 및 중복 칩 차단 보장, `CritiqueView.tsx` `CritiqueSummaryCard` `key="critique-summary-card"` 조건부 마운트 적용; `TC-IDX-29.1` 실마운트 `FolderList` 삭제·`TC-CRT-45` rAF 기반 exit 검증·`TC-CRT-23.5` 취소 경로 해제 회귀 테스트 교체/추가 · `node --test` `150 passed` · `tsc --noEmit` `0 errors` · `npm run build` `PASS`).

- **`[2026-12-15]` `[clean-code-auditor]` [`03_ai_critique`]**: `ADR-08` 및 `DEFECT-18~22` 전 계층(3-Layer, 41파일) 독립 클린코드 품질 감사 완료 및 `REFACTOR-18~22` 5건 발권 (`🩹 Debugging` 전환: `🔴 Must Fix 2건` — `REFACTOR-18` `activeCritiquePhotoPaths` 취소 누수·`<AnimatePresence>` Exit 불능·정적 `.includes()` 허수 테스트 / `REFACTOR-19` 삭제 컨트롤러 침범·언로드 `try/finally` 누락·`folder_manager` 역의존·RWLock 업그레이드 방어·위키 Drift; `🟡 Should Fix 2건` — `REFACTOR-20` 어댑터 `gc.collect()` 순서·불리언 센티넬·UniPercept 로더 DRY / `REFACTOR-21` 백엔드 EMA·`critique_status_manager` 테스트 격리 통합·`FolderList`/`CritiqueView` 계층·타이머·토큰; `🟢 Nitpick 1건` — `REFACTOR-22` 데드 코드·네이밍·`Optional`·매직 넘버 일괄 정리; `tsc --noEmit` `0 errors` · `any` `0건` · FE 관련 `44 passed`).

- **`[2026-12-15]` `[systematic-debugger]` [`03_ai_critique`]**: `DEFECT-22` (`🟠 P1`) 해결 완료 및 `🧐 Auditing` 전환 (`critique_telemetry.py` `_TqdmTelemetryProxy.update(self, n: int | float = 1)` 표준 `tqdm.tqdm.update(n=1)` 시그니처 일치·`bool`/비유한 숫자 가드·`_inner.update(n)`/`_loaded += int(n)`/`_emit()` 유지로 `pbar.update(n=...)` `TypeError` 해소; `TC-CRT-51` `PASS` · `pytest` `42 passed` · 3개 스위트 `53 passed`, 오픈 티켓 `0건` · QA `51/51 (100%)` 달성).

- **`[2026-12-15]` `[systematic-debugger]` [`03_ai_critique`]**: `DEFECT-21` (`🟠 P1`) 해결 완료 (`database.py` `sanitize_finite_float`·`_apply_critique_score_backfill_row` `COALESCE` 보존·`_apply_adaptive_backfill_row` 행별 유한성 가드, `models.py` `AIAnalysis.to_dict`·`Image.to_list_response_dict`·`Image.to_detail_dict`, `chat.py` `_to_critique_item_response` 비유한 점수/`f_number` `None` 정제로 `/api/chat/critiques`·`/api/photos/{id}` HTTP 500 크래시 및 적응형 백필 트랜잭션 롤백을 차단하고 기존 비-NULL 하위 점수를 보존함; `TC-CRT-50` `PASS`, `pytest` 3개 스위트 `43 passed` · 도메인 8개 스위트 `112 passed`).

- **`[2026-12-15]` `[systematic-debugger]` [`03_ai_critique`]**: `DEFECT-20` (`🟠 P1`) 해결 완료 (`critiqueStatusHelpers.ts` `parseCritiqueUtcTimestampMs`·`isStaleCompletedCritique`·`evaluateRecoveryPollStatus`·`pollAndRecoverCritiqueWith`·`recoverInterruptedCritique`, `critiqueRequestHelpers.ts` `executeCritiqueRequest`·`createRecoveryDeps`, `usePhotoDetail.ts` `baselineUpdatedAt` 스냅샷 전달, `useCritiqueStatusPolling.ts` `pollAndRecoverCritique` 옵션 전달로 재분석 실패·서버 재시작 시 구 DB 폴백 거짓 성공 위장을 차단하고 `onRecoveryFailed()`를 정상 호출하도록 교정, 최초 생성·시계 오차 내 신규 완료 복구 보존; `TC-CRT-49` `PASS`, `node --test` `149 passed`, `tsc && vite build` `PASS`).

- **`[2026-12-15]` `[systematic-debugger]` [`03_ai_critique`]**: `DEFECT-19` (`🔴 P0`) 해결 완료 (`chat_service.py` `cancel_active_critique_if_running`·`unload_critique_models`, `chat.py` `delete_photo_critique`, `critique_status.py` `deletion_generation`·`is_run_valid_for_persistence`, `critique_db_helpers.py` 재진입 RWLock·`photo_critique_mutation_lock`·커밋 전 유효성/이미지 존재 검증, `folder_manager.py`·`indexing_service.py`·`folders.py` 폴더/좀비/단일 삭제 동기화 및 `deleted_photo_ids` 반환으로 활성 태스크 취소·언로드·좀비 DB 부활 차단 및 유휴 Keep-alive 보존; FE `critiqueRequestHelpers.ts` `cleanupCritiqueClientStateForPhotoIds`·`CritiqueView.tsx` `deleteMutation`·`folderDeletion.ts`·`folderSlice.ts`·`FolderList.tsx`·`usePhotoDetail.ts`로 삭제 대상 컨트롤러/진행상태/토스트만 동기 정리 및 타 폴더 보존; `TC-CRT-48` `PASS`, pytest `193 passed`, `node --test` `147 passed`, `tsc && vite build` `PASS`).

- **`[2026-12-15]` `[systematic-debugger]` [`03_ai_critique`]**: `DEFECT-18` (`🔴 P0`) 해결 완료 (`base_model.py` `clear_exception_frames`·`clear_active_exception_frames`, `unipercept_runtime.py` `_load_components_with_kwargs`·`load_unipercept_components`, `chat_service.py` `_execute_unipercept_critique_pipeline`에서 `CritiqueCancelledException` 즉시 재전파 유지 + 일반 예외 `except` 외부 폴백 및 `gc.collect()`+`GPU_LOCK` 하 `clear_mps_cache(synchronize=True)` 선행, `unipercept_adapter.py` `generate_vr_scores`·`generate_perceptual_anchor_vqa`·`generate_full_ensemble_critique` `finally`에서 로컬 `vit_embeds`/`pixel_values`/`pil_img` 및 활성 예외 프레임 선해제 후 `clear_mps_cache`·`unload_model()` 실행; `weakref` Red ➔ Green 테스트 4종 추가 및 `TC-CRT-47` `PASS` · `pytest` `83 passed`).

- **`[2026-12-15]` `[deep-bug-hunter]` [`03_ai_critique`]**: 3-Lens 병렬 헌팅 및 비파괴 마이크로 프로브 실증 완료 (`DEFECT-18~22` 5건 발권 · `🩹 Debugging` 전환: `P0` `DEFECT-18` 중첩 `except` 모델 피닝/텐서 `del` 누수 + `DEFECT-19` 비평/폴더 삭제 시 태스크·DB·FE 4중 불일치, `P1` `DEFECT-20` 재분석 실패 DB 폴백 거짓 성공 + `DEFECT-21` 비유한 점수 API 500/백필 롤백/`COALESCE` 누락 + `DEFECT-22` `_TqdmTelemetryProxy.update(n=...)` 충돌, `GOTCHA-14` 등재).

- **`[2026-12-14]` `[clean-code-developer]` [`03_ai_critique`]**: `ADR-08` Step 4 `[UI Polish & Integration]` 구현 완료 및 `🧐 Auditing` 승격 (`App.css` `.critique-wait-shimmer` 및 `CritiqueProgressWidget.tsx`(290줄) 1px 수직 타임라인 레일·`16px` 아이콘 수직축 통일·리세스 표면·좌측 2px 액센트/대기 쉬머·2px 미니 바·단일줄 `tabular-nums` 메타·상단 ETA·중립 3칩+Leica Red `종합` 칩 pop-in·Step 3 `polishing`/`메모리 캐시 유지` 힌트·`<TimelineStepExpanded key={...} />` 직접 자식 `key`/exit 여백 정리·`type="button"`·`role="progressbar"` 구현, `TC-CRT-44~46` `PASS`, `REFACTOR-16~17` `🟢 RESOLVED` 및 `spec.md`·`architecture.md`·`verification.md` `[As-Is]` 승격 병합 · `critiqueTelemetryUi.test.mjs` `16 passed` · `node --test` `145 passed` · 백엔드 텔레메트리 `52 passed` · `tsc && vite build` `PASS` · `any` `0건`).

- **`[2026-12-14]` `[clean-code-developer]` [`03_ai_critique`]**: `ADR-08` Step 3 `[Frontend Timeline Helpers & SRP Split]` 구현 완료 (`critiqueStatusHelpers.ts`에서 `src/utils/critiqueTimelineHelpers.ts` SRP 분리 및 0-caller 데드 포매터 제거, ETA·`generated / ~expected tok`·중립 3칩+Leica Red `종합` 칩·`loadingRatio`·`step_durations`·단일줄 `headerMeta`·`expandedSubLabel`·Step 3 4분기(`preparing`/`checklist`/`polishing`/`saving`) 뷰모델 구현, `TC-CRT-43` `PASS` 및 `REFACTOR-15` `🟢 RESOLVED` · `critiqueTimelineHelpers.test.mjs` `7 passed` · `node --test` `142 passed` · `tsc && vite build` `PASS` · `any` `0건`).

- **`[2026-12-14]` `[clean-code-developer]` [`03_ai_critique`]**: `ADR-08` Step 2 `[Backend Pipeline Integration]` 구현 완료 (`chat_service.py` `85%` 및 `mlx_adapters.py` `_run_document_structuring_stream` `85%–96%`에 `sub_phase="polishing"` 연동, `GemmaAdapter._acquire_model_request`·`_emit_gemma_loading_status`·`_emit_gemma_stream_status` `model_cache_hit` 콜드/웜 송출 및 Pass 2 보존 구현, `test_critique_telemetry.py`·`test_gemma_stream_telemetry.py` `autouse` 전역 상태 정리 및 `TC-CRT-42`(`PASS`)·Gemma 단독 오류/취소 E2E 검증 추가 · 텔레메트리 `52 passed` · 백엔드 `313+1 passed` · `node --test` `140 passed` · `tsc && vite build` `PASS`).

- **`[2026-12-14]` `[clean-code-developer]` [`03_ai_critique`]**: `ADR-08` Step 1 `[Schema & Status Tracking]` 구현 완료 (`schemas.py` `CritiqueSubPhase` `"polishing"` 및 `step_durations`·`model_cache_hit` 스키마·검증기 추가, `critique_status.py` `CritiqueStatusManager` 단조 시계 `step_durations` 추적·`skipped_steps` 프루닝·`model_cache_hit` 수명주기·`_resolve_active_section` Step 3/비정상 `sub_phase` 억제 구현, `src/types/critique.ts` 타입 동기화 및 `test_critique_status_telemetry.py` `autouse` 전역 정리·`TC-CRT-42` Step 1 검증 추가 · `test_critique_status_telemetry.py` `31 passed` · `pytest` `311 passed` · `node --test` `140 passed` · `tsc && vite build` `PASS` · `critique.ts` `any` `0건`).

- **`[2026-12-14]` `[interactive-feature-planner]` [`03_ai_critique`]**: `ADR-08` 크리틱 로딩 UI 텔레메트리 고도화 및 스튜디오 디자인 폴리싱 기획 완료 (`REFACTOR-15~17` 통합: 백엔드 `sub_phase="polishing"`(`85%–96%`)·`step_durations`·`model_cache_hit`·`_resolve_active_section` Step 3/비정상 `sub_phase` 억제, 프론트엔드 `critiqueTimelineHelpers.ts` SRP 분리·0-caller 데드 포매터 제거·ETA/`generated / ~expected tok`/중립 3칩+Leica Red `종합` 칩/2px 텐서 미니 바/1px 수직 레일·통일 아이콘 축·리세스 표면·좌측 액센트/쉬머·단일줄 `tabular-nums` 메타·`AnimatePresence` 직접 자식 `key`/접근성 스펙을 `spec.md`·`architecture.md`·`decisions.md`·`verification.md`(`AC-08`/`TC-CRT-42~46`)에 등록하고 과거 타임라인을 `archive/changelog-2026-12-early.md`로 아카이빙함).

- **`[2026-12-14]` `[clean-code-auditor]` [`03_ai_critique`]**: `ADR-07` 전 계층(Backend·Frontend) 2-레이어 독립 클린코드 품질 감사 완료 및 `REFACTOR-15~17` 발행 (`🩹 Debugging` 전환: `🔴 Must Fix 0건`, `🟡 Should Fix 3건` — `REFACTOR-15` `_resolve_active_section` Step 3/비정상 `sub_phase` 스코핑 & Gemma 2차 정돈 `85%–96%` UI 문구 역행 교정, `REFACTOR-16` `critiqueStatusHelpers.ts` 849줄 타임라인 모듈 SRP 분리·0-caller 데드 포매터 정리·`CritiqueProgressWidget` `AnimatePresence` 직접 자식 `key`/exit 여백/접근성 보강, `REFACTOR-17` 텔레메트리 테스트 격리 및 BE/FE 경계·오류·마운트 전환 커버리지 보강; `GlobalCritiqueToast` `260px`·`PhotoCritiqueView` 단일 `중단` 버튼·`App.css` 토큰 100%·`backend/app/` `total_steps=3` 통과 · `tsc && vite build` `PASS` · `src/` `any` `0건` · `pytest` `307 passed` · `node --test` `140 passed`).

- **`[2026-12-14]` `[clean-code-developer]` [`03_ai_critique`]**: `ADR-07` Step 4 `[UI & Integration]` 구현 완료 및 `🧐 Auditing` 승격 (`src/components/critique/CritiqueProgressWidget.tsx`를 `buildCritiqueTimelineViewModel` 기반 3단계 수직 타임라인 아코디언·`App.css` 토큰 일원화·281줄로 전환하고 `GlobalCritiqueToast.tsx` `HEAD` `260px` 현행 복원 및 `PhotoCritiqueView.tsx` 단일 `중단` 버튼 검증을 완료함; `critiqueStatusHelpers.ts`·`critiqueTimelineHelpers.test.mjs`에서 미사용 `parseCritiqueStatusMessage` 정리, `critiqueTelemetryUi.test.mjs` `TC-CRT-39~41` 실컴포넌트 SSR/DOM 검증 추가 및 `spec.md`·`architecture.md`·`verification.md` `[As-Is]` 승격 병합 완료 · `critiqueTelemetryUi+Timeline` `18 passed` · `node --test` `140 passed` · `tsc && vite build` `PASS` · `pytest` `307 passed` · `src/` `any` `0건`).

- **`[2026-12-14]` `[clean-code-developer]` [`03_ai_critique`]**: `ADR-07` Step 3 `[Frontend Helpers & State]` 구현 완료 (`src/utils/critiqueStatusHelpers.ts`에 `CRITIQUE_TIMELINE_TOTAL_STEPS=3`·`CRITIQUE_TIMELINE_STEPS`·`CRITIQUE_SECTION_LABELS`·뷰모델 타입 및 `normalizeCritiqueTimelineStep`·`normalizeCritiqueSkippedSteps`·`resolveCritiqueActiveSectionIndex`·`resolveCritiqueTimelineStepState`·`resolveCritiqueStep3Detail`·`buildCritiqueTimelineViewModel` 구현, 기존 `parseCritiqueStatusMessage` 등 전체 export 보존 · `tests/frontend/critiqueTimelineHelpers.test.mjs` `5 passed` · `node --test` `138 passed` · `tsc && vite build` `PASS` · `pytest` `307 passed` · `critiqueStatusHelpers.ts` `any` `0건`).

- **`[2026-12-14]` `[clean-code-developer]` [`03_ai_critique`]**: `ADR-07` Step 2 `[Backend Pipeline & Telemetry]` 구현 완료 (`backend/app/services/critique_telemetry.py` `CritiqueSectionMilestoneDetector.current_section_index` `None→0..3` 프로퍼티 추가; `mlx_adapters.py`·`unipercept_adapter.py`·`chat_service.py` 전 상태 보고 `total_steps=DEFAULT_TOTAL_STEPS`(`3`) 통일; `_emit_gemma_stream_status` `generating`+`detector` 한정 `active_section` 전달; `chat_service.py` `saving`/`completed` `step=3, total_steps=3` 전환 및 `_execute_gemma_critique_pipeline` `skipped_steps=[1, 2], live_scores=None` 명시 · `TC-CRT-38` 포함 `test_critique_telemetry.py`+`test_gemma_stream_telemetry.py` `18 passed` · `pytest` `307 passed` · `node --test` `133 passed` · `tsc && vite build` `PASS`).

- **`[2026-12-14]` `[clean-code-developer]` [`03_ai_critique`]**: `ADR-07` Step 1 `[Schema & Types]` 구현 완료 (`backend/app/schemas.py` `CritiqueStatusResponse` `total_steps=3` 기본값 및 `active_section(0..3)`·`skipped_steps([1..3])` `bool`/타입/범위 검증, `backend/app/services/critique_status.py` `idle`/`start_run`/`request_cancel`/DB 폴백 `total_steps=3` 통일·`_resolve_active_section`·`_resolve_skipped_steps_locked` 정제/유지/초기화·방어 복사, `src/types/critique.ts` `CritiqueStatus` 선택 필드 추가 · `TC-CRT-37` 포함 `test_critique_status_telemetry.py` `27 passed` · `pytest` `304 passed` · `node --test` `133 passed` · `tsc && vite build` `PASS` · `critique.ts` `any` `0건`).

- **`[2026-12-14]` `[interactive-feature-planner]` [`03_ai_critique`]**: `ADR-07` 크리틱 3단계 수직 타임라인 로딩 UI 기획 완료 (`4. 평론 완성` 제거·`total_steps=3` 통일, `CritiqueStatusResponse`/`CritiqueStatus` `active_section(0..3)`·`skipped_steps([1, 2])` 추가, `CritiqueProgressWidget` 완료 1줄 압축·생략 구분·활성 단계 펼침(Step 3 적재 1줄/4개 섹션 체크리스트/저장 98% `✓`), `PhotoCritiqueView` 단일 `중단` 버튼 및 `GlobalCritiqueToast` Out-of-Scope 확정 · `spec.md`·`architecture.md`·`decisions.md`·`verification.md` `AC-07`/`TC-CRT-37~41` 갱신 및 Iter 02 티켓 `archive/iter-02-resolved-tickets.md` 아카이빙).

- **`[2026-12-13]` `[systematic-debugger]` [`03_ai_critique`]**: `REFACTOR-14` (`🟢 Nitpick`) 해결 완료 및 `🟢 Sign-Off` 달성 (`CritiqueProgressWidget.tsx` 미사용 `photoId` 프롭 제거·`normalizeCritiqueProgress` 정수 반올림 적용; `App.css`에 `--bg-track`·`--status-danger-light/text/subtle/border`·`--text-on-accent` 토큰 추가 및 `CritiqueProgressWidget`·`GlobalCritiqueToast`·`CritiqueErrorBanner`·`PhotoCritiqueView`·`critiqueStatusHelpers` CSS 변수 일원화; `api.ts`(`res`/`err`→`response`/`errorMessage`)·`PhotoCritiqueView`(`e`→`event`)·`unipercept_adapter.py`(`{k: v}`→`{key: value}`) 네이밍 정제; `unipercept_adapter.py` 데드 `_mock_vqa_mode`·미사용 `max_retries`·`not hasattr(self.model, "chat")` 파일 가드 우회 제거 및 테스트 임시 파일 정합화·단위 검증 추가; `mlx_adapters.py` 이중 `logger`+`print` 정리 및 비평 백엔드 테스트 `critique_status_manager.clear()` 자동 정리 보강 · `pytest` `300 passed` · `node --test` `132 passed` · `tsc && vite build` `PASS` · `src/` `any` `0건`).

- **`[2026-12-13]` `[systematic-debugger]` [`03_ai_critique`]**: `REFACTOR-13` (`🟡 Should Fix`) 해결 완료 (`test_critique_cancellation.py` `DEFECT-02` Case 3 `PIL.Image(8x8)`·최소 스텁으로 획득/해제/취소 본문 실검증 전환 및 `DEFECT-05` 데드 스파이(`controlled_vr_score`/`guarded_vqa`/`vqa_router`) 제거·`worker1_resurrected`/`gemma_loads` 실단언 보강; `test_critique_repository_and_api.py` `"Z"` UTC 저장-조회 라운드트립 및 `POST /api/chat/critique` `engine=None`/생략 정규화 테스트 추가; 프론트엔드 `critiqueTelemetryUi.test.mjs`·`critiqueStatusAndToast.test.mjs`·`critiqueDetailLifecycle.test.mjs`의 `.includes(...)` 정적 문자열 매칭을 React SSR 및 실마운트 훅/컴포넌트 실행(`PhotoCritiqueView`·`GlobalCritiqueToast`·`CritiqueView`·`DetailPanel`·`useCritiqueStatusPolling`·`usePhotoDetail`·`useAppStore`)과 `CritiqueProgressWidget` `progress` 경계 단언으로 전면 교체함(`src/` 무변경) · `pytest` `299 passed` · `node --test` `132 passed` · `tsc && vite build` `PASS` · `src/` `any` `0건`).

- **`[2026-12-13]` `[systematic-debugger]` [`03_ai_critique`]**: `REFACTOR-12` (`🟡 Should Fix`) 해결 완료 (`chat_service.py`에서 `engine_outcome` 추적으로 `engine=None` ➔ `"unipercept"` 정규화 및 UniPercept→Gemma 폴백 시 `"gemma4"` 보고를 교정하고 `_build_scoreboard_header`를 제거해 `ai_parser.format_score_info_text`로 통합함; `mlx_adapters.py` `generate_deep_critique` 빈 출력 `RuntimeError` 차단 및 `_finalize_stream_telemetry` 공백 출력 EMA 스킵 가드를 적용함; `BaseKeepAliveModel`에 `_acquire_with_peer_exclusion`/`_release_request_slot`을 추출해 `GemmaAdapter`/`UniPerceptAdapter` 수명주기 상태 머신을 통합(`GOTCHA-04`/`GOTCHA-13` 및 기존 시그니처 보존)하고 백엔드 4개 모듈 장문/고중첩 함수를 `Rule 4.1` 기준으로 분할함; 프론트엔드는 `critiqueScoreHelpers.ts`를 신설해 `PhotoCritiqueView`/`CritiqueContentRenderer` 4종 점수 정규화를 통합하고 `PhotoCritiqueView`·`useCritiqueStatusPolling`을 소형 헬퍼로 분할함 · `test_refactor_12_critique_cleanup.py` & `critiqueScoreHelpers.test.mjs` Red ➔ Green · `pytest` `298 passed` · `node --test` `132 passed` · `tsc && vite build` `PASS` · `src/` `any` `0건`).

---

## 🛠️ 5. 핵심 기술 스택 및 연구 자료 (Tech Stack & Research)

* **데스크탑 호스트:** Tauri v2, Rust (`[Sidecar] PORT: {port}` 감지, `get_api_port` / `reveal_in_finder` / `save_binary_file` IPC)
* **프론트엔드 UI:** React 19, TypeScript, Custom CSS Variables (`src/App.css`), Zustand (`useAppStore`), TanStack Query & Virtual, Recharts
* **백엔드 사이드카:** Python 3.10+, FastAPI (`port=0`), SQLAlchemy, SQLite (`focal_node.db`, WAL 모드), ChromaDB (`photo_embeddings`, cosine)
* **AI 추론 엔진:** Apple MLX (`Gemma 4 12B-it-8bit`, 60s Keep-alive) & PyTorch MPS (`SigLIP 2` 메모리 상주, `UniPercept 8B` 즉시 언로드)
* **연구 레퍼런스:** 🔬 [UniPercept RAM 점유 및 최적화 분석](./research/UniPercept_Memory_Analysis.md) | 📑 [UniPercept 지각 평가 이론 및 수식 요약](./research/UniPercept_Paper_Korean.md)

---

## 📚 6. 위키 운영 원칙

1. **250줄 상한선 & 아카이빙 예외**: 모든 활성 마크다운 문서는 에이전트 컨텍스트 집중력을 위해 **최대 250줄 이내**를 유지합니다(`spec.md` 초과 시 `specs/*.md` 분할, 완료 이력 누적 시 `archive/*.md` 분리 — `archive/` 폴더는 250줄 검사 면제).
2. **`[As-Is]` / `[To-Be]` 엄격 분리**: 기구현 스펙과 신규 개발 스펙을 분리하고, 구현 완료 시 `[As-Is]`로 승격합니다.
3. **결정론적 동기화**: 세션 종료 시 `python3 -B ~/.gemini/config/skills/interactive-feature-planner/scripts/check_wiki_health.py docs --sync`를 실행해 `exit code 0`을 확인합니다.
