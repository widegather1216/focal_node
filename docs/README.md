# 🧭 Focal Node: Master Control Tower (Living Wiki Hub)

> 외부 클라우드 전송 없이 Mac Native(Apple MLX & PyTorch MPS)로 구동되는 **프라이버시 보호 로컬 사진 관리 및 AI 시맨틱 검색/비평 데스크탑 플랫폼**입니다.
> **최종 업데이트**: 2026-12-10 (by `systematic-debugger` — `04_studio_ui_analytics` `DEFECT-06` 해결 완료 · 잔여 Open `DEFECT` `2건`)

---

## 🎯 1. Current Spotlight (현재 포커스 & 다음 추천 액션)

- **Active 도메인**: [`02_search_curation`](./features/02_search_curation/README.md) ([Arch](./features/02_search_curation/architecture.md) · [Spec](./features/02_search_curation/spec.md) · [QA](./features/02_search_curation/verification.md) · [ADR](./features/02_search_curation/decisions.md)) *(Open `DEFECT`: `02_search_curation` `2건` · `04_studio_ui_analytics` `0건`)*
- **현재 단계 (Stage)**: `🩹 Debugging (02_search_curation DEFECT-15~16)`
- **직전 완료 작업**: [`04_studio_ui_analytics`](./features/04_studio_ui_analytics/README.md) `DEFECT-06` 해결 완료 (`usePhotoDetail.ts` `handleTagClick`에 `setActiveTab('gallery')` 전환을 추가해 비-갤러리 탭 태그 클릭 시 갤러리 전환 누락 해소 및 `04_studio_ui_analytics` `0 / 0` 달성)
- **👉 다음 추천 프롬프트 (복사해서 바로 실행)**:
  > `"02_search_curation DEFECT-15 디버깅해줘"`

---

## 📊 2. 전체 도메인 진행 현황판 (Master Progress Matrix)
> *아래 표는 `check_wiki_health.py docs --sync`가 도메인 Frontmatter·Step·매트릭스·인계 노트를 읽어 자동 갱신합니다.*

<!-- AUTO:PROGRESS_TABLE:START -->
| 도메인 | 상태 | 구현 | QA | 티켓 (`🚨D/🧐R`) | 빠른 이동 | 최근 작업 요약 |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| [`00_core_foundation`](./features/00_core_foundation/README.md) | 🟢 Sign-Off | - | - | `0 / 0` | [Arch](./features/00_core_foundation/architecture.md) · [Gotchas](./features/00_core_foundation/gotchas.md) · [Glossary](./features/00_core_foundation/glossary.md) | 전역 아키텍처 헌법 및 제약사항 |
| [`01_indexing_storage`](./features/01_indexing_storage/README.md) | 🛠️ Implementing | `[□□□□] 0/4` | `27/30 (90%)` | `0 / 0` | [Arch](./features/01_indexing_storage/architecture.md) · [Spec](./features/01_indexing_storage/spec.md) · [QA](./features/01_indexing_storage/verification.md) · [ADR](./features/01_indexing_storage/decisions.md) | 2026-12-09 / systematic-debugger / DEFECT-24 (P2) 해결 및 TC-IDX-... |
| [`02_search_curation`](./features/02_search_curation/README.md) | 🩹 Debugging | `[□□□□] 0/4` | `16/23 (70%)` | `2 / 0` | [Arch](./features/02_search_curation/architecture.md) · [Spec](./features/02_search_curation/spec.md) · [QA](./features/02_search_curation/verification.md) · [ADR](./features/02_search_curation/decisions.md) | 2026-12-10 / deep-bug-hunter / 04_studio_ui_analytics ↔ 02_sea... |
| [`03_ai_critique`](./features/03_ai_critique/README.md) | 📐 Planning | `[□□□□] 0/4` | `23/30 (77%)` | `0 / 0` | [Arch](./features/03_ai_critique/architecture.md) · [Spec](./features/03_ai_critique/spec.md) · [QA](./features/03_ai_critique/verification.md) · [ADR](./features/03_ai_critique/decisions.md) | 2026-12-10 / interactive-feature-planner / ADR-06 실측 모델 텔레메트리... |
| [`04_studio_ui_analytics`](./features/04_studio_ui_analytics/README.md) | 🧐 Auditing | `[■■■■] 4/4` | `7/7 (100%)` | `0 / 0` | [Arch](./features/04_studio_ui_analytics/architecture.md) · [Spec](./features/04_studio_ui_analytics/spec.md) · [QA](./features/04_studio_ui_analytics/verification.md) · [ADR](./features/04_studio_ui_analytics/decisions.md) | 2026-12-10 / systematic-debugger / DEFECT-06 (P1) 해결 완료 (usePh... |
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

> 최근 10개 세션의 에이전트 작업 기록입니다 ([전체 과거 이력 아카이브 (2026-10 ~ 2026-11)](./archive/changelog-2026-10-to-11.md)).

- **`[2026-12-10]` `[systematic-debugger]` [`04_studio_ui_analytics`]**: `DEFECT-06` (P1) 해결 완료 (`src/hooks/usePhotoDetail.ts` `useAppStore()`에서 `setActiveTab`을 함께 구조분해하고 `handleTagClick`이 `setSearchQuery(tag)` · `setActiveTab('gallery')` · `setSelectedPhotoId(null)`를 모두 호출하도록 교정해 `CritiqueView`/`GlobalCritiqueToast`로 연 `DetailPanel` 태그 클릭 시 비-갤러리 탭 잔류 결함을 해소하고 `04_studio_ui_analytics` Open 티켓 `0 / 0`을 달성함; `tests/frontend/activePhotoNavigation.test.mjs` `TC-UI-07` 보강, `pytest` `240 passed`, `node --test` `94 passed`, `tsc && vite build` `PASS`, `src/` `any` `0건`).

- **`[2026-12-10]` `[systematic-debugger]` [`04_studio_ui_analytics`]**: `DEFECT-05` (P1) 해결 완료 (`backend/app/schemas.py` `SearchFilter.exact_gear_match: bool = False` 추가·`_has_active_filters` 미트리거 유지 및 `photo_repository.py` `_apply_gear_model_filter`로 `exact_gear_match=True`일 때 `==` 정확 일치/`False`일 때 기존 `ilike` 보존; 프론트엔드 `src/types/photo.ts` `exact_gear_match?: boolean`, `searchFilters.ts` `FILTER_MODIFIER_KEYS` 고아/`false` 정리 및 배지 카운트 제외, `analyticsDrilldown.ts` `buildCameraDrilldownFilter`/`buildLensDrilldownFilter` `exact_gear_match: true` 반환 및 `SearchFilterMenu.tsx` 수동 입력 시 `exact_gear_match: undefined` 해제 연동; `test_api_search.py`·`analyticsDrilldown.test.mjs`·`searchFilters.test.mjs` 보강, `pytest` `240 passed`, `node --test` `93 passed`, `tsc && vite build` `PASS`, `src/` `any` `0건`).

- **`[2026-12-10]` `[systematic-debugger]` [`04_studio_ui_analytics`]**: `DEFECT-04` (P1) 해결 완료 (`backend/app/repositories/photo_repository.py` `get_gear_analytics()` `"apertures"` 집계 및 `_apply_exif_filters()` `f_number_min`/`f_number_max` 비교를 `func.round(models.ImageMetadata.f_number, 2)`로 통일해 `1.414`/`1.41` 단일 `"f/1.41"` 막대 병합·`"f/0.0"`(`0.001`) 배제·조리개 드릴다운 전수 매칭을 복구함; `test_api_analytics.py`·`test_api_search.py` 회귀 테스트 추가, `pytest` `239 passed`, `node --test` `91 passed`, `tsc && vite build` `PASS`).

- **`[2026-12-10]` `[systematic-debugger]` [`04_studio_ui_analytics`]**: `DEFECT-03` (P1) 해결 완료 (`src/store/useAppStore.ts`에 `selectedFolder`/`setSelectedFolder`를 승격하고 `src/App.tsx` 로컬 `useState`를 제거해 스토어 기반으로 `Sidebar`·`PhotoGallery`를 연동했으며, `src/utils/analyticsDrilldown.ts` `AnalyticsDrilldownState`·`resolveAnalyticsDrilldownState`에 `selectedFolder: null`을 추가해 전역 통계 차트 드릴다운 시 기존 폴더 필터를 초기화함 — `findSimilarPhotos`는 `TC-SRC-11` 스코프 유지 불변식 보존; `TC-UI-04.9` 포함 `node --test` `91 passed`, `pytest` `237 passed`, `tsc && vite build` `PASS`, `src/` `any` `0건`).

- **`[2026-12-10]` `[deep-bug-hunter]` [`04_studio_ui_analytics` · `02_search_curation`]**: 3-Lens 수직 종단 딥버그 헌팅 및 비파괴 마이크로 프로빙 완료 (`04_studio_ui_analytics` `DEFECT-03` `selectedFolder` 미초기화·`DEFECT-04` 조리개 반올림 0건/중복 막대·`DEFECT-05` 카메라/렌즈 `ILIKE` 과잉 매칭·`DEFECT-06` `handleTagClick` 탭 미전환 및 `02_search_curation` `DEFECT-15` `similar:` 디바운스 부활·`DEFECT-16` `SearchFilter` `NaN`/`Infinity`/음수 float 미검증 실증 등록; `recharts@3.10.0` `Pie`/`Legend` `itemSorter`·`Bar` 클릭 페이로드 정상 동작 확인).

- **`[2026-12-10]` `[clean-code-developer]` [`04_studio_ui_analytics`]**: Step 4 `[UI & Integration]` 구현 완료 및 `🧐 Auditing` 승격 (`src/components/AnalyticsView.tsx` `applyAnalyticsDrilldown` 주입·`CustomTooltip` `"클릭하여 갤러리에서 보기"` 추가, `GearDonutCharts.tsx` `PieSectorDataItem`/`LegendPayload` 카메라·렌즈 `Pie`/`Cell`/`Legend` 포인터 커서 및 클릭 드릴다운 연결, `ExifBarCharts.tsx` `isEffective35mmMode` 폴백 일치 및 `BarRectangleItem` 화각·조리개 막대 클릭 연결, `analyticsDrilldown.test.mjs` `TC-UI-04.6~04.8` 보강 및 `spec.md`/`architecture.md`/`verification.md` `[As-Is]` 승격 병합; `pytest` `237 passed`, `node --test` `90 passed`, `npx tsc --noEmit && npm run build` `PASS`, `src/` `any` `0건`).

- **`[2026-12-10]` `[clean-code-developer]` [`04_studio_ui_analytics`]**: Step 3 `[Service & State]` 구현 완료 (공유 `use_35mm_equivalent` 계약 연동: `src/types/photo.ts`·`src/utils/searchFilters.ts` 고아 수식어 제거 및 활성 필터 카운트 제외, `backend/app/schemas.py`·`photo_repository.py` `_apply_exif_filters` `COALESCE(focal_length_35mm, focal_length)`/물리 `focal_length` 분기 및 `_has_active_filters` 기본값 미트리거 유지; `src/utils/analyticsDrilldown.ts` 파서·빌더·`resolveAnalyticsDrilldownState`·Recharts v3 `extractChartEntryName` 신설 및 `src/store/useAppStore.ts` `applyAnalyticsDrilldown` 액션 추가; `pytest` `237 passed`, `node --test` `87 passed`, `npx tsc --noEmit && npm run build` `PASS`, `src/` TypeScript `any` `0건`).

- **`[2026-12-10]` `[interactive-feature-planner]` [`03_ai_critique`]**: `ADR-06` 실측 모델 텔레메트리 기반 비평 진행률 추적 & 즉시 중단 기획 추가 완료 (`CritiqueStatusResponse`·`CritiqueStatus` 텔레메트리 선택 필드, `backend/app/services/critique_telemetry.py` 로컬 EMA 보정·쓰로틀링·섹션 감지 설계, `set_tqdm_hook` 가중치 적재 실측, `vit_embeds` 1회 추출 공유, VR `live_scores` 중간 점수, `BaseStreamer`/`StoppingCriteria` 및 `mlx_vlm.stream_generate()` 토큰·속도 계측, 원문 미노출 서버 사이드 4단계 섹션 마일스톤 전환 및 `400ms` Polling 위젯/토스트 스펙을 `spec.md`·`architecture.md`·`decisions.md`·`verification.md` `AC-06`/`TC-CRT-24~30`에 반영하고 1차 완료 티켓 상세를 `archive/iter-01-resolved-tickets.md`로 아카이빙함).

- **`[2026-12-09]` `[systematic-debugger]` [`04_studio_ui_analytics`]**: `DEFECT-02` (P1) 해결 완료 (`src/utils/activePhotoList.ts`에서 `useAppStore` 직접 의존성을 제거하고 `getPrioritizedQueryEntries`를 신설해 `findAll({ queryKey, type: 'active' })`·`isActive()` 활성 쿼리를 최우선 선택, settled 빈 결과 시 비활성 캐시 폴백 차단, `getObserversCount() > 0` 차순위 및 언마운트 시 캐시 폴백을 `['critiques']`·`['photos']`에 공통 적용함. `src/utils/photoDetailKeyboard.ts`를 신설해 `isEditableKeyboardTarget`·`hasBlockingPhotoOverlay`·`hasDomModalDialogOpen`·`resolveDetailKeyboardAction`을 `usePhotoDetail.ts`·`useFullscreenControls.ts`에 연동하여 `CritiqueDocumentModal`(`critiqueDocumentPhotoId !== null`)·`ModelDownloadModal`·`ScoringGuideModal`(`aria-modal`) 활성 시 `Escape`/`ArrowLeft`/`ArrowRight` 가로채기를 차단함; `TC-UI-06` 포함 `node --test tests/frontend/*.test.mjs` `81 passed`, `npx tsc --noEmit && npm run build` `PASS`, `04_studio_ui_analytics` `implementing` 복귀 및 전 도메인 Open `D/R` `0 / 0` 달성).

- **`[2026-12-09]` `[systematic-debugger]` [`04_studio_ui_analytics`]**: `DEFECT-01` (P1) 해결 완료 (`backend/app/repositories/photo_repository.py` `_aggregate_field_stats`에 `positive_only=True`·`count_expr.desc(), column.asc()` 선행 `LIMIT 15` 후 `asc=True` Python 정렬을 적용하고 `_format_focal_length_label`/`_format_aperture_label`로 분리했으며, `backend/app/utils/image.py`에 `_parse_positive_ratio`·`_parse_positive_int` 및 `math.isfinite()`/`bool` 가드를 추가해 `<= 0`·`NaN`/`Inf` EXIF(`f_number`, `focal_length`, `focal_length_35mm`, `iso`) 유입을 차단함. 프론트엔드는 `src/utils/analyticsKpi.ts`(`selectMostUsedAperture`·`formatMostUsedApertureLabel`)를 신설하고 `AnalyticsKpiGrid.tsx`에 연동해 오름차순 `apertures` 배열에서도 최다 빈도 조리개를 정확히 표시하도록 교정함; `TC-UI-05` 포함 `pytest` `236 passed`, `node --test` `76 passed`, `npx tsc --noEmit && npm run build` `PASS`).

- **`[2026-12-09]` `[systematic-debugger]` [`02_search_curation`]**: `DEFECT-14` (P1) 해결 완료 (`backend/app/schemas.py`에 `MAX_PAGINATION_LIMIT = 500`·`MAX_SQLITE_INT32 = 2_147_483_647`를 도입해 `SearchFilter.iso_min`/`iso_max`(`0..2_147_483_647`)와 `SearchRequest`/`SimilarSearchRequest.offset`(`0..2_147_483_647`)을 제한하고, `backend/app/api/photos.py` `get_photos`에 `Query(default=50, ge=1, le=500)`·`Query(default=0, ge=0, le=2_147_483_647)`를 적용해 64비트 정수 초과 `OverflowError` 500 크래시를 HTTP `422`로 차단함(`TC-IDX-19` `limit=0` API/레포 단언 정합화). 프론트엔드는 `src/utils/searchFilters.ts`에 `MAX_ISO_FILTER_VALUE`, `clampIsoFilterValue`, `parseIsoFilterInput`, `parseNumericFilterInput`, `normalizeIsoFilterRange`를 추가해 `FilterRangeInput.tsx`·`SearchFilterMenu.tsx` ISO 입력의 정수 절사·클램핑·역전 범위(`iso_min > iso_max`) 정규화를 적용함; `TC-SRC-21` 포함 `pytest` `234 passed`, `node --test` `73 passed`, `npx tsc --noEmit && npm run build` `PASS`, `02_search_curation` `implementing` 복귀).

- **`[2026-12-09]` `[systematic-debugger]` [`02_search_curation`]**: `DEFECT-13` (P1) 해결 완료 (`src/utils/paginationGuard.ts`를 신설해 `shouldAutoFetchNextPage`(`status === 'success' && !isFetchNextPageError` 선행 가드)·`shouldShowFullPageGalleryError`·`resolveGalleryLoaderState`를 분리하고, `GalleryLoaderRow.tsx`·`GalleryStatusViews.tsx`·`PhotoGallery.tsx`에서 `useInfiniteQuery`의 `isFetchNextPageError`와 `refetch`를 추출해 페이지 로드 실패 후 센티넬 행 잔존 시 `fetchNextPage()` 무한 요청 폭주를 차단하고 기로드 사진 보존 및 수동 재시도 후 자동 페이지네이션 재개 계약을 확립함; `TC-SRC-20` 5종 포함 `node --test tests/frontend/*.test.mjs` `70 passed`, `npx tsc --noEmit && npm run build` `PASS`).

- **`[2026-12-09]` `[systematic-debugger]` [`01_indexing_storage`]**: `DEFECT-24` (P2) 해결 완료 (`indexing_service.py`에 `_cleanup_superseded_photo`를 신설하고 `_resolve_hash_conflict`·`index_single_file_sync`에서 수정된 파일의 새 해시가 타 경로 기존 레코드와 충돌해 `"skipped_duplicate_hash"`로 분기될 때 `superseded_image_id != image_id`인 구 `OLD_HASH_A`를 `purge_photo_records_batch(..., commit=True)`로 SQLite 커밋 선행 확정 후 ChromaDB/썸네일/비평 상태까지 원자적으로 정리(커밋 실패 시 롤백·아티팩트 보존, 타겟 레코드 비침범)하도록 교정함. 또한 `folder_manager.py`의 `normalize_path_for_comparison`·`to_folder_prefix_pair`·`belongs_to_any_folder`를 `utils/path.py`의 `normalize_path_preserving_leaf_symlink`·`to_slash_bounded_prefix` 및 디렉터리 경계 비교로 일원화해 `GOTCHA-06` 리프 심볼릭 링크 비확장 규약을 복구함; `TC-IDX-30` 2종 포함 `pytest` `233 passed`).

- **`[2026-12-09]` `[systematic-debugger]` [`01_indexing_storage`]**: `DEFECT-23` (P1) 해결 완료 (`folder_manager.py`에 `_clear_critique_statuses`를 신설하고 `cleanup_deleted_photo_artifacts`·`delete_photo_atomic_sync`의 SQLite 커밋 확정 이후 경로에 연동해 삭제된 `photo_ids`의 인메모리 `critique_status_manager`를 초기화(미등록 ID 조기 반환 `clear`/`_reset_locked`로 타 사진 실행 보존)하고 `purge_photo_records_batch`의 자식 테이블 선삭제를 보강함. 프론트엔드는 `src/utils/folderDeletion.ts`를 신설해 NFC·말단 슬래시·디렉터리 경계(`/a2` 오탐 차단) 기반 `isSameOrNestedFolderPath`와 `applyFolderDeletionToStoreState`·`executeFolderRemoval`을 분리하고 `useAppStore.ts`·`FolderList.tsx`에 연동해 Zustand 선택/뷰어 상태, 중첩 `selectedFolder`, `['photoDetail']` 캐시 제거 및 `['photos']`·`['analyticsStats']`·`['critiques']` 무효화를 일원화함; `TC-IDX-29` 포함 `pytest` `231 passed`, `node --test` `65 passed`, `tsc && vite build` `PASS`).

- **`[2026-12-09]` `[systematic-debugger]` [`01_indexing_storage`]**: `DEFECT-22` (P1) 해결 완료 (`utils/path.py`에 `validate_index_folder_path`를 신설해 공백/빈 문자열/`\x00`/상대 경로/`.`·`..` 트래버설/미존재 경로/일반 파일/끊긴·파일 심볼릭 링크를 차단하고 유효 디렉터리 및 리프 심볼릭 링크 디렉터리(`GOTCHA-06`)는 `resolve_path_without_leaf_symlink` + NFC 정규화(`os.path.isdir` 모킹 호환)로 정규화함. `api/indexing.py` `start_indexing`이 `try_start_indexing_run()` 호출 전 `_validate_and_normalize_folder_paths`로 선검증·중복 제거하여 런 선점/DB 삽입 없이 `400`을 반환하고, `sync_database`도 `resolve_path_without_leaf_symlink`를 사용하도록 통일함; `TC-IDX-28` 포함 `pytest` `230 passed`).

- **`[2026-12-09]` `[systematic-debugger]` [`01_indexing_storage`]**: `DEFECT-21` (P1) 해결 완료 (`utils/path.py`에 `is_blocked_system_directory`·`validate_export_destination_dir`·`sanitize_export_filename`을 신설해 공백/NUL/상대경로/`.·..` 트래버설/리프 심볼릭 링크·보호 시스템/앱번들 경로 및 파일명 구분자/제어문자를 차단하고, `api/photos.py` `_resolve_unique_dest_path`(`os.path.lexists`)·`_open_unique_export_target`(`os.open(..., O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW)`)·`_write_export_fd_from_source`로 댕글링/라이브 심볼릭 링크 경로 탈출·TOCTOU 덮어쓰기 차단 및 실패 시 부분 파일 정리를 적용함; `TC-IDX-27` 포함 `pytest` `229 passed`).

- **`[2026-12-09]` `[systematic-debugger]` [`01_indexing_storage`]**: `DEFECT-20` (P1) 해결 완료 (`atomic_transaction.py` `CompensatingTransactionManager.delete_and_commit`에서 SQLite `db.commit()`을 선행 확정한 뒤 ChromaDB 벡터를 정리하고 커밋 실패 시 롤백·벡터 보존, 커밋 이후 ChromaDB 실패 시 로깅·격리(`return False`)하도록 교정함. 또한 `folder_manager.py`에 `cleanup_deleted_photo_artifacts`를 신설하고 `purge_photo_records_batch(commit=True)`·`cleanup_zombie_records`·`execute_folder_deletion`이 SQLite 커밋 확정 후(삭제 락 해제 전) ChromaDB/썸네일을 정리하고 개별 `OSError`를 격리하도록 통합함; `TC-IDX-26` 포함 `pytest` `228 passed`).

- **`[2026-12-08]` `[systematic-debugger]` [`01_indexing_storage`]**: `DEFECT-19` (P1) 해결 완료 (`pipeline.py` `ThumbnailStep`·`IndexingPipeline.run`에 `created_thumbnail_path` 추적을 도입해 `AIInferenceStep`·후속 단계 실패/취소 시 해당 실행이 새로 생성한 썸네일만 정리하고 기존 썸네일은 보존하도록 교정했으며, `indexing_service.py`에 `_ChunkRunStats`·`_LAST_FILE_ERROR_CTX`·`_commit_chunk_or_cleanup`을 도입해 성공/스킵 없이 전량 실패 시 `status="error"` 및 `[Indexer] Background indexing failed` 로그를 전파하고 미커밋 청크 중단·배치 커밋 실패 시 고아 썸네일을 정리함; `TC-IDX-25` 포함 `pytest` `227 passed`).

- **`[2026-12-08]` `[systematic-debugger]` [`01_indexing_storage`]**: `DEFECT-18` (P1) 해결 완료 (`IndexingStateManager.try_start_indexing_run()` 신설로 단일 `self._lock` 임계구역 내 원자적 `run_id` 할당·반환 및 기존 `try_start_indexing()` 하위 호환 위임을 적용하고, `api/indexing.py` `start_indexing`·`sync_database`가 `try_start_indexing_run()`을 사용하도록 교정해 `current_run_id` 분리 조회 TOCTOU 탈취를 차단함. 또한 `_resolve_active_run_id_locked` 가드를 `if track_execution and self._in_flight_run_id is not None:`로 강화해 동일 `run_id` 중복 실행 및 조기 `_in_flight_run_id` 해제에 따른 폴더 삭제 상호배제 붕괴를 원천 차단함; `TC-IDX-24` 포함 `pytest` `226 passed`).

- **`[2026-12-08]` `[systematic-debugger]` [`03_ai_critique`]**: `DEFECT-11` (P1) 해결 및 도메인 `🟢 Sign-Off` 달성 (`critiqueRequestHelpers.ts` 신설로 `activeCritiqueAbortControllers` `photoId`별 격리·`timersByPhoto` 분리·요청 세대 소유권 가드·`useAppStore.cancelActiveCritique` 연동을 적용해 다중 비평 자가 중단/오취소 및 토스트 취소 후 재시도 상태 파괴를 차단하고, `critiqueErrors`+`CritiqueErrorBanner.tsx` 분리 및 `syncCritiquesOnWakeUp` 절전 복귀 동기화로 실패 문구의 `critique` 본문 오염을 제거함. 또한 `clearPhotoDetailCritiqueCache`로 `CritiqueView`·`usePhotoDetail` 삭제 시 `['photoDetail', photoId]` 캐시를 즉시 `null` 패치 후 `['critiques']`·`['photoDetail', photoId]`·`['photos']`를 무효화하고, `PhotoRepository.list_critiques`에서 `photo_ids is not None` 및 공백 제거 후 빈 목록 조기 `return []`를 적용함; `TC-CRT-23` 5종·백엔드 테스트 포함 `pytest` `225 passed`, `node --test tests/frontend/*.test.mjs` `60 passed`, `tsc && vite build` `PASS`).

- **`[2026-12-08]` `[systematic-debugger]` [`03_ai_critique`]**: `DEFECT-10` (P1) 해결 완료 (`critiquePrintTemplate.ts` `generatePrintHtml`에 `summary?: string | null` 파라미터와 `escapeHtml` 기반 `.executive-summary` 매스트헤드 총평 블록을 신설하고, `useCritiqueDocumentModal.ts` `mastheadSummary.summary` 전달 및 `critiqueExporter.ts` `extractExecutiveSummary` 폴백 추출을 연동해 `hideExecutiveSummary`로 인한 PDF 총평 누락과 DOM XSS를 차단함. 또한 `CritiqueBlockItem.tsx` `code_block` 래퍼에 명시적 `critique-code-block` 클래스를 부여해 `html2canvas` `:has()` 미지원 위험을 제거하고, `PRINT_REPORT_CSS` 및 `CritiqueDocumentModal.tsx` `@media print`에 `#f3f4f6 !important` 배경·`#e5e7eb !important` 테두리·`#111827 !important` 텍스트 규칙을 추가해 흑백 역전을 교정함; `TC-CRT-22` 4종 포함 `node --test tests/frontend/*.test.mjs` `55 passed`, `npx tsc --noEmit && npm run build` `PASS`).

- **`[2026-12-08]` `[systematic-debugger]` [`03_ai_critique`]**: `DEFECT-09` (P1) 해결 완료 (`unipercept_runtime.py`에 `_has_cached_model_snapshot`을 신설해 전역 `~/.cache/huggingface/hub` 존재 여부 검사를 제거하고 지연 임포트한 `huggingface_hub.try_to_load_from_cache(model_id, "config.json")`의 문자열 경로 실존 여부(`_CACHED_NO_EXIST` 센티넬 배제)로만 `local_files_only=True`를 결정하도록 교정함. `_load_components_with_kwargs`로 1차/폴백 로드를 통합하고 `not is_local_path`인 원격 `repo_id`에서 불완전 로컬 캐시(`local_files_only=True`) 로드 실패 시 `extra_kwargs={}` 원격 다운로드로 자동 재시도하도록 보강함; `TC-CRT-21` 포함 `test_unipercept.py`+`test_refactor_06_hygiene.py` `27 passed`, 전체 `pytest` `224 passed`).

- **`[2026-12-08]` `[systematic-debugger]` [`03_ai_critique`]**: `DEFECT-08` (P1) 해결 완료 (`unipercept_runtime.py` `_load_optional_aux_components`·`_load_fallback_unipercept`·`load_unipercept_components`에서 `AutoTokenizer`를 `AutoModel`보다 선행 로드하고 실패/`None` 시 `RuntimeError`를 즉시 전파해 28GB 이중 할당을 차단함. `unipercept_adapter.py` `compute_official_vr_score`에서 `model/tokenizer None` 시 `RuntimeError` 발생 및 `_run_vr_forward_pass` `try...finally` 텐서/MPS 캐시 정리를 보강하고, `NonFiniteScoreError(RuntimeError)`를 도입해 `NaN`/`Inf`/`bool`/`None`을 404 오인 없이 즉시 실패 전파하며 `_compute_single_vr_domain_score`·`_run_vr_domains`·`generate_vr_scores`에서 단일(1/3) 일반 예외만 `70.0` 부분 폴백 허용·과반/전면(>=2/3) 실패 시 즉시 `RuntimeError` 발생으로 `ChatService` Gemma 4 자율 폴백을 복구함. `scoring.py`·`critique_db_helpers.py`·`ai_parser.py`에 `math.isfinite()`/`bool` 가드를 일괄 적용해 DB 오염 및 `JSONResponse` 500 크래시를 차단함; `TC-CRT-20` 포함 `pytest` `42 passed`, 전체 `222 passed`).

- **`[2026-12-08]` `[systematic-debugger]` [`03_ai_critique`]**: `DEFECT-07` (P1) 해결 완료 (`chat_service.py` `_run_critique_pipeline`·`generate_photo_critique`에서 사용자 취소 컨텍스트의 `asyncio.CancelledError`만 `_handle_pipeline_cancellation`(`force=False`) 후 `_build_cancelled_response`(`200 OK status="cancelled"`)로 변환하고 루프 종료·클라이언트 슬립 단절은 `CancelledError` 전파를 보존함. `critiqueStatusHelpers.ts`를 신설해 `resolveCritiqueToastViewState`(`error`→`cancelled`→`completed`→`processing` 우선순위·`0%`/에러 메시지 UI·`isTerminal` 닫기 분기), `pollAndRecoverCritiqueWith`(네트워크 조회만 `try/catch`로 격리해 `CritiqueRecoveryError` 및 빈 `completed` 즉시 재전파, 연속 `idle` 3회 조기 종료) 및 `recoverInterruptedCritique`(취소/중단 시 기존 비평 본문 보존)를 `GlobalCritiqueToast.tsx`·`useCritiqueStatusPolling.ts`·`usePhotoDetail.ts`에 연동함; `TC-CRT-19` 포함 `pytest` `215 passed`, `node --test` `51 passed`, `tsc && vite build` PASS).

- **`[2026-12-08]` `[systematic-debugger]` [`00_core_foundation`]**: `DEFECT-14` (P1) 해결 및 도메인 `🟢 Sign-Off` 달성 (`model_downloader.py`에 `_is_dangling_symlink`·`_is_stale_generated_safetensor_link`·`_cleanup_stale_generated_links`·`_link_nested_safetensor`를 도입해 `ensure_nested_safetensors_linked()`가 끊긴 소스를 스킵·잔여 끊긴 생성 링크 정리 후 후속 복구 단계에 재다운로드를 위임하고, 끊긴 대상 `os.unlink`·`os.path.lexists` 가드 및 `os.path.relpath` 상대 경로 심볼릭 링크를 적용했으며, `mlx_adapters.py` `_link_single_safetensor`·`_link_subfolder_safetensors`를 동일 헬퍼로 통합함; `TC-CF-15` 포함 `test_model_downloader.py` `14 passed`, 전체 `pytest` `212 passed`, `00_core_foundation` `15/15` PASS).

- **`[2026-12-08]` `[systematic-debugger]` [`00_core_foundation`]**: `DEFECT-13` (P1) 해결 완료 (`src-tauri/src/lib.rs`에 `validate_absolute_raw_path`·`validate_reveal_path`·`build_reveal_command_spec`·`spawn_and_reap_command`를 도입해 `reveal_in_finder`의 빈값/공백/NUL(`\0`)/상대경로/`..`·`.` 트래버설/미존재 경로·끊긴 심볼릭 링크를 `fs::canonicalize`로 차단하고(`validate_export_raw_input`도 공통 헬퍼로 통합), macOS `open -R -- <canonical_path>` 옵션 종결자·Windows `explorer /select,<path>`·Linux `xdg-open <parent_dir>` 안전 인자 구성 및 `reveal-in-finder-reaper` 백그라운드 스레드 `child.wait()` 회수를 적용함; `TC-CF-14` 3종 포함 `cargo test --manifest-path src-tauri/Cargo.toml --lib` `9 passed`, `cargo check --all-targets`·`npx tsc --noEmit` PASS).

- **`[2026-12-08]` `[systematic-debugger]` [`03_ai_critique`]**: `DEFECT-06` (P0) 해결 완료 (`critiqueMarkdownParser.ts` `extractScoreboard`·`ai_parser.py` `parse_scoreboard_scores`의 스코어보드 경계를 헤더 + 연속 불릿 라인으로 제한해 평문 폴백 비평·도입 문단 증발을 차단하고, 라인 단위 지표 매칭과 JS `parseFloat`로 개행 교차 점수 탈취·볼드/소수점(`**86**점`, `85.9점`)·폴백 배지(`[품질/미학 점수: 85.5점]`) 누락을 일괄 해소함. `tryParseHeadingBlock`에서 `#{1,4}` 제목 내 콜론(`:`)을 허용하면서 `#해시태그`/`2024.12.08:` 오탐을 차단했고, `PhotoCritiqueView.tsx`에서 `sectionCount === 0`이어도 `hasFallbackBody`(`remainingText.trim().length > 0` + 비-총평 블록) 또는 `critiqueEn` 존재 시 `hideScoreboard`/`hideExecutiveSummary`와 함께 폴백 본문을 렌더링하도록 교정함; `TC-CRT-18` 포함 `node --test` `47 passed`, `pytest` `211 passed`, `tsc && vite build` PASS).

- **`[2026-12-08]` `[systematic-debugger]` [`03_ai_critique`]**: `DEFECT-05` (P0) 해결 완료 (`critique_status.py` `CritiqueStatusManager`에 단조 증가 `run_id`·`threading.Event`·`ContextVar` 세대 취소 토큰과 `invoke_with_optional_kwargs`를 도입해 재시도 `reset()` 이후에도 구 세대 고아 워커의 부활·상태 역행 덮어쓰기를 차단하고, `chat_service.py` `_get_or_create_critique_task`/`cancel_critique`를 `_critique_tasks_lock`으로 직렬화해 종료 중인 태스크 편승을 방지했으며, `base_model.py` `acquire_gpu_excluding_peer`로 `UniPerceptAdapter`↔`GemmaAdapter` 28GB+12GB 이중 적재 OOM을 차단하고 `compute_official_vr_score` `photo_id`/`run_id` 전달 및 `GOTCHA-13` 등재를 완료함; `TC-CRT-17` 6종 포함 `test_critique_cancellation.py` `25 passed`, 전체 `pytest` `206 passed`).

- **`[2026-12-08]` `[systematic-debugger]` [`03_ai_critique`]**: `DEFECT-04` (P0) 해결 완료 (`mlx_adapters.py` `GemmaAdapter` `_abort_if_cancelled_after_load_locked`·`_acquire_model_request(photo_id)`·`_release_model_request(photo_id)`·`_ensure_model_ready_for_generation(photo_id)`에 `GPU_LOCK -> self.lock` 단방향 락 하의 로드 전·후 취소 가드 및 즉시 언로드를 적용하고 `format_and_structure_critique` `len < 20` 조기 리턴 선검증과 `_resolve_image_input` 후 취소 체크를 추가했으며, `base_model.py` `_has_loaded_components_locked()`로 `model is None` 시 잔여 `processor`/`tokenizer` 누수를 차단하고 동시 활성 요청 시 `pending_unload`를 보존함; `TC-CRT-16` 7종 포함 `test_critique_cancellation.py` `19 passed`, 전체 `pytest` `200 passed`).

- **`[2026-12-06]` `[systematic-debugger]` [`00_core_foundation`]**: `DEFECT-12` (P0) 해결 완료 (`ai_factory.py` `_siglip_lock`/`_gemma_lock` 분리, `SigLIP2Adapter` `__init__` Eager 로드 제거·지연 `device` 프로퍼티·`_ensure_taxonomy_embeddings()` `GPU_LOCK -> self.lock` 단방향 보호·빈 입력 선가드 적용, `chat_service.py` `get_gemma_adapter()`/`get_unipercept_adapter()` 조회를 `asyncio.to_thread` 워커 내부로 격리, `GOTCHA-12` 등재; `TC-CF-13` 포함 `test_concurrency_hardening.py`+`test_siglip_zero_shot.py` `25 passed`, 전체 `pytest` `193 passed`, `LAZY_INIT_OK`).

- **`[2026-12-01]` `[deep-bug-hunter]` `[ALL]`**: 전체 5개 도메인 6-Lens 적대적 딥버그 헌팅 및 비파괴 실증 프로빙 완료 (총 `DEFECT 22건` 등록: `00_core_foundation` `DEFECT-12~14` [P0 1, P1 2], `01_indexing_storage` `DEFECT-18~24` [P1 6, P2 1], `02_search_curation` `DEFECT-13~14` [P1 2], `03_ai_critique` `DEFECT-04~11` [P0 3, P1 5], `04_studio_ui_analytics` `DEFECT-01~02` [P1 2]).

- **`[2026-11-29]` `[interactive-feature-planner]` `[ALL]`**: Living Wiki v2 업그레이드 완료 (`00_core_foundation/gotchas.md` 11종·`glossary.md` 신설, 전 도메인 `README.md` YAML Frontmatter + `AUTO:DOMAIN_HEADER` 도입, `architecture.md` 클릭 가능한 상대 링크 트리 정규화, `verification.md` 6컬럼 매트릭스 변환, 루트 `docs/README.md` `AUTO:PROGRESS_TABLE`/`AUTO:DOMAIN_MAP` 연동 및 과거 타임라인 `docs/archive/changelog-2026-10-to-11.md` 아카이빙, `check_wiki_health.py docs --sync` `exit code 0` 검증).

- **`[2026-11-18]` `[systematic-debugger]` [`02_search_curation`]**: `DEFECT-12` 결함 해결 완료 (`src/utils/galleryLayout.ts`에 `createSafeObserveElementOffset`·`observeGalleryElementOffset`을 추가하고 `src/components/PhotoGallery.tsx` `useVirtualizer`에 연동해 cleanup 이후 만료되는 `@tanstack/virtual-core` 150ms `fallback` 타이머의 `cb(oldOffset, false)` 호출로 인한 잔존 `scrollOffset` 부활·0번 행 누락을 차단하고 RTL/`horizontal`/`scrollend` 및 재마운트 후 정상 스크롤 디바운스를 100% 보존함; 가짜 타이머 + `Virtualizer` 실인스턴스 기반 `TC-SRC-19` 3종 Red ➔ Green 포함 `node --test tests/frontend/*.test.mjs` `43 passed`, `tsc && vite build` `PASS`, `test_api_search.py` `18 passed`).

- **`[2026-11-18]` `[deep-bug-hunter]` [`02_search_curation`]**: Round 3 교차 검증 중 `@tanstack/virtual-core` `observeElementOffset`의 150ms `fallback` 디바운스 타이머가 cleanup 시 취소되지 않아 150ms 이내 쿼리/폴더 전환 시 잔존 `scrollOffset`이 부활하는 결정론적 반례(`DEFECT-12`) 발견 및 등록.

- **`[2026-11-18]` `[systematic-debugger]` [`02_search_curation`]**: `DEFECT-11` 결함 해결 완료 (`src/utils/galleryLayout.ts`에 `buildGalleryQueryContextKey`·`resetVirtualizerScrollPosition`·`syncVirtualizerOnContainerMount`를 추가하고, `src/components/PhotoGallery.tsx`에서 `handleScrollContainerRef` 마운트/언마운트 시 잔존 `scrollOffset` 정리, `queryContextKey` 전환 시 `getVirtualItems()` 직전 동기 리셋 및 `useLayoutEffect([queryContextKey])` `scrollTop = 0` 초기화를 연동해 `pending`/`empty` 재마운트 및 캐시 결과 전환 시 0번 행 영구 누락·강제 하단 점프를 차단하고 `fetchNextPage()` 무한 스크롤 위치는 보존함; `@tanstack/virtual-core` 실인스턴스 기반 `TC-SRC-18` 5종 포함 `node --test tests/frontend/*.test.mjs` `40 passed`, `tsc && vite build` `PASS`, `test_api_search.py` `18 passed`).

- **`[2026-11-18]` `[deep-bug-hunter]` [`02_search_curation`]**: Round 2 3-Lens 적대적 재검증 및 비파괴 실증 프로빙 완료 (`Lens B`·`Lens C` `🟢 Zero Critical Defects Found` — 로컬 `google/siglip2-base-patch16-224`·`ChromaDB 1.5.9`·SQLite 마이그레이션·Pydantic `2.13.4`·35k 청크 실실행 통과; `Lens A` `@tanstack/virtual-core@3.14.5` 실증 프로브로 `PhotoGallery` 조건부 언마운트/재마운트 시 `useVirtualizer` 잔존 `scrollOffset`으로 인한 0번 행 영구 미렌더링 및 강제 하단 점프 `DEFECT-11` 발견 및 등록).

- **`[2026-11-18]` `[systematic-debugger]` [`02_search_curation`]**: `DEFECT-10` 결함 해결 완료 (`backend/app/api/search.py`에서 `Depends(get_db)`를 제거하고 `SearchService()`로 전환했으며, `backend/app/services/search_service.py`에 `db: Optional[Session] = None`·`session_factory`·`_search_by_text_sync`·`_filter_and_paginate_sync`·`_serialize_photo_rows`를 도입해 `asyncio.to_thread` 워커 내부에서만 `database.SessionLocal`을 열고 `to_list_response_dict()` 평문 `dict` 리스트를 반환하도록 단일화함; `src/utils/searchRequest.ts` 신설, `src/utils/apiError.ts` `AbortError` 재전파 보강, `src/services/api.ts`(`fetchPhotos`/`postJson`/`searchPhotos`)·`src/components/PhotoGallery.tsx` `queryFn` `AbortSignal` 전달을 연동해 `TC-SRC-17` WAL 취소 경합 테스트 및 `searchAbort.test.mjs` 4종 추가; `test_api_search.py`+`test_concurrency_hardening.py` `32 passed`, 전체 `pytest` `191 passed`, `node --test` `35 passed`, `tsc && vite build` `PASS`).

- **`[2026-11-18]` `[systematic-debugger]` [`02_search_curation`]**: `DEFECT-09` 결함 해결 완료 (`backend/app/services/search_service.py` `search_similar_photos`에서 `vector_repo.count() == 0` 시 `return []`(`200 OK`)로 조기 반환하던 분기를 제거하고, 내부적으로 `self.count() == 0` 시 `None`을 반환하는 `VectorRepository.get_embedding_by_id` 단일 경로로 통합해 빈 벡터 인덱스 및 개별 임베딩 누락 모두 `ValueError` ➔ `404 Not Found`를 반환하도록 계약을 일관화함(`TC-SRC-16` 회귀 테스트 추가); `test_api_search.py` `17 passed`·전체 `pytest` `190 passed`).

- **`[2026-11-18]` `[systematic-debugger]` [`02_search_curation`]**: `DEFECT-08` 결함 해결 완료 (`backend/app/repositories/photo_repository.py`의 단일 `or_(*conditions)`를 `CHROMA_ID_CHUNK_SIZE = 900` 청크별 DB 조회 `_query_chunk_matching_ids`·`_collect_matching_candidate_ids` 및 `list_critiques` `_fetch_critique_rows_chunked`+`_sort_critique_rows`로 전환해 35k ID SQLite 변수 한도 초과 크래시를 차단하고, `_escape_like_pattern`·`_normalize_text_filter`로 `camera_model`/`lens_model` `ILIKE` 와일드카드·공백 문자열을 정규화하며, `filter_and_paginate` 필터 단독 경로에 `.nullslast(), models.Image.id` tie-breaker를 추가함. `backend/app/schemas.py` `SearchRequest`/`SimilarSearchRequest`에 `limit(1..500)`·`offset(>=0)` `Field` 검증을 도입하고, `src/utils/apiError.ts` 분리 및 `src/services/api.ts` `parseError` 연동을 통해 Pydantic 422 배열 `detail`을 `loc`/`msg` 문자열로 직렬화함; `TC-SRC-15` 포함 `test_api_search.py` `16 passed`·전체 `pytest` `189 passed`·`node --test tests/frontend/*.test.mjs` `31 passed`·`tsc && vite build` `PASS`).

- **`[2026-11-18]` `[systematic-debugger]` [`02_search_curation`]**: `DEFECT-07` 결함 해결 완료 (`backend/app/services/siglip_adapter.py`에 `_get_adapter_lock`·`_load_model_and_taxonomy_locked`·`_precompute_taxonomy_embeddings_locked`·`_run_taxonomy_inference_locked`·`_get_taxonomy_embeddings_snapshot`·`_encode_image_batch`·`_encode_text_batch`를 분리해 `.to(self.device)` 및 `cached_taxonomy_embeddings` 읽고 쓰기를 단방향 `GPU_LOCK -> self.lock` 임계 구역 안에 원자적으로 배치하고 `logger.exception` 로깅 및 `get_zero_shot_hints()` 스냅샷·영벡터 가드를 적용함; `TC-SRC-14` 4종 포함 `test_siglip_zero_shot.py`+`test_concurrency_hardening.py`+`test_api_search.py` `35 passed`·전체 `pytest` `185 passed`).

- **`[2026-11-18]` `[systematic-debugger]` [`02_search_curation`]**: `DEFECT-06` 결함 해결 완료 (`src/utils/galleryLayout.ts` 신설로 `DEFAULT_GALLERY_COLUMNS`·`computeGalleryColumnCount`·`bindGalleryContainerResize`를 분리하고, `PhotoGallery.tsx`의 `parentRef` + `useEffect(..., [])`를 `scrollElementRef` + `scrollContainer` 상태 + 안정된 `useCallback` 콜백 ref(`handleScrollContainerRef`) 및 `[scrollContainer]` 의존 `useEffect`로 교체해 `pending -> success -> pending/empty -> success` 마운트/재마운트 시마다 `ResizeObserver`와 `useVirtualizer` `getScrollElement`가 정확히 재결합·해제되도록 교정함; `TC-SRC-13` 5종 포함 `node --test tests/frontend/*.test.mjs` `28 passed`, `tsc && vite build` PASS, `test_api_search.py` `12 passed`).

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
