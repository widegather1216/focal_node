> 🧭 [Master Hub](../../README.md) / [04_studio_ui_analytics](./README.md) / **QA** · [Arch](./architecture.md) · [Spec](./spec.md) · [ADR](./decisions.md)

# 🧪 [04_studio_ui_analytics] Verification & Ticket Logs

- **검증 상태**: `🧐 Auditing (0 Open Tickets)`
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
- **심각도**: 🟠 P1 High (`State Desynchronization / Silent Zero-Result`)
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`useAppStore.ts :: selectedFolder / applyAnalyticsDrilldown`](../../../src/store/useAppStore.ts#L85-L228), [`App.tsx :: App`](../../../src/App.tsx#L30-L81), [`analyticsDrilldown.ts :: resolveAnalyticsDrilldownState`](../../../src/utils/analyticsDrilldown.ts#L8-L122), [`analyticsDrilldown.test.mjs :: TC-UI-04.9`](../../../tests/frontend/analyticsDrilldown.test.mjs#L229-L266)
  - **원인 및 조치**: `selectedFolder`가 `App.tsx` 로컬 `useState`로만 격리되어 있어 `AnalyticsView`에서 `applyAnalyticsDrilldown` 호출 시 `selectedFolder`가 `null`로 초기화되지 않고 `PhotoGallery`가 기존 폴더 `parent_dir` 조건을 유지하던 문제를 교정함. `selectedFolder`/`setSelectedFolder`를 `useAppStore`로 승격하고 `App.tsx`가 스토어를 구독해 `Sidebar`/`PhotoGallery`로 동일하게 전달(`FolderList.tsx`·`folderDeletion.ts` 호환 유지 및 미사용 `useState` 제거)하도록 수정했으며, `resolveAnalyticsDrilldownState` 반환 객체에 `selectedFolder: null`을 추가함(`findSimilarPhotos`는 `TC-SRC-11` 스코프 유지 불변식에 따라 `selectedFolder`를 초기화하지 않음).
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`237 passed`), `node --test tests/frontend/*.test.mjs` (`91 passed`, `TC-UI-04.3`·`TC-UI-04.9` 포함), `npx tsc --noEmit && npm run build` (`PASS`), `grep -rn "\bany\b" src/` (`0건`)

### [DEFECT-04] `_format_aperture_label` 반올림(`round(value, 2)`) 및 raw float `GROUP BY`와 정확 일치 필터(`f_number_min == f_number_max`) 불일치
- **심각도**: 🟠 P1 High (`Round-Trip Precision Loss / Silent Zero-Result`)
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정/추가 파일**: [`photo_repository.py :: PhotoRepository.get_gear_analytics`](../../../backend/app/repositories/photo_repository.py#L529-L560), [`photo_repository.py :: PhotoRepository._apply_exif_filters`](../../../backend/app/repositories/photo_repository.py#L202-L238), [`test_api_analytics.py :: test_tc_ui_04_analytics_merges_rounded_apertures_and_excludes_zero_rounded_values`](../../../backend/tests/test_api_analytics.py#L193-L208), [`test_api_search.py :: test_tc_ui_04_search_aperture_matches_two_decimal_rounded_values`](../../../backend/tests/test_api_search.py#L1154-L1170)
  - **원인 및 조치**: `_aggregate_field_stats`가 원시 `ImageMetadata.f_number`로 `GROUP BY`한 뒤 `_format_aperture_label`에서 `round(value, 2)`를 적용하고 `_apply_exif_filters`는 원시 `f_number`와 정확 일치 비교해 소수점 3자리 이상 값(`1.414` 등)이 중복 `"f/1.41"` 막대 생성·드릴다운 0건 누락·`"f/0.0"`(`0.001`) 노출을 일으키던 문제를 교정함. `get_gear_analytics()`의 `"apertures"` 집계와 `_apply_exif_filters()`의 `f_number_min`/`f_number_max` 비교를 모두 `func.round(models.ImageMetadata.f_number, 2)`로 통일해(`positive_only=True`로 반올림 시 `0.0`인 값 자동 배제) 차트 집계와 드릴다운 검색 필터의 2자리 반올림 정밀도를 일치시킴.
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`239 passed`), `node --test tests/frontend/*.test.mjs` (`91 passed`), `npx tsc --noEmit && npm run build` (`PASS`)

### [DEFECT-05] 차트 드릴다운 카메라/렌즈 필터의 `ILIKE '%...%'` 무조건 부분 문자열 매칭으로 인한 타 기종 혼입
- **심각도**: 🟠 P1 High (`Analytics-to-Search Semantic Seam`)
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정/추가 파일**: [`schemas.py :: SearchFilter.exact_gear_match`](../../../backend/app/schemas.py#L98-L111), [`photo_repository.py :: PhotoRepository._apply_gear_model_filter`](../../../backend/app/repositories/photo_repository.py#L202-L222), [`photo.ts :: SearchFilters`](../../../src/types/photo.ts#L1-L15), [`searchFilters.ts :: sanitizeSearchFilters / countActiveSearchFilters`](../../../src/utils/searchFilters.ts#L5-L139), [`analyticsDrilldown.ts :: buildCameraDrilldownFilter / buildLensDrilldownFilter`](../../../src/utils/analyticsDrilldown.ts#L54-L71), [`SearchFilterMenu.tsx`](../../../src/components/SearchFilterMenu.tsx#L120-L140), [`test_api_search.py :: test_tc_ui_04_search_gear_supports_exact_match_and_preserves_default_ilike`](../../../backend/tests/test_api_search.py#L1199-L1266), [`analyticsDrilldown.test.mjs :: TC-UI-04.10`](../../../tests/frontend/analyticsDrilldown.test.mjs#L273-L296), [`searchFilters.test.mjs :: TC-UI-04.10`](../../../tests/frontend/searchFilters.test.mjs#L216-L278)
  - **원인 및 조치**: `get_gear_analytics()`는 `camera_model`/`lens_model`을 정확 일치 `GROUP BY`로 분리 집계하지만 `_apply_exif_filters`가 항상 `ilike(f"%{escaped}%")` 부분 일치를 수행해 `"iPhone 15"` 드릴다운 시 `"iPhone 15 Pro"` 등이 함께 혼입되던 문제를 교정함. 백엔드 `SearchFilter`에 `exact_gear_match: bool = False`를 추가(`_has_active_filters` 미트리거)하고 `_apply_gear_model_filter`가 `exact_gear_match=True`일 때 `==` 정확 일치, `False`일 때 기존 `ilike`를 적용하도록 분기함. 프론트엔드는 `SearchFilters.exact_gear_match` 추가, `FILTER_MODIFIER_KEYS` 기반 `sanitizeSearchFilters` 고아/`false` 정리 및 `countActiveSearchFilters` 배지 카운트 제외, `buildCameraDrilldownFilter`/`buildLensDrilldownFilter` `exact_gear_match: true` 부여, `SearchFilterMenu.tsx` 수동 입력 변경 시 `exact_gear_match: undefined` 해제를 연동함.
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`240 passed`), `node --test tests/frontend/*.test.mjs` (`93 passed`), `npx tsc --noEmit && npm run build` (`PASS`), `grep -rn "\bany\b" src/` (`0건`)

### [DEFECT-06] `DetailPanel` 태그 클릭(`handleTagClick`) 시 비-갤러리 탭(`critique`/`analytics`)에서 `activeTab = 'gallery'` 전환 누락
- **심각도**: 🟠 P1 High (`State Transition Incompleteness`)
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정/추가 파일**: [`usePhotoDetail.ts :: handleTagClick`](../../../src/hooks/usePhotoDetail.ts#L33-L285), [`activePhotoNavigation.test.mjs :: TC-UI-07`](../../../tests/frontend/activePhotoNavigation.test.mjs#L257-L294)
  - **원인 및 조치**: `CritiqueView`나 `GlobalCritiqueToast`를 통해 연 `DetailPanel`에서 태그 칩 클릭 시 `usePhotoDetail.ts`의 `handleTagClick`이 `setSearchQuery(tag)`와 `setSelectedPhotoId(null)`만 호출하고 `setActiveTab('gallery')`를 호출하지 않아 패널만 닫히고 현재 탭에 머물던 문제를 교정함. `useAppStore()`에서 `setActiveTab`을 함께 구조분해하고 `handleTagClick`이 `setSearchQuery(tag)`, `setActiveTab('gallery')`, `setSelectedPhotoId(null)`를 모두 호출하도록 수정(`<=300`줄·`any` 0건 유지)하고 `TC-UI-07` Red-to-Green 테스트를 보강함.
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`240 passed`), `node --test tests/frontend/*.test.mjs` (`94 passed`, `TC-UI-07` 포함), `npx tsc --noEmit && npm run build` (`PASS`), `grep -rn "\bany\b" src/` (`0건`)

### [DEFECT-01] `get_gear_analytics()` 빈도 집계 전 오름차순 `LIMIT 15` 절삭 및 `AnalyticsKpiGrid` "최다 활용 조리개" 오표시
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정/신설 파일**: [`photo_repository.py :: PhotoRepository._aggregate_field_stats`](../../../backend/app/repositories/photo_repository.py#L477-L551), [`image.py :: _parse_positive_ratio`](../../../backend/app/utils/image.py#L256-L317), [`analyticsKpi.ts :: selectMostUsedAperture`](../../../src/utils/analyticsKpi.ts#L1-L40), [`AnalyticsKpiGrid.tsx`](../../../src/components/analytics/AnalyticsKpiGrid.tsx#L60-L66)
  - **원인 및 조치**: `_aggregate_field_stats`에 `positive_only=True`(`column > 0`)를 추가하고 SQL 단계에서 `count_expr.desc(), column.asc()` 순으로 상위 `LIMIT 15`를 먼저 추출한 뒤 `asc=True`일 때 Python에서 수치 오름차순 정렬하도록 교정해 희소 이상치의 다용 화각/조리개 절삭을 차단함. 또한 `image.py`에 `_parse_positive_ratio`·`_parse_positive_int` 및 `math.isfinite()`/`bool` 가드를 적용해 `<= 0`·`NaN`/`Inf` EXIF 유입을 차단했고, `analyticsKpi.ts`의 `selectMostUsedAperture`/`formatMostUsedApertureLabel`을 신설해 `AnalyticsKpiGrid.tsx`가 `stats.apertures[0]` 대신 `count` 최댓값 조리개를 표시하도록 수정함.
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`236 passed`), `node --test tests/frontend/*.test.mjs` (`76 passed`), `npx tsc --noEmit && npm run build` (`PASS`)

### [DEFECT-02] `getActivePhotoList` 비활성 캐시 오선택 탐색 고장 및 `CritiqueDocumentModal` 활성 시 `usePhotoDetail` 전역 키 가로채기
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정/신설 파일**: [`activePhotoList.ts :: getPrioritizedQueryEntries`](../../../src/utils/activePhotoList.ts#L84-L110), [`photoDetailKeyboard.ts :: resolveDetailKeyboardAction`](../../../src/utils/photoDetailKeyboard.ts#L76-L99), [`usePhotoDetail.ts`](../../../src/hooks/usePhotoDetail.ts#L109-L130), [`useFullscreenControls.ts`](../../../src/hooks/useFullscreenControls.ts#L19-L80)
  - **원인 및 조치**: `activePhotoList.ts`에서 `useAppStore` 직접 임포트를 제거하고 `getPrioritizedQueryEntries`를 신설해 `queryClient.getQueryCache().findAll({ queryKey, type: 'active' })` + `isActive()` 활성 쿼리를 최우선 선택하고(`entries` 또는 settled `data !== undefined` 시 비활성 캐시 폴백 차단), `getObserversCount() > 0` 관측 쿼리를 차순위로 두며 언마운트/비관측 상태에서만 비어 있지 않은 캐시로 폴백하도록 교정함(`['critiques']`/`['photos']` 공통 적용). 또한 `photoDetailKeyboard.ts`에 `isEditableKeyboardTarget`·`hasBlockingPhotoOverlay`·`canHandlePhotoDetailKeyboardEvent`·`resolveDetailKeyboardAction`을 신설하고 `usePhotoDetail.ts`·`useFullscreenControls.ts`에 연동해 `critiqueDocumentPhotoId !== null`·`isDownloadingModel`·`[role="dialog"][aria-modal="true"]`·`defaultPrevented` 시 `Escape`/`ArrowLeft`/`ArrowRight` 가로채기를 차단함.
  - **회귀 테스트 결과**: `node --test tests/frontend/*.test.mjs` (`81 passed`, `TC-UI-06.1~06.5` 포함), `npx tsc --noEmit && npm run build` (`PASS`)

---

## 🧐 4. 코드 품질 감사 리포트 (Audit & Refactoring Logs)

### [REFACTOR-01] `useAppStore.ts` 내 직접 `fetch()` 호출 `api.ts` 일원화, 빈 `catch`/Dead Code 정리 및 `FullscreenViewer.tsx`(433줄) 경량화
- **심각도**: 🟡 Should Fix (권장 조치)
- **위치**: `src/store/useAppStore.ts#L223-L286`, `src/hooks/usePhotosQuery.ts#L5-L27`, `src/components/FullscreenViewer.tsx#L1-L433`, `src/hooks/useFullscreenControls.ts#L17-L35`
- **위반 규칙**: 단방향 레이어 의존성 (`Store ➔ ApiClient`), Rule 4.1 (단일 UI 파일 <= 300줄, 중복 제거), Rule 4.3 (빈 `catch` 금지) & Dead Code 제거
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정/신설 파일**: [`useAppStore.ts`](../../../src/store/useAppStore.ts), [`api.ts`](../../../src/services/api.ts), [`usePhotosQuery.ts`](../../../src/hooks/usePhotosQuery.ts), [`useFullscreenControls.ts`](../../../src/hooks/useFullscreenControls.ts), [`FullscreenViewer.tsx`](../../../src/components/FullscreenViewer.tsx), [`FullscreenToolbar.tsx`](../../../src/components/fullscreen/FullscreenToolbar.tsx), [`FullscreenNavigation.tsx`](../../../src/components/fullscreen/FullscreenNavigation.tsx)
  - **원인 및 조치**:
    - `api.ts`에 `ApiHttpError`(HTTP status 보존)를 추가하고 `parseError`의 비-JSON 폴백 `catch`에 `console.debug` 로깅을 보강했으며, `useAppStore.ts`의 `fetchFolders`/`removeFolder` 직접 `fetch()` 및 빈 `catch`를 `api.fetchFolders()`·`api.removeFolder(path)` 호출(`404` 시 `ApiHttpError` 분기 재동기화 유지)로 일원화함(`cancelActiveCritique`는 선행 작업에서 이미 `api.cancelCritique`로 일원화 완료).
    - `usePhotosQuery.ts`에서 미사용 Dead Code인 `usePhotosQuery` 함수와 미사용 `useQuery` 임포트를 제거하고 `useToggleFavoriteMutation`만 유지함.
    - `useFullscreenControls.ts`의 중복 `getActivePhotoList`(`['critiques']` 키 불일치 포함) 및 `any` 타입을 제거하고 공통 유틸 [`activePhotoList.ts`](../../../src/utils/activePhotoList.ts)의 `getActivePhotoList(queryClient)`로 통합함.
    - `FullscreenViewer.tsx`(433줄)에서 상단 툴바(`FullscreenToolbar.tsx`, 230줄)와 좌/우 네비게이션(`FullscreenNavigation.tsx`, 74줄)을 분리하고 `getFitModeImageStyle` 헬퍼를 추출해 `FullscreenViewer.tsx`를 232줄(<=300줄)로 경량화함.
  - **회귀 테스트 결과**: `npx tsc --noEmit && npm run build` (`PASS`), `./venv/bin/pytest backend/tests/test_api_analytics.py` (`1 passed`)
 
### [REFACTOR-02] API 클라이언트(`api.ts`, 368줄) 및 Analytics/Fullscreen/Gallery 훅·컴포넌트 내 `any` 타입 구체화
- **심각도**: 🟡 Should Fix (권장 조치)
- **위치**: `src/services/api.ts`, `src/types/photo.ts`, `src/types/analytics.ts`, `src/types/system.ts`, `src/hooks/usePhotosQuery.ts`, `src/components/analytics/AnalyticsKpiGrid.tsx`, `src/components/analytics/ExifBarCharts.tsx`, `src/components/analytics/GearDonutCharts.tsx`, `src/components/AnalyticsView.tsx`, `src/components/fullscreen/FullscreenMetadataOverlay.tsx`, `src/components/PhotoGallery.tsx`, `src/components/gallery/PhotoCard.tsx`
- **위반 규칙**: Type Safety & Defensive Coding (무분별한 `any` 지양 및 명시적 모델 인터페이스 바인딩)
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정/신설 파일**: [`analytics.ts`](../../../src/types/analytics.ts), [`system.ts`](../../../src/types/system.ts), [`photo.ts`](../../../src/types/photo.ts), [`api.ts`](../../../src/services/api.ts), [`usePhotosQuery.ts`](../../../src/hooks/usePhotosQuery.ts), [`PhotoGallery.tsx`](../../../src/components/PhotoGallery.tsx), [`PhotoCard.tsx`](../../../src/components/gallery/PhotoCard.tsx), [`FullscreenMetadataOverlay.tsx`](../../../src/components/fullscreen/FullscreenMetadataOverlay.tsx), [`AnalyticsView.tsx`](../../../src/components/AnalyticsView.tsx), [`AnalyticsKpiGrid.tsx`](../../../src/components/analytics/AnalyticsKpiGrid.tsx), [`ExifBarCharts.tsx`](../../../src/components/analytics/ExifBarCharts.tsx), [`GearDonutCharts.tsx`](../../../src/components/analytics/GearDonutCharts.tsx), [`exif.ts`](../../../src/utils/exif.ts), [`useBackendInit.ts`](../../../src/hooks/useBackendInit.ts), [`useModelDownloadStatus.ts`](../../../src/hooks/useModelDownloadStatus.ts), [`ModelDownloadModal.tsx`](../../../src/components/ModelDownloadModal.tsx)
  - **원인 및 조치**:
    - 백엔드 스키마와 일치하는 `PhotoSummary`([`photo.ts`](../../../src/types/photo.ts)), `GearStatItem`/`GearStats`/`ChartTooltipProps`([`analytics.ts`](../../../src/types/analytics.ts)), `HealthCheckResponse`/`ApiMessageResponse`/`FolderResponse`/`IndexingStatusResponse`/`ModelDownloadStatusResponse`/`TriggerModelDownloadResponse`([`system.ts`](../../../src/types/system.ts)) 인터페이스를 정의하고 [`api.ts`](../../../src/services/api.ts)의 모든 `Promise<any>`/`any[]` 반환형을 구체화함.
    - [`usePhotosQuery.ts`](../../../src/hooks/usePhotosQuery.ts)와 [`PhotoGallery.tsx`](../../../src/components/PhotoGallery.tsx)의 React Query 캐시 업데이트 제네릭을 `InfiniteData<PhotoSummary[]>`로 엄격 바인딩하고 [`PhotoCard.tsx`](../../../src/components/gallery/PhotoCard.tsx) props를 `PhotoSummary`로 정렬함.
    - [`FullscreenMetadataOverlay.tsx`](../../../src/components/fullscreen/FullscreenMetadataOverlay.tsx)를 `PhotoDetail | null | undefined`로, [`AnalyticsView.tsx`](../../../src/components/AnalyticsView.tsx)·[`AnalyticsKpiGrid.tsx`](../../../src/components/analytics/AnalyticsKpiGrid.tsx)·[`ExifBarCharts.tsx`](../../../src/components/analytics/ExifBarCharts.tsx)·[`GearDonutCharts.tsx`](../../../src/components/analytics/GearDonutCharts.tsx)의 props 및 툴팁 타입을 `GearStatItem[]`/`ChartTooltipProps`로 구체화함.
    - 잔여 `any`였던 [`exif.ts`](../../../src/utils/exif.ts), [`useBackendInit.ts`](../../../src/hooks/useBackendInit.ts), [`useModelDownloadStatus.ts`](../../../src/hooks/useModelDownloadStatus.ts), [`ModelDownloadModal.tsx`](../../../src/components/ModelDownloadModal.tsx)까지 `unknown` 및 명시 타입으로 교정하여 `src/` 전역 `any` 0건 달성.
  - **회귀 테스트 결과**: `grep -rn "\bany\b" src/` (`ZERO_ANY_FOUND`), `npx tsc --noEmit && npm run build` (`PASS`), `./venv/bin/pytest backend/tests/test_api_analytics.py` (`1 passed`)
