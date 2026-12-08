> 🧭 [Master Hub](../../README.md) / [00_core_foundation](./README.md) / **QA** · [Arch](./architecture.md) · [Spec](./spec.md) · [ADR](./decisions.md) · [Gotchas](./gotchas.md) · [Glossary](./glossary.md)

# 🧪 [00_core_foundation] Verification & Ticket Logs

- **검증 상태**: `🟢 Sign-Off (전체 인수 조건 100% PASS & 미해결 티켓 0건)`
- **인수 조건 통과율**: `15 / 15 (100%)`
- **미해결 티켓**: `🚨 DEFECT: 0건` | `🧐 REFACTOR: 0건`

---

## 🎯 1. Given-When-Then 인수 조건 (Acceptance Criteria)

### AC 1. 동적 포트 바인딩 및 즉시 기동
* **Given:** 사용자가 데스크탑 앱을 실행했을 때,
* **When:** Python FastAPI 사이드카가 기동되면,
* **Then:** OS 유휴 포트(`port=0`)를 할당받아 `[Sidecar] PORT: {port}`를 stdout에 1회 출력하고, 프론트엔드가 `get_api_port` IPC로 포트를 수신하여 `/api/health` 통신에 성공해야 한다.

### AC 2. Metal GPU 동시성 직렬화 (`GPU_LOCK`)
* **Given:** 백그라운드 1단계 인덱싱(SigLIP 2 MPS)이 실행 중인 상태에서,
* **When:** 사용자가 온디맨드 AI 비평(Gemma 4 MLX 또는 UniPercept MPS)을 동시에 요청하면,
* **Then:** `GPU_LOCK`을 통해 Metal 컨텍스트 접근이 직렬화되어 프로세스 크래시 없이 순차 처리되어야 한다.

---

## 🧪 2. 테스트 시나리오 매트릭스 (Test Matrix)

| ID | 구분 | 시나리오 요약 | 관련 AC | 검증 결과 (`⏳` / `PASS` / `FAIL`) | 비고 (티켓·테스트 링크) |
| :--- | :---: | :--- | :---: | :---: | :--- |
| `TC-CF-01` | Happy | 동적 포트 사이드카 연결 (앱 콜드 스타트 ➔ `[Sidecar] PORT` 감지 및 갤러리 진입) | `AC-01` | `PASS` | - |
| `TC-CF-02` | Boundary | 모델 60초 Keep-alive 언로드 (Gemma 4 추론 후 60초 유휴 시 가중치 메모리 해제) | `AC-02` | `PASS` | - |
| `TC-CF-03` | Negative | 모델 미다운로드 상태 기동 (로컬 HF 캐시 미존재 시 `ModelDownloadModal` 노출 및 진행률 표시) | `-` | `PASS` | Fixed in `DEFECT-03` |
| `TC-CF-04` | Boundary | 모델 인덱스 손상 시 가중치 무결성 검증 (손상 `index.json` 감지 및 재다운로드 유도) | `-` | `PASS` | Fixed in `DEFECT-01` |
| `TC-CF-05` | Boundary | 다운로드 재시도 동시성 및 파일 락 정합성 (중복 `POST /download` 시 스레드/락 충돌 방지) | `-` | `PASS` | Fixed in `DEFECT-04` |
| `TC-CF-06` | Negative | 비쓰기 macOS `.app` 번들 사이드카 부팅 (`0o555` 읽기전용 `.app`에서 `_internal` 정상 기동) | `AC-01` | `PASS` | Fixed in `DEFECT-05` |
| `TC-CF-07` | Negative | 부분 다운로드 스냅샷(`tokenizer.json` > 5MB) 검증 (가중치 부재 시 `False` 반환) | `-` | `PASS` | Fixed in `DEFECT-06` |
| `TC-CF-08` | Boundary | 활성 VLM 요청 중 동시 비평 취소/언로드 경합 (`active_requests == 1` 보호 및 `NoneType` 방지) | `AC-02` | `PASS` | Fixed in `DEFECT-07` |
| `TC-CF-09` | Negative | `huggingface_hub==1.21.0` 손상 인덱스/샤드 재복구 (`force_download=True` 덮어쓰기 복구) | `-` | `PASS` | Fixed in `DEFECT-08` |
| `TC-CF-10` | Negative | ChromaDB Self-Healing 복구 및 벡터 재동기화 (`chroma.sqlite3` 손상 시 초기화 및 누락 벡터 재임베딩) | `-` | `PASS` | Fixed in `DEFECT-09` |
| `TC-CF-11` | Negative | `GemmaAdapter` 추론 예외 시 파이프라인 전파 (MLX OOM/`RuntimeError` 시 빈 메타데이터 커밋 차단) | `-` | `PASS` | Fixed in `DEFECT-10` |
| `TC-CF-12` | Security | Tauri `save_binary_file` IPC 경로/CSP 경계 검증 (허용 경로/확장자 외 차단 및 CSP 적용) | `-` | `PASS` | Fixed in `DEFECT-11` |
| `TC-CF-13` | Boundary | 공유 `_factory_lock` 하 `SigLIP2Adapter` Eager 로드 및 이벤트 루프 `get_gemma_adapter()` 호출 시 FastAPI 이벤트 루프 무동결 | `AC-02` | `PASS` | Fixed in `DEFECT-12` |
| `TC-CF-14` | Security | Tauri IPC `reveal_in_finder` 경로 검증 및 `open -R --` 옵션 종결자 적용 (`-aTerminal` 옵션 인젝션 차단) | `-` | `PASS (Fixed in DEFECT-13)` | Fixed in `DEFECT-13` |
| `TC-CF-15` | Negative | `ensure_nested_safetensors_linked` 끊긴 심볼릭 링크(`dangling symlink`) 복구 시 `FileNotFoundError` 크래시 차단 | `-` | `PASS (Fixed in DEFECT-14)` | [`test_model_downloader.py`](../../../backend/tests/test_model_downloader.py#L540-L640) |

---

## 🚨 3. 결함 리포트 (Defect Logs)

### [DEFECT-01] `is_snapshot_weights_valid`의 손상된 인덱스 JSON 파싱 실패 시 `valid=True` 오판 및 결함 모델 영구 캐시 오염
- **해결 요약**: `get_missing_sharded_files` 및 `is_snapshot_weights_valid`에서 손상/빈 `weight_map` 인덱스 감지 시 결함 파일 반환 및 `False` 처리 ([`model_downloader.py#L147-L206`](../../../backend/app/services/model_downloader.py#L147-L206), `pytest 4 passed`).
- **현재 상태**: 🟢 RESOLVED

### [DEFECT-02] 모델 다운로더의 실패 모델 무시 및 거짓 성공 이벤트(`model-download-completed`) 조기 발행
- **해결 요약**: `download_models_background` 전체 결과 `all(results)` 검증 및 `lib.rs`/`useTauriEvents.ts` 에러 보존 가드 적용 (`pytest 6 passed`, `npm run build` PASS).
- **현재 상태**: 🟢 RESOLVED

### [DEFECT-03] `ModelDownloadStatusTracker` 미초기화 및 모델 1종 완료 시 조기 `is_all_done: true` 반환 및 15초 폴링 블랙아웃
- **해결 요약**: `KNOWN_MODEL_SIZES` 3종 사전 등록, `_calculate_overall_progress` 전체 개수 검증, `useModelDownloadStatus.ts` 2500ms 빠른 폴링 유지 (`pytest 8 passed`, `npm run build` PASS).
- **현재 상태**: 🟢 RESOLVED

### [DEFECT-04] `start_background_model_downloader(force=True)` 재시도 시 고아 스레드 증식 및 HF 파일 락 삭제 레이스
- **해결 요약**: 활성 스레드 생존 시 `force=True` 무시 가드 절 적용으로 중복 스레드 및 락 삭제 충돌 차단 (`pytest 9 passed`, `112 passed`).
- **현재 상태**: 🟢 RESOLVED

### [DEFECT-05] macOS 릴리즈 `.app` 번들 비쓰기 환경에서 PyInstaller 사이드카 즉시 크래시
- **현재 상태**: 🟢 RESOLVED — `Contents/Resources/binaries/` 정적 배치 및 `lib.rs` 리소스 경로 실행 전환 완료 (`TC-CF-06`) | 회귀: PASS

### [DEFECT-06] 부분 다운로드 스냅샷의 비가중치 파일(`tokenizer.json` > 5MB)을 가중치로 오인해 `"cached"` 거짓 성공 반환
- **현재 상태**: 🟢 RESOLVED — 가중치 확장자 화이트리스트·샤드 인덱스 동반 검증 적용 완료 (`TC-CF-07`) | 회귀: PASS

### [DEFECT-07] `BaseKeepAliveModel.unload_model()`의 `active_requests` 미검사 및 `force=True` 강제 언로드로 인한 활성 추론 크래시
- **현재 상태**: 🟢 RESOLVED — `pending_unload` 지연 해제 및 `GPU_LOCK -> self.lock` 단방향 보호 적용 완료 (`TC-CF-08`) | 회귀: PASS

### [DEFECT-08] `huggingface_hub==1.21.0` `force_download=False` 단락으로 인한 손상 인덱스/샤드 캐시 복구 영구 실패
- **현재 상태**: 🟢 RESOLVED — 손상 포인터 선제거 후 `force_download=True` 연쇄 복구 적용 완료 (`TC-CF-09`) | 회귀: PASS

### [DEFECT-09] `chroma.py` Self-Healing 시 `chromadb==1.5.9` 캐시 오염 크래시 및 SQLite-ChromaDB 재동기화 단절
- **현재 상태**: 🟢 RESOLVED — `SharedSystemClient` 정밀 제거·백업 재초기화 및 In-place 벡터 복구 완료 (`TC-CF-10`) | 회귀: PASS

### [DEFECT-10] `GemmaAdapter.generate_caption_and_tags` 예외 은폐로 빈 AI 메타데이터 영구 커밋 및 재인덱싱 스킵
- **현재 상태**: 🟢 RESOLVED — `RuntimeError`/예외 로깅 및 재전파로 실패 파일 격리·재시도 보장 (`TC-CF-11`) | 회귀: PASS

### [DEFECT-11] Tauri IPC `save_binary_file` 무검증 임의 파일 덮어쓰기 및 `csp: null` 보안 경계 결함
- **현재 상태**: 🟢 RESOLVED — `validate_export_save_path` 경로 검증 및 `tauri.conf.json` CSP/Nonce 예외 적용 완료 (`TC-CF-12`) | 회귀: PASS

### [DEFECT-12] 공유 `_factory_lock` + `SigLIP2Adapter.__init__` Eager 로드 + 이벤트 루프 `get_gemma_adapter()` 동기 호출로 인한 FastAPI 이벤트 루프 전면 동결
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`ai_factory.py`](../../../backend/app/services/ai_factory.py#L4-L35), [`siglip_adapter.py`](../../../backend/app/services/siglip_adapter.py#L19-L216), [`chat_service.py`](../../../backend/app/services/chat_service.py#L79-L218), [`chat_service.py`](../../../backend/app/services/chat_service.py#L390-L401), [`test_concurrency_hardening.py`](../../../backend/tests/test_concurrency_hardening.py#L53-L699)
  - **원인 및 조치**: Devil's Advocate 검증 반례 4건을 반영해 ① `ai_factory.py`의 공유 `_factory_lock`을 독립된 `_siglip_lock`·`_gemma_lock`으로 분리(`_factory_lock` 하위 호환 별칭 유지), ② `SigLIP2Adapter.__init__()`에서 `torch` 지연 임포트 및 Eager `_load_model()` 호출을 제거하고 `getattr` 안전 `@property def device`·`_ensure_taxonomy_embeddings()`(`self.lock` 해제 후 `self._load_model()` 호출로 `GPU_LOCK -> self.lock` 단방향 준수)·`get_zero_shot_hints` 빈 입력 선가드를 적용해 `__new__` 스텁 및 Headless MPS 호환을 보존함, ③ `chat_service.py`에 `_generate_perceptual_critique_sync`·`_generate_deep_critique_sync`·`_format_critique_sync`·`_generate_critique_summary_sync`를 도입해 모듈 전역 `get_gemma_adapter()` 호출을 `asyncio.to_thread` 워커 내부로 격리하고 `_run_unipercept_stage`의 `get_unipercept_adapter` 역시 `try:` 직전 `asyncio.to_thread`로 이전함.
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/test_concurrency_hardening.py backend/tests/test_siglip_zero_shot.py -v` (`25 passed`, `TC-CF-13` Red ➔ Green 포함), `./venv/bin/pytest backend/tests/test_unipercept.py backend/tests/test_critique_cancellation.py backend/tests/test_critique_repository_and_api.py backend/tests/test_critique_service_save.py backend/tests/test_api_search.py -v` (`66 passed`), `./venv/bin/pytest backend/tests/ -q` (`193 passed`), Rule 2.5 `SigLIP2Adapter()` 냉기동 시 `torch` 미임포트 확인 (`LAZY_INIT_OK`)

### [DEFECT-13] Tauri IPC `reveal_in_finder` 옵션 인젝션(`open -R -aTerminal`) 및 경로 무검증·자식 프로세스 미회수
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`lib.rs`](../../../src-tauri/src/lib.rs#L108-L204), [`lib.rs` (테스트)](../../../src-tauri/src/lib.rs#L815-L902)
  - **원인 및 조치**: ① `validate_absolute_raw_path`·`validate_reveal_path`로 빈값/공백/NUL(`\0`)/비절대경로/`..`·`.` 트래버설을 차단하고 `std::fs::canonicalize`로 실제 존재하는 대상만 허용해 `-aTerminal` 등 옵션/URL 인젝션을 원천 차단함(`validate_export_raw_input`도 동일 공통 헬퍼로 통합). ② `build_reveal_command_spec`에서 macOS `open -R -- <canonical_path>`, Windows `explorer /select,<normalized_path>`, Linux `xdg-open <parent_or_dir>` 안전 인자를 구성함. ③ `spawn_and_reap_command`에서 `reveal-in-finder-reaper` 스레드로 `child.wait()`를 비동기 회수해 Tauri IPC 블로킹 없이 좀비 프로세스를 방지함.
  - **회귀 테스트 결과**: `cargo test --manifest-path src-tauri/Cargo.toml --lib` (`9 passed`, `TC-CF-14` Red ➔ Green 3종 포함), `cargo check --manifest-path src-tauri/Cargo.toml --all-targets` (`PASS`), `npx tsc --noEmit` (`PASS`)

### [DEFECT-14] `ensure_nested_safetensors_linked()` 끊긴 심볼릭 링크(`dangling symlink`) 미처리로 인한 모델 자가복구 영구 크래시
- **현재 상태**: 🟢 RESOLVED (수정 및 회귀 검증 완료)
- **해결 내역**:
  - **수정 파일**: [`model_downloader.py`](../../../backend/app/services/model_downloader.py#L250-L309), [`mlx_adapters.py`](../../../backend/app/services/mlx_adapters.py#L42-L58), [`test_model_downloader.py`](../../../backend/tests/test_model_downloader.py#L540-L640)
  - **원인 및 조치**: `ensure_nested_safetensors_linked()`가 `os.path.exists(src_path)` 검사 없이 끊긴 블롭 심볼릭 링크를 대상으로 삼아 `os.symlink`에 절대 경로로 링크하고, 기존 끊긴 `dst` 심볼릭 링크(`os.path.exists(dst) == False`지만 `os.path.lexists(dst) == True`)에서 `FileExistsError` ➔ `shutil.copy2` `FileNotFoundError`로 자가복구 이전 3회 재시도가 전량 크래시하던 결함을 교정함. `_is_dangling_symlink`, `_is_stale_generated_safetensor_link`, `_cleanup_stale_generated_links`, `_link_nested_safetensor`를 도입해 ① `not os.path.exists(src_path)` 시 생성된 끊긴 `.safetensors` 링크만 정리하고 건너뛰어 후속 `_repair_sharded_files`/`_find_undersized_weight_files`가 원본만 재다운로드하도록 위임하고, ② 유효한 소스에 대해서는 끊긴 `dst` 링크를 `os.unlink` 후 `os.path.lexists(dst)` 가드 및 `os.path.relpath(src_path, os.path.dirname(dst_path))` 상대 경로 심볼릭 링크를 생성하도록 개선했으며, ③ `mlx_adapters.py`의 중복 링크 헬퍼(`_link_single_safetensor`, `_link_subfolder_safetensors`)도 동일 공유 헬퍼로 통합함(`TC-CF-15`).
  - **회귀 테스트 결과**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/test_model_downloader.py -v` (`14 passed`, `TC-CF-15` Red ➔ Green 포함), `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`212 passed`)

---

## 🧐 4. 코드 품질 감사 리포트 (Audit & Refactoring Logs)

### [REFACTOR-01] 기동 시 `chromadb`/`rawpy` 상단 연쇄 임포트 분리 및 Silent Fail(`except: pass`) 제거
- **현재 상태**: 🟢 RESOLVED — `chroma.py` 지연 로딩 및 `base_model.py`/`model_downloader.py` Silent Fail 로깅 보강 완료

