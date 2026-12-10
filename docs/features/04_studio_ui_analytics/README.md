---
domain: 04_studio_ui_analytics
title: Studio UI, Design System & Gear Analytics
status: debugging
depends_on: [00_core_foundation, 01_indexing_storage, 02_search_curation, 03_ai_critique]
exposes: [DesignSystemTokens, AppStoreLayoutState, AnalyticsDashboard, FullscreenViewer]
---
> 🧭 [Master Hub](../../README.md) / **04_studio_ui_analytics** · [Arch](./architecture.md) · [Spec](./spec.md) · [QA](./verification.md) · [ADR](./decisions.md)

# 📊 [04_studio_ui_analytics] Studio UI, Design System & Gear Analytics

<!-- AUTO:DOMAIN_HEADER:START -->
- **현재 상태 (Lifecycle)**: `🩹 Debugging`
- **구현 진척도**: `[■■■■] 4/4` Steps
- **QA 통과율**: `7/7 (100%)` | **미해결 티켓**: `🚨 DEFECT: 0건` | `🧐 REFACTOR: 1건` ([`verification.md`](./verification.md))
<!-- AUTO:DOMAIN_HEADER:END -->
- **관련 문서**: [`architecture.md`](./architecture.md) | [`spec.md`](./spec.md) | [`verification.md`](./verification.md) | [`decisions.md`](./decisions.md)

---

## 🎯 1. 도메인 개요 (Overview)

가상 스크롤(`@tanstack/react-virtual`) 기반 갤러리, 풀스크린 뷰어, 우측 딥다이브 패널, 다크 스튜디오 CSS 변수 디자인 시스템 및 35mm 환산 장비 통계 대시보드(차트 클릭 갤러리 드릴다운 포함)를 담당하는 도메인입니다.

---

## 🗺️ 2. 계층별 구현 로드맵 (Layer-Chunked Roadmap)

### ✅ Current Baseline (As-Is 기구현 완료)
- [x] 뉴트럴 다크룸 CSS 변수(`--bg-canvas: #09090b`, `--accent-focal: #e11d48`) 및 EXIF 포맷터 정의
  - 📂 구현: [`App.css`](../../../src/App.css), [`exif.ts`](../../../src/utils/exif.ts), [`photo.ts`](../../../src/types/photo.ts), [`system.ts`](../../../src/types/system.ts) | 🧪 테스트: [`studioUiRefactor06.test.mjs`](../../../tests/frontend/studioUiRefactor06.test.mjs), [`studioUiRefactor07.test.mjs`](../../../tests/frontend/studioUiRefactor07.test.mjs), [`test_api_photos.py`](../../../backend/tests/test_api_photos.py) (`PASS`)
- [x] 카메라/렌즈 점유율 및 물리/35mm 환산 화각/조리개 분포 집계 API(`/api/analytics/stats`)
  - 📂 구현: [`analytics.py`](../../../backend/app/api/analytics.py), [`analytics_repository.py`](../../../backend/app/repositories/analytics_repository.py), [`schemas.py :: GearStatsResponse`](../../../backend/app/schemas.py#L206-L217), [`photo_repository.py`](../../../backend/app/repositories/photo_repository.py), [`image.py`](../../../backend/app/utils/image.py), [`useAnalyticsQuery.ts`](../../../src/hooks/useAnalyticsQuery.ts), [`analyticsKpi.ts`](../../../src/utils/analyticsKpi.ts) | 🧪 테스트: [`test_api_analytics.py`](../../../backend/tests/test_api_analytics.py), [`analyticsKpi.test.mjs`](../../../tests/frontend/analyticsKpi.test.mjs) (`PASS`)
- [x] 탭/선택/풀스크린 Zustand 도메인 슬라이스 스토어 및 풀스크린 줌/패닝/단축키·상세 키보드 탐색 제어 훅
  - 📂 구현: [`useAppStore.ts`](../../../src/store/useAppStore.ts), [`slices/*`](../../../src/store/slices/types.ts), [`useFullscreenControls.ts`](../../../src/hooks/useFullscreenControls.ts), [`usePhotoDetail.ts`](../../../src/hooks/usePhotoDetail.ts), [`usePhotoScopedError.ts`](../../../src/hooks/usePhotoScopedError.ts), [`photoMetadataEdit.ts`](../../../src/utils/photoMetadataEdit.ts), [`activePhotoList.ts`](../../../src/utils/activePhotoList.ts), [`photoDetailKeyboard.ts`](../../../src/utils/photoDetailKeyboard.ts), [`fullscreenKeyboard.ts`](../../../src/utils/fullscreenKeyboard.ts), [`usePhotosQuery.ts`](../../../src/hooks/usePhotosQuery.ts) | 🧪 테스트: [`activePhotoNavigation.test.mjs`](../../../tests/frontend/activePhotoNavigation.test.mjs), [`appStoreRefactor.test.mjs`](../../../tests/frontend/appStoreRefactor.test.mjs), [`studioUiRefactor05.test.mjs`](../../../tests/frontend/studioUiRefactor05.test.mjs), [`studioUiRefactor06.test.mjs`](../../../tests/frontend/studioUiRefactor06.test.mjs) (`PASS`)
- [x] `@tanstack/react-virtual` 갤러리 그리드, 우측 상세 패널, 풀스크린 뷰어 및 Recharts 도넛/바 차트
  - 📂 구현: [`PhotoGallery.tsx`](../../../src/components/PhotoGallery.tsx), [`PhotoCard.tsx`](../../../src/components/gallery/PhotoCard.tsx), [`photoCardHelpers.ts`](../../../src/utils/photoCardHelpers.ts), [`DetailPanel.tsx`](../../../src/components/DetailPanel.tsx), [`PhotoErrorAlert.tsx`](../../../src/components/detail/PhotoErrorAlert.tsx), [`photoDetailDisplay.ts`](../../../src/utils/photoDetailDisplay.ts), [`FullscreenViewer.tsx`](../../../src/components/FullscreenViewer.tsx), [`FullscreenToolbar.tsx`](../../../src/components/fullscreen/FullscreenToolbar.tsx), [`FullscreenNavigation.tsx`](../../../src/components/fullscreen/FullscreenNavigation.tsx), [`FullscreenMetadataOverlay.tsx`](../../../src/components/fullscreen/FullscreenMetadataOverlay.tsx), [`AnalyticsView.tsx`](../../../src/components/AnalyticsView.tsx), [`GearDonutCharts.tsx`](../../../src/components/analytics/GearDonutCharts.tsx), [`ExifBarCharts.tsx`](../../../src/components/analytics/ExifBarCharts.tsx) | 🧪 테스트: [`studioUiRefactor05.test.mjs`](../../../tests/frontend/studioUiRefactor05.test.mjs), [`studioUiRefactor07.test.mjs`](../../../tests/frontend/studioUiRefactor07.test.mjs) (`PASS`)

### 🚀 Active Iteration: 통계 차트 인터랙티브 드릴다운 (Click-to-Filter) `[As-Is 완료]`
- [x] **Step 1 [DB & Types]**: `[N/A - 02_search_curation의 SearchFilters.use_35mm_equivalent 확장 공유]`
- [x] **Step 2 [Repo & API]**: `[N/A - 백엔드 /api/analytics/stats 추가 변경 없음]`
- [x] **Step 3 [Service & State]**: `useAppStore.ts`에 차트 항목 클릭 시 기존 필터를 초기화하고 선택된 장비/화각(`use_35mm_equivalent` 연동)/조리개 필터를 세팅한 뒤 `activeTab = 'gallery'`로 즉시 전환하는 `applyAnalyticsDrilldown(partialFilter)` 액션 및 공유 `use_35mm_equivalent` 계약 연동 완료
  - 📂 구현: [`analyticsDrilldown.ts :: resolveAnalyticsDrilldownState`](../../../src/utils/analyticsDrilldown.ts), [`useAppStore.ts :: applyAnalyticsDrilldown`](../../../src/store/useAppStore.ts), [`searchFilters.ts :: sanitizeSearchFilters`](../../../src/utils/searchFilters.ts), [`photo.ts :: SearchFilters`](../../../src/types/photo.ts), [`schemas.py :: SearchFilter`](../../../backend/app/schemas.py), [`photo_repository.py :: PhotoRepository._apply_exif_filters`](../../../backend/app/repositories/photo_repository.py) | 🧪 테스트: [`analyticsDrilldown.test.mjs`](../../../tests/frontend/analyticsDrilldown.test.mjs), [`searchFilters.test.mjs`](../../../tests/frontend/searchFilters.test.mjs), [`test_api_search.py`](../../../backend/tests/test_api_search.py) (`PASS`)
- [x] **Step 4 [UI & Integration]**: `AnalyticsView.tsx`(`CustomTooltip` 안내 문구 및 `applyAnalyticsDrilldown` 주입), `GearDonutCharts.tsx`(카메라/렌즈 섹션·범례 클릭), `ExifBarCharts.tsx`(실효 35mm 모드 폴백 연동 화각 및 조리개 막대 클릭) 포인터 커서 및 드릴다운 핸들러 연동 완료
  - 📂 구현: [`AnalyticsView.tsx :: AnalyticsView`](../../../src/components/AnalyticsView.tsx), [`GearDonutCharts.tsx :: GearDonutCharts`](../../../src/components/analytics/GearDonutCharts.tsx), [`ExifBarCharts.tsx :: ExifBarCharts`](../../../src/components/analytics/ExifBarCharts.tsx) | 🧪 테스트: [`analyticsDrilldown.test.mjs`](../../../tests/frontend/analyticsDrilldown.test.mjs) (`PASS`)

---

## 🔄 3. Latest Session Handoff (최근 세션 인계 노트)

- **직전 완료 작업**: `2026-12-10 / systematic-debugger / REFACTOR-07 해결 완료 (App.css 디자인 토큰 확충 및 8개 UI 파일 하드코딩 색상 제거 · GearDonutCard/ExifBarCard/ExifToggleButton/FullscreenToolbar·FullscreenNavigation 하위 컴포넌트 추출 · PhotoCard/FullscreenMetadataOverlay exif.ts 포매터 통합 · analyticsDrilldown.test.mjs 정합화 및 studioUiRefactor07.test.mjs 추가 · node --test 117 passed · tsc/build PASS · src/ any 0건)`
- **최근 커밋 (`Recent Commits`)**:
  - `0514f0e` - `docs(analytics): promote click-to-filter drilldown specs and sync wiki`
  - `64e3b4b` - `feat(analytics): add click-to-filter drilldown on gear and exif charts`
  - `6d5abbd` - `feat(search): support 35mm equivalent focal length filtering`
- **발견된 미해결 결함 (`04_studio_ui_analytics`)**:
  - `REFACTOR-08` (`🟡 Should Fix`): 단위 테스트 실효성 보강(`TC-UI-07` `new Function` 제거·`test_api_analytics.py` 커버리지) 및 위키-코드 정합성 동기화
- **다음 세션 포커스 및 주의사항 (Caveats)**:
  - `systematic-debugger`로 마지막 권장 티켓 `REFACTOR-08` 해결 착수 (`TC-UI-07`·정적 정규식 테스트를 실행 테스트/DOM 렌더링 테스트로 전환, `test_api_analytics.py` 커버리지 보강, `spec.md`/`architecture.md` 위키-코드 동기화).
