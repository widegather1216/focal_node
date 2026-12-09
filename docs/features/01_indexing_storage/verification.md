> 🧭 [Master Hub](../../README.md) / [01_indexing_storage](./README.md) / **QA** · [Arch](./architecture.md) · [Spec](./spec.md) · [ADR](./decisions.md)

# 🧪 [01_indexing_storage] Verification & Ticket Logs

- **검증 상태**: `🛠️ Implementing (DEFECT-01~24 전수 해결)`
- **인수 조건 통과율**: `27 / 30 (90%)`
- **미해결 티켓**: `🚨 DEFECT: 0건` | `🧐 REFACTOR: 0건`

---

## 🎯 1. Given-When-Then 인수 조건 (Acceptance Criteria)

### AC 1. 폴더 연동 및 1단계 백그라운드 인덱싱 `[As-Is]`
* **Given:** 사용자가 JPEG 및 RAW(ARW, CR3, NEF)가 포함된 로컬 폴더를 등록했을 때,
* **When:** 백그라운드 인덱싱 파이프라인이 실행되면,
* **Then:**
  1. 각 파일의 SHA-256 해시가 SQLite `images.id`와 ChromaDB `photo_embeddings` ID로 원자적으로 등록되어야 한다.
  2. Thumbnail Cache 디렉토리에 360px sRGB JPEG가 생성되어야 한다.
  3. 이벤트 루프 블로킹 없이 `GET /api/index/status` 폴링으로 진행률(0~100%)이 조회되어야 한다.

### AC 2. 비파괴적 스마트 오프라인 관리 `[To-Be]`
* **Given:** 외장 드라이브의 사진이 인덱싱된 상태에서,
* **When:** 외장 드라이브가 언마운트된 후 동기화(`/api/index/sync`)가 실행되면,
* **Then:**
  1. DB에서 레코드가 삭제되지 않고 `images.is_offline = True`로 갱신되어야 한다.
  2. 갤러리에서 캐시된 360px 썸네일이 유지되며 `[Offline]` 배지가 표시되어야 한다.

### AC 3. SHA-256 기반 파일 이동·이름 변경 자동 재연결 (`Relocation`) `[To-Be]`
* **Given:** 즐겨찾기(`is_favorite=True`)와 AI 비평(`critique`)이 저장된 사진 파일을 Finder에서 이름을 변경하거나 하위 폴더로 이동했을 때,
* **When:** 폴더 동기화(`/api/index/sync`)가 실행되면,
* **Then:**
  1. 동일 SHA-256 해시를 감지하여 AI 재추론 없이 `file_path`, `parent_dir`, `file_name`만 새 경로로 In-place 업데이트되어야 한다.
  2. 기존 즐겨찾기, 수동 편집 태그(`is_user_edited`), AI 비평 데이터가 유실 없이 100% 보존되어야 한다.

### AC 4. 2-Pass 점진적 인덱싱 (Fast Preview ➔ AI Enrichment) `[To-Be]`
* **Given:** 사용자가 신규 사진 폴더를 등록했을 때,
* **When:** 인덱싱이 시작되면,
* **Then:**
  1. **Pass 1 (`fast_preview`)**에서 해시·EXIF·360px 썸네일이 먼저 커밋되어 AI 추론 완료 전에도 갤러리 열람 및 EXIF 필터링이 즉시 가능해야 한다.
  2. 이어서 **Pass 2 (`ai_enrichment`)**가 백그라운드에서 순차적으로 SigLIP 2 임베딩과 Gemma 4 캡션/태그를 채워 넣어야 한다.

---

## 🧪 2. 테스트 시나리오 매트릭스 (Test Matrix)

| ID | 구분 | 시나리오 요약 | 관련 AC | 검증 결과 (`⏳` / `PASS` / `FAIL`) | 비고 (티켓·테스트 링크) |
| :--- | :---: | :--- | :---: | :---: | :--- |
| `TC-IDX-01` | Happy | 대용량 폴더 1단계 인덱싱 (500장 폴더 등록 ➔ 해시/EXIF/360px 캐시 및 임베딩 저장) | `AC-01` | `PASS` | - |
| `TC-IDX-02` | Boundary | 동시 RAW 디코딩 부하 제어 (10개 원본 RAW 동시 요청 시 세마포어 3 동작으로 OOM 방지) | `AC-01` | `PASS` | - |
| `TC-IDX-03` | Negative | 손상된 RAW 파일 스캔 (0바이트 손상 ARW 파일 스킵/폴백으로 파이프라인 중단 방지) | `AC-01` | `PASS` | - |
| `TC-IDX-04` | Negative | 외장 드라이브 언마운트 시 비파괴 보존 (레코드 유지 + `is_offline=True` 배지 표시) | `AC-02` | `⏳ Pending` | `[To-Be]` |
| `TC-IDX-05` | Happy | SHA-256 기반 파일 이름 변경/이동 재연결 (AI 재추론 없이 경로 갱신 및 비평 보존) | `AC-03` | `⏳ Pending` | `[To-Be]` |
| `TC-IDX-06` | Happy | 2-Pass 점진적 인덱싱 (Pass 1 직후 썸네일/EXIF 즉시 노출 후 Pass 2 보강) | `AC-04` | `⏳ Pending` | `[To-Be]` |
| `TC-IDX-07` | Boundary | ChromaDB 임베딩 조회 `ndarray` 불리언 예외 방지 (`get_embedding_by_id` list 반환) | `-` | `PASS` | Fixed in `DEFECT-01` |
| `TC-IDX-08` | Boundary | ChromaDB 삭제 실패 시 보상 트랜잭션 롤백 (SQLite 삭제 취소 및 예외 재전파) | `-` | `PASS` | Fixed in `DEFECT-02` |
| `TC-IDX-09` | Boundary | 인덱싱/동기화 동시 호출 시 TOCTOU 방지 (단일 태스크 선점 및 벡터 소실 차단) | `-` | `PASS` | Fixed in `DEFECT-03` |
| `TC-IDX-10` | Negative | 배치 커밋 실패 시 에러 전파 및 거짓 완료 차단 (`_commit_batch_with_retry` 3회 실패 시 `error`) | `-` | `PASS` | Fixed in `DEFECT-04` |
| `TC-IDX-11` | Boundary | 수정 파일 재인덱싱 중단 시 기존 레코드 보존 (신규 커밋 전 구 레코드 조기 삭제 차단) | `-` | `PASS` | Fixed in `DEFECT-05` |
| `TC-IDX-12` | Boundary | macOS NFD/NFC 한글 폴더 사진 오삭제 방지 (한글 폴더 동기화 시 좀비 오판 차단) | `-` | `PASS` | Fixed in `DEFECT-06` |
| `TC-IDX-13` | Negative | ExifRead 빈 리스트(`values=[]`) 파싱 안정성 (`IndexError` 방지 및 나머지 EXIF 보존) | `-` | `PASS` | Fixed in `DEFECT-07` |
| `TC-IDX-14` | Boundary | 비동기 미디어 라우트 내 동기 DB I/O 격리 (이벤트 루프 동결 방지) | `AC-01` | `PASS` | Fixed in `DEFECT-08` |
| `TC-IDX-15` | Boundary | `IndexingStateManager` 크로스 스레드 루프 바인딩 (`call_soon_threadsafe` 안전 전달) | `-` | `PASS` | Fixed in `DEFECT-09` |
| `TC-IDX-16` | Negative | 사진 내보내기 실패 시 에러 보존 및 UI 피드백 (허위 녹색 완료 차단 및 실패 안내) | `-` | `PASS` | Fixed in `DEFECT-10` |
| `TC-IDX-17` | Security | 폴더 삭제 시 미등록 상위 경로 재귀 삭제 차단 (`DELETE /api/folders?path=/` 거부) | `-` | `PASS` | Fixed in `DEFECT-11` |
| `TC-IDX-18` | Boundary | 인덱싱 취소 직후 폴더 삭제 및 재시작 동시성 격리 (인플라이트 워커 드레인 후 해제) | `-` | `PASS` | Fixed in `DEFECT-12` |
| `TC-IDX-19` | Happy | 폴더 필터 조회 시 하위 디렉터리 및 NFD/NFC 정규화 (`list_photos` 하위·한글 경로 정상 조회) | `AC-01` | `PASS` | Fixed in `DEFECT-13` |
| `TC-IDX-20` | Boundary | 단일 사진 재분석 캐시 동기화 및 사진 전환 격리 (`photoDetail` 즉시 갱신 및 버퍼 오염 차단) | `-` | `PASS` | Fixed in `DEFECT-14` |
| `TC-IDX-21` | Boundary | 상세 패널/갤러리 즐겨찾기 토글 양방향 캐시 동기화 (`photos`/`photoDetail` 서버 상태 일치) | `-` | `PASS` | Fixed in `DEFECT-15` |
| `TC-IDX-22` | Boundary | 내보내기 중 전체 선택 해제 시 피드백 누수 차단 (요청 abort 및 이전 배너 잔류 차단) | `-` | `PASS` | Fixed in `DEFECT-16` |
| `TC-IDX-23` | Boundary | 초장축 세로 파노라마 썸네일 JPEG 65,500px 상한 방어 (`10x5000`/`100x20000` `OSError` 차단) | `AC-01` | `PASS` | Fixed in `DEFECT-17` |
| `TC-IDX-24` | Boundary | `start_indexing`/`sync_database` `run_id` 원자적 반환 및 동일 `run_id` 동시 실행 차단 | `AC-01` | `PASS (Fixed in DEFECT-18)` | [`test_backend_hardening.py :: test_tc_idx_24`](../../../backend/tests/test_backend_hardening.py#L3376-L3571) |
| `TC-IDX-25` | Negative | 백그라운드 인덱싱 파일 전량 실패 시 `status="error"` 전파 및 실패 썸네일 고아 정리 | `AC-01` | `PASS (Fixed in DEFECT-19)` | [`test_backend_hardening.py :: test_tc_idx_25`](../../../backend/tests/test_backend_hardening.py#L3571-L3738) |
| `TC-IDX-26` | Boundary | 멀티 스토어 삭제(`purge_photo_records_batch`, `delete_and_commit`) SQLite 커밋 확정 후 ChromaDB/썸네일 정리 | `-` | `PASS (Fixed in DEFECT-20)` | [`test_backend_hardening.py :: test_tc_idx_26`](../../../backend/tests/test_backend_hardening.py#L3770-L3962) |
| `TC-IDX-27` | Security | `POST /api/photos/export` 댕글링 심볼릭 링크 경로 탈출 차단 및 대상 폴더 검증 | `-` | `PASS (Fixed in DEFECT-21)` | [`test_backend_hardening.py :: test_tc_idx_27`](../../../backend/tests/test_backend_hardening.py#L3965-L4192) |
| `TC-IDX-28` | Negative | `POST /api/index/start` 빈 문자열·상대 경로·NUL 바이트 `400 Bad Request` 거부 | `AC-01` | `PASS (Fixed in DEFECT-22)` | [`test_backend_hardening.py :: test_tc_idx_28`](../../../backend/tests/test_backend_hardening.py#L4184-L4307) |
| `TC-IDX-29` | Boundary | 폴더 삭제 시 `critique_status_manager`·`['critiques']`/`['photoDetail']`·Zustand 선택/중첩 `selectedFolder` 일괄 정리 | `-` | `PASS (Fixed in DEFECT-23)` | [`test_backend_hardening.py :: test_tc_idx_29`](../../../backend/tests/test_backend_hardening.py#L4309-L4446) · [`folderDeletion.test.mjs`](../../../tests/frontend/folderDeletion.test.mjs) |
| `TC-IDX-30` | Boundary | 중복 해시 덮어쓰기 구 레코드 정리 및 `belongs_to_any_folder` 리프 심볼릭 링크 비확장(`GOTCHA-06`) 준수 | `-` | `PASS (Fixed in DEFECT-24)` | [`test_backend_hardening.py :: test_tc_idx_30`](../../../backend/tests/test_backend_hardening.py#L4449-L4722) |

---

## 🚨 3. 결함 리포트 (Defect Logs)

### [DEFECT-01] `VectorRepository.get_embedding_by_id`의 NumPy array 불리언 평가로 인한 100% `ValueError` 크래시
- **현재 상태**: 🟢 RESOLVED — Guard Clause 및 `.tolist()` 변환으로 ndarray 불리언 크래시 해소 (`TC-IDX-07`) | 회귀: PASS (133 passed)

### [DEFECT-02] `VectorRepository.delete`의 예외 삼킴으로 인한 보상 트랜잭션 무력화 및 좀비 벡터 영구 잔류
- **현재 상태**: 🟢 RESOLVED — `collection.delete` 실패 시 `logger.error` 후 `raise` 재전파로 보상 트랜잭션 롤백 보장 (`TC-IDX-08`) | 회귀: PASS (134 passed)

### [DEFECT-03] `start_indexing` / `sync_database` TOCTOU 동시성 레이스로 인한 중복 인덱서 실행 및 ChromaDB 벡터 영구 소실
- **현재 상태**: 🟢 RESOLVED — `IndexingStateManager.try_start_indexing()` 원자적 상태 선점 및 `initialize_background_run()` 적용 (`TC-IDX-09`) | 회귀: PASS (135 passed)

### [DEFECT-04] `_commit_batch_with_retry` 3회 실패 시 예외 삼킴으로 인한 대규모 사진 유실 및 거짓 정상 완료 위장
- **현재 상태**: 🟢 RESOLVED — 배치 커밋 예외 재전파, `run_id` 세대 격리, `status="error"` 전이 및 Tauri/UI 에러 전용 표시 연동 (`TC-IDX-10`) | 회귀: PASS (136 passed)

### [DEFECT-05] `index_single_file_sync`의 선행 삭제(Delete-Before-Commit)로 인한 수정 파일 재인덱싱 취소/실패 시 데이터 영구 증발
- **현재 상태**: 🟢 RESOLVED — 선행 삭제 제거 후 `_save_photos_atomic_internal` 내 미커밋 선삭제+`flush` 및 post-commit 아티팩트 격리 정리 (`TC-IDX-11`) | 회귀: PASS (137 passed)

### [DEFECT-06] macOS 유니코드 정규화(NFD vs NFC) 불일치로 인한 `_identify_zombie_photo_ids`의 한글 폴더 사진 전량 오삭제
- **현재 상태**: 🟢 RESOLVED — `_normalize_path_for_comparison`·`_to_folder_prefix_pair`·`_belongs_to_any_folder` NFC 일원화 (`TC-IDX-12`) | 회귀: PASS (138 passed)

### [DEFECT-07] `_get_tag_val`의 `tag.values == []` 빈 리스트 `IndexError`로 인한 EXIF 메타데이터 파싱 전면 중단
- **현재 상태**: 🟢 RESOLVED — `_unwrap_tag_values`/`_parse_positive_float`/`_parse_int` 도입으로 빈 IFD·0분모 방어 (`TC-IDX-13`) | 회귀: PASS (139 passed)

### [DEFECT-08] `photos.py` 비동기 엔드포인트 내 동기 DB I/O 호출로 인한 FastAPI 단일 비동기 이벤트 루프 동결
- **현재 상태**: 🟢 RESOLVED — `asyncio.to_thread` 독립 세션 격리 및 `WeakKeyDictionary` 루프별 세마포어 적용 (`TC-IDX-14`) | 회귀: PASS (142 passed)

### [DEFECT-09] `IndexingStateManager._pause_loop` 영구 `None` 고착으로 인한 크로스 스레드 `call_soon_threadsafe` 누락 및 이벤트 루프 블로킹
- **현재 상태**: 🟢 RESOLVED — `RLock` 기반 `_ThreadSafeAsyncEvent` 및 다중 루프 `(waiter_loop, waiter_future)` 안전 기상 도입 (`TC-IDX-15`) | 회귀: PASS (146 passed)

### [DEFECT-10] `ActionBar.tsx`의 사진 내보내기 실패 시 "0장 완료" 녹색 체크 허위 표시 및 선택 강제 해제
- **현재 상태**: 🟢 RESOLVED — 백엔드 `failed`/`partial`/`error` SSE 계약 및 `exportStream.ts`·`ActionBar` 상태 머신 연동 (`TC-IDX-16`) | 회귀: PASS (148 passed)

### [DEFECT-11] `DELETE /api/folders`의 등록 여부 미검증으로 인한 상위 경로 전달 시 전체 사진/폴더 재귀적 강제 삭제
- **현재 상태**: 🟢 RESOLVED — 등록 폴더 정확 일치·리프 심볼릭 링크 비확장·활성 인덱싱 409 차단 및 UI 에러 전파 (`TC-IDX-17`) | 회귀: PASS (151 passed)

### [DEFECT-12] 인덱싱 취소(`cancel()`) 직후 인플라이트 워커 스레드 종료 전 조기 상태 해제로 인한 좀비 사진 잔류 및 중복 인덱서 실행
- **현재 상태**: 🟢 RESOLVED — `_in_flight_run_id`·`'cancelling'` 드레인 및 `folder_manager` 상호 배제 적용 완료 (`TC-IDX-18`) | 회귀: PASS

### [DEFECT-13] `PhotoRepository.list_photos`의 `parent_dir ==` 정확 일치 필터로 인한 하위 폴더 및 macOS NFD 경로 사진 전면 누락
- **현재 상태**: 🟢 RESOLVED — `utils/path.py` 리프 심볼릭 링크 비확장 NFC/slash-bounded 필터 적용 완료 (`TC-IDX-19`) | 회귀: PASS

### [DEFECT-14] `usePhotoDetail.handleReindex`의 React Query `photoDetail` 캐시 미갱신 및 사진 전환 시 타 사진 편집 버퍼 오염
- **현재 상태**: 🟢 RESOLVED — `photoReindex.ts` 캐시 동기화 및 사진별 상태 격리 적용 완료 (`TC-IDX-20`) | 회귀: PASS

### [DEFECT-15] `useToggleFavoriteMutation`의 `selectedFolder=null` 하드코딩 및 `photoDetail` 캐시 미동기화로 인한 하트 상태 불일치
- **현재 상태**: 🟢 RESOLVED — `photoFavorite.ts` 사진별 직렬화 큐 및 양방향 캐시 동기화 적용 완료 (`TC-IDX-21`) | 회귀: PASS

### [DEFECT-16] 내보내기 진행 중 전체 선택 해제 시 `usePhotoExport`의 완료/실패 피드백이 이후 새 선택에 잔류
- **현재 상태**: 🟢 RESOLVED — `photoExport.ts` 컨트롤러 및 `exportStream.ts` `AbortSignal` 전파 적용 완료 (`TC-IDX-22`) | 회귀: PASS

### [DEFECT-17] `_resize_image_to_jpeg_bytes`의 세로 초장축 이미지 JPEG 65,500px 한계 초과 `OSError` 크래시
- **현재 상태**: 🟢 RESOLVED — `MAX_JPEG_DIMENSION = 65500`/`MAX_THUMBNAIL_HEIGHT = 4096` 상한 및 `RGB` 정규화 적용 완료 (`TC-IDX-23`) | 회귀: PASS

### [DEFECT-18] `start_indexing`/`sync_database` `run_id` TOCTOU 탈취 및 동일 `run_id` 중복 실행 허용으로 인한 상호배제 붕괴
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`indexing_state.py :: try_start_indexing_run, _resolve_active_run_id_locked`](../../../backend/app/services/indexing_state.py#L402-L448), [`indexing.py :: start_indexing, sync_database`](../../../backend/app/api/indexing.py#L15-L77)
  - **원인 및 조치**: `IndexingStateManager`에 단일 `self._lock` 임계구역 안에서 `run_id`를 원자적으로 할당·반환하는 `try_start_indexing_run() -> Optional[int]`을 신설(기존 `try_start_indexing() -> bool` 하위 호환 유지)하고 `start_indexing`/`sync_database`가 이를 사용하도록 교정해 `current_run_id` 분리 조회 TOCTOU 탈취를 제거함. 또한 `_resolve_active_run_id_locked` 가드를 `if track_execution and self._in_flight_run_id is not None:`로 강화해 동일 `run_id` 중복 태스크 동시 진입 및 조기 `_in_flight_run_id` 해제에 따른 폴더 삭제 상호배제 붕괴를 차단함.
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/test_backend_hardening.py -k test_tc_idx_24` & `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests` (`226 passed`)

### [DEFECT-19] 백그라운드 인덱싱 파일 전량 실패 시 거짓 완료(`status="idle"`, `indexing-completed`) 위장 및 썸네일 고아 잔존
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`pipeline.py :: ThumbnailStep, IndexingPipeline.run`](../../../backend/app/services/pipeline.py#L62-L182), [`indexing_service.py :: _ChunkRunStats, _process_indexing_chunk, _execute_indexing_chunks`](../../../backend/app/services/indexing_service.py#L442-L689)
  - **원인 및 조치**: `_ChunkRunStats`와 `_LAST_FILE_ERROR_CTX`를 도입해 런 전체의 성공/스킵 건수 대 실패 건수 및 단일 라인 오류 메시지를 집계하고, 성공/스킵 없이 전량 실패 시(`error_count > 0 and non_error_count == 0`, 미취소) `status="error"`와 `[Indexer] Background indexing failed [run=...]`을 전파하도록 교정함. 또한 `PipelineContext.created_thumbnail_path`로 해당 실행이 신규 생성한 썸네일만 추적하여 `AIInferenceStep`·후속 단계 실패/취소 및 미커밋 청크 중단·배치 커밋 실패 시 고아 썸네일을 즉시 정리(기존 썸네일은 보존)함.
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/test_backend_hardening.py -k test_tc_idx_25` & `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`227 passed`)

### [DEFECT-20] 멀티 스토어 비원자적 삭제: SQLite `commit()` 전 ChromaDB·썸네일 선삭제 및 보상 롤백 누락
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`atomic_transaction.py :: CompensatingTransactionManager.delete_and_commit`](../../../backend/app/repositories/atomic_transaction.py#L62-L87), [`folder_manager.py :: cleanup_deleted_photo_artifacts, purge_photo_records_batch, cleanup_zombie_records, execute_folder_deletion`](../../../backend/app/services/folder_manager.py#L56-L349)
  - **원인 및 조치**: `CompensatingTransactionManager.delete_and_commit`이 SQLite `db.commit()`을 먼저 확정하고 실패 시 `db.rollback()` 후 재전파하여 ChromaDB 벡터를 보존하도록 교정했으며, 커밋 이후 ChromaDB 삭제 실패는 롤백 없이 로깅·격리(`return False`)하도록 분리함. 또한 `folder_manager.py`에 `cleanup_deleted_photo_artifacts`를 신설하고 `purge_photo_records_batch(..., commit=True)`·`cleanup_zombie_records`·`execute_folder_deletion`(폴더 삭제 슬롯 해제 전 커밋 후 정리)에서 SQLite 커밋 성공 후에만 ChromaDB 및 디스크 썸네일(개별 `OSError` 격리)을 정리하도록 일원화함.
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/test_backend_hardening.py backend/tests/test_concurrency_hardening.py -k "test_tc_idx_26 or test_tc_idx_08 or test_atomic_transaction_delete_and_commit_order or test_indexing_service_deletion_order"` (`7 passed`) & `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`228 passed`)

### [DEFECT-21] `POST /api/photos/export` 댕글링 심볼릭 링크 경로 탈출 쓰기 및 `destination_folder` 무검증
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`path.py :: is_blocked_system_directory, validate_export_destination_dir, sanitize_export_filename`](../../../backend/app/utils/path.py#L53-L126), [`photos.py :: _prepare_export_items_sync, _resolve_unique_dest_path, _open_unique_export_target, _copy_export_file_sync`](../../../backend/app/api/photos.py#L88-L314)
  - **원인 및 조치**: `utils/path.py`에 `validate_export_destination_dir`(공백/NUL/상대경로/`.·..` 트래버설/리프 심볼릭 링크 차단 후 `os.path.realpath` 검증 및 루트·시스템·`.app` 번들 경로 거부)와 `sanitize_export_filename`(경로 구분자/제어문자/`""`/`.`/`..` 거부 및 `os.path.basename` 일치 검증)을 신설함. `photos.py` `_resolve_unique_dest_path`를 `os.path.lexists`로 교체해 댕글링 심볼릭 링크 충돌 회피를 보장하고, `_open_unique_export_target` 및 `_write_export_fd_from_source`에 `os.open(..., os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW)` 원자적 생성·`fd` 기반 메타데이터 보존(`flush` 후 `chmod`/`utime`)·실패 시 부분 파일 정리를 적용해 TOCTOU 덮어쓰기 및 심볼릭 링크 탈출을 원천 차단함.
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/test_backend_hardening.py -k "tc_idx_27 or tc_idx_16 or tc_idx_14" -q` (`6 passed`) & `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`229 passed`)

### [DEFECT-22] `POST /api/index/start` 빈 문자열·상대 경로·NUL 바이트 무검증으로 CWD 오등록 및 삭제 불가 레코드 삽입
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`path.py :: validate_index_folder_path`](../../../backend/app/utils/path.py#L129-L143), [`indexing.py :: _validate_and_normalize_folder_paths, _register_indexed_folders, start_indexing, sync_database`](../../../backend/app/api/indexing.py#L19-L88)
  - **원인 및 조치**: `utils/path.py`에 `validate_index_folder_path`를 신설해 공백/빈 문자열, `\x00` NUL 바이트, 상대 경로, `.`/`..` 트래버설 세그먼트, 미존재 경로, 일반 파일 및 끊긴/파일 심볼릭 링크를 `ValueError`로 차단하고, 유효 디렉터리 및 유효 리프 심볼릭 링크 디렉터리(`GOTCHA-06`)는 `resolve_path_without_leaf_symlink` + NFC 정규화(`os.path.isdir` 모킹 호환 유지)로 처리함. `api/indexing.py` `start_indexing`에서 `try_start_indexing_run()` 호출 전 `_validate_and_normalize_folder_paths`로 전체 `folder_paths`를 선검증·중복 제거하여 무효 입력 시 런 선점·DB 삽입 없이 `400 Bad Request`를 반환하도록 교정하고, `sync_database`도 `resolve_path_without_leaf_symlink`로 정규화를 일원화함.
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/test_backend_hardening.py -k test_tc_idx_28 -q` (`1 passed`) & `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`230 passed`)

### [DEFECT-23] 폴더 삭제 시 `critique_status_manager`·React Query(`['critiques']`/`['photoDetail']`)·Zustand 선택/중첩 `selectedFolder` 좀비 잔존
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`folder_manager.py :: _clear_critique_statuses, cleanup_deleted_photo_artifacts, purge_photo_records_batch, delete_photo_atomic_sync`](../../../backend/app/services/folder_manager.py#L56-L132), [`critique_status.py :: _reset_locked, clear`](../../../backend/app/services/critique_status.py#L259-L287), [`folderDeletion.ts :: isSameOrNestedFolderPath, applyFolderDeletionToStoreState, executeFolderRemoval`](../../../src/utils/folderDeletion.ts), [`useAppStore.ts :: removeFolder`](../../../src/store/useAppStore.ts#L293-L304), [`FolderList.tsx`](../../../src/components/sidebar/FolderList.tsx#L132-L143)
  - **원인 및 조치**: 백엔드 `cleanup_deleted_photo_artifacts` 및 `delete_photo_atomic_sync`의 SQLite 커밋 이후 경로에 `_clear_critique_statuses`를 추가해 삭제된 모든 `photo_ids`의 인메모리 `critique_status_manager`를 초기화(미등록 ID 조기 반환으로 타 사진 활성 실행 보존)하고 `purge_photo_records_batch`에서 자식 테이블(`AIAnalysis`·`ImageMetadata`) 선삭제를 보강함. 프론트엔드는 `folderDeletion.ts`에 NFC·말단 슬래시·디렉터리 경계(`/a2` 오탐 차단) 기반 `isSameOrNestedFolderPath`와 `applyFolderDeletionToStoreState`·`executeFolderRemoval`을 분리해 `useAppStore.removeFolder`에서 `selectedPhotoId`·`selectedPhotoIds`·`isFullscreenOpen`·`fullscreenPhotoId`·`critiqueDocumentPhotoId` 및 하위 폴더 목록을 정리하고, `FolderList.tsx`가 중첩 `selectedFolder` 초기화와 `['photoDetail']` 제거 + `['photos']`·`['analyticsStats']`·`['critiques']` 무효화를 수행하도록 교정함.
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`231 passed`), `node --test tests/frontend/*.test.mjs` (`65 passed`), `npx tsc --noEmit && npm run build` (`PASS`)

### [DEFECT-24] 중복 해시 덮어쓰기 시 구 레코드 영구 잔존 및 `belongs_to_any_folder`의 `GOTCHA-06` 위반
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`indexing_service.py :: _cleanup_superseded_photo, _resolve_hash_conflict, index_single_file_sync`](../../../backend/app/services/indexing_service.py#L244-L335), [`folder_manager.py :: normalize_path_for_comparison, to_folder_prefix_pair, _matches_folder_prefix, belongs_to_any_folder`](../../../backend/app/services/folder_manager.py#L132-L171)
  - **원인 및 조치**: `_resolve_hash_conflict`에 `superseded_image_id` 인자와 `_cleanup_superseded_photo`를 추가해 수정된 파일의 새 해시가 타 경로 기존 레코드(`HASH_B`)와 충돌해 `"skipped_duplicate_hash"`로 분기될 때 `superseded_image_id != image_id`인 구 `OLD_HASH_A`를 `purge_photo_records_batch(..., commit=True)`로 SQLite 커밋 선행 확정 후 ChromaDB·썸네일·비평 상태까지 원자적으로 정리(커밋 실패 시 롤백 및 아티팩트 보존, 타겟 `HASH_B` 비침범)하도록 교정함. 또한 `folder_manager.py`의 `normalize_path_for_comparison`·`to_folder_prefix_pair`·`belongs_to_any_folder`가 `os.path.realpath` 대신 `utils/path.py`의 `normalize_path_preserving_leaf_symlink`·`to_slash_bounded_prefix` 및 디렉터리(`parent_dir`, `os.path.dirname(file_path)`) 경계 비교를 사용하도록 일원화해 `GOTCHA-06` 리프 심볼릭 링크 비확장 규약을 복구함.
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/test_backend_hardening.py -k test_tc_idx_30 -v` (`2 passed`) & `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`233 passed`)

---

## 🧐 4. 코드 품질 감사 리포트 (Audit & Refactoring Logs)

### [REFACTOR-01] `PhotoMetadata` 프론트엔드 타입 필드 불일치 해소, 라우터 직접 DB 쿼리 캡슐화 및 캐시 예외 로깅
- **현재 상태**: 🟢 RESOLVED — `PhotoMetadata` 필드 통일, `PhotoRepository` 캡슐화, 썸네일 캐시 명시적 예외 처리 및 로깅 적용 완료 | 회귀: PASS (99 passed)

### [REFACTOR-02] `indexing_service.py`(819줄) 책임별 모듈 분리, `ActionBar.tsx`·`Sidebar.tsx` 300줄 이하 경량화 및 빈 `catch`/`any` 정리
- **현재 상태**: 🟢 RESOLVED — `folder_manager.py`·`photo_reindex.py`·`ActionBar`·`Sidebar` 분할 및 `any`/빈 `catch` 정리 완료 | 회귀: PASS (55 passed)
