> 🧭 [Master Hub](../../README.md) / [04_studio_ui_analytics](./README.md) / **Arch** · [Spec](./spec.md) · [QA](./verification.md) · [ADR](./decisions.md)

# [Architecture] 04. Studio UI, Design System & Gear Analytics

---

## 🏛️ 1. 프론트엔드 뷰 계층 및 통계 차트 드릴다운 흐름도

```mermaid
flowchart TD
    App["App.tsx (탭 라우터: Gallery / Insights / Critique)"]
    
    subgraph GalleryFlow["갤러리 & 상세 뷰어 계층"]
        Gallery["PhotoGallery.tsx\n(@tanstack/react-virtual)"] --> Card["gallery/PhotoCard.tsx\n(360px 썸네일 지연 로드)"]
        Detail["DetailPanel.tsx"] --> ExifView["detail/PhotoExifView.tsx"]
        Fullscreen["FullscreenViewer.tsx\n(원본 RAW/JPEG 캔버스)"] --> Overlay["fullscreen/FullscreenMetadataOverlay.tsx"]
    end

    subgraph AnalyticsFlow["장비 통계 인사이트 계층"]
        Analytics["AnalyticsView.tsx"] --> Kpi["analytics/AnalyticsKpiGrid.tsx"]
        Analytics --> Donut["analytics/GearDonutCharts.tsx (카메라/렌즈)"]
        Analytics --> Bar["analytics/ExifBarCharts.tsx (물리/35mm 화각 & F값)"]
    end

    App --> GalleryFlow
    App --> AnalyticsFlow
    Analytics -->|GET /api/analytics/stats| AnalyticsAPI["backend/app/api/analytics.py"]
    Donut -->|Click-to-Filter 드릴다운| Store["useAppStore.ts\n(applyAnalyticsDrilldown ➔ activeTab='gallery')"]
    Bar -->|Click-to-Filter (35mm 모드 연동)| Store
    Store --> Gallery
```

---

## 🏗️ 2. 도메인 파일 트리 및 단일 책임 (SRP)

> 상태 태그: `[기존]` (Step 1~4 구현 완료)

- **Backend / Core (`backend/app/`)**:
  - `[기존]` [`analytics.py`](../../../backend/app/api/analytics.py): 카메라/렌즈 점유율, 물리/35mm 환산 화각, 조리개 집계 라우터 (`GearStatsResponse` 응답 계약 적용)
  - `[기존]` [`analytics_repository.py`](../../../backend/app/repositories/analytics_repository.py): `AnalyticsRepository` — 카메라/렌즈/화각/조리개 통계 집계, 상수(`TOP_*_LIMIT`, `APERTURE_ROUND_PRECISION`), 공백/비유한 실수 방어
  - `[기존]` [`photo_repository.py`](../../../backend/app/repositories/photo_repository.py): `PhotoRepository.get_gear_analytics()` 위임 및 `use_35mm_equivalent`/`exact_gear_match` 필터 연동
  - `[기존]` [`schemas.py`](../../../backend/app/schemas.py): `PhotoListMetadata`, `PhotoListResponse`, `GearStatItem`, `GearStatsResponse` Pydantic 응답 스키마
  - `[기존]` [`models.py`](../../../backend/app/models.py): `Image.to_list_response_dict()` 경량 목록 EXIF `metadata` 직렬화 포함
- **Frontend / Client (`src/`)**:
  - `[기존]` [`App.css`](../../../src/App.css): 전역 다크룸 CSS 변수(`--bg-canvas`, `--bg-backdrop`, `--bg-glass-*`, `--border-default`, `--accent-focal`, `--status-danger` 등) 및 유틸리티
  - `[기존]` [`App.tsx`](../../../src/App.tsx): 탭 라우터(`gallery`/`analytics`/`critique`) 및 스토어 기반 `selectedFolder` 공유 루트
  - `[기존]` [`analytics.ts`](../../../src/types/analytics.ts): `GearStatItem`, `GearStats`, `ChartTooltipProps` 인터페이스
  - `[기존]` [`photo.ts`](../../../src/types/photo.ts): `PhotoSummary`, `PhotoSummaryMetadata`, `PhotoDetail`, `SearchFilters` 타입 정의
  - `[기존]` [`system.ts`](../../../src/types/system.ts): `FolderResponse`, `IndexingStatusResponse`, `ModelDownloadEntry`, `ModelDownloadOverall`, `ModelDownloadStatusResponse` 타입 정의
  - `[기존]` [`api.ts`](../../../src/services/api.ts): 강타입 FastAPI HTTP 클라이언트 (`configureApiPortProvider` 역주입으로 순환 의존성 해소)
  - `[기존]` [`useAppStore.ts`](../../../src/store/useAppStore.ts): 6개 도메인 슬라이스 결합 스토어 및 API 포트 프로바이더 바인딩 (`appStoreRefactor.test.mjs` 검증)
  - `[신설]` [`slices/types.ts`](../../../src/store/slices/types.ts): `AppState` & `AppSliceCreator` 결합 스토어 타입 계약
  - `[신설]` [`systemSlice.ts`](../../../src/store/slices/systemSlice.ts): 백엔드 포트/상태 및 AI 모델 다운로드 진행 슬라이스
  - `[신설]` [`indexingSlice.ts`](../../../src/store/slices/indexingSlice.ts): 인덱싱 라이프사이클/진행률/run_id 에러 방어 슬라이스
  - `[신설]` [`searchSlice.ts`](../../../src/store/slices/searchSlice.ts): 탭 라우팅, 검색어/EXIF 필터, 유사 검색 및 `applyAnalyticsDrilldown` 슬라이스
  - `[신설]` [`selectionSlice.ts`](../../../src/store/slices/selectionSlice.ts): 사진/폴더 선택, 다중 선택 및 풀스크린 뷰어 상태 슬라이스
  - `[신설]` [`critiqueSlice.ts`](../../../src/store/slices/critiqueSlice.ts): 활성 비평 작업, 문서 모달 및 `executeCritiqueCancellation` 통합 취소 슬라이스
  - `[신설]` [`folderSlice.ts`](../../../src/store/slices/folderSlice.ts): 폴더 목록 조회(`folderError` 노출) 및 `applyFolderDeletionToStoreState` 통합 삭제 슬라이스
  - `[기존]` [`exif.ts`](../../../src/utils/exif.ts): EXIF 셔터스피드/조리개/화각 포맷팅 및 `roundPositiveFocalLength` 유틸리티
  - `[기존]` [`activePhotoList.ts`](../../../src/utils/activePhotoList.ts): 활성(`type: 'active'` / `isActive()`)·관측(`getObserversCount()`) 우선 사진/비평 목록 및 인접 ID 탐색 유틸리티
  - `[기존]` [`photoDetailKeyboard.ts`](../../../src/utils/photoDetailKeyboard.ts): `DetailPanel`/`FullscreenViewer` 키보드 가드(`CritiqueDocumentModal`·`ModelDownloadModal`·`aria-modal` 차단) 및 `dispatchDetailKeyboardEvent` 유틸리티
  - `[신설]` [`photoDetailNavigation.ts`](../../../src/utils/photoDetailNavigation.ts): `applyTagClickNavigation` — 상세 패널 AI 태그 클릭 시 갤러리 검색/탭 전환 및 패널 닫기 순수 헬퍼
  - `[신설]` [`fullscreenKeyboard.ts`](../../../src/utils/fullscreenKeyboard.ts): 풀스크린 단축키/수정자 키 가드, 줌 스케일 클램핑 및 `{ passive: false }` 휠 줌 판정 유틸리티
  - `[신설]` [`photoCardHelpers.ts`](../../../src/utils/photoCardHelpers.ts): `PhotoCard` `React.memo` 비교기(`arePhotoCardPropsEqual`) 및 `exif.ts` 기반 배지 빌더(`buildPhotoCardExifBadges`)
  - `[신설]` [`photoDetailDisplay.ts`](../../../src/utils/photoDetailDisplay.ts): `DetailPanel` 해상도(`width != null && height != null`) 및 색상 공간(`color_space ?? 'sRGB'`) 포맷팅 유틸리티
  - `[기존]` [`analyticsKpi.ts`](../../../src/utils/analyticsKpi.ts): 최다 활용 조리개(`selectMostUsedAperture` / `formatMostUsedApertureLabel`) 계산 유틸리티
  - `[기존]` [`analyticsDrilldown.ts`](../../../src/utils/analyticsDrilldown.ts): 통계 차트 라벨 파싱, 드릴다운 필터 빌더, Recharts v3 엔트리 이름 추출, `resolveFocalLengthChartState` 및 상태 전이 유틸리티
  - `[기존]` [`searchFilters.ts`](../../../src/utils/searchFilters.ts): 검색 필터 정제, `updateGearModelFilter`(`exact_gear_match` 해제) 및 활성 필터 카운트 유틸리티
  - `[신설]` [`photoMetadataEdit.ts`](../../../src/utils/photoMetadataEdit.ts): 메타데이터 저장 언마운트/사진 전환 가드(`executePhotoMetadataSave`), 상세 액션 에러 전파(`executePhotoDetailAction`) 및 사진별 에러 맵 유틸리티
  - `[기존]` [`useAnalyticsQuery.ts`](../../../src/hooks/useAnalyticsQuery.ts): 장비 통계 TanStack Query 훅
  - `[기존]` [`useFullscreenControls.ts`](../../../src/hooks/useFullscreenControls.ts): 풀스크린 줌/패닝/키보드 네비게이션(`resolveAdjacentPhotoId`·`fullscreenKeyboard.ts` 연동) 및 모달 오버레이 가드 제어 훅
  - `[기존]` [`usePhotoDetail.ts`](../../../src/hooks/usePhotoDetail.ts): 상세 패널 데이터/메타데이터/키보드 탐색 및 `applyTagClickNavigation` 제어 훅
  - `[신설]` [`usePhotoScopedError.ts`](../../../src/hooks/usePhotoScopedError.ts): 사진 ID별 격리 에러 상태 관리(`saveError`, `detailActionError`, `reindexingError`, `critiqueError`) 훅
  - `[기존]` [`usePhotosQuery.ts`](../../../src/hooks/usePhotosQuery.ts): 즐겨찾기 낙관적 업데이트 뮤테이션 훅
  - `[기존]` [`PhotoGallery.tsx`](../../../src/components/PhotoGallery.tsx): 반응형 가상화 그리드 계산 및 무한 스크롤
  - `[기존]` [`SearchFilterMenu.tsx`](../../../src/components/SearchFilterMenu.tsx): EXIF 하이브리드 필터 메뉴 (`updateGearModelFilter` 수동 편집 시 `exact_gear_match` 해제 연동)
  - `[기존]` [`DetailPanel.tsx`](../../../src/components/DetailPanel.tsx): 우측 슬라이드 인 상세 컨테이너 (`formatPhotoResolution`/`formatPhotoColorSpace` 방어, 에러 배너 및 Finder 열기(`reveal_in_finder` / `handleReveal`) 버튼 연동)
  - `[신설]` [`PhotoErrorAlert.tsx`](../../../src/components/detail/PhotoErrorAlert.tsx): 상세 패널·AI 분석 공용 dismissible 에러 배너 컴포넌트
  - `[기존]` [`FullscreenViewer.tsx`](../../../src/components/FullscreenViewer.tsx): 풀스크린 원본 뷰어(`AnimatePresence` exit 지원 및 `{ passive: false }` 네이티브 휠 줌)
  - `[기존]` [`AnalyticsView.tsx`](../../../src/components/AnalyticsView.tsx): 장비 인사이트 대시보드 컨테이너
  - `[기존]` [`PhotoCard.tsx`](../../../src/components/gallery/PhotoCard.tsx): 개별 썸네일 카드, 즐겨찾기 토글, 다중 선택 체크박스 (`arePhotoCardPropsEqual`·`buildPhotoCardExifBadges` 및 CSS 변수 토큰 적용)
  - `[기존]` [`PhotoExifView.tsx`](../../../src/components/detail/PhotoExifView.tsx): EXIF 촬영 스펙 배지 뷰 (`camera_model`, `lens_model`, `sensor_format`, 조리개, 화각, 셔터스피드, ISO)
  - `[기존]` [`FullscreenToolbar.tsx`](../../../src/components/fullscreen/FullscreenToolbar.tsx): 풀스크린 상단 제어 툴바 (`ToolbarIconButton`·`FitModeButton`·`ToolbarGlassActionButton` 공통화 및 CSS 변수 토큰 적용)
  - `[기존]` [`FullscreenNavigation.tsx`](../../../src/components/fullscreen/FullscreenNavigation.tsx): 풀스크린 좌/우 이전·다음 사진 이동 버튼 (`FullscreenNavButton` 공통화 및 CSS 변수 토큰 적용)
  - `[기존]` [`FullscreenMetadataOverlay.tsx`](../../../src/components/fullscreen/FullscreenMetadataOverlay.tsx): 풀스크린 플로팅 EXIF 오버레이 (`exif.ts` 포매터·`ExifHudItem` 공통화 및 `AnimatePresence` exit 지원)
  - `[기존]` [`AnalyticsKpiGrid.tsx`](../../../src/components/analytics/AnalyticsKpiGrid.tsx): 총 사진 수, 카메라 기종 수, 렌즈 라인업 수, 최다 활용 조리개 KPI 카드
  - `[기존]` [`GearDonutCharts.tsx`](../../../src/components/analytics/GearDonutCharts.tsx): 카메라/렌즈 점유율 도넛 차트 (`GearDonutCard` 공통화 및 섹션·범례 클릭 드릴다운 지원)
  - `[기존]` [`ExifBarCharts.tsx`](../../../src/components/analytics/ExifBarCharts.tsx): 물리 vs 35mm 환산 화각 토글 및 조리개 막대 차트 (`ExifToggleButton`·`ExifBarCard` 공통화 및 막대 클릭 드릴다운 지원)

---

## 🤝 3. 타 도메인 참조 및 경계 계약 (Cross-Domain Dependencies)

* **참조하는 외부 도메인 (Inbound/Read)**:
  - [`01_indexing_storage`](../01_indexing_storage/README.md): [`AnalyticsRepository.get_gear_analytics()`](../../../backend/app/repositories/analytics_repository.py)([`PhotoRepository.get_gear_analytics()`](../../../backend/app/repositories/photo_repository.py) 위임 포함)를 통해 장비/화각/조리개 집계 조회 및 `/api/photos/{id}/thumbnail`, `/api/photos/{id}/original` 스트림 바인딩.
  - [`02_search_curation`](../02_search_curation/README.md): `useAppStore`의 `searchQuery`, `searchFilters`(`use_35mm_equivalent` 포함)를 구독하여 [`PhotoGallery.tsx`](../../../src/components/PhotoGallery.tsx) 뷰포트 목록을 갱신하고, 통계 차트 클릭 시 검색 필터를 역방향으로 주입합니다.
  - [`03_ai_critique`](../03_ai_critique/README.md): [`DetailPanel.tsx`](../../../src/components/DetailPanel.tsx) 내부에 [`PhotoCritiqueView`](../../../src/components/detail/PhotoCritiqueView.tsx) 및 [`PhotoAiAnalysisView`](../../../src/components/detail/PhotoAiAnalysisView.tsx) 마운트.
* **외부 도메인에 노출하는 계약 (Outbound/Expose)**:
  - 전역 디자인 시스템 CSS 변수([`src/App.css`](../../../src/App.css))와 선택/탭/모달 상태(`useAppStore`)를 전 도메인 UI 컴포넌트에 제공합니다.

---

## 🔒 4. 도메인 아키텍처 제약 규칙

1. **가상 스크롤 강제**: 갤러리 그리드는 DOM 노드 폭증을 막기 위해 반드시 `@tanstack/react-virtual` 뷰포트 렌더링을 유지하며, 그리드에서는 원본(`/original`)이 아닌 `/thumbnail`(360px) URL만 바인딩합니다.
2. **뉴트럴 다크 스튜디오 색채 규율**: 사진 자체의 색감 왜곡(Simultaneous Contrast)을 방지하기 위해 UI 배경과 표면에는 무채색 다크룸 팔레트(`--bg-canvas: #09090b` ~ `--bg-elevated: #27272a`)를 사용하고, 시그니처 포인트 액센트로 Leica Red(`--accent-focal: #e11d48` / `#f43f5e`)만 제한적으로 사용합니다.
