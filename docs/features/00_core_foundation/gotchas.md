> 🧭 [Master Hub](../../README.md) / [00_core_foundation](./README.md) / **Gotchas** · [Arch](./architecture.md) · [Spec](./spec.md) · [QA](./verification.md) · [ADR](./decisions.md) · [Glossary](./glossary.md)

# ⚠️ [00_core_foundation] Project Gotchas & Runtime Invariants

### [GOTCHA-01] PyInstaller 6.21 macOS `.app` 번들 배치 및 `codesign` 충돌
- **트리거**: macOS `.app/Contents/MacOS/` 하위에 `--onedir` 바이너리를 두면 `--contents-directory`를 무시하고 `Contents/Frameworks/`를 참조하며, `_internal` 내 점(`.`) 포함 폴더가 `codesign`을 실패시킴.
- **불변식 규칙**: [`tauri.macos.conf.json`](../../../src-tauri/tauri.macos.conf.json)에서 `externalBin: []` 처리 후 `focal_node_backend`와 `_internal`을 `Contents/Resources/binaries/`에 정적 배치하고 `resolve_release_sidecar_path`로 실행한다.
- **출처**: [`verification.md #DEFECT-05`](./verification.md#defect-05)

### [GOTCHA-02] `huggingface_hub==1.21.0` 손상 로컬 캐시 포인터 단락
- **트리거**: `force_download=False`가 로컬 포인터 존재 시 단락 반환하고, `force_download=True`도 기존 일반 파일/구 etag 심볼릭 링크가 있으면 갱신하지 않음.
- **불변식 규칙**: 손상된 스냅샷 포인터/인덱스 파일을 선제거한 뒤 `force_download=True`로 재다운로드하며, `local_files_only=True`와 `force_download=True`를 절대 동시 전달하지 않는다.
- **출처**: [`verification.md #DEFECT-08`](./verification.md#defect-08)

### [GOTCHA-03] `chromadb==1.5.9` Self-Healing 캐시 오염 및 `ndarray` 진리값 평가
- **트리거**: 초기화 실패 시 `SharedSystemClient` 캐시에 잔존 `System`이 남아 `AttributeError: bindings`가 발생하고, `get(include=["embeddings"])`의 `numpy.ndarray`를 `if emb:`로 평가 시 `ValueError`가 발생함.
- **불변식 규칙**: Self-Healing 시 `_refcount_lock` 하에서 실패 경로의 `System`만 제거 후 락 밖에서 `stop()`하고, 임베딩 검사는 `emb is None or len(emb) == 0` 및 `.tolist()`를 사용한다.
- **출처**: [`verification.md #DEFECT-09`](./verification.md#defect-09) · [`01_indexing_storage/verification.md #DEFECT-01`](../01_indexing_storage/verification.md#defect-01)

### [GOTCHA-04] `GPU_LOCK -> self.lock` 단방향 락, 지연 언로드 및 Headless MPS 가드
- **트리거**: `active_requests > 0` 상태에서 `unload_model()`이 모델을 파괴하거나, 비-MPS/테스트 환경에서 `torch.mps.synchronize()` 호출 시 크래시/Segfault가 발생함.
- **불변식 규칙**: 락 순서는 항상 `GPU_LOCK -> self.lock`으로 유지하며, 활성 요청 중에는 `pending_unload = True`로 지연시키고, 캐시 정리는 반드시 `base_model.clear_mps_cache()`/`clear_mlx_cache()`를 사용한다.
- **출처**: [`verification.md #DEFECT-07`](./verification.md#defect-07) · [`03_ai_critique/verification.md #REFACTOR-08`](../03_ai_critique/verification.md#refactor-08)

### [GOTCHA-05] FastAPI `Depends(get_db)`와 `asyncio.to_thread` 취소 세션 경합
- **트리거**: 비동기 라우트의 `Depends(get_db)` 세션을 `asyncio.to_thread` 워커와 공유하면 `CancelledError` 시 이벤트 루프 `AsyncExitStack`의 `db.close()`와 워커 쿼리가 경합함.
- **불변식 규칙**: `asyncio.to_thread` 워커 내부에서 독립 `database.SessionLocal()`을 열고 닫으며, 라우트로는 ORM 객체 대신 평문 `dict`/tuple만 반환한다.
- **출처**: [`01_indexing_storage/verification.md #DEFECT-08`](../01_indexing_storage/verification.md#defect-08) · [`02_search_curation/verification.md #DEFECT-10`](../02_search_curation/verification.md#defect-10)

### [GOTCHA-06] macOS APFS NFD vs NFC 유니코드 경로 및 리프 심볼릭 링크 비확장
- **트리거**: macOS 파일시스템(NFD)과 UI/DB(NFC) 경로가 불일치하거나 `realpath`로 리프 심볼릭 링크를 확장하면 한글 폴더 사진 오삭제 또는 하위 폴더 누락이 발생함.
- **불변식 규칙**: 폴더 매칭/삭제/좀비 판정 전 경로에 공유 유틸 [`backend/app/utils/path.py`](../../../backend/app/utils/path.py)의 리프 심볼릭 링크 비확장 NFC 정규화 및 slash-bounded 접두어 비교를 사용한다.
- **출처**: [`01_indexing_storage/verification.md #DEFECT-06`](../01_indexing_storage/verification.md#defect-06) · [`#DEFECT-13`](../01_indexing_storage/verification.md#defect-13)

### [GOTCHA-07] SQLite 32,766 바인드 변수 상한 및 한글 태그 `ensure_ascii=False`
- **트리거**: 32,766개 초과 ID를 단일 `or_()`/`IN` 절에 바인딩 시 `OperationalError`가 발생하고, `json.dumps()` 기본값(`ensure_ascii=True`) 사용 시 한글 태그가 `\uXXXX`로 저장되어 `ILIKE` 검색이 실패함.
- **불변식 규칙**: 대량 ID 조회는 `CHROMA_ID_CHUNK_SIZE = 900` 청크 단위로 분할하고, `tags`/`aesthetic_tags` JSON 직렬화 시 항상 `ensure_ascii=False`를 강제한다.
- **출처**: [`02_search_curation/verification.md #DEFECT-02`](../02_search_curation/verification.md#defect-02) · [`#DEFECT-08`](../02_search_curation/verification.md#defect-08)

### [GOTCHA-08] SigLIP 2 `tokenizer.model_max_length(10^30)` vs `max_position_embeddings(64)`
- **트리거**: `SiglipProcessor` 호출 시 `truncation`과 `max_length`를 생략하면 64토큰 초과 한국어/장문 질의에서 시퀀스 길이 초과 `ValueError`가 발생함.
- **불변식 규칙**: 텍스트 임베딩 및 택소노미 계산 시 항상 `padding="max_length", truncation=True, max_length=64`를 명시한다.
- **출처**: [`02_search_curation/verification.md #DEFECT-01`](../02_search_curation/verification.md#defect-01)

### [GOTCHA-09] `transformers 5.x` `InternVLChatModel.chat()` `return_dict` 중복 인자 충돌
- **트리거**: `transformers 5.x` 환경에서 `InternVLChatModel.chat()`을 직접 호출하면 내부 `return_dict` 중복 전달로 100% `TypeError`가 발생함.
- **불변식 규칙**: 실제 `InternVLChatModel`에서는 `.chat()`을 우회하고 `extract_feature(pixel_values)`로 구성한 `inputs_embeds`를 `language_model.generate(...)`에 직접 전달한다.
- **출처**: [`03_ai_critique/verification.md #DEFECT-03`](../03_ai_critique/verification.md#defect-03)

### [GOTCHA-10] `@tanstack/virtual-core` 언마운트 `scrollOffset` 잔존 및 150ms `fallback` 타이머
- **트리거**: `Virtualizer.cleanup()`이 `scrollOffset`을 초기화하지 않고 150ms 스크롤 `fallback` 타이머를 취소하지 않아, 150ms 이내 쿼리/폴더 전환 시 `scrollOffset`이 부활해 0번 행이 누락됨.
- **불변식 규칙**: `PhotoGallery`는 `observeGalleryElementOffset`으로 `cleanup()` 후 타이머 콜백을 차단하고, `queryContextKey` 전환 및 컨테이너 마운트 시 `resetVirtualizerScrollPosition`을 실행한다.
- **출처**: [`02_search_curation/verification.md #DEFECT-11`](../02_search_curation/verification.md#defect-11) · [`#DEFECT-12`](../02_search_curation/verification.md#defect-12)

### [GOTCHA-11] Tauri v2 프로덕션 번들 `style-src` 자동 Nonce 주입에 의한 인라인 스타일 무효화
- **트리거**: Tauri v2 프로덕션 빌드 시 WebView CSP `style-src`에 자동 `'nonce-...'`가 추가되면 `'unsafe-inline'`이 브라우저에서 무시되어 인라인 스타일·PDF 캔버스 렌더링이 깨짐.
- **불변식 규칙**: [`src-tauri/tauri.conf.json`](../../../src-tauri/tauri.conf.json)에 엄격한 CSP와 함께 `"dangerousDisableAssetCspModification": ["style-src"]`를 반드시 병기한다.
- **출처**: [`verification.md #DEFECT-11`](./verification.md#defect-11)

### [GOTCHA-12] 공유 어댑터 팩토리 락 및 이벤트 루프 내 동기 팩토리 조회 금지
- **트리거**: 모델별 팩토리 락을 공유하거나 `__init__()`에서 `GPU_LOCK`/모델 로드를 Eager 실행하고 `async def` 코루틴이 `get_gemma_adapter()`/`get_unipercept_adapter()`를 `asyncio.to_thread` 바깥에서 호출하면 FastAPI 이벤트 루프와 `/api/health`가 전면 동결됨.
- **불변식 규칙**: [`ai_factory.py`](../../../backend/app/services/ai_factory.py)는 어댑터별 독립 락(`_siglip_lock`/`_gemma_lock`)을 사용하고, 어댑터 `__init__()`은 가중치/프레임워크 로드를 지연하며, 모든 `async def` 서비스는 팩토리 조회까지 `asyncio.to_thread` 내부에서 실행한다.
- **출처**: [`verification.md #DEFECT-12`](./verification.md#defect-12)

### [GOTCHA-13] `asyncio.to_thread` 고아 워커 재시도 부활 및 대형 VLM(28GB+12GB) 이중 적재
- **트리거**: `task.cancel()`은 이미 실행 중인 `asyncio.to_thread` OS 스레드를 중단시키지 못하므로, 재시도 시 `reset(photo_id)`가 `photo_id` 단위 취소 플래그만 지우면 구 세대 워커가 부활해 모델(28GB/12GB)을 재적재·상태 역행 덮어쓰기하고 타 엔진 전환 시 `GPU_LOCK` 탈출~언로드 사이 40GB 이중 적재를 유발함.
- **불변식 규칙**: [`critique_status.py`](../../../backend/app/services/critique_status.py)의 단조 증가 `run_id`·`threading.Event`·`ContextVar`로 실행 세대를 격리하고, [`base_model.py`](../../../backend/app/services/base_model.py)의 `acquire_gpu_excluding_peer`로 28GB↔12GB 모델 상호 배타적 언로드를 강제한다. `acquire_gpu_excluding_peer`는 기본 `timeout_seconds=None` 하에 50ms 슬라이스 취소 체크, `GPU_LOCK` 외부 `_state_cond.acquire(timeout=...)` 대기 및 `_peer_waiters` 양보를 사용하여 15~30s `_load_model_locked()` 또는 >15s 정상 동시 실행이 허위 타임아웃이나 취소 차단을 유발하지 않도록 한다.
- **출처**: [`03_ai_critique/verification.md #DEFECT-05`](../03_ai_critique/verification.md#defect-05) · [`#DEFECT-13`](../03_ai_critique/verification.md#defect-13)

### [GOTCHA-14] 중첩 `except` 프레임의 대형 모델 피닝 및 `finally` 헬퍼 `del` 값 전달 무효화
- **트리거**: 대형 VLM 로드/추론 실패 시 `except Exception as err:` 블록 내부에서 폴백 모델(float32 재시도·Gemma 4)을 호출하면 `err.__traceback__`/`__context__`가 실패한 28GB~56GB 모델과 MPS 텐서를 강참조로 피닝하고, `finally`에서 별도 헬퍼 함수로 텐서를 넘겨 `del arg`해도 호출자 프레임 로컬 참조가 해제되지 않아 OOM/Jetsam을 유발함.
- **불변식 규칙**: 폴백 모델 실행은 반드시 `except` 블록 탈출 후(`traceback.clear_frames` + `gc.collect()` + `clear_mps_cache(synchronize=True)` 선행) 수행하고, `finally` 내 GPU 텐서 해제는 호출자 프레임 로컬 변수를 직접 `None`으로 비운 뒤 캐시 정리·언로드를 실행한다.
- **출처**: [`03_ai_critique/verification.md #DEFECT-18`](../03_ai_critique/verification.md#defect-18)
