---
domain: 01_indexing_storage
title: Indexing Pipeline, Storage & RAW Media
status: debugging
depends_on: [00_core_foundation]
exposes: [PhotoRepository, VectorRepository, CompensatingTransactionManager, IndexingPipeline, MediaStreamingAPI]
---
> 🧭 [Master Hub](../../README.md) / **01_indexing_storage** · [Arch](./architecture.md) · [Spec](./spec.md) · [QA](./verification.md) · [ADR](./decisions.md)

# 💾 [01_indexing_storage] Indexing Pipeline, Storage & RAW Media

<!-- AUTO:DOMAIN_HEADER:START -->
- **현재 상태 (Lifecycle)**: `🩹 Debugging`
- **구현 진척도**: `[□□□□] 0/4` Steps
- **QA 통과율**: `21/30 (70%)` | **미해결 티켓**: `🚨 DEFECT: 6건` | `🧐 REFACTOR: 0건` ([`verification.md`](./verification.md))
<!-- AUTO:DOMAIN_HEADER:END -->
- **관련 문서**: [`architecture.md`](./architecture.md) | [`spec.md`](./spec.md) | [`verification.md`](./verification.md) | [`decisions.md`](./decisions.md)

---

## 🎯 1. 도메인 개요 (Overview)

로컬 폴더 스캔, SHA-256 해싱, EXIF 추출, 360px 썸네일 캐싱, SigLIP 2 시각 임베딩/제로샷 태깅, Gemma 4 캡션/태그 생성, 파일 이동·이름 변경 자동 재연결(Relocation), 2-Pass 점진적 인덱싱 및 고용량 RAW 인메모리 스트리밍을 담당하는 도메인입니다.

---

## 🗺️ 2. 계층별 구현 로드맵 (Layer-Chunked Roadmap)

### ✅ Current Baseline (As-Is 기구현 완료)
- [x] 로컬 폴더 등록/삭제 및 SHA-256 원자적 해싱
  - 📂 구현: [`indexing.py`](../../../backend/app/api/indexing.py), [`folders.py`](../../../backend/app/api/folders.py), [`indexing_service.py`](../../../backend/app/services/indexing_service.py), [`folder_manager.py`](../../../backend/app/services/folder_manager.py) | 🧪 테스트: [`test_api_indexing.py`](../../../backend/tests/test_api_indexing.py), [`test_api_folders.py`](../../../backend/tests/test_api_folders.py) (`PASS`)
- [x] EXIF 메타데이터 추출 및 360px sRGB JPEG 썸네일 디스크 캐싱
  - 📂 구현: [`image.py`](../../../backend/app/utils/image.py), [`photo.py`](../../../backend/app/services/photo.py), [`photo_reindex.py`](../../../backend/app/services/photo_reindex.py) | 🧪 테스트: [`test_api_photos.py`](../../../backend/tests/test_api_photos.py) (`PASS`)
- [x] SigLIP 2 768차원 임베딩/제로샷 힌트 추출, Gemma 4 캡션/태그 생성 및 ChromaDB + SQLite WAL 보상 트랜잭션
  - 📂 구현: [`pipeline.py`](../../../backend/app/services/pipeline.py), [`taxonomy.py`](../../../backend/app/services/taxonomy.py), [`atomic_transaction.py`](../../../backend/app/repositories/atomic_transaction.py) | 🧪 테스트: [`test_siglip_zero_shot.py`](../../../backend/tests/test_siglip_zero_shot.py) (`PASS`)
- [x] RAW 원본 인메모리 스트리밍(`MAX_CONCURRENT_DECODES=3`), 단일 사진 재분석(`POST /api/photos/{id}/reindex`), 즐겨찾기 양방향 캐시 동기화 및 다중 사진 SSE 내보내기
  - 📂 구현: [`photos.py`](../../../backend/app/api/photos.py), [`photoReindex.ts`](../../../src/utils/photoReindex.ts), [`photoFavorite.ts`](../../../src/utils/photoFavorite.ts), [`photoExport.ts`](../../../src/utils/photoExport.ts), [`usePhotosQuery.ts`](../../../src/hooks/usePhotosQuery.ts), [`usePhotoDetail.ts`](../../../src/hooks/usePhotoDetail.ts), [`PhotoGallery.tsx`](../../../src/components/PhotoGallery.tsx), [`DetailPanel.tsx`](../../../src/components/DetailPanel.tsx), [`PhotoAiAnalysisView.tsx`](../../../src/components/detail/PhotoAiAnalysisView.tsx), [`exportStream.ts`](../../../src/utils/exportStream.ts), [`usePhotoExport.ts`](../../../src/hooks/usePhotoExport.ts), [`ActionBar.tsx`](../../../src/components/ActionBar.tsx), [`ExportActionControls.tsx`](../../../src/components/actionbar/ExportActionControls.tsx), [`Sidebar.tsx`](../../../src/components/Sidebar.tsx) | 🧪 테스트: [`test_api_photos.py`](../../../backend/tests/test_api_photos.py), [`test_backend_hardening.py`](../../../backend/tests/test_backend_hardening.py), [`photoReindex.test.mjs`](../../../tests/frontend/photoReindex.test.mjs), [`photoFavorite.test.mjs`](../../../tests/frontend/photoFavorite.test.mjs), [`photoExport.test.mjs`](../../../tests/frontend/photoExport.test.mjs) (`PASS`)

### 🚀 Active Iteration: 스마트 오프라인, SHA-256 Relocation & 2-Pass 점진적 인덱싱 `[To-Be]`
- [ ] **Step 1 [DB & Types]**: `models.py`의 `Image`에 `is_offline: Boolean` 컬럼/마이그레이션 추가, `IndexingStatusResponse`에 `phase: "fast_preview" | "ai_enrichment"` 추가 및 `src/types/photo.ts` 동기화
- [ ] **Step 2 [Repo & API]**: `PhotoRepository`에 오프라인 마킹, SHA-256 경로 재연결(`relocate_photo_path`), 미분석 사진 조회(`get_pending_ai_photos`) 및 `POST /api/folders/prune-offline` 엔드포인트 추가
- [ ] **Step 3 [Service & Pipeline]**: `pipeline.py` 및 `indexing_service.py`를 **Pass 1(해시+EXIF+썸네일 즉시 커밋)** ➔ **Pass 2(백그라운드 SigLIP 2+Gemma 4 비동기 보강)** 2-Pass 구조로 분리하고, 파일 이동/이름 변경 시 비평·즐겨찾기 보존 재연결(`relocated`) 및 오프라인 마킹 적용
- [ ] **Step 4 [UI & Integration]**: `PhotoCard.tsx`에 `[Offline]` 및 `[AI 분석 대기]` 배지 렌더링, `IndexingProgressCard.tsx`에 2-Pass 단계 표시 및 `FullscreenViewer.tsx` 원본 연결 안내 표시

---

## 🔄 3. Latest Session Handoff (최근 세션 인계 노트)

- **직전 완료 작업**: `2026-12-08 / systematic-debugger / DEFECT-18 (P1) 해결 및 TC-IDX-24 회귀 검증 통과`
- **해결 내역 (`DEFECT-18`, `🟢 RESOLVED`)**:
  - [`indexing_state.py`](../../../backend/app/services/indexing_state.py#L402-L448) `try_start_indexing_run()` 신설(`try_start_indexing()` 하위 호환 위임) 및 `_resolve_active_run_id_locked` `self._in_flight_run_id is not None` 차단 강화, [`indexing.py`](../../../backend/app/api/indexing.py#L15-L77) `start_indexing`/`sync_database` 원자적 `run_id` 획득 전환, `TC-IDX-24` 추가 (`HOME=/tmp/focal_node_test_home ./venv/bin/pytest backend/tests` `226 passed`).
- **미해결 결함 (`DEFECT-19~24`, `🟡 OPEN`)**:
  - `DEFECT-19` (`P1`): [`indexing_service.py`](../../../backend/app/services/indexing_service.py#L264-L301)·[`pipeline.py`](../../../backend/app/services/pipeline.py#L33-L90) 파일 전량 실패 시 거짓 완료 위장 및 고아 썸네일 잔존.
  - `DEFECT-20` (`P1`): [`folder_manager.py`](../../../backend/app/services/folder_manager.py#L56-L71)·[`atomic_transaction.py`](../../../backend/app/repositories/atomic_transaction.py#L62-L82) SQLite 커밋 전 ChromaDB/썸네일 선삭제 유실.
  - `DEFECT-21` (`P1`): [`photos.py`](../../../backend/app/api/photos.py#L221-L240) `export` 댕글링 심볼릭 링크 경로 탈출 쓰기 및 대상 폴더 무검증.
  - `DEFECT-22` (`P1`): [`indexing.py`](../../../backend/app/api/indexing.py#L15-L49) `POST /api/index/start` 공백/상대/`\x00` 경로 CWD 오등록·삭제 불가 레코드 삽입.
  - `DEFECT-23` (`P1`): [`folder_manager.py`](../../../backend/app/services/folder_manager.py#L56-L71)·[`FolderList.tsx`](../../../src/components/sidebar/FolderList.tsx#L131-L137) 폴더 삭제 시 비평 캐시/Zustand/중첩 `selectedFolder` 좀비 잔존.
  - `DEFECT-24` (`P2`): [`indexing_service.py`](../../../backend/app/services/indexing_service.py#L272-L287)·[`folder_manager.py`](../../../backend/app/services/folder_manager.py#L91-L130) 중복 해시 덮어쓰기 잔존 및 `GOTCHA-06` 위반.
- **다음 세션 포커스 및 추천 프롬프트**:
  - `DEFECT-19~24` 순차 해결 (`systematic-debugger`): `"01_indexing_storage 도메인의 DEFECT-19 티켓 해결해줘"` (전체 `DEFECT-01~18` & `REFACTOR-01~02` 해결 내역은 [`verification.md`](./verification.md) 참조).
