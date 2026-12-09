---
domain: 04_studio_ui_analytics
title: Studio UI, Design System & Gear Analytics
status: implementing
depends_on: [00_core_foundation, 01_indexing_storage, 02_search_curation, 03_ai_critique]
exposes: [DesignSystemTokens, AppStoreLayoutState, AnalyticsDashboard, FullscreenViewer]
---
> 🧭 [Master Hub](../../README.md) / **04_studio_ui_analytics** · [Arch](./architecture.md) · [Spec](./spec.md) · [QA](./verification.md) · [ADR](./decisions.md)

# 📊 [04_studio_ui_analytics] Studio UI, Design System & Gear Analytics

<!-- AUTO:DOMAIN_HEADER:START -->
- **현재 상태 (Lifecycle)**: `🛠️ Implementing (2/4)`
- **구현 진척도**: `[■■□□] 2/4` Steps
- **QA 통과율**: `5/6 (83%)` | **미해결 티켓**: `🚨 DEFECT: 0건` | `🧐 REFACTOR: 0건` ([`verification.md`](./verification.md))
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
  - 📂 구현: [`PhotoGallery.tsx`](../../../src/components/PhotoGallery.tsx), [`PhotoCard.tsx`](../../../src/components/gallery/PhotoCard.tsx), [`DetailPanel.tsx`](../../../src/components/DetailPanel.tsx), [`FullscreenViewer.tsx`](../../../src/components/FullscreenViewer.tsx), [`FullscreenToolbar.tsx`](../../../src/components/fullscreen/FullscreenToolbar.tsx), [`FullscreenNavigation.tsx`](../../../src/components/fullscreen/FullscreenNavigation.tsx), [`AnalyticsView.tsx`](../../../src/components/AnalyticsView.tsx), [`ExifBarCharts.tsx`](../../../src/components/analytics/ExifBarCharts.tsx)

### 🚀 Active Iteration: 통계 차트 인터랙티브 드릴다운 (Click-to-Filter) `[To-Be]`
- [x] **Step 1 [DB & Types]**: `[N/A - 02_search_curation의 SearchFilters.use_35mm_equivalent 확장 공유]`
- [x] **Step 2 [Repo & API]**: `[N/A - 백엔드 /api/analytics/stats 추가 변경 없음]`
- [ ] **Step 3 [Service & State]**: `useAppStore.ts`에 차트 항목 클릭 시 기존 필터를 초기화하고 선택된 장비/화각(`use_35mm_equivalent` 연동)/조리개 필터를 세팅한 뒤 `activeTab = 'gallery'`로 즉시 전환하는 `applyAnalyticsDrilldown(partialFilter)` 액션 추가
- [ ] **Step 4 [UI & Integration]**: `GearDonutCharts.tsx`(카메라/렌즈 섹션 클릭) 및 `ExifBarCharts.tsx`(물리/35mm 화각 및 조리개 막대 클릭)에 포인터 커서·호버 툴팁 안내 및 드릴다운 핸들러 연결

---

## 🔄 3. Latest Session Handoff (최근 세션 인계 노트)

- **직전 완료 작업**: `2026-12-09 / systematic-debugger / DEFECT-02 (P1) 해결 및 TC-UI-06 PASS (전 도메인 미해결 결함 0건)`
- **최근 커밋 (`Recent Commits`)**:
  - `bd92eb6` - `refactor(api): define explicit domain response types in ApiClient`
  - `c095184` - `refactor(ui): eliminate remaining any types across gallery, analytics, and hooks`
- **Working Tree State**: 🟡 Modified (`DEFECT-01`·`DEFECT-02` 해결: `photo_repository.py`, `image.py`, `analyticsKpi.ts`, `AnalyticsKpiGrid.tsx`, `activePhotoList.ts`, `photoDetailKeyboard.ts`, `usePhotoDetail.ts`, `useFullscreenControls.ts`, `test_api_analytics.py`, `analyticsKpi.test.mjs`, `activePhotoNavigation.test.mjs` — 커밋 대기)
- **검증 완료된 테스트 실행 명령어**:
  - `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`236 passed`)
  - `node --test tests/frontend/*.test.mjs` (`81 passed`)
  - `npx tsc --noEmit && npm run build` (`PASS`)
- **다음 세션 포커스 및 주의사항 (Caveats)**:
  - `04_studio_ui_analytics` 및 전체 5개 도메인 미해결 티켓 `0 / 0` 달성. Active Iteration Step 3~4(`useAppStore.ts` `applyAnalyticsDrilldown` 및 `GearDonutCharts.tsx`·`ExifBarCharts.tsx` 클릭 드릴다운) 개발 재개 (`"04_studio_ui_analytics 도메인 Step 3 개발 진행해줘"`).
