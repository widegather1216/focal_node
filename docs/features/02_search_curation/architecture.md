> 🧭 [Master Hub](../../README.md) / [02_search_curation](./README.md) / **Arch** · [Spec](./spec.md) · [QA](./verification.md) · [ADR](./decisions.md)

# [Architecture] 02. Hybrid Search, K-NN Curation & Smart Albums

---

## 🏛️ 1. RRF 하이브리드 검색 및 스마트 앨범 흐름도

```mermaid
flowchart TD
    UI_Filter["SearchFilterMenu / Sidebar SmartAlbums / Analytics Drill-down\n(query + EXIF & Score SearchFilters)"] --> Store["useAppStore.ts\n(searchQuery, searchFilters, activeSmartAlbumId)"]
    Store --> Api["src/services/api.ts\n(/api/search, /api/smart-albums)"]
    
    Api --> SearchRouter["backend/app/api/search.py"]
    Api --> AlbumRouter["backend/app/api/smart_albums.py [신규]"]
    
    SearchRouter --> SearchSvc["SearchService\n(RRF k=60 랭킹 결합)"]
    AlbumRouter --> PhotoRepo["PhotoRepository\n(repositories/photo_repository.py)"]
    
    SearchSvc -->|1. 텍스트 임베딩 + 거리 임계값(d<=0.88) 절삭| VectorRepo["VectorRepository (ChromaDB)"]
    SearchSvc -->|2. caption + tags + aesthetic_tags 매칭| PhotoRepo
    SearchSvc -->|3. EXIF(35mm 환산) & 비평 점수 교집합 필터링| PhotoRepo
```

---

## 🏗️ 2. 도메인 파일 트리 및 단일 책임 (SRP)

> 상태 태그: `[기존]`, `[수정]`, `[신규]`

- **Backend / Core (`backend/app/`)**:
  - `[수정]` [`models.py`](../../../backend/app/models.py): `SmartAlbum` ORM 모델 추가
  - `[수정]` [`schemas.py`](../../../backend/app/schemas.py): `SearchRequest`, `SearchFilter`(`use_35mm_equivalent`, `min_*_score`), `SmartAlbumSchema`
  - `[기존]` [`search.py`](../../../backend/app/api/search.py): `POST /api/search`, `POST /api/search/similar`
  - `[신규]` `backend/app/api/smart_albums.py`: `GET`/`POST`/`DELETE /api/smart-albums` 라우터
  - `[수정]` [`search_service.py`](../../../backend/app/services/search_service.py): RRF(`k=60`) 하이브리드 랭킹 결합 및 SigLIP 예외 시 SQLite 폴백
  - `[수정]` [`vector_repository.py`](../../../backend/app/repositories/vector_repository.py): `query_similar_by_embedding`에 코사인 거리 임계값(`max_distance`) 절삭 추가
  - `[수정]` [`photo_repository.py`](../../../backend/app/repositories/photo_repository.py): `aesthetic_tags` 검색, 35mm 환산 화각/비평 점수 필터 및 `SmartAlbum` CRUD
- **Frontend / Client (`src/`)**:
  - `[수정]` [`photo.ts`](../../../src/types/photo.ts): `SearchFilters`(`use_35mm_equivalent`, `min_*_score`), `SmartAlbum` 타입 정의
  - `[기존]` [`apiError.ts`](../../../src/utils/apiError.ts): Pydantic 422 배열 `detail` 직렬화 및 HTTP 응답 오류 파싱 순수 유틸
  - `[기존]` [`galleryLayout.ts`](../../../src/utils/galleryLayout.ts): 반응형 열 수 계산, `ResizeObserver` 재바인딩, 스크롤 초기화 및 150ms 타이머 가드 순수 유틸
  - `[기존]` [`paginationGuard.ts`](../../../src/utils/paginationGuard.ts): 자동 페이지네이션 에러 가드(`shouldAutoFetchNextPage`), 전체/로더 오류 분기 및 로더 상태 판정 순수 유틸
  - `[기존]` [`searchFilters.ts`](../../../src/utils/searchFilters.ts): 즐겨찾기 토글 키 제거, ISO 정수/범위 클램핑(`MAX_ISO_FILTER_VALUE`, `parseIsoFilterInput`, `clampIsoFilterValue`), 필터 정규화 및 유효 필터 카운트 순수 유틸
  - `[기존]` [`searchRequest.ts`](../../../src/utils/searchRequest.ts): 사진 목록/검색/유사검색 HTTP 요청 및 `AbortSignal` 전달 순수 유틸
  - `[수정]` [`api.ts`](../../../src/services/api.ts): `searchPhotos`, `getSmartAlbums`, `createSmartAlbum`, `deleteSmartAlbum`
  - `[수정]` [`useAppStore.ts`](../../../src/store/useAppStore.ts): 검색 필터 정규화 상태, 차트 드릴다운 및 스마트 앨범 원클릭 적용 액션
  - `[기존]` [`useDebounce.ts`](../../../src/hooks/useDebounce.ts): 검색어 입력 500ms 디바운스 훅
  - `[기존]` [`PhotoGallery.tsx`](../../../src/components/PhotoGallery.tsx): 유효 필터 판정, 갤러리 쿼리 라우팅, 조건부 마운트 `ResizeObserver`/가상스크롤 바인딩 및 에러 가드 페이지네이션
  - `[기존]` [`GalleryLoaderRow.tsx`](../../../src/components/gallery/GalleryLoaderRow.tsx): 다음 페이지 로딩/실패 수동 재시도 센티넬 행 UI
  - `[기존]` [`GalleryStatusViews.tsx`](../../../src/components/gallery/GalleryStatusViews.tsx): 갤러리 대기/초기 오류(재시도)/빈 결과 상태 뷰 컴포넌트
  - `[수정]` [`SearchFilterMenu.tsx`](../../../src/components/SearchFilterMenu.tsx): 기종/렌즈/ISO/조리개/35mm화각/점수 필터 및 스마트 앨범 저장 트리거
  - `[수정]` [`Sidebar.tsx`](../../../src/components/Sidebar.tsx): Smart Albums 섹션 리스트 및 삭제 버튼
  - `[기존]` [`SidebarSearchControls.tsx`](../../../src/components/sidebar/SidebarSearchControls.tsx): 자연어 검색바 및 즐겨찾기 필터 토글
  - `[기존]` [`FilterRangeInput.tsx`](../../../src/components/filter/FilterRangeInput.tsx): 최소/최대 수치 범위 입력(`min`/`max`/`step` 제약 지원) 서브컴포넌트

---

## 🤝 3. 타 도메인 참조 및 경계 계약 (Cross-Domain Dependencies)

* **참조하는 외부 도메인 (Inbound/Read)**:
  - [`00_core_foundation`](../00_core_foundation/README.md): [`ai_factory.py`](../../../backend/app/services/ai_factory.py) `get_siglip_adapter()`를 통해 텍스트 질의어 768차원 임베딩 추출.
  - [`01_indexing_storage`](../01_indexing_storage/README.md): `PhotoRepository`(`search_by_text`, `filter_and_paginate`) 및 `VectorRepository`(`query_similar_by_embedding`, `get_embedding_by_id`) 참조.
  - [`03_ai_critique`](../03_ai_critique/README.md): `ai_analysis` 테이블에 정규화된 `overall_score`, `iaa_score`, `iqa_score`, `ista_score` 컬럼을 참조하여 최소 평점 필터링 수행.
* **외부 도메인에 노출하는 계약 (Outbound/Expose)**:
  - [`04_studio_ui_analytics`](../04_studio_ui_analytics/README.md): `useAppStore`의 `searchQuery`, `searchFilters`, `applyAnalyticsDrilldown()`을 통해 [`PhotoGallery.tsx`](../../../src/components/PhotoGallery.tsx) 뷰포트 갱신 및 통계 차트 클릭 드릴다운을 지원합니다.

---

## 🔒 4. 도메인 아키텍처 제약 규칙

1. **검색 상태 일원화**: `SearchFilterMenu`, `Sidebar`(스마트 앨범), `AnalyticsView`(차트 클릭 드릴다운)에서의 모든 필터 조작은 반드시 `useAppStore`의 `searchQuery` 및 `searchFilters` 상태를 전이시켜 갤러리 쿼리가 단일 경로로 갱신되도록 합니다.
2. **코사인 거리 컷오프 및 RRF 랭킹 결합 (`SearchService`)**:
   - ChromaDB 벡터 질의 시 무관한 사진이 하위 순위로 딸려 오는 현상을 막기 위해 코사인 거리 임계값(`d <= 0.88`) 및 최고 유사도 대비 급락 구간 필터링을 적용합니다.
   - SQLite(`caption`, `tags`, `aesthetic_tags`) 순위 $r_{\text{text}}$와 ChromaDB 벡터 순위 $r_{\text{vec}}$를 **RRF 수식**($\text{Score}(p) = \frac{w_t}{60 + r_{\text{text}}(p)} + \frac{w_v}{60 + r_{\text{vec}}(p)}$)으로 통합 정렬한 뒤 EXIF/점수 교집합을 적용합니다.
