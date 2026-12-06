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
- **QA 통과율**: `13/15 (87%)` | **미해결 티켓**: `🚨 DEFECT: 2건` | `🧐 REFACTOR: 0건` ([`verification.md`](./verification.md))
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

- **직전 완료 작업**: `2026-12-06 / systematic-debugger / DEFECT-12 해결 (DEFECT-13~14 대기)`
- **조치 요약 (`DEFECT-12` RESOLVED)**:
  - [`ai_factory.py`](../../../backend/app/services/ai_factory.py): 공유 `_factory_lock`을 독립 `_siglip_lock`/`_gemma_lock`으로 분리(`_factory_lock` 하위 호환 별칭 유지).
  - [`siglip_adapter.py`](../../../backend/app/services/siglip_adapter.py): `__init__()`의 Eager `torch` 임포트·`_load_model()` 제거, 지연 `device` 프로퍼티 및 `_ensure_taxonomy_embeddings()`(`GPU_LOCK -> self.lock` 단방향·빈 입력 선가드) 도입.
  - [`chat_service.py`](../../../backend/app/services/chat_service.py): `get_gemma_adapter()` 및 `get_unipercept_adapter()` 조회를 `asyncio.to_thread` 워커 내부로 격리.
- **남은 핵심 결함**: `🚨 DEFECT: 2건 | 🧐 REFACTOR: 0건` (`DEFECT-13` P1, `DEFECT-14` P1 — 상세 내역은 [`verification.md`](./verification.md) 참조)
- **검증 명령어**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`193 passed`), `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/test_concurrency_hardening.py backend/tests/test_siglip_zero_shot.py -v` (`25 passed`), `cargo test --manifest-path src-tauri/Cargo.toml --lib`, `npx tsc --noEmit && npm run build`
- **다음 세션 포커스 및 주의사항 (Caveats)**:
  - 다음 미해결 티켓 해결 (`systematic-debugger`): `"00_core_foundation 도메인의 DEFECT-13 티켓 해결해줘"` (또는 타 도메인 P0 `03_ai_critique` `DEFECT-04~06` 우선 처리).
