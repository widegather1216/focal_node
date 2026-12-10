---
domain: 04_studio_ui_analytics
title: Studio UI, Design System & Gear Analytics
status: auditing
depends_on: [00_core_foundation, 01_indexing_storage, 02_search_curation, 03_ai_critique]
exposes: [DesignSystemTokens, AppStoreLayoutState, AnalyticsDashboard, FullscreenViewer]
---
> 🧭 [Master Hub](../../README.md) / **04_studio_ui_analytics** · [Arch](./architecture.md) · [Spec](./spec.md) · [QA](./verification.md) · [ADR](./decisions.md)

# 📊 [04_studio_ui_analytics] Studio UI, Design System & Gear Analytics

<!-- AUTO:DOMAIN_HEADER:START -->
- **현재 상태 (Lifecycle)**: `🧐 Auditing`
- **구현 진척도**: `[■■■■] 4/4` Steps
- **QA 통과율**: `6/6 (100%)` | **미해결 티켓**: `🚨 DEFECT: 0건` | `🧐 REFACTOR: 0건` ([`verification.md`](./verification.md))
<!-- AUTO:DOMAIN_HEADER:END -->
- **관련 문서**: [`architecture.md`](./architecture.md) | [`spec.md`](./spec.md) | [`verification.md`](./verification.md) | [`decisions.md`](./decisions.md)

---

## 🎯 1. 도메인 개요 (Overview)

가상 스크롤(`@tanstack/react-virtual`) 기반 갤러리, 풀스크린 뷰어, 우측 딥다이브 패널, 다크 스튜디오 CSS 변수 디자인 시스템 및 35mm 환산 장비 통계 대시보드(차트 클릭 갤러리 드릴다운 포함)를 담당하는 도메인입니다.

---

## 🗺️ 2. 계층별 구현 로드맵 (Layer-Chunked Roadmap)

### ✅ Current Baseline (As-Is 기구현 완료)
- [x] 뉴트럴 다크룸 CSS 변수(`--bg-canvas: #09090b`, `--accent-focal: #e11d48`) 및 EXIF/날짜 포맷터 정의
  - 📂 구현: [`App.css`](../../../src/App.css), [`exif.ts`](../../../src/utils/exif.ts), [`formatters.ts`](../../../src/utils/formatters.ts)
- [x] 카메라/렌즈 점유율 및 물리/35mm 환산 화각/조리개 분포 집계 API(`/api/analytics/stats`)
  - 📂 구현: [`analytics.py`](../../../backend/app/api/analytics.py), [`photo_repository.py`](../../../backend/app/repositories/photo_repository.py), [`image.py`](../../../backend/app/utils/image.py), [`useAnalyticsQuery.ts`](../../../src/hooks/useAnalyticsQuery.ts), [`analyticsKpi.ts`](../../../src/utils/analyticsKpi.ts) | 🧪 테스트: [`test_api_analytics.py`](../../../backend/tests/test_api_analytics.py), [`analyticsKpi.test.mjs`](../../../tests/frontend/analyticsKpi.test.mjs) (`PASS`)
- [x] 탭/선택/풀스크린 Zustand 전역 스토어 및 풀스크린 줌/패닝/단축키·상세 키보드 탐색 제어 훅
  - 📂 구현: [`useAppStore.ts`](../../../src/store/useAppStore.ts), [`useFullscreenControls.ts`](../../../src/hooks/useFullscreenControls.ts), [`usePhotoDetail.ts`](../../../src/hooks/usePhotoDetail.ts), [`activePhotoList.ts`](../../../src/utils/activePhotoList.ts), [`photoDetailKeyboard.ts`](../../../src/utils/photoDetailKeyboard.ts), [`usePhotosQuery.ts`](../../../src/hooks/usePhotosQuery.ts) | 🧪 테스트: [`activePhotoNavigation.test.mjs`](../../../tests/frontend/activePhotoNavigation.test.mjs) (`PASS`)
- [x] `@tanstack/react-virtual` 갤러리 그리드, 우측 상세 패널, 풀스크린 뷰어 및 Recharts 도넛/바 차트
  - 📂 구현: [`PhotoGallery.tsx`](../../../src/components/PhotoGallery.tsx), [`PhotoCard.tsx`](../../../src/components/gallery/PhotoCard.tsx), [`DetailPanel.tsx`](../../../src/components/DetailPanel.tsx), [`FullscreenViewer.tsx`](../../../src/components/FullscreenViewer.tsx), [`FullscreenToolbar.tsx`](../../../src/components/fullscreen/FullscreenToolbar.tsx), [`FullscreenNavigation.tsx`](../../../src/components/fullscreen/FullscreenNavigation.tsx), [`AnalyticsView.tsx`](../../../src/components/AnalyticsView.tsx), [`GearDonutCharts.tsx`](../../../src/components/analytics/GearDonutCharts.tsx), [`ExifBarCharts.tsx`](../../../src/components/analytics/ExifBarCharts.tsx)

### 🚀 Active Iteration: 통계 차트 인터랙티브 드릴다운 (Click-to-Filter) `[As-Is 완료]`
- [x] **Step 1 [DB & Types]**: `[N/A - 02_search_curation의 SearchFilters.use_35mm_equivalent 확장 공유]`
- [x] **Step 2 [Repo & API]**: `[N/A - 백엔드 /api/analytics/stats 추가 변경 없음]`
- [x] **Step 3 [Service & State]**: `useAppStore.ts`에 차트 항목 클릭 시 기존 필터를 초기화하고 선택된 장비/화각(`use_35mm_equivalent` 연동)/조리개 필터를 세팅한 뒤 `activeTab = 'gallery'`로 즉시 전환하는 `applyAnalyticsDrilldown(partialFilter)` 액션 및 공유 `use_35mm_equivalent` 계약 연동 완료
  - 📂 구현: [`analyticsDrilldown.ts :: resolveAnalyticsDrilldownState`](../../../src/utils/analyticsDrilldown.ts), [`useAppStore.ts :: applyAnalyticsDrilldown`](../../../src/store/useAppStore.ts), [`searchFilters.ts :: sanitizeSearchFilters`](../../../src/utils/searchFilters.ts), [`photo.ts :: SearchFilters`](../../../src/types/photo.ts), [`schemas.py :: SearchFilter`](../../../backend/app/schemas.py), [`photo_repository.py :: PhotoRepository._apply_exif_filters`](../../../backend/app/repositories/photo_repository.py) | 🧪 테스트: [`analyticsDrilldown.test.mjs`](../../../tests/frontend/analyticsDrilldown.test.mjs), [`searchFilters.test.mjs`](../../../tests/frontend/searchFilters.test.mjs), [`test_api_search.py`](../../../backend/tests/test_api_search.py) (`PASS`)
- [x] **Step 4 [UI & Integration]**: `AnalyticsView.tsx`(`CustomTooltip` 안내 문구 및 `applyAnalyticsDrilldown` 주입), `GearDonutCharts.tsx`(카메라/렌즈 섹션·범례 클릭), `ExifBarCharts.tsx`(실효 35mm 모드 폴백 연동 화각 및 조리개 막대 클릭) 포인터 커서 및 드릴다운 핸들러 연동 완료
  - 📂 구현: [`AnalyticsView.tsx :: AnalyticsView`](../../../src/components/AnalyticsView.tsx), [`GearDonutCharts.tsx :: GearDonutCharts`](../../../src/components/analytics/GearDonutCharts.tsx), [`ExifBarCharts.tsx :: ExifBarCharts`](../../../src/components/analytics/ExifBarCharts.tsx) | 🧪 테스트: [`analyticsDrilldown.test.mjs`](../../../tests/frontend/analyticsDrilldown.test.mjs) (`PASS`)

---

## 🔄 3. Latest Session Handoff (최근 세션 인계 노트)

- **직전 완료 작업**: `2026-12-10 / clean-code-developer / 04_studio_ui_analytics Step 4 [UI & Integration] 완료 (통계 차트 클릭 드릴다운 UI 통합, TC-UI-04 PASS 및 위키 As-Is 승격)`
- **최근 커밋 (`Recent Commits`)**:
  - `bd92eb6` - `refactor(api): define explicit domain response types in ApiClient`
  - `c095184` - `refactor(ui): eliminate remaining any types across gallery, analytics, and hooks`
- **생성/수정된 핵심 파일**:
  - [`src/components/AnalyticsView.tsx`](../../../src/components/AnalyticsView.tsx) (`useAppStore` `applyAnalyticsDrilldown` 선택·전달 및 `CustomTooltip` `"클릭하여 갤러리에서 보기"` 안내 문구 추가)
  - [`src/components/analytics/GearDonutCharts.tsx`](../../../src/components/analytics/GearDonutCharts.tsx) (`PieSectorDataItem`/`LegendPayload` 타입 안전 `handleCameraClick`/`handleLensClick` 및 `Pie`/`Cell`/`Legend` 포인터 커서 연동)
  - [`src/components/analytics/ExifBarCharts.tsx`](../../../src/components/analytics/ExifBarCharts.tsx) (`isEffective35mmMode` 폴백 일치 및 `BarRectangleItem` `handleFocalLengthClick`/`handleApertureClick` 연동)
  - 테스트: [`tests/frontend/analyticsDrilldown.test.mjs`](../../../tests/frontend/analyticsDrilldown.test.mjs) (`TC-UI-04.1~04.8` 전체 PASS)
- **검증 완료된 테스트 실행 명령어**:
  - `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`237 passed`)
  - `node --test tests/frontend/*.test.mjs` (`90 passed`)
  - `npx tsc --noEmit && npm run build` (`PASS`)
  - `grep -rn "\bany\b" src/` (`0` TypeScript `any` types)
- **다음 세션 포커스 및 주의사항 (Caveats)**:
  - 다음 단계: `clean-code-auditor` 품질 감사 (`"04_studio_ui_analytics 도메인 클린코드 품질 감사 진행해줘"`).
  - Recharts v3 `Pie`/`Legend`/`Bar` 클릭 페이로드 추출은 [`analyticsDrilldown.ts`](../../../src/utils/analyticsDrilldown.ts)의 `extractChartEntryName`에 위임되어 있으며, `ExifBarCharts.tsx`는 `focal_lengths_35mm.length === 0`일 때 `isEffective35mmMode`로 물리 화각 드릴다운(`use_35mm_equivalent: false`)을 일치시킵니다.
