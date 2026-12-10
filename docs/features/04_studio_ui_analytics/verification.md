> 🧭 [Master Hub](../../README.md) / [04_studio_ui_analytics](./README.md) / **QA** · [Arch](./architecture.md) · [Spec](./spec.md) · [ADR](./decisions.md)

# 🧪 [04_studio_ui_analytics] Verification & Ticket Logs

- **검증 상태**: `🟢 Sign-Off (All Tickets Resolved)`
- **인수 조건 통과율**: `7 / 7 (100%)`
- **미해결 티켓**: `🚨 DEFECT: 0건` | `🧐 REFACTOR: 0건`

---

## 🎯 1. Given-When-Then 인수 조건 (Acceptance Criteria)

### AC 1. 대용량 갤러리 가상 스크롤 및 풀스크린 뷰어 전환 `[As-Is]`
* **Given:** 1,000장 이상의 사진이 로드된 갤러리 뷰에서,
* **When:** 사용자가 고속 스크롤을 수행하거나 사진을 클릭해 우측 상세 패널(`DetailPanel`) 프리뷰를 통해 풀스크린 뷰어를 열면,
* **Then:**
  1. 뷰포트 내 행만 DOM에 마운트되어 프레임 드랍 없이 360px 썸네일이 렌더링되어야 한다.
  2. 풀스크린 진입 시 `/api/photos/{id}/original?raw=true` 스트림이 로드되고 키보드 좌/우 화살표로 이전/다음 사진 이동이 가능해야 한다.

### AC 2. 35mm 환산 화각 및 장비 통계 시각화 `[As-Is]`
* **Given:** 풀프레임 및 크롭(APS-C) 바디로 촬영된 사진들이 인덱싱된 상태에서,
* **When:** 사이드바 `[Insights]` 탭에 진입하여 `[35mm 환산]` / `[실제 초점거리]` 토글을 전환하면,
* **Then:** `focal_lengths_35mm` 또는 `focal_lengths` 기준으로 화각 막대 차트가 즉시 전환되고 카메라/렌즈 도넛 차트가 정확히 렌더링되어야 한다.

### AC 3. 통계 차트 클릭 갤러리 인터랙티브 드릴다운 (`Click-to-Filter`) `[As-Is]`
* **Given:** `[Insights]` 탭의 장비/화각/조리개 차트가 렌더링된 상태에서,
* **When:** 사용자가 특정 카메라/렌즈 도넛 섹션이나 `[35mm 환산]` 모드의 `"35mm"` 화각 막대를 클릭하면,
* **Then:**
  1. `useAppStore.applyAnalyticsDrilldown`이 호출되어 해당 EXIF 조건(`use_35mm_equivalent` 모드 포함)이 `searchFilters`에 즉시 반영되어야 한다.
  2. `activeTab`이 `'gallery'`로 전환되며 해당 조건에 부합하는 사진들만 필터링되어 표시되어야 한다.

---

## 🧪 2. 테스트 시나리오 매트릭스 (Test Matrix)

| ID | 구분 | 시나리오 요약 | 관련 AC | 검증 결과 (`⏳` / `PASS` / `FAIL`) | 비고 (티켓·테스트 링크) |
| :--- | :---: | :--- | :---: | :---: | :--- |
| `TC-UI-01` | Happy | 가상 스크롤 갤러리 렌더링 (1,000장 목록 스크롤 시 DOM 노드 최소화 및 360px 캐시 바인딩) | `AC-01` | `PASS` | - |
| `TC-UI-02` | Happy | 35mm 환산 통계 토글 (Insights 탭 35mm 토글 시 환산 화각 기준 막대 차트 즉시 갱신) | `AC-02` | `PASS` | - |
| `TC-UI-03` | Boundary | 검색/폴더 0개 Empty State (`"일치하는 사진이 없습니다"` Empty State 노출) | `AC-01` | `PASS` | - |
| `TC-UI-04` | Happy | 차트 클릭 갤러리 드릴다운 (Insights 차트 `"35mm"` 막대 클릭 시 갤러리 전환 + 35mm 필터 적용) | `AC-03` | `PASS (Fixed in DEFECT-03, DEFECT-04, DEFECT-05)` | [`analyticsDrilldown.test.mjs`](../../../tests/frontend/analyticsDrilldown.test.mjs) · [`searchFilters.test.mjs`](../../../tests/frontend/searchFilters.test.mjs) · [`test_api_search.py`](../../../backend/tests/test_api_search.py) · [`test_api_analytics.py`](../../../backend/tests/test_api_analytics.py) |
| `TC-UI-05` | Boundary | 장비 통계 빈도 상위 15개 선별 후 오름차순 정렬 및 "최다 활용 조리개" 최빈값 계산 | `AC-02` | `PASS (Fixed in DEFECT-01)` | [`test_api_analytics.py`](../../../backend/tests/test_api_analytics.py) · [`analyticsKpi.test.mjs`](../../../tests/frontend/analyticsKpi.test.mjs) |
| `TC-UI-06` | Boundary | `getActivePhotoList` 활성 쿼리 우선 선택 및 `CritiqueDocumentModal` 오픈 시 `usePhotoDetail` `Escape`/`Arrow` 가로채기 차단 | `AC-01` | `PASS (Fixed in DEFECT-02)` | [`activePhotoNavigation.test.mjs`](../../../tests/frontend/activePhotoNavigation.test.mjs) |
| `TC-UI-07` | Boundary | `DetailPanel` 태그 클릭(`handleTagClick`) 시 비-갤러리 탭(`critique`/`analytics`)에서 `gallery` 탭 자동 전환 | `AC-01` | `PASS (Fixed in DEFECT-06)` | [`activePhotoNavigation.test.mjs`](../../../tests/frontend/activePhotoNavigation.test.mjs) |

---

## 🚨 3. 결함 리포트 (Defect Logs)

### [DEFECT-03] `AnalyticsView` 전역 차트 드릴다운 시 `App.tsx` 로컬 `selectedFolder` 미초기화로 인한 교차 폴더 0건/부분 절삭 함정
- **현재 상태**: 🟢 RESOLVED — `selectedFolder`/`setSelectedFolder`를 [`useAppStore.ts`](../../../src/store/useAppStore.ts#L85-L86)로 승격하고 [`resolveAnalyticsDrilldownState`](../../../src/utils/analyticsDrilldown.ts#L115-L121)에서 `selectedFolder: null` 초기화 및 `TC-UI-04.9` 검증 완료.

### [DEFECT-04] `_format_aperture_label` 반올림(`round(value, 2)`) 및 raw float `GROUP BY`와 정확 일치 필터(`f_number_min == f_number_max`) 불일치
- **현재 상태**: 🟢 RESOLVED — [`photo_repository.py`](../../../backend/app/repositories/photo_repository.py#L228-L568)의 조리개 집계·필터를 `func.round(ImageMetadata.f_number, 2)`로 통일하고 회귀 테스트 검증 완료.

### [DEFECT-05] 차트 드릴다운 카메라/렌즈 필터의 `ILIKE '%...%'` 무조건 부분 문자열 매칭으로 인한 타 기종 혼입
- **현재 상태**: 🟢 RESOLVED — `SearchFilter.exact_gear_match`([`schemas.py`](../../../backend/app/schemas.py#L102)) 및 [`_apply_gear_model_filter`](../../../backend/app/repositories/photo_repository.py#L203-L211)·`SearchFilterMenu.tsx` 수동 해제 연동 완료.

### [DEFECT-06] `DetailPanel` 태그 클릭(`handleTagClick`) 시 비-갤러리 탭(`critique`/`analytics`)에서 `activeTab = 'gallery'` 전환 누락
- **현재 상태**: 🟢 RESOLVED — [`usePhotoDetail.ts :: handleTagClick`](../../../src/hooks/usePhotoDetail.ts#L281-L285)에 `setActiveTab('gallery')` 추가 및 `TC-UI-07` 검증 완료.

### [DEFECT-01] `get_gear_analytics()` 빈도 집계 전 오름차순 `LIMIT 15` 절삭 및 `AnalyticsKpiGrid` "최다 활용 조리개" 오표시
- **현재 상태**: 🟢 RESOLVED — [`photo_repository.py :: _aggregate_field_stats`](../../../backend/app/repositories/photo_repository.py#L495-L524) `count_expr.desc()` 선행 추출·[`image.py`](../../../backend/app/utils/image.py) 양수/유한수 가드·[`analyticsKpi.ts`](../../../src/utils/analyticsKpi.ts) 최빈 조리개 계산 연동 완료.

### [DEFECT-02] `getActivePhotoList` 비활성 캐시 오선택 탐색 고장 및 `CritiqueDocumentModal` 활성 시 `usePhotoDetail` 전역 키 가로채기
- **현재 상태**: 🟢 RESOLVED — [`activePhotoList.ts`](../../../src/utils/activePhotoList.ts) 활성/관측 쿼리 우선 선택 및 [`photoDetailKeyboard.ts`](../../../src/utils/photoDetailKeyboard.ts) 모달/편집 차단 가드 연동 완료.

---

## 🧐 4. 코드 품질 감사 리포트 (Audit & Refactoring Logs)

### [REFACTOR-01] `useAppStore.ts` 내 직접 `fetch()` 호출 `api.ts` 일원화, 빈 `catch`/Dead Code 정리 및 `FullscreenViewer.tsx`(433줄) 경량화
- **현재 상태**: 🟢 RESOLVED — `api.ts` `ApiHttpError` 통합, `FullscreenToolbar.tsx`·`FullscreenNavigation.tsx` 분리(232줄 경량화) 및 `useFullscreenControls.ts` `activePhotoList.ts` 통합 완료.

### [REFACTOR-02] API 클라이언트(`api.ts`, 368줄) 및 Analytics/Fullscreen/Gallery 훅·컴포넌트 내 `any` 타입 구체화
- **현재 상태**: 🟢 RESOLVED — `src/` 전역 `any` 0건 달성 및 `PhotoSummary`/`GearStats`/`System` 명시 인터페이스 바인딩 완료.

### [REFACTOR-03] 백엔드 통계 포매터(`bool`/비유한 float) 크래시 가드, `GearStatsResponse` 스키마 도입 및 `PhotoRepository` 통계 분리·타입 정합화
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`schemas.py :: GearStatItem / GearStatsResponse`](../../../backend/app/schemas.py#L206-L217), [`analytics.py :: get_analytics_stats`](../../../backend/app/api/analytics.py#L11-L14), [`analytics_repository.py :: AnalyticsRepository`](../../../backend/app/repositories/analytics_repository.py#L15-L123), [`photo_repository.py :: PhotoRepository`](../../../backend/app/repositories/photo_repository.py#L85-L518)
  - **원인 및 조치**: `schemas.py`에 `GearStatItem`/`GearStatsResponse`를 정의하고 `analytics.py`에 `response_model=schemas.GearStatsResponse` 및 반환 타입 어노테이션을 적용함. 통계 집계를 [`analytics_repository.py`](../../../backend/app/repositories/analytics_repository.py)의 `AnalyticsRepository`로 분리해 상수(`APERTURE_ROUND_PRECISION = 2`, `TOP_CAMERA_LIMIT = 10`, `TOP_LENS_LIMIT = 10`, `TOP_EXIF_LIMIT = 15`)를 추출하고 `_is_finite_real()` 가드 및 SQL `column < float("inf")` 필터로 `bool`/`+Inf`/`-Inf`/`NaN` 크래시·오집계를 차단함. `photo_repository.py`는 `get_by_ids` 청크 루프 중복 제거·누락 타입 어노테이션 보완·`get_gear_analytics()` 위임을 적용함.
  - **회귀 테스트 결과**: `venv/bin/pytest backend/tests` (`243 passed`, [`test_api_analytics.py`](../../../backend/tests/test_api_analytics.py#L215-L287) `6 passed` 포함) (`PASS`)

### [REFACTOR-04] `useAppStore.ts`↔`api.ts` 순환 의존성 해소, 무선택자 스토어 구독 정리·God Store(317줄) 분리 및 폴더 삭제 상태 일원화
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정/신설 파일**: [`api.ts :: configureApiPortProvider`](../../../src/services/api.ts#L50-L72), [`useAppStore.ts`](../../../src/store/useAppStore.ts#L1-L25), [`slices/types.ts`](../../../src/store/slices/types.ts), [`systemSlice.ts`](../../../src/store/slices/systemSlice.ts), [`indexingSlice.ts`](../../../src/store/slices/indexingSlice.ts), [`searchSlice.ts`](../../../src/store/slices/searchSlice.ts), [`selectionSlice.ts`](../../../src/store/slices/selectionSlice.ts), [`critiqueSlice.ts`](../../../src/store/slices/critiqueSlice.ts), [`folderSlice.ts`](../../../src/store/slices/folderSlice.ts), [`folderDeletion.ts :: applyFolderDeletionToStoreState`](../../../src/utils/folderDeletion.ts#L109-L120), [`critiqueRequestHelpers.ts :: executeCritiqueCancellation`](../../../src/utils/critiqueRequestHelpers.ts#L282-L304), [`FolderList.tsx`](../../../src/components/sidebar/FolderList.tsx#L77-L113), [`appStoreRefactor.test.mjs`](../../../tests/frontend/appStoreRefactor.test.mjs) 외 무선택자 구독 20개 컴포넌트/훅
  - **원인 및 조치**: `api.ts`의 `useAppStore` 역임포트를 제거하고 `configureApiPortProvider` 콜백 주입으로 단방향 의존성을 확립함. 317줄 God Store를 6개 도메인 슬라이스(`systemSlice`·`indexingSlice`·`searchSlice`·`selectionSlice`·`critiqueSlice`·`folderSlice`)로 분리하고 미사용 `isSearching`/`setIsSearching`/`setFolders`를 제거함. `cancelActiveCritique`를 `executeCritiqueCancellation`으로 일원화하고 `applyFolderDeletionToStoreState`에 `selectedFolder` 초기화를 통합했으며 `fetchFolders` 에러를 `folderError` 상태로 `FolderList.tsx`에 노출함. `App.tsx`, `PhotoGallery.tsx`, `useAnalyticsQuery.ts`, `useFullscreenControls.ts`, `usePhotoDetail.ts` 등 `src/` 전역 무선택자 `useAppStore()` 호출부를 원자적/`useShallow` 선택자로 전환함(`usePhotoDetail.ts` 300줄 이하 유지 및 `TC-UI-07` 동기화).
  - **회귀 테스트 결과**: `node --test tests/frontend/*.test.mjs` (`105 passed`), `npx tsc --noEmit && npm run build` (`PASS`)

### [REFACTOR-05] 풀스크린·갤러리·상세 뷰어 런타임 결함 (`zenHintTimerRef` 누수, `PhotoCard` 메모 누락, `AnimatePresence` exit 무효화, `null × null`, `onWheel` passive)
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정/신설 파일**: [`fullscreenKeyboard.ts`](../../../src/utils/fullscreenKeyboard.ts#L1-L117), [`useFullscreenControls.ts`](../../../src/hooks/useFullscreenControls.ts#L18-L159), [`FullscreenViewer.tsx`](../../../src/components/FullscreenViewer.tsx#L29-L246), [`FullscreenMetadataOverlay.tsx`](../../../src/components/fullscreen/FullscreenMetadataOverlay.tsx#L11-L102), [`FullscreenToolbar.tsx`](../../../src/components/fullscreen/FullscreenToolbar.tsx#L4-L16), [`photoCardHelpers.ts`](../../../src/utils/photoCardHelpers.ts#L1-L52), [`PhotoCard.tsx`](../../../src/components/gallery/PhotoCard.tsx#L20-L203), [`photoDetailDisplay.ts`](../../../src/utils/photoDetailDisplay.ts#L1-L19), [`DetailPanel.tsx`](../../../src/components/DetailPanel.tsx#L176-L185), [`studioUiRefactor05.test.mjs`](../../../tests/frontend/studioUiRefactor05.test.mjs#L1-L188)
  - **원인 및 조치**: `src/` 전역 미참조 `showZenHint`·고아 타이머 `zenHintTimerRef`·`'cover'` 데드 코드를 제거해 타이머 누수를 원천 해소함. `useFullscreenControls.ts`의 중복 이전/다음 이동을 `resolveAdjacentPhotoId`로 통합하고, `fullscreenKeyboard.ts` 분리 및 `metaKey`/`ctrlKey`/`altKey` 차단 가드로 `handleKeyDown`을 23줄로 경량화하면서 `TC-UI-06` 모달·입력 차단(`hasBlockingPhotoOverlay`/`hasDomModalDialogOpen`/`isEditableKeyboardTarget`)을 100% 보존함. `FullscreenViewer.tsx`와 `FullscreenMetadataOverlay.tsx`의 `<AnimatePresence>` 바깥/내부 조기 `return null`을 제거해 정상 `exit` 애니메이션을 복구하고, 콜백 ref(`setViewportElement`) + `{ passive: false }` 네이티브 `wheel` 리스너로 `preventDefault()` 줌을 복구함. `PhotoCard.tsx` `React.memo` 비교기를 `arePhotoCardPropsEqual`(`file_name`·`metadata`·콜백 포함)로 교정하고, `DetailPanel.tsx`에 `formatPhotoResolution`(`width != null && height != null`) 및 `formatPhotoColorSpace`(`color_space ?? 'sRGB'`)를 적용함.
  - **회귀 테스트 결과**: `node --test tests/frontend/*.test.mjs` (`110 passed`, [`studioUiRefactor05.test.mjs`](../../../tests/frontend/studioUiRefactor05.test.mjs) `5 passed` 포함), `npx tsc --noEmit && npm run build` (`PASS`)

### [REFACTOR-06] TypeScript API 계약(`photo.ts`/`system.ts`), 유틸리티(`exif.ts`/`formatters.ts`) 방어 가드 및 `usePhotoDetail.ts` 정리
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정/신설/삭제 파일**: [`models.py :: Image.to_list_response_dict`](../../../backend/app/models.py#L41-L66), [`schemas.py :: PhotoListMetadata / PhotoListResponse`](../../../backend/app/schemas.py#L26-L43), [`test_api_photos.py`](../../../backend/tests/test_api_photos.py#L35-L96), [`photo.ts`](../../../src/types/photo.ts#L17-L78), [`system.ts`](../../../src/types/system.ts#L28-L55), [`photoCardHelpers.ts`](../../../src/utils/photoCardHelpers.ts#L1-L34), [`exif.ts`](../../../src/utils/exif.ts#L1-L72), `src/utils/formatters.ts`(삭제), [`photoMetadataEdit.ts`](../../../src/utils/photoMetadataEdit.ts#L1-L111), [`usePhotoScopedError.ts`](../../../src/hooks/usePhotoScopedError.ts#L1-L39), [`usePhotoDetail.ts`](../../../src/hooks/usePhotoDetail.ts#L1-L275), [`PhotoErrorAlert.tsx`](../../../src/components/detail/PhotoErrorAlert.tsx#L1-L46), [`PhotoAiAnalysisView.tsx`](../../../src/components/detail/PhotoAiAnalysisView.tsx#L1-L120), [`DetailPanel.tsx`](../../../src/components/DetailPanel.tsx#L176-L240), [`studioUiRefactor06.test.mjs`](../../../tests/frontend/studioUiRefactor06.test.mjs#L1-L212)
  - **원인 및 조치**: 사전 확정된 `PhotoSummary.metadata` 설계에 따라 `models.py`·`schemas.py`에 경량 `PhotoListMetadata`(`f_number`, `shutter_speed`, `iso`, `focal_length`, `focal_length_35mm`)를 추가하고 미보유 시 `None`을 반환하도록 정렬함. `photo.ts`의 `PhotoDetail.metadata.color_space`를 `string | null`로 정정하고 `PhotoSummaryMetadata` 바인딩 및 미사용 `Photo`/`PhotosResponse`/`PhotoMetadata`(미존재 8개 필드 포함)를 제거했으며, `system.ts`에서 미존재 `step`/`total_steps` 및 `ModelDownloadStatusResponse.overall` 선택성 불일치를 제거함. `exif.ts`에 `Number.isFinite(num) && num > 0` 방어 가드와 `formattedLabel` 리네이밍을 적용하고 미사용 `formatExifSummary`와 Dead Code `formatters.ts` 모듈을 삭제함. `usePhotoDetail.ts`의 렌더 중 `editingRef.current = editing` 변이를 `useEffect` 동기화로 교체하고, `photoMetadataEdit.ts`·`usePhotoScopedError.ts`·`PhotoErrorAlert.tsx`를 통해 `handleSave` 언마운트/사진 전환 가드 및 `saveError`/`detailActionError` UI 노출을 연동함.
  - **회귀 테스트 결과**: `HOME=/tmp/fn_test venv/bin/pytest backend/tests` (`244 passed`), `node --test tests/frontend/*.test.mjs` (`114 passed`), `npx tsc --noEmit && npm run build` (`PASS`)

### [REFACTOR-07] UI 컴포넌트 중복 JSX·인라인 EXIF 포맷팅 통일 및 디자인 토큰(`App.css` CSS 변수) 하드코딩 색상 제거
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정/신설 파일**: [`App.css`](../../../src/App.css#L7-L42), [`exif.ts :: roundPositiveFocalLength`](../../../src/utils/exif.ts#L66-L71), [`photoCardHelpers.ts :: buildPhotoCardExifBadges`](../../../src/utils/photoCardHelpers.ts#L57-L76), [`GearDonutCharts.tsx :: GearDonutCard`](../../../src/components/analytics/GearDonutCharts.tsx#L31-L118), [`ExifBarCharts.tsx :: ExifToggleButton / ExifBarCard`](../../../src/components/analytics/ExifBarCharts.tsx#L21-L133), [`FullscreenToolbar.tsx :: ToolbarIconButton / FitModeButton / ToolbarGlassActionButton`](../../../src/components/fullscreen/FullscreenToolbar.tsx#L20-L115), [`FullscreenNavigation.tsx :: FullscreenNavButton`](../../../src/components/fullscreen/FullscreenNavigation.tsx#L36-L65), [`PhotoCard.tsx`](../../../src/components/gallery/PhotoCard.tsx#L23-L194), [`FullscreenMetadataOverlay.tsx :: ExifHudItem`](../../../src/components/fullscreen/FullscreenMetadataOverlay.tsx#L12-L120), [`App.tsx`](../../../src/App.tsx#L72-L83), [`FullscreenViewer.tsx`](../../../src/components/FullscreenViewer.tsx#L97-L231), [`analyticsDrilldown.test.mjs`](../../../tests/frontend/analyticsDrilldown.test.mjs#L192-L246), [`studioUiRefactor07.test.mjs`](../../../tests/frontend/studioUiRefactor07.test.mjs#L1-L121)
  - **원인 및 조치**: `App.css`에 `--border-default`, `--border-glass`, `--border-control`, `--bg-backdrop`, `--bg-scrim`, `--bg-scrim-strong`, `--bg-glass-surface`, `--bg-glass-nav`, `--bg-glass-nav-hover`, `--bg-card-scrim`, `--accent-focal-glow-strong`, `--status-danger`, `--shadow-*` 토큰을 추가하고 8개 UI 파일의 하드코딩 hex/rgba 색상을 CSS 변수로 일원화함(`PhotoCard.tsx` `FALLBACK_SVG` data URI 보존). `GearDonutCard`, `ExifBarCard`, `ExifToggleButton`, `ToolbarIconButton`, `FitModeButton`, `ToolbarGlassActionButton`, `FullscreenNavButton`, `ExifHudItem` 추출로 중복 JSX를 제거하고(`isEffective35mmMode`·클릭 드릴다운·포인터 커서 계약 유지), `PhotoCard.tsx`·`FullscreenMetadataOverlay.tsx` 인라인 EXIF 포맷팅을 `exif.ts` 포매터로 통합함.
  - **회귀 테스트 결과**: `node --test tests/frontend/*.test.mjs` (`117 passed`, `studioUiRefactor07.test.mjs` `3 passed` 포함), `npx tsc --noEmit && npm run build` (`PASS`), `src/` `any` `0건`

### [REFACTOR-08] 단위 테스트 실효성 보강(`TC-UI-07` `new Function` 제거·`test_api_analytics.py` 커버리지) 및 위키-코드 정합성 동기화
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정/신설 파일**: [`photoDetailNavigation.ts :: applyTagClickNavigation`](../../../src/utils/photoDetailNavigation.ts#L12-L19), [`photoDetailKeyboard.ts :: dispatchDetailKeyboardEvent`](../../../src/utils/photoDetailKeyboard.ts#L118-L139), [`usePhotoDetail.ts`](../../../src/hooks/usePhotoDetail.ts#L104-L280), [`searchFilters.ts :: updateGearModelFilter`](../../../src/utils/searchFilters.ts#L133-L143), [`SearchFilterMenu.tsx`](../../../src/components/SearchFilterMenu.tsx#L133-L144), [`analyticsDrilldown.ts :: resolveFocalLengthChartState`](../../../src/utils/analyticsDrilldown.ts#L132-L142), [`ExifBarCharts.tsx`](../../../src/components/analytics/ExifBarCharts.tsx#L155-L159), [`analytics_repository.py :: AnalyticsRepository._aggregate_field_stats`](../../../backend/app/repositories/analytics_repository.py#L59-L60), [`activePhotoNavigation.test.mjs`](../../../tests/frontend/activePhotoNavigation.test.mjs#L276-L390), [`analyticsDrilldown.test.mjs`](../../../tests/frontend/analyticsDrilldown.test.mjs#L240-L491), [`analyticsKpi.test.mjs`](../../../tests/frontend/analyticsKpi.test.mjs#L82-L115), [`test_api_analytics.py`](../../../backend/tests/test_api_analytics.py#L298-L458), [`spec.md`](../../../docs/features/04_studio_ui_analytics/spec.md), [`architecture.md`](../../../docs/features/04_studio_ui_analytics/architecture.md)
  - **원인 및 조치**: `TC-UI-07`의 정규식 추출+`new Function` 실행을 제거하고 `applyTagClickNavigation`·`dispatchDetailKeyboardEvent`를 추출해 실제 `usePhotoDetail`/`useFullscreenControls`/`useAppStore` 상태 전이 테스트로 대체함. Node `registerHooks` + `react-dom/server` SSR 렌더링으로 `TC-UI-04.5~04.10`·`TC-UI-05.3`·`TC-UI-06.5`의 소스 문자열 매칭을 실제 `AnalyticsView`/`GearDonutCharts`/`ExifBarCharts`/`AnalyticsKpiGrid`/`SearchFilterMenu`·`useAppStore` 실행 테스트로 전환함. `AnalyticsRepository` 공백 문자열(`func.trim(column) != ""`) 필터를 보강하고 `test_api_analytics.py`에 `cameras`/`lenses` 내림차순·동률·상위 10 제한, `""`/`"   "`/`None` 제외, 메타데이터 누락 사진 `total_photos` 합산, `focal_lengths` vs `focal_lengths_35mm` 분기 테스트를 추가함. `spec.md`·`architecture.md`의 `AnalyticsRepository.get_gear_analytics()`, `AppState`(`fullscreenPhotoId`/`openFullscreen`/`closeFullscreen`/`selectedFolder`), `App.css` 전체 토큰, `DetailPanel.tsx`(`reveal_in_finder`) vs `PhotoExifView.tsx` 및 파일 트리를 실제 구현과 100% 동기화함.
  - **회귀 테스트 결과**: `HOME=/tmp/fn_test venv/bin/pytest backend/tests` (`PASS`), `node --test tests/frontend/*.test.mjs` (`117 passed`), `npx tsc --noEmit && npm run build` (`PASS`), `check_wiki_health.py docs --sync` (`exit code 0`)
