---
domain: 01_indexing_storage
title: Indexing Pipeline, Storage & RAW Media
status: implementing
depends_on: [00_core_foundation]
exposes: [PhotoRepository, VectorRepository, CompensatingTransactionManager, IndexingPipeline, MediaStreamingAPI]
---
> 🧭 [Master Hub](../../README.md) / **01_indexing_storage** · [Arch](./architecture.md) · [Spec](./spec.md) · [QA](./verification.md) · [ADR](./decisions.md)

# 💾 [01_indexing_storage] Indexing Pipeline, Storage & RAW Media

<!-- AUTO:DOMAIN_HEADER:START -->
- **현재 상태 (Lifecycle)**: `🛠️ Implementing (0/4)`
- **구현 진척도**: `[□□□□] 0/4` Steps
- **QA 통과율**: `20/23 (87%)` | **미해결 티켓**: `🚨 DEFECT: 0건` | `🧐 REFACTOR: 0건` ([`verification.md`](./verification.md))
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

- **직전 완료 작업**: `2026-11-18 / systematic-debugger / DEFECT-01~17 해결 (Step 1 대기)`
- **Working Tree State**: 🟢 Clean (No uncommitted changes)
- **Recent Commits (2026-11-18)**:
  - `715ad62` - `fix(media): clamp thumbnail height and normalize mode for JPEG encoding`
  - `8fc0483` - `fix(ui): abort stale export requests and reset feedback on empty selection`
  - `2e3fa8b` - `fix(ui): synchronize photos and photoDetail caches on favorite toggle`
  - `f7a783d` - `fix(ui): sync photoDetail cache and isolate reindex state per photo`
  - `bfe3444` - `fix(storage): match subfolders and NFD/NFC paths in PhotoRepository.list_photos`
  - `6d2ca99` / `3cc6a86` - `cancelling` 인플라이트 워커 드레인 및 폴더 삭제·재시작 상호 배제
- **해결된 주요 결함 (`DEFECT-01~17` & `REFACTOR-01~02` 전수 RESOLVED)**:
  - `DEFECT-17`: [`photo.py`](../../../backend/app/services/photo.py#L21-L165)에 `MAX_JPEG_DIMENSION = 65500`·`MAX_THUMBNAIL_HEIGHT = 4096` 상한 및 `RGB` 정규화 도입(`TC-IDX-23`).
  - `DEFECT-16`: [`photoExport.ts`](../../../src/utils/photoExport.ts) 수명주기 컨트롤러 및 `exportStream.ts`/`api.ts` `AbortSignal` 전파로 빈 선택 시 피드백 누수 차단(`TC-IDX-22`).
  - `DEFECT-15`: [`photoFavorite.ts`](../../../src/utils/photoFavorite.ts) 직렬화 큐로 `['photos']`/`['photoDetail']` 양방향 캐시 동기화(`TC-IDX-21`).
  - `DEFECT-14`: [`photoReindex.ts`](../../../src/utils/photoReindex.ts) 및 [`usePhotoDetail.ts`](../../../src/hooks/usePhotoDetail.ts) 사진별 상태 격리로 재분석 캐시·편집 버퍼 오염 차단(`TC-IDX-20`).
  - `DEFECT-13`: [`path.py`](../../../backend/app/utils/path.py) 신설 및 [`photo_repository.py`](../../../backend/app/repositories/photo_repository.py) 하위 폴더·NFD/NFC 조회 보정(`TC-IDX-19`).
  - `DEFECT-12`: [`indexing_state.py`](../../../backend/app/services/indexing_state.py) `'cancelling'` 드레인 및 `folder_manager.py` 상호 배제(`TC-IDX-18`).
  - `DEFECT-01~11` & `REFACTOR-01~02`: 상세 내역은 [`verification.md`](./verification.md) 참조 (`🚨 DEFECT: 0건 | 🧐 REFACTOR: 0건`).
- **검증 완료된 테스트 실행 명령어**:
  - `./venv/bin/pytest backend/tests/ -k "not test_base_keep_alive_model_lifecycle" -q` (`170 passed, 1 deselected`)
  - `node --test tests/frontend/*.test.mjs` (`19 passed`)
  - `npx tsc --noEmit && npm run build` (`PASS`, `0 Errors`)
  - `python3 -B ~/.gemini/config/skills/interactive-feature-planner/scripts/check_wiki_health.py docs --sync` (`exit 0`)
- **다음 세션 포커스 및 추천 프롬프트**:
  - Active Iteration Step 1 착수 (`clean-code-developer`): `"01_indexing_storage 도메인 Step 1 개발 진행해줘"`
