---
domain: 02_search_curation
title: Hybrid Search, K-NN Curation & Smart Albums
status: debugging
depends_on: [00_core_foundation, 01_indexing_storage, 03_ai_critique]
exposes: [SearchService, SmartAlbumAPI, SearchFilterState, GalleryLayoutUtils]
---
> 🧭 [Master Hub](../../README.md) / **02_search_curation** · [Arch](./architecture.md) · [Spec](./spec.md) · [QA](./verification.md) · [ADR](./decisions.md)

# 🔍 [02_search_curation] Hybrid Search, K-NN Curation & Smart Albums

<!-- AUTO:DOMAIN_HEADER:START -->
- **현재 상태 (Lifecycle)**: `🩹 Debugging`
- **구현 진척도**: `[□□□□] 0/4` Steps
- **QA 통과율**: `15/21 (71%)` | **미해결 티켓**: `🚨 DEFECT: 1건` | `🧐 REFACTOR: 0건` ([`verification.md`](./verification.md))
<!-- AUTO:DOMAIN_HEADER:END -->
- **관련 문서**: [`architecture.md`](./architecture.md) | [`spec.md`](./spec.md) | [`verification.md`](./verification.md) | [`decisions.md`](./decisions.md)

---

## 🎯 1. 도메인 개요 (Overview)

SigLIP 2 자연어 시맨틱 검색(코사인 거리 임계값 절삭)과 SQLite 캡션/태그/`aesthetic_tags` 텍스트 매칭을 **RRF(Reciprocal Rank Fusion)**로 결합하고, EXIF(카메라, 렌즈, 조리개, ISO, 35mm 환산/물리 초점거리, 날짜) 및 AI 비평 점수 조건으로 교집합 필터링하는 하이브리드 검색, K-NN 무드 유사 사진 추천 및 **스마트 앨범(Smart Albums)** 프리셋을 담당합니다.

---

## 🗺️ 2. 계층별 구현 로드맵 (Layer-Chunked Roadmap)

### ✅ Current Baseline (As-Is 기구현 완료)
- [x] SigLIP 2 텍스트-이미지 코사인 유사도 + SQLite 캡션/태그 및 EXIF 교집합 하이브리드 검색
  - 📂 구현: [`search.py`](../../../backend/app/api/search.py), [`search_service.py`](../../../backend/app/services/search_service.py) | 🧪 테스트: [`test_api_search.py`](../../../backend/tests/test_api_search.py) (`PASS`)
- [x] K-NN 시각 임베딩 기반 유사 톤앤매너 레퍼런스 추천 (`POST /api/search/similar`)
  - 📂 구현: [`search.py`](../../../backend/app/api/search.py), [`search_service.py`](../../../backend/app/services/search_service.py) | 🧪 테스트: [`test_api_search.py`](../../../backend/tests/test_api_search.py) (`PASS`)
- [x] 프론트엔드 500ms 디바운스 검색바 및 다중 범위 수치 입력/날짜 필터 메뉴
  - 📂 구현: [`SearchFilterMenu.tsx`](../../../src/components/SearchFilterMenu.tsx), [`FilterRangeInput.tsx`](../../../src/components/filter/FilterRangeInput.tsx), [`useDebounce.ts`](../../../src/hooks/useDebounce.ts)

### 🚀 Active Iteration: RRF 하이브리드 랭킹 고도화, 35mm 환산/점수 필터 & M4. 스마트 앨범 `[To-Be]`
- [ ] **Step 1 [DB & Types]**: `models.py`에 `SmartAlbum` 테이블 추가, `schemas.py` 및 `src/types/photo.ts`의 `SearchFilter`에 `use_35mm_equivalent: bool = True`, `min_overall_score`, `min_iaa_score` 추가 및 `SmartAlbum` 스키마/인터페이스 정의
- [ ] **Step 2 [Repo & API]**: `VectorRepository.query_similar_by_embedding`에 코사인 거리 임계값(`max_distance=0.88`) 컷오프 추가, `PhotoRepository`에 `aesthetic_tags` 검색 포함·`COALESCE(focal_length_35mm, focal_length)` 화각 필터·스마트 앨범 CRUD 및 `backend/app/api/smart_albums.py` 라우터 생성
- [ ] **Step 3 [Service & State]**: `SearchService`에 **RRF($k=60$) 가중 랭킹 결합** 및 SigLIP 미설치 폴백 적용, `useAppStore.ts`에 `smartAlbums`, `activeSmartAlbumId`, `applySmartAlbum()` 액션 추가
- [ ] **Step 4 [UI & Integration]**: `SearchFilterMenu.tsx`에 35mm 환산 화각 토글·최소 비평 점수 필터·`[+ 스마트 앨범 저장]` 모달 추가 및 `Sidebar.tsx`에 스마트 앨범 원클릭 필터 목록 렌더링

---

## 🔄 3. Latest Session Handoff (최근 세션 인계 노트)

- **직전 완료 작업**: `2026-12-09 / systematic-debugger / DEFECT-13 (P1) 해결 및 TC-SRC-20 회귀 검증 완료`
- **해결 내역 (`DEFECT-13`, `🟢 RESOLVED`)**:
  - [`paginationGuard.ts`](../../../src/utils/paginationGuard.ts) 신설(`shouldAutoFetchNextPage`, `shouldShowFullPageGalleryError`, `resolveGalleryLoaderState`), [`GalleryLoaderRow.tsx`](../../../src/components/gallery/GalleryLoaderRow.tsx)·[`GalleryStatusViews.tsx`](../../../src/components/gallery/GalleryStatusViews.tsx) 분리, [`PhotoGallery.tsx`](../../../src/components/PhotoGallery.tsx) `isFetchNextPageError` 추출 및 `status === 'success' && !isFetchNextPageError` 가드·수동 재시도 UI 연결 완료.
- **잔여 미해결 결함 (`DEFECT-14`, `🟡 OPEN`)**:
  - `DEFECT-14` (`P1`): [`schemas.py`](../../../backend/app/schemas.py#L100-L138)·[`photos.py`](../../../backend/app/api/photos.py#L116-L118)·[`SearchFilterMenu.tsx`](../../../src/components/SearchFilterMenu.tsx#L9-L14) 64비트 정수 상한 미검증으로 인한 SQLite `OverflowError` 500 크래시.
- **Working Tree State**: 🛠️ Modified (Uncommitted — `DEFECT-13` 프론트엔드 코드·테스트·위키 반영)
- **검증 완료된 테스트 실행 명령어**:
  - `node --test tests/frontend/paginationGuard.test.mjs` (`5 passed`, `TC-SRC-20.1~5`)
  - `node --test tests/frontend/*.test.mjs` (`70 passed`)
  - `npx tsc --noEmit && npm run build` (`PASS`)
- **다음 세션 포커스 및 주의사항 (Caveats)**:
  - `DEFECT-14` 해결 (`systematic-debugger`): `"02_search_curation 도메인의 DEFECT-14 티켓 해결해줘"`. 해결 후 Active Iteration Step 1(`SmartAlbum` DB/스키마 및 `SearchFilter` 확장) 재개.
