---
domain: 02_search_curation
title: Hybrid Search, K-NN Curation & Smart Albums
status: implementing
depends_on: [00_core_foundation, 01_indexing_storage, 03_ai_critique]
exposes: [SearchService, SmartAlbumAPI, SearchFilterState, GalleryLayoutUtils]
---
> 🧭 [Master Hub](../../README.md) / **02_search_curation** · [Arch](./architecture.md) · [Spec](./spec.md) · [QA](./verification.md) · [ADR](./decisions.md)

# 🔍 [02_search_curation] Hybrid Search, K-NN Curation & Smart Albums

<!-- AUTO:DOMAIN_HEADER:START -->
- **현재 상태 (Lifecycle)**: `🛠️ Implementing (0/4)`
- **구현 진척도**: `[□□□□] 0/4` Steps
- **QA 통과율**: `14/19 (74%)` | **미해결 티켓**: `🚨 DEFECT: 0건` | `🧐 REFACTOR: 0건` ([`verification.md`](./verification.md))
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

- **직전 완료 작업**: `2026-11-18 / systematic-debugger / DEFECT-01~12 해결 (Step 1 대기)`
- **Recent Commits (2026-11-18)**:
  - `044e2fb` - `fix(search-ui): guard virtualizer offset observer against stale 150ms fallback timers`
  - `f218854` - `docs(search): register DEFECT-12 from Round 3 verification`
  - `eab95e8` - `docs(search): mark DEFECT-11 resolved and restore Implementing status`
- **Working Tree State**: 🟢 Clean (No uncommitted changes; `DEFECT-01~12` 전수 해결 완료)
- **생성/수정된 핵심 파일 (`DEFECT-12` 해결 기준)**:
  - [`src/utils/galleryLayout.ts`](../../../src/utils/galleryLayout.ts): `OffsetObserverCallback`, `ElementOffsetObserver`, `createSafeObserveElementOffset`, `observeGalleryElementOffset` 추가
  - [`src/components/PhotoGallery.tsx`](../../../src/components/PhotoGallery.tsx): `useVirtualizer({ ..., observeElementOffset: observeGalleryElementOffset })` 연결
  - [`tests/frontend/galleryLayout.test.mjs`](../../../tests/frontend/galleryLayout.test.mjs): 가짜 150ms 타이머 + `@tanstack/virtual-core` `Virtualizer` 실인스턴스 기반 `TC-SRC-19.1~19.3` Red ➔ Green 회귀 테스트 추가
- **검증 완료된 테스트 실행 명령어**:
  - `node --test tests/frontend/*.test.mjs` (`43 passed`)
  - `npx tsc --noEmit && npm run build` (`PASS`)
  - `./venv/bin/pytest backend/tests/test_api_search.py -v` (`18 passed`)
- **다음 세션 포커스 및 주의사항 (Caveats)**:
  - `DEFECT-01~12` 전수 해결 완료. 다음 단계로 Active Iteration Step 1(`models.py` `SmartAlbum` 테이블, `schemas.py` 및 `src/types/photo.ts` `use_35mm_equivalent`/`min_*_score`/`SmartAlbum` 정의) 착수. Step 2 구현 시 `VectorRepository.query_similar_by_embedding`에서 `include=["distances"]`로 거리를 조회하여 `d <= max_distance`인 후보만 반환하도록 수정할 것.
