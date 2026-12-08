---
domain: 00_core_foundation
title: Core Foundation & System Architecture
status: sign-off
depends_on: []
exposes: [TauriSidecarIPC, DatabaseWAL, ChromaSelfHealing, GPULock, BaseKeepAliveModel, AIFactory, ModelDownloader]
---
> 🧭 [Master Hub](../../README.md) / **00_core_foundation** · [Arch](./architecture.md) · [Spec](./spec.md) · [QA](./verification.md) · [ADR](./decisions.md) · [Gotchas](./gotchas.md) · [Glossary](./glossary.md)

# 🏛️ [00_core_foundation] Core Foundation & System Architecture

<!-- AUTO:DOMAIN_HEADER:START -->
- **현재 상태 (Lifecycle)**: `🟢 Sign-Off`
- **구현 진척도**: `[■■■■] 4/4` Steps
- **QA 통과율**: `15/15 (100%)` | **미해결 티켓**: `🚨 DEFECT: 0건` | `🧐 REFACTOR: 0건` ([`verification.md`](./verification.md))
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

- **직전 완료 작업**: `2026-12-08 / systematic-debugger / DEFECT-14 해결 (00_core_foundation Sign-Off 달성)`
- **조치 요약 (`DEFECT-14` RESOLVED)**:
  - [`model_downloader.py`](../../../backend/app/services/model_downloader.py#L250-L309) · [`mlx_adapters.py`](../../../backend/app/services/mlx_adapters.py#L42-L58): `ensure_nested_safetensors_linked()` 및 `GemmaAdapter` 링크 헬퍼를 `_link_nested_safetensor`로 통합하고, 끊긴 소스(`not os.path.exists(src_path)`) 스킵·잔여 끊긴 생성 링크 정리·끊긴 대상(`os.path.islink(dst) and not os.path.exists(dst)`) `os.unlink`·`os.path.lexists` 검사 및 `os.path.relpath` 상대 경로 심볼릭 링크 생성을 적용해 모델 자가복구 크래시를 차단하고 `TC-CF-15` 회귀 테스트([`test_model_downloader.py`](../../../backend/tests/test_model_downloader.py#L540-L640))를 추가함.
- **남은 핵심 결함**: `🚨 DEFECT: 0건 | 🧐 REFACTOR: 0건` (전체 인수 조건 `15/15` `100% PASS` — Sign-Off 완료)
- **검증 명령어**: `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/test_model_downloader.py -v` (`14 passed`), `HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests/ -q` (`212 passed`)
- **다음 세션 포커스 및 주의사항 (Caveats)**:
  - `00_core_foundation` 도메인 Sign-Off 완료. 다음 우선순위 도메인 해결 (`systematic-debugger`): `"03_ai_critique 도메인의 DEFECT-07 티켓 해결해줘"`
