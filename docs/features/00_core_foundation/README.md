---
domain: 00_core_foundation
title: Core Foundation & System Architecture
status: debugging
depends_on: []
exposes: [TauriSidecarIPC, DatabaseWAL, ChromaSelfHealing, GPULock, BaseKeepAliveModel, AIFactory, ModelDownloader]
---
> 🧭 [Master Hub](../../README.md) / **00_core_foundation** · [Arch](./architecture.md) · [Spec](./spec.md) · [QA](./verification.md) · [ADR](./decisions.md) · [Gotchas](./gotchas.md) · [Glossary](./glossary.md)

# 🏛️ [00_core_foundation] Core Foundation & System Architecture

<!-- AUTO:DOMAIN_HEADER:START -->
- **현재 상태 (Lifecycle)**: `🩹 Debugging`
- **구현 진척도**: `[■■■■] 4/4` Steps
- **QA 통과율**: `14/15 (93%)` | **미해결 티켓**: `🚨 DEFECT: 1건` | `🧐 REFACTOR: 0건` ([`verification.md`](./verification.md))
<!-- AUTO:DOMAIN_HEADER:END -->
- **관련 문서**: [`architecture.md`](./architecture.md) | [`spec.md`](./spec.md) | [`verification.md`](./verification.md) | [`decisions.md`](./decisions.md) | [`gotchas.md`](./gotchas.md) | [`glossary.md`](./glossary.md)

---

## 🎯 1. 도메인 개요 (Overview)

**Focal Node**의 전역 3-Tier 아키텍처, Tauri-FastAPI 동적 포트 브릿지, 하드웨어/런타임 6대 제약사항(`GPU_LOCK`, SQLite WAL, 모델 Keep-alive/즉시 언로드) 및 백그라운드 AI 모델 다운로더를 정의하는 헌법 도메인입니다.

---

## 🗺️ 2. 계층별 구현 로드맵 (Layer-Chunked Roadmap)

### ✅ Baseline (As-Is 기구현 완료)
- [x] **Step 1 [Schema & Config]**: 환경별 데이터 경로 격리(`IS_PROD`), SQLite WAL & 외래키 리스너, 자동 스키마 마이그레이션(`run_migrations`) 및 ChromaDB Self-Healing 초기화
  - 📂 구현: [`config.py`](../../../backend/app/config.py), [`database.py`](../../../backend/app/database.py), [`chroma.py`](../../../backend/app/chroma.py), [`ports.py`](../../../backend/app/core/ports.py)
- [x] **Step 2 [Sidecar Host & System API]**: Tauri 동적 포트(`port=0`) 스폰/IPC 브릿지, 부모 프로세스 감시(`watch_parent`), `/api/health` 및 `/api/system/models/*` 라우트
  - 📂 구현: [`lib.rs`](../../../src-tauri/src/lib.rs), [`main.py`](../../../backend/app/main.py), [`process.py`](../../../backend/app/utils/process.py) | 🧪 테스트: [`test_backend_hardening.py`](../../../backend/tests/test_backend_hardening.py) (`PASS`)
- [x] **Step 3 [AI Lifecycle & Model Downloader]**: `GPU_LOCK` 직렬화, `BaseKeepAliveModel` 60초 타이머, HuggingFace 백그라운드 다운로더 및 진행률 트래커
  - 📂 구현: [`base_model.py`](../../../backend/app/services/base_model.py), [`ai_factory.py`](../../../backend/app/services/ai_factory.py), [`model_downloader.py`](../../../backend/app/services/model_downloader.py) | 🧪 테스트: [`test_model_downloader.py`](../../../backend/tests/test_model_downloader.py), [`test_concurrency_hardening.py`](../../../backend/tests/test_concurrency_hardening.py) (`PASS`)
- [x] **Step 4 [Client Bootstrapping & Splash UI]**: 포트 조회/헬스체크 훅, Tauri 네이티브 이벤트 리스너, 스플래시 및 모델 다운로드 모달
  - 📂 구현: [`App.tsx`](../../../src/App.tsx), [`useBackendInit.ts`](../../../src/hooks/useBackendInit.ts), [`useTauriEvents.ts`](../../../src/hooks/useTauriEvents.ts), [`useModelDownloadStatus.ts`](../../../src/hooks/useModelDownloadStatus.ts), [`AppSplash.tsx`](../../../src/components/common/AppSplash.tsx), [`ModelDownloadModal.tsx`](../../../src/components/ModelDownloadModal.tsx)

---

## 🔄 3. Latest Session Handoff (최근 세션 인계 노트)

- **직전 완료 작업**: `2026-12-08 / systematic-debugger / DEFECT-13 해결 (DEFECT-14 대기)`
- **조치 요약 (`DEFECT-13` RESOLVED)**:
  - [`lib.rs`](../../../src-tauri/src/lib.rs#L108-L204): `validate_absolute_raw_path`·`validate_reveal_path`로 빈값/공백/NUL(`\0`)/비절대경로/트래버설 차단 및 `fs::canonicalize` 존재 검증 적용, `build_reveal_command_spec`으로 macOS `open -R -- <canonical_path>`·Windows `/select,<path>`·Linux `xdg-open <parent_dir>` 안전 인자 구성, `spawn_and_reap_command` 백그라운드 리퍼 스레드(`child.wait()`)로 좀비 프로세스 방지 및 `TC-CF-14` 단위 테스트 3종 추가.
- **남은 핵심 결함**: `🚨 DEFECT: 1건 | 🧐 REFACTOR: 0건` (`DEFECT-14` P1 — 상세 내역은 [`verification.md`](./verification.md) 참조)
- **검증 명령어**: `cargo test --manifest-path src-tauri/Cargo.toml --lib` (`9 passed`), `cargo check --manifest-path src-tauri/Cargo.toml --all-targets` (`PASS`), `npx tsc --noEmit` (`PASS`), `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q`
- **다음 세션 포커스 및 주의사항 (Caveats)**:
  - 다음 미해결 티켓 해결 (`systematic-debugger`): `"00_core_foundation 도메인의 DEFECT-14 티켓 해결해줘"` (`ensure_nested_safetensors_linked()` dangling symlink 복구 크래시 교정).
