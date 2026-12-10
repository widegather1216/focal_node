> 🧭 [Master Hub](../../README.md) / [02_search_curation](./README.md) / **QA** · [Arch](./architecture.md) · [Spec](./spec.md) · [ADR](./decisions.md)

# 🧪 [02_search_curation] Verification & Ticket Logs

- **검증 상태**: `🛠️ Implementing (Active DEFECT: 0건)`
- **인수 조건 통과율**: `18 / 23 (78%)`
- **미해결 티켓**: `🚨 DEFECT: 0건` | `🧐 REFACTOR: 0건`

---

## 🎯 1. Given-When-Then 인수 조건 (Acceptance Criteria)

### AC 1. 시맨틱 자연어 + EXIF 하이브리드 검색 `[As-Is]`
* **Given:** 사진 라이브러리 인덱싱이 완료된 상태에서,
* **When:** 검색창에 "비 내리는 밤거리"를 입력하고 조리개 필터를 `F1.4 ~ F2.0`으로 설정하여 검색하면,
* **Then:** SigLIP 2 시각 임베딩 유사도와 SQLite `image_metadata.f_number` 조건이 교집합으로 필터링되어 랭킹 순으로 반환되어야 한다.

### AC 2. 코사인 거리 임계값 절삭, RRF 랭킹 및 35mm 환산·비평 점수 필터 `[To-Be]`
* **Given:** 풀프레임 및 APS-C 크롭 바디 사진과 AI 비평 점수가 저장된 라이브러리에서,
* **When:** 라이브러리에 전혀 없는 주제어를 검색하거나, `35mm 환산 화각 = 35mm` 및 `최소 미학 점수(IAA) >= 85` 필터를 적용하면,
* **Then:**
  1. 코사인 거리 임계값(`d > 0.88`)을 초과하는 무관한 사진은 절삭되어 빈 결과(`[]`)를 반환해야 한다.
  2. `caption`, `tags`, `aesthetic_tags` 일치 후보와 벡터 유사 후보가 RRF($k=60$) 점수로 통합 정렬되어야 한다.
  3. 크롭 바디(예: 물리 23mm, 35mm 환산 35mm) 사진도 `COALESCE(focal_length_35mm, focal_length)` 조건에 의해 정확히 검색되어야 한다.

### AC 3. 스마트 앨범 저장 및 원클릭 복원 `[To-Be]`
* **Given:** 사용자가 검색어 또는 최소 1개 이상의 EXIF/점수 필터를 적용한 상태에서,
* **When:** `[+ 스마트 앨범으로 저장]`을 눌러 이름을 입력하고 저장하면,
* **Then:**
  1. `POST /api/smart-albums`를 통해 SQLite `smart_albums` 테이블에 영구 저장되어야 한다.
  2. 사이드바 'Smart Albums' 목록에 즉시 표시되며, 클릭 시 저장된 검색어와 필터가 복원되어 갤러리가 갱신되어야 한다.

---

## 🧪 2. 테스트 시나리오 매트릭스 (Test Matrix)

| ID | 구분 | 시나리오 요약 | 관련 AC | 검증 결과 (`⏳` / `PASS` / `FAIL`) | 비고 (티켓·테스트 링크) |
| :--- | :---: | :--- | :---: | :---: | :--- |
| `TC-SRC-01` | Happy | 자연어 + EXIF 하이브리드 검색 ("노을 바다" + ISO 100~400 유사도·EXIF 교집합 반환) | `AC-01` | `PASS` | - |
| `TC-SRC-02` | Happy | K-NN 유사 사진 추천 API (`POST /api/search/similar` 자기 자신 제외 유사 사진 반환) | `-` | `PASS` | - |
| `TC-SRC-03` | Happy | 스마트 앨범 저장 및 적용 (복합 필터 저장 후 사이드바 등록 및 원클릭 복원) | `AC-03` | `⏳ Pending` | `[To-Be]` |
| `TC-SRC-04` | Boundary | 공백/초과 이름 스마트 앨범 (공백 문자열 또는 101자 입력 시 HTTP 422 반환) | `AC-03` | `⏳ Pending` | `[To-Be]` |
| `TC-SRC-05` | Negative | 조건 없는 빈 스마트 앨범 저장 (검색어와 필터 공백 시 버튼 비활성화 및 백엔드 422 방어) | `AC-03` | `⏳ Pending` | `[To-Be]` |
| `TC-SRC-06` | Boundary | 무관한 검색어 거리 임계값 절삭 (`d > 0.88` 무관 하위 사진 절삭 및 빈 목록 반환) | `AC-02` | `⏳ Pending` | `[To-Be]` |
| `TC-SRC-07` | Happy | 35mm 환산 화각 & 비평 점수 필터 (APS-C 23mm 환산 35mm + `IAA>=85` 포함 반환) | `AC-02` | `⏳ Pending` | `[To-Be]` |
| `TC-SRC-08` | Boundary | SigLIP 2 64토큰 초과 검색어 트런케이션 (`ValueError` 없이 임베딩 추출 및 정상 검색) | `AC-01` | `PASS` | Fixed in `DEFECT-01` |
| `TC-SRC-09` | Boundary | 비ASCII(한글) 태그 `ensure_ascii=False` 검색 (`\uXXXX` 없이 한글 태그 정상 매칭) | `AC-01` | `PASS` | Fixed in `DEFECT-02` |
| `TC-SRC-10` | Boundary | `date_to` 날짜 문자열 종료일 전체 포함 (`23:59:59.999999`까지 당일 사진 포함 반환) | `AC-01` | `PASS` | Fixed in `DEFECT-03` |
| `TC-SRC-11` | Happy | 검색/필터/`similar:` 시 `selectedFolder` 스코프 유지 (선택 폴더 내부만 반환) | `AC-01` | `PASS` | Fixed in `DEFECT-04` |
| `TC-SRC-12` | Boundary | 즐겨찾기 필터 해제 시 `undefined` 잔존 키 제거 (유령 배지 소멸 및 `fetchPhotos` 복귀) | `-` | `PASS` | Fixed in `DEFECT-05` |
| `TC-SRC-13` | Boundary | `PhotoGallery` 조건부 마운트 `ResizeObserver` 재결합 (`columnCount` 반응형 갱신) | `-` | `PASS` | Fixed in `DEFECT-06` |
| `TC-SRC-14` | Boundary | `SigLIP2Adapter` taxonomy 사전계산 `GPU_LOCK`/`self.lock` 보호 | `-` | `PASS` | Fixed in `DEFECT-07` |
| `TC-SRC-15` | Boundary | 32,766 변수 초과·음수 `limit`/`offset`·`ILIKE` 이스케이프·정렬 tie-breaker 보강 | `-` | `PASS` | Fixed in `DEFECT-08` |
| `TC-SRC-16` | Negative | `search_similar_photos` 빈 벡터 인덱스 `404` 일관성 (`200 OK []` 위장 차단) | `-` | `PASS` | Fixed in `DEFECT-09` |
| `TC-SRC-17` | Boundary | `SearchService` 스레드 세션 격리 및 `AbortSignal` 전달 (취소 경합 및 fetch 취소) | `-` | `PASS` | Fixed in `DEFECT-10` |
| `TC-SRC-18` | Boundary | `PhotoGallery` 검색/필터/폴더 전환 시 `useVirtualizer` `scrollOffset` 초기화 | `-` | `PASS` | Fixed in `DEFECT-11` |
| `TC-SRC-19` | Boundary | `useVirtualizer` 150ms 디바운스 타이머 언마운트 후 잔존 `scrollOffset` 부활 차단 | `-` | `PASS` | Fixed in `DEFECT-12` |
| `TC-SRC-20` | Boundary | `PhotoGallery` 페이지 로드 실패 시 `fetchNextPage()` 무한 요청 폭주 차단 (`status === 'success' && !isFetchNextPageError`) | `AC-01` | `PASS` | Fixed in `DEFECT-13` ([`paginationGuard.test.mjs`](../../../tests/frontend/paginationGuard.test.mjs)) |
| `TC-SRC-21` | Negative | `GET /api/photos`·`POST /api/search`·`/similar` 및 `SearchFilter.iso_min/max` 64비트 정수 상한 검증 (`OverflowError` 500 차단) | `AC-01` | `PASS` | Fixed in `DEFECT-14` ([`test_api_search.py`](../../../backend/tests/test_api_search.py#L975-L1041), [`searchFilters.test.mjs`](../../../tests/frontend/searchFilters.test.mjs#L94-L160)) |
| `TC-SRC-22` | Boundary | `PhotoGallery` `similar:` 즉시 우회 후 500ms 이내 검색어 초기화/입력 시 만료된 직전 `debouncedSearchQuery` 부활 차단 | `AC-01` | `PASS` | Fixed in `DEFECT-15` ([`searchAbort.test.mjs`](../../../tests/frontend/searchAbort.test.mjs#L232-L365)) |
| `TC-SRC-23` | Negative | `SearchFilter` `f_number_min/max`·`focal_length_min/max` `NaN`/`Infinity`/음수 float 입력 시 HTTP `422` 검증 | `AC-01` | `PASS` | Fixed in `DEFECT-16` ([`test_api_search.py`](../../../backend/tests/test_api_search.py#L1269-L1362), [`searchFilters.test.mjs`](../../../tests/frontend/searchFilters.test.mjs#L281-L337)) |

---

## 🚨 3. 결함 리포트 (Defect Logs)

### [DEFECT-15] `PhotoGallery` `similar:` 디바운스 바이패스 후 500ms 이내 검색어 변경 시 만료된 직전 `debouncedSearchQuery` 부활 레이스
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`useDebounce.ts`](../../../src/hooks/useDebounce.ts#L3-L29), [`searchRequest.ts`](../../../src/utils/searchRequest.ts#L86-L99), [`PhotoGallery.tsx`](../../../src/components/PhotoGallery.tsx#L22-L50), [`searchAbort.test.mjs`](../../../tests/frontend/searchAbort.test.mjs#L232-L365)
  - **원인 및 조치**: `PhotoGallery`가 `similar:` 접두어만 인라인으로 디바운스를 우회하고 `useDebounce`는 500ms 타이머 만료 전까지 구 `debouncedValue`(`"sunset"`)를 유지해, 500ms 이내 검색어 초기화(`""`) 또는 일반 입력 시 구 `"sunset"`이 부활하던 결함을 확인함. `useDebounce`에 선택적 `shouldSyncImmediately?: (nextValue: T) => boolean` 파라미터(및 `shouldSyncRef`·`isImmediate` 의존성)를 추가해 즉시 동기화 조건 시 `setTimeout`을 건너뛰고 `setDebouncedValue(value)`와 `value`를 즉시 반환하도록 교정하고, `searchRequest.ts`에 `isImmediateSearchQuery`(`""`/`"similar:"`) 및 `resolveEffectiveSearchQuery`를 분리해 `PhotoGallery`에 연동함.
  - **회귀 테스트 결과**: `node --test tests/frontend/searchAbort.test.mjs` (`7 passed`, `TC-SRC-22.1~22.3` Red ➔ Green 포함), `node --test tests/frontend/*.test.mjs` (`97 passed`), `npx tsc --noEmit && npm run build` (`PASS`), `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`240 passed`)

### [DEFECT-16] `SearchFilter` `f_number_*`/`focal_length_*` `NaN`/`Infinity`/음수 float 미검증
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`schemas.py`](../../../backend/app/schemas.py#L105-L108), [`main.py`](../../../backend/app/main.py#L66-L85), [`searchFilters.ts`](../../../src/utils/searchFilters.ts#L10-L157), [`SearchFilterMenu.tsx`](../../../src/components/SearchFilterMenu.tsx#L8-L169), [`test_api_search.py`](../../../backend/tests/test_api_search.py#L1269-L1362), [`searchFilters.test.mjs`](../../../tests/frontend/searchFilters.test.mjs#L154-L337)
  - **원인 및 조치**: `SearchFilter`의 4개 float 범위 필드에 `allow_inf_nan=False`·`ge=0` 제약이 없어 `NaN`/`Infinity`/`-Infinity`/음수 float이 SQLite 쿼리로 유입되고, FastAPI 기본 `RequestValidationError` 핸들러가 Pydantic 오류 `input`의 `nan`/`inf`를 Starlette `JSONResponse`(`allow_nan=False`)로 직렬화하다 `ValueError` 500을 유발하던 결함을 확인함. `schemas.py` 4개 float 필드에 `Field(default=None, ge=0, allow_inf_nan=False)`를 적용하고 `main.py`에 `RequestValidationError` 전용 `_encode_validation_float` 커스텀 인코더 핸들러를 추가해 HTTP `422` 응답이 안전하게 직렬화되도록 교정함. 프론트엔드는 `searchFilters.ts`에 `clampNonNegativeFloat`·`parseNonNegativeNumericFilterInput`·`normalizeNonNegativeFloatFilters`를 신설하고 `sanitizeSearchFilters` 및 `SearchFilterMenu.tsx` 조리개/화각 `FilterRangeInput`(`min={0}`)에 연동해 음수 입력을 `0`으로 클램핑하도록 보강함.
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`241 passed`, `test_tc_src_23` 포함), `node --test tests/frontend/*.test.mjs` (`100 passed`, `TC-SRC-23.1~23.3` 포함), `npx tsc --noEmit && npm run build` (`PASS`), `src/` `any` 타입 `0건`

### [DEFECT-01] `SigLIP2Adapter` 64토큰 초과 검색어 `ValueError` 크래시 및 시맨틱 검색 전면 무력화
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`siglip_adapter.py`](../../../backend/app/services/siglip_adapter.py#L9-L136), [`test_siglip_zero_shot.py`](../../../backend/tests/test_siglip_zero_shot.py#L99-L136), [`test_api_search.py`](../../../backend/tests/test_api_search.py#L165-L216)
  - **원인 및 조치**: `SiglipProcessor`의 `tokenizer.model_max_length`가 `10^30`인 반면 `text_config.max_position_embeddings`가 `64`여서 64토큰 초과 질의 시 시퀀스 길이 초과 `ValueError`가 발생하고 `SearchService`가 `None` 폴백으로 벡터 검색이 무력화되는 결함 및 `get_zero_shot_hints`의 `if not image_emb:` `np.ndarray` 불리언 평가 결함을 확인함. `SIGLIP_TEXT_MAX_LENGTH = 64` 상수 및 모델 `text_config.max_position_embeddings` 연동 `_resolve_text_max_length()`를 신설해 `get_text_embedding`과 `_precompute_taxonomy_embeddings`의 `self.processor(..., padding="max_length", truncation=True, max_length=max_length, return_tensors="pt")`에 트런케이션을 적용하고, `get_zero_shot_hints`를 `if image_emb is None or len(image_emb) == 0:` 안전 가드로 교정함.
  - **회귀 테스트 결과**: `./venv/bin/pytest backend/tests/test_api_search.py backend/tests/test_siglip_zero_shot.py -v` (`11 passed`), `./venv/bin/pytest backend/tests/ -q` (`175 passed`)

### [DEFECT-02] `tags`/`aesthetic_tags` `ensure_ascii=True` 직렬화로 인한 한글 태그 SQLite 검색 및 SigLIP 폴백 불능
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`photo.py`](../../../backend/app/services/photo.py#L186-L194), [`photo_repository.py`](../../../backend/app/repositories/photo_repository.py#L220-L235), [`photo_reindex.py`](../../../backend/app/services/photo_reindex.py#L57-L66), [`database.py`](../../../backend/app/database.py#L77-L88), [`test_api_search.py`](../../../backend/tests/test_api_search.py#L228-L348)
  - **원인 및 조치**: `_prepare_photo_models`, `PhotoRepository.update_caption_and_tags`, `_update_ai_analysis_orm`에서 `json.dumps(...)` 기본 `ensure_ascii=True`로 `tags`/`aesthetic_tags`를 직렬화해 `["바다", "노을"]`이 `'["\\ubc14\\ub2e4", "\\ub178\\uc744"]'`로 저장되면서 `AIAnalysis.tags.ilike('%바다%')`가 0건을 반환하던 결함을 확인함. `backend/app/` 내 태그/미학태그 JSON 직렬화 전수 경로에 `ensure_ascii=False`를 적용(`_parse_json_list` 및 `to_detail_dict` 호환 100% 유지)하고, `database.py` `run_migrations()`에 [`_normalize_escaped_ai_tags`](../../../backend/app/database.py#L198-L253) 비파괴 백필을 추가해 기존 SQLite `\uXXXX` 데이터를 UTF-8 JSON으로 정규화하며 잘못된 JSON은 수정 없이 경고 로깅 후 안전 스킵하도록 조치함.
  - **회귀 테스트 결과**: `./venv/bin/pytest backend/tests/test_api_search.py -v` (`8 passed`), `./venv/bin/pytest backend/tests/ -q` (`177 passed`)

### [DEFECT-03] `date_to` 날짜 필터 자정(`00:00:00`) 절삭으로 종료일 당일 촬영 사진 전량 누락
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`schemas.py`](../../../backend/app/schemas.py#L9-L125), [`photo_repository.py`](../../../backend/app/repositories/photo_repository.py#L14-L23), [`photo_repository.py`](../../../backend/app/repositories/photo_repository.py#L153-L155), [`test_api_search.py`](../../../backend/tests/test_api_search.py#L353-L430)
  - **원인 및 조치**: `<input type="date">`의 `"YYYY-MM-DD"` 입력 또는 `datetime.date` 값이 Pydantic `datetime` 파싱 시 `datetime(Y, M, D, 0, 0, 0)`으로 변환되어 `capture_date <= date_to` 비교에서 당일 `00:00:01~23:59:59.999999` 촬영 사진이 누락되던 결함을 확인함. `schemas.py`에 `normalize_date_filter_bound()` 및 `SearchFilter` `field_validator(mode="before" / "after")`를 도입해 `"YYYY-MM-DD"` 문자열과 `datetime`이 아닌 `datetime.date`만 `date_from`=`00:00:00`·`date_to`=`23:59:59.999999`로 확장하고, 명시적 타임스탬프(`"2025-11-18T00:00:00"`, `"2025-11-18T12:00:00"`)는 정확한 시각 경계를 보존하며 `Z`/timezone-aware ISO 문자열(`"2024-12-31T23:59:59Z"`)은 `tzinfo=None` 정규화로 SQLite naive `capture_date` 비교와 호환되도록 교정함. 또한 `PhotoRepository._apply_exif_filters`에 `_resolve_date_filter_bound()`를 연동해 `SearchFilter`를 거치지 않는 직접 호출자도 동일 경계 규칙을 따르도록 보강함.
  - **회귀 테스트 결과**: `./venv/bin/pytest backend/tests/test_api_search.py -v` (`10 passed`), `./venv/bin/pytest backend/tests/ -q` (`179 passed`), `npx tsc --noEmit` (`PASS`)

### [DEFECT-04] 검색·EXIF 필터·`similar:` 활성 시 `selectedFolder` 컨텍스트 전면 소실
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`PhotoGallery.tsx`](../../../src/components/PhotoGallery.tsx#L58-L65), [`api.ts`](../../../src/services/api.ts#L94-L131), [`schemas.py`](../../../backend/app/schemas.py#L126-L138), [`search_service.py`](../../../backend/app/services/search_service.py#L32-L121), [`photo_repository.py`](../../../backend/app/repositories/photo_repository.py#L68-L106), [`photo_repository.py`](../../../backend/app/repositories/photo_repository.py#L182-L273), [`test_api_search.py`](../../../backend/tests/test_api_search.py#L433-L607)
  - **원인 및 조치**: `PhotoGallery` `hasQuery || hasFilters` 분기에서 `selectedFolder`를 `api.searchPhotos`로 전달하지 않고, `api.ts`·`SearchRequest`·`SimilarSearchRequest`·`SearchService`·`PhotoRepository.filter_and_paginate` 전 계층에 `parent_dir` 경로가 누락되어 폴더 선택 중에도 전체 라이브러리가 검색되던 결함을 확인함. `schemas.py`에 `parent_dir: Optional[str] = None`을 추가하고 `api.ts` `searchPhotos(..., folder?: string | null)`(`postJson` 헬퍼 분리) 및 `PhotoGallery`가 `selectedFolder`를 `/api/search`·`/api/search/similar`에 전달하도록 수정함. 또한 Devil's Advocate 검증에서 드러난 ① `parent_dir` 단독 활성 시 `_compute_search_limit` 및 `search_by_text(..., limit=500)` 글로벌 절단 기아, ② 공백 `"   "` `parent_dir` vs 빈 문자열 `""` 구분 모호성, ③ `limit <= 0`/`offset < 0` 음수 슬라이스 오염을 해소하기 위해 `SearchService`에서 `parent_dir` 활성 시 Chroma 후보 풀(`>=500`) 확장 및 `search_by_text(..., limit=None)` 무제한 조회를 적용하고, `PhotoRepository`에 `_resolve_folder_bounds`·`_paginate_ordered_folder_query`·`_filter_candidate_ids`를 신설해 `_list_photos_in_folder`와 100% 동일한 `utils/path.py`(`normalize_path_preserving_leaf_symlink`, `to_slash_bounded_prefix`, `is_path_within_folder`) 경계·NFD/NFC·리프 심볼릭 링크·공백(`"   "`➔`[]`)·`limit <= 0`/`offset < 0` 가드를 공유하도록 교정함.
  - **회귀 테스트 결과**: `./venv/bin/pytest backend/tests/test_api_search.py -v` (`12 passed`), `./venv/bin/pytest backend/tests/ -q` (`181 passed`), `npx tsc --noEmit && npm run build` (`PASS`), `node --test tests/frontend/*.test.mjs` (`19 passed`)

### [DEFECT-05] 즐겨찾기 필터 해제 시 `{ is_favorite: undefined }` 잔존 키로 인한 유령 배지(`1`) 및 폴더 스코프 붕괴
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`searchFilters.ts`](../../../src/utils/searchFilters.ts#L1-L49), [`SidebarSearchControls.tsx`](../../../src/components/sidebar/SidebarSearchControls.tsx#L4-L59), [`useAppStore.ts`](../../../src/store/useAppStore.ts#L5-L123), [`SearchFilterMenu.tsx`](../../../src/components/SearchFilterMenu.tsx#L4-L39), [`PhotoGallery.tsx`](../../../src/components/PhotoGallery.tsx#L8-L65), [`searchFilters.test.mjs`](../../../tests/frontend/searchFilters.test.mjs#L1-L95)
  - **원인 및 조치**: 즐겨찾기 필터 해제 시 `{ ...searchFilters, is_favorite: undefined }`로 키를 남겨 `Object.keys().length === 1`이 유지되고, `useAppStore.setSearchFilters`가 `undefined`/`''`/`NaN` 키를 정규화하지 않아 `SearchFilterMenu`의 유령 배지(`1`)와 `PhotoGallery`의 `hasFilters === true` 오라우팅(`api.searchPhotos` 고정)이 발생하던 결함을 확인함. 순수 유틸 [`searchFilters.ts`](../../../src/utils/searchFilters.ts#L1-L49)에 `sanitizeSearchFilters`, `toggleFavoriteFilter`, `countActiveSearchFilters`, `hasActiveSearchFilters`를 분리해 OFF 토글 시 `is_favorite` 키 자체를 제거(`rest` 반환)하고, `useAppStore.setSearchFilters`에서 `undefined`/`null`/공백 문자열/`NaN`·비유한 숫자를 정규화하며, `SearchFilterMenu`와 `PhotoGallery`가 유효 필터 값 기준으로 배지 수와 엔드포인트(`api.fetchPhotos` 복귀)를 판정하도록 교정함.
  - **회귀 테스트 결과**: `node --test tests/frontend/*.test.mjs` (`23 passed`, `TC-SRC-12` 4종 포함), `npx tsc --noEmit && npm run build` (`PASS`), `./venv/bin/pytest backend/tests/test_api_search.py -v` (`12 passed`)

### [DEFECT-06] `PhotoGallery` 조건부 마운트 `parentRef`에 대한 `useEffect(..., [])` `ResizeObserver` 영구 미등록
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`galleryLayout.ts`](../../../src/utils/galleryLayout.ts#L1-L86), [`PhotoGallery.tsx`](../../../src/components/PhotoGallery.tsx#L9-L43), [`PhotoGallery.tsx`](../../../src/components/PhotoGallery.tsx#L73-L78), [`PhotoGallery.tsx`](../../../src/components/PhotoGallery.tsx#L183-L186), [`galleryLayout.test.mjs`](../../../tests/frontend/galleryLayout.test.mjs#L1-L169)
  - **원인 및 조치**: 최초 마운트(`status === 'pending'`) 및 빈 결과(`allPhotos.length === 0`) 시 조기 반환으로 `<div ref={parentRef}>`가 DOM에 없어(`parentRef.current === null`) `useEffect(..., [])`가 즉시 반환된 뒤 이후 마운트/재마운트 시에도 `ResizeObserver`가 영구 미등록되던 결함을 확인함 (`@tanstack/react-virtual` v3.14.5 `useVirtualizer`는 `useIsomorphicLayoutEffect(() => instance._willUpdate())`로 `getScrollElement()` 전환마다 자동 `cleanup()` 및 재바인딩됨을 `virtual-core/src/index.ts#L754-L784`에서 실확인). 순수 유틸 [`galleryLayout.ts`](../../../src/utils/galleryLayout.ts#L1-L86)에 `DEFAULT_GALLERY_COLUMNS`, `computeGalleryColumnCount`, `bindGalleryContainerResize`를 분리하고, `PhotoGallery.tsx`에서 `scrollElementRef`·`scrollContainer` 상태·안정된 `useCallback` 콜백 ref(`handleScrollContainerRef`) 및 `[scrollContainer]` 의존 `useEffect`로 교체해 `pending -> success -> pending/empty -> success` 전환마다 `ResizeObserver`와 가상 스크롤러가 정확히 재결합·해제되도록 교정함.
  - **회귀 테스트 결과**: `node --test tests/frontend/*.test.mjs` (`28 passed`, `TC-SRC-13` 5종 포함), `npx tsc --noEmit && npm run build` (`PASS`), `./venv/bin/pytest backend/tests/test_api_search.py -v` (`12 passed`)

### [DEFECT-07] `SigLIP2Adapter._precompute_taxonomy_embeddings()`의 `GPU_LOCK` 경계 밖 MPS 텐서 전송 및 락 경합
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`siglip_adapter.py`](../../../backend/app/services/siglip_adapter.py#L30-L203), [`test_siglip_zero_shot.py`](../../../backend/tests/test_siglip_zero_shot.py#L139-L369)
  - **원인 및 조치**: `_precompute_taxonomy_embeddings()`에서 `self.processor(...).to(self.device)`가 `GPU_LOCK` 밖에서 호출되어 타 MPS/MLX 워커와 충돌 위험이 있었고, `self.cached_taxonomy_embeddings` 읽기·할당·초기화 및 `_load_model()` 후속 호출이 `self.lock` 경계 밖에 있어 동시 초기화 시 중복 계산 및 미초기화 노출 레이스가 존재함을 확인함. Devil's Advocate 교차 검증을 거쳐 `_get_adapter_lock()`(`__new__` 스텁 호환 `nullcontext()` 폴백)과 단방향 `GPU_LOCK -> self.lock` 계층을 전 메서드에 정착시키고, `_load_model()`·`_load_model_and_taxonomy_locked()`·`_precompute_taxonomy_embeddings()`·`_precompute_taxonomy_embeddings_locked()`·`_run_taxonomy_inference_locked()`로 분리해 모델 로드 직후 동일 임계 구역 내에서 taxonomy 토크나이징·`.to(self.device)`·임베딩 캐시 할당 및 예외 로깅(`logger.exception`)을 1회 원자적으로 수행하도록 교정함. 또한 `get_image_embedding()`·`get_text_embedding()`의 `self.processor(...)` 및 `model`/`device` 참조를 `_encode_image_batch()`·`_encode_text_batch()`로 보호하고, `get_zero_shot_hints()`가 `_get_taxonomy_embeddings_snapshot()`으로 락 보호 스냅샷 및 영벡터 `0` 나눗셈 가드를 적용하도록 보강함.
  - **회귀 테스트 결과**: `./venv/bin/pytest backend/tests/test_siglip_zero_shot.py backend/tests/test_concurrency_hardening.py backend/tests/test_api_search.py -v` (`35 passed`, `TC-SRC-14` 4종 포함), `./venv/bin/pytest backend/tests/ -q` (`185 passed`)

### [DEFECT-08] `PhotoRepository` 32,766 변수 초과 크래시, 음수 `limit`/`offset`, `ILIKE` 미이스케이프·정렬 누락 및 `parseError` 422 직렬화 결함
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`photo_repository.py`](../../../backend/app/repositories/photo_repository.py#L14-L335), [`photo_repository.py`](../../../backend/app/repositories/photo_repository.py#L410-L453), [`schemas.py`](../../../backend/app/schemas.py#L126-L139), [`apiError.ts`](../../../src/utils/apiError.ts#L1-L73), [`api.ts`](../../../src/services/api.ts#L20-L65), [`test_api_search.py`](../../../backend/tests/test_api_search.py#L604-L765), [`apiError.test.mjs`](../../../tests/frontend/apiError.test.mjs#L1-L86)
  - **원인 및 조치**: `_build_chroma_id_filter`의 단일 `or_(*conditions)` 바인딩으로 35,000개 ID 입력 시 SQLite 32,766 변수 상한 초과(`OperationalError`), `SearchRequest`/`SimilarSearchRequest` `limit`/`offset` 무검증, `camera_model`/`lens_model` `ILIKE` 미이스케이프·공백 문자열 처리 미비, `filter_and_paginate` 필터 단독 경로의 `nullslast()`/`Image.id` tie-breaker 누락, `parseError`의 Pydantic 422 배열 `"[object Object]"` 직렬화 결함을 확인함. Devil's Advocate 검증을 거쳐 `PhotoRepository`에 `CHROMA_ID_CHUNK_SIZE = 900` 청크별 DB 조회(`_query_chunk_matching_ids`·`_collect_matching_candidate_ids`, 중복 ID 제거 및 폴더 캐시 공유)와 `list_critiques` 청크 2-pass `DESC NULLS LAST` 정렬(`_sort_critique_rows`)을 도입하고, `_escape_like_pattern`·`_normalize_text_filter`를 `search_by_text`와 `_apply_exif_filters`에 공통 적용했으며, `filter_and_paginate` 직접 호출 가드(`limit <= 0 -> []`, `safe_offset = max(0, offset)`) 및 `.order_by(ImageMetadata.capture_date.desc().nullslast(), Image.id)`를 교정함. `schemas.py` `SearchRequest`/`SimilarSearchRequest`에 `Field(default=50, ge=1, le=500)`·`Field(default=0, ge=0)`를 적용하고, [`apiError.ts`](../../../src/utils/apiError.ts)에 `formatApiErrorDetail`·`extractResponseErrorMessage`를 분리해 `ApiClient.parseError`가 422 `loc`/`msg` 배열을 가독성 있게 직렬화하도록 조치함.
  - **회귀 테스트 결과**: `./venv/bin/pytest backend/tests/test_api_search.py -v` (`16 passed`), `./venv/bin/pytest backend/tests/ -q` (`189 passed`), `node --test tests/frontend/*.test.mjs` (`31 passed`), `npx tsc --noEmit && npm run build` (`PASS`)

### [DEFECT-09] `SearchService.search_similar_photos` 빈 벡터 인덱스(`vector_count == 0`) 시 `200 OK []` 거짓 성공 위장
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`search_service.py`](../../../backend/app/services/search_service.py#L91-L116), [`test_api_search.py`](../../../backend/tests/test_api_search.py#L768-L802)
  - **원인 및 조치**: `SearchService.search_similar_photos`가 `vector_repo.count() == 0`일 때 `return []`(`200 OK`)로 조기 반환하여 ChromaDB 미인덱싱/Self-Healing 초기화 직후 임베딩 누락을 정상 빈 결과로 은폐하고 `vector_count > 0` 임베딩 미존재(`ValueError` ➔ `404`)와 계약을 불일치시키던 결함을 확인함. `VectorRepository.get_embedding_by_id`가 내부 `_vector_lock` 하에서 `self.count() == 0` 시 `None`을 반환하므로 중복 `vector_repo.count()` 조기 반환 분기를 제거하고 `get_embedding_by_id` 단일 경로로 통합해 벡터 인덱스 공백 및 개별 임베딩 미존재 모두 `ValueError` ➔ `404 Not Found`로 일관되게 응답하며, 타깃 임베딩은 존재하나 동료 사진만 없는 경우는 기존과 동일하게 `200 OK []`를 반환하도록 교정함.
  - **회귀 테스트 결과**: `./venv/bin/pytest backend/tests/test_api_search.py -v` (`17 passed`, `TC-SRC-16` Red ➔ Green 포함), `./venv/bin/pytest backend/tests/ -q` (`190 passed`)

### [DEFECT-10] `SearchService` 취소 시 스레드 간 `Session` 동시 `close()` 경합 및 `PhotoGallery` `AbortSignal` 미전달
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`search.py`](../../../backend/app/api/search.py#L11-L34), [`search_service.py`](../../../backend/app/services/search_service.py#L14-L163), [`searchRequest.ts`](../../../src/utils/searchRequest.ts#L1-L140), [`apiError.ts`](../../../src/utils/apiError.ts#L60-L76), [`api.ts`](../../../src/services/api.ts#L78-L128), [`PhotoGallery.tsx`](../../../src/components/PhotoGallery.tsx#L53-L70), [`test_api_search.py`](../../../backend/tests/test_api_search.py#L807-L972), [`searchAbort.test.mjs`](../../../tests/frontend/searchAbort.test.mjs#L1-L228)
  - **원인 및 조치**: `api/search.py`가 `Depends(get_db)` 세션을 `SearchService(db)`에 전달하고 `asyncio.to_thread` 워커가 동일 `Session`을 공유해 `CancelledError` 발생 시 이벤트 루프 `AsyncExitStack`의 `db.close()`와 워커 스레드 쿼리가 경합하던 결함, 그리고 `PhotoGallery` `queryFn` 및 `api.ts`가 `AbortSignal`을 `fetch`에 전달하지 않던 결함을 확인함. Devil's Advocate 검증을 반영해 `api/search.py`에서 `Depends(get_db)`를 제거해 `SearchService()`를 호출하도록 전환하고, `SearchService.__init__(self, db: Optional[Session] = None, session_factory: Optional[Callable[[], Session]] = None)`가 `db is None`일 때 각 `asyncio.to_thread` 워커(`_search_by_text_sync`, `_filter_and_paginate_sync`) 내부에서 독립 `with self._open_thread_session() as thread_db:`(`database.SessionLocal`)를 열고 닫기 전 `_serialize_photo_rows`로 `to_list_response_dict()` 평문 `dict` 리스트를 반환하도록 반환 계약을 단일화함(`SearchService(mock_db)` 단위 테스트 100% 호환). 프론트엔드는 순수 유틸 [`searchRequest.ts`](../../../src/utils/searchRequest.ts)로 `fetchPhotosRequest`·`postJsonRequest`·`buildSearchRequestSpec`·`searchPhotosRequest`를 분리하고 `ApiClient.fetchPhotos`/`postJson`/`searchPhotos`와 `PhotoGallery` `queryFn({ pageParam = 0, signal })`에 `AbortSignal` 전달을 연동했으며, `extractResponseErrorMessage`가 바디 읽기 중 발생한 `AbortError`를 삼키지 않고 재전파하도록 보강함.
  - **회귀 테스트 결과**: `./venv/bin/pytest backend/tests/test_api_search.py backend/tests/test_concurrency_hardening.py -v` (`32 passed`, `TC-SRC-17` WAL 기반 취소 경합 테스트 포함), `./venv/bin/pytest backend/tests/ -q` (`191 passed`), `node --test tests/frontend/*.test.mjs` (`35 passed`, `TC-SRC-17` 4종 포함), `npx tsc --noEmit && npm run build` (`PASS`)

### [DEFECT-11] `PhotoGallery` 조건부 언마운트/재마운트 시 `useVirtualizer` 잔존 `scrollOffset`으로 인한 상단 행 영구 누락 및 강제 하단 점프
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`galleryLayout.ts`](../../../src/utils/galleryLayout.ts#L101-L162), [`PhotoGallery.tsx`](../../../src/components/PhotoGallery.tsx#L38-L113), [`galleryLayout.test.mjs`](../../../tests/frontend/galleryLayout.test.mjs#L179-L396)
  - **원인 및 조치**: `@tanstack/virtual-core`의 `Virtualizer.cleanup()`이 `scrollElement = null`만 초기화하고 `scrollOffset`을 유지해 `pending`/`empty` 분기 후 새 컨테이너 마운트 시 `_willUpdate()`가 `_scrollToOffset(5000)`을 실행하고, 언마운트 없는 캐시 결과 전환에서도 잔존 `scrollOffset`/`scrollTop`으로 `getVirtualItems()`가 `[1, 2, 3, 4]`(0번 행 누락) 또는 하단 점프·자동 `fetchNextPage()`를 유발하던 결함을 확인함. [`galleryLayout.ts`](../../../src/utils/galleryLayout.ts#L101-L162)에 `buildGalleryQueryContextKey`·`resetVirtualizerScrollPosition`·`syncVirtualizerOnContainerMount`를 분리하고, [`PhotoGallery.tsx`](../../../src/components/PhotoGallery.tsx#L38-L113)에서 ① `handleScrollContainerRef` 언마운트(`null`) 및 신규 `containerElement.scrollTop === 0` 마운트 시 잔존 `scrollOffset` 정리, ② `queryContextKey`(`selectedFolder`, `effectiveSearchQuery`, 정렬된 유효 `searchFilters`) 변경 시 `getVirtualItems()` 호출 직전 동기 리셋 + `useLayoutEffect` 레이아웃 커밋 단계에서 `scrollElement.scrollTop = 0` 정리를 연동했으며, 동일 `queryContextKey`의 `fetchNextPage()` 무한 스크롤 추가 시에는 스크롤 위치가 100% 보존되도록 구현함.
  - **회귀 테스트 결과**: `node --test tests/frontend/*.test.mjs` (`40 passed`, `TC-SRC-18` 5종 포함), `npx tsc --noEmit && npm run build` (`PASS`), `./venv/bin/pytest backend/tests/test_api_search.py -v` (`18 passed`)

### [DEFECT-12] `@tanstack/virtual-core` `observeElementOffset` 150ms 디바운스 타이머 cleanup 누락으로 인한 150ms 이내 전환 시 잔존 `scrollOffset` 부활
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`galleryLayout.ts`](../../../src/utils/galleryLayout.ts#L168-L230), [`PhotoGallery.tsx`](../../../src/components/PhotoGallery.tsx#L9-L100), [`galleryLayout.test.mjs`](../../../tests/frontend/galleryLayout.test.mjs#L400-L629)
  - **원인 및 조치**: `@tanstack/virtual-core`의 `observeOffset` 반환 cleanup이 `removeEventListener`만 호출하고 150ms `fallback` `debounce` 타이머(`targetWindow.setTimeout`)를 취소·차단하지 않아, 스크롤(`3000`) 직후 150ms 이내 쿼리/폴더 전환으로 컨테이너가 언마운트(`cleanup()`)되고 새 컨테이너(`scrollTop = 0`)가 마운트된 뒤 `t=150ms`에 만료된 타이머가 `cb(3000, false)`를 호출해 `virtualizer.scrollOffset`을 이전 값으로 부활시키고 0번 행을 누락시키던 결함을 확인함. [`galleryLayout.ts`](../../../src/utils/galleryLayout.ts#L185-L230)에 `@tanstack/react-virtual`의 `observeElementOffset`을 래핑하는 `createSafeObserveElementOffset`과 제네릭 `observeGalleryElementOffset`을 추가해 `isDisposed` 가드로 `cleanup()` 이후 만료된 `fallback` 타이머의 콜백 전달을 원천 차단하면서 RTL/`horizontal`/`useScrollendEvent` 동작을 100% 보존하고, [`PhotoGallery.tsx`](../../../src/components/PhotoGallery.tsx#L93-L99) `useVirtualizer({ ..., observeElementOffset: observeGalleryElementOffset })`에 연결함.
  - **회귀 테스트 결과**: `node --test tests/frontend/*.test.mjs` (`43 passed`, `TC-SRC-19` 3종 Red ➔ Green 포함), `npx tsc --noEmit && npm run build` (`PASS`), `./venv/bin/pytest backend/tests/test_api_search.py -v` (`18 passed`)

### [DEFECT-13] `PhotoGallery` 페이지네이션 `useEffect` 에러 가드 누락으로 페이지 로드 실패 시 `fetchNextPage()` 무한 요청 폭주
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`paginationGuard.ts`](../../../src/utils/paginationGuard.ts#L1-L76), [`GalleryLoaderRow.tsx`](../../../src/components/gallery/GalleryLoaderRow.tsx#L1-L82), [`GalleryStatusViews.tsx`](../../../src/components/gallery/GalleryStatusViews.tsx#L1-L114), [`PhotoGallery.tsx`](../../../src/components/PhotoGallery.tsx#L18-L249), [`paginationGuard.test.mjs`](../../../tests/frontend/paginationGuard.test.mjs#L1-L464)
  - **원인 및 조치**: `PhotoGallery`의 `useInfiniteQuery`에서 `isFetchNextPageError`를 추출하지 않고 자동 페이지네이션 `useEffect`가 `lastItem.index >= rowCount - 1 && hasNextPage && !isFetchingNextPage`만 검사하여, 1페이지 이후 `fetchNextPage()` 실패 시 `status === 'error'`와 `isFetchNextPageError === true`로 전이된 상태에서도 `hasNextPage === true` 및 가상 스크롤 센티넬 행 잔존으로 `fetchNextPage()` 무한 루프가 발생하던 결함을 확인함. 순수 판정 유틸 [`paginationGuard.ts`](../../../src/utils/paginationGuard.ts#L1-L76)에 `shouldAutoFetchNextPage`(`status === 'success' && !isFetchNextPageError` 선행 가드), `shouldShowFullPageGalleryError`(초기/빈 결과 오류만 전체 오류 화면으로 분리해 기로드 사진 보존), `resolveGalleryLoaderState`를 신설하고, [`GalleryLoaderRow.tsx`](../../../src/components/gallery/GalleryLoaderRow.tsx#L1-L82)와 [`GalleryStatusViews.tsx`](../../../src/components/gallery/GalleryStatusViews.tsx#L1-L114)로 수동 `다시 시도` UI를 분리해 [`PhotoGallery.tsx`](../../../src/components/PhotoGallery.tsx#L1-L249)가 249줄·얕은 중첩을 유지하며 실패 후 무한 루프를 차단하고 수동 재시도 성공 시에만 자동 페이지네이션을 재개하도록 교정함.
  - **회귀 테스트 결과**: `node --test tests/frontend/paginationGuard.test.mjs` (`5 passed`, `TC-SRC-20.1~5` Red ➔ Green 포함), `node --test tests/frontend/*.test.mjs` (`70 passed`), `npx tsc --noEmit && npm run build` (`PASS`)

### [DEFECT-14] `GET /api/photos`·`POST /api/search`·`/similar` 및 `SearchFilter.iso_min/max` 64비트 정수 상한 미검증 `OverflowError` 500 크래시
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`schemas.py`](../../../backend/app/schemas.py#L6-L141), [`photos.py`](../../../backend/app/api/photos.py#L10-L125), [`searchFilters.ts`](../../../src/utils/searchFilters.ts#L1-L97), [`FilterRangeInput.tsx`](../../../src/components/filter/FilterRangeInput.tsx#L3-L61), [`SearchFilterMenu.tsx`](../../../src/components/SearchFilterMenu.tsx#L4-L170), [`test_api_search.py`](../../../backend/tests/test_api_search.py#L975-L1041), [`test_backend_hardening.py`](../../../backend/tests/test_backend_hardening.py#L3296-L3300), [`searchFilters.test.mjs`](../../../tests/frontend/searchFilters.test.mjs#L94-L160)
  - **원인 및 조치**: `get_photos`의 `limit`/`offset`이 무검증 `int`였고 `SearchRequest`/`SimilarSearchRequest.offset`과 `SearchFilter.iso_min`/`iso_max`에 상한이 없어 `2^63-1` 초과 정수(`99999999999999999999`) 전달 시 SQLite `OverflowError` 500 크래시가 발생하며, `SearchFilterMenu.tsx`도 비정수·음수·초과 ISO 값을 그대로 전송하던 결함을 확인함. `schemas.py`에 `MAX_PAGINATION_LIMIT = 500`, `MAX_SQLITE_INT32 = 2_147_483_647`을 정의해 `SearchFilter.iso_min`/`iso_max`(`0..2_147_483_647`)와 `SearchRequest`/`SimilarSearchRequest.offset`(`0..2_147_483_647`)을 제한하고, `photos.py` `get_photos`에 `Query(default=50, ge=1, le=500)`·`Query(default=0, ge=0, le=2_147_483_647)`를 적용해 API 경계에서 HTTP `422`로 차단함(`TC-IDX-19` `GET /api/photos?limit=0` 단언을 `422` + `PhotoRepository.list_photos == []` 계약에 맞게 갱신). 프론트엔드는 `searchFilters.ts`에 `MAX_ISO_FILTER_VALUE`, `clampIsoFilterValue`, `parseNumericFilterInput`, `parseIsoFilterInput`, `normalizeIsoFilterRange`를 신설하고 `FilterRangeInput`·`SearchFilterMenu`에 연동해 ISO 입력의 정수 절사·음수/초과 클램핑(`0..2_147_483_647`)·역전 범위(`iso_min > iso_max`) 정규화를 적용함.
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`234 passed`), `node --test tests/frontend/*.test.mjs` (`73 passed`, `TC-SRC-21` 3종 포함), `npx tsc --noEmit && npm run build` (`PASS`)

---

## 🧐 4. 코드 품질 감사 리포트 (Audit & Refactoring Logs)

### [REFACTOR-01] `SearchService` 모델 미설치 시 SQLite 폴백 방어, `search.py` 표준 로깅 전환 및 상세 패널 유사 사진(`similar:`) 버튼 연결
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`search_service.py`](../../../backend/app/services/search_service.py#L20-L115), [`search.py`](../../../backend/app/api/search.py#L1-L48), [`useAppStore.ts`](../../../src/store/useAppStore.ts#L119-L124), [`PhotoGallery.tsx`](../../../src/components/PhotoGallery.tsx#L21-L26), [`DetailPanel.tsx`](../../../src/components/DetailPanel.tsx#L148-L167), [`test_api_search.py`](../../../backend/tests/test_api_search.py#L1-L157)
  - **원인 및 조치**: `SearchService`에서 임베딩 추출(`_extract_query_embedding_sync`), 검색 한도 계산(`_compute_search_limit`), 벡터 질의(`_query_vector_ids`), 후보 결합(`_resolve_query_candidate_ids`)을 SRP 헬퍼로 분리해 모든 메서드를 `<=26줄`·`중첩<=2`로 경량화하고, SigLIP 2 미설치/로딩/추론 예외 시 `logger.warning` 기록 후 500 에러 없이 SQLite `text_search_ids` + EXIF 결과로 정상 폴백(`200 OK`)하도록 교정함. `search.py`의 `traceback.print_exc()`를 `logger.exception(...)`으로 전환하고, `useAppStore.findSimilarPhotos` 원자적 액션(`similar:${photo.id}` 설정 + 필터 초기화 + `'gallery'` 탭 전환 + 패널 닫기)·`PhotoGallery` `similar:` 즉시 디바운스 우회 및 `DetailPanel` `[유사한 무드 사진 찾기]` 버튼을 연결함.
  - **회귀 테스트 결과**: `./venv/bin/pytest backend/tests/test_api_search.py backend/tests/test_concurrency_hardening.py -v` (`15 passed`), `./venv/bin/pytest backend/tests/ -q` (`154 passed`), `npx tsc --noEmit && npm run build` (`PASS`)
