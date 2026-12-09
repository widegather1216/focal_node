> 🧭 [Master Hub](../../README.md) / [01_indexing_storage](./README.md) / **Arch** · [Spec](./spec.md) · [QA](./verification.md) · [ADR](./decisions.md)

# [Architecture] 01. Indexing Pipeline, Storage & RAW Media

---

## 🏛️ 1. 1단계 인덱싱(2-Pass 점진적 파이프라인) 및 미디어 서빙 흐름도

```mermaid
flowchart LR
    Folder["로컬 사진 폴더\n(JPEG / ARW / CR3 / NEF)"] --> Pass1["Pass 1: Fast Preview [To-Be]\n(Hash ➔ Relocation 판정 ➔ 360px 썸네일 ➔ EXIF)"]
    Pass1 --> ThumbCache[("Thumbnail Cache\n(360px sRGB JPEG)")]
    Pass1 -->|즉시 커밋 (갤러리/EXIF 즉시 오픈)| SQLite[("SQLite WAL\nimages, image_metadata, ai_analysis")]
    
    SQLite -->|미분석 큐 조회| Pass2["Pass 2: AI Enrichment\n(SigLIP 2 임베딩/제로샷 + Gemma 4 캡션/태그)"]
    Pass2 --> TxMgr["CompensatingTransactionManager"]
    TxMgr -->|1. upsert| Chroma[("ChromaDB\nphoto_embeddings")]
    TxMgr -->|2. commit (실패시 1 롤백)| SQLite
```

---

## 🏗️ 2. 도메인 파일 트리 및 단일 책임 (SRP)

> 상태 태그: `[기존]`, `[수정]`, `[신규]`

- **Backend / Core (`backend/app/`)**:
  - `[수정]` [`folders.py`](../../../backend/app/api/folders.py): 인덱싱 폴더 목록 조회(`GET`), 삭제(`DELETE`) 및 오프라인 일괄 정리(`POST /prune-offline`)
  - `[기존]` [`indexing.py`](../../../backend/app/api/indexing.py): 인덱싱 제어(`/api/index/start`, `sync`, `pause`, `resume`, `cancel`, `status`) 라우터
  - `[기존]` [`photos.py`](../../../backend/app/api/photos.py): 사진 목록/상세/썸네일/원본 스트리밍(`MAX_CONCURRENT_DECODES=3`)/재분석/내보내기
  - `[수정]` [`indexing_service.py`](../../../backend/app/services/indexing_service.py): 2-Pass 스케줄러, 배치 워커 오케스트레이션 및 하위 호환 위임 래퍼
  - `[기존]` [`folder_manager.py`](../../../backend/app/services/folder_manager.py): 경로/유니코드 정규화, 좀비 정리 및 등록 폴더 검증/삭제 도메인 서비스
  - `[기존]` [`photo_reindex.py`](../../../backend/app/services/photo_reindex.py): 단건 사진 In-place EXIF/임베딩/캡션 재추론 및 보상 트랜잭션
  - `[수정]` [`indexing_state.py`](../../../backend/app/services/indexing_state.py): 인덱싱 실시간 진행률 및 현재 패스(`fast_preview` / `ai_enrichment`) 상태 객체
  - `[수정]` [`pipeline.py`](../../../backend/app/services/pipeline.py): Pass 1(`FastMetadataPipeline`) 및 Pass 2(`AIEnrichmentPipeline`) 단계 분리
  - `[기존]` [`taxonomy.py`](../../../backend/app/services/taxonomy.py): SigLIP 2 제로샷 시각 태깅용 한국어 시각 개념 택소노미 사전
  - `[기존]` [`ai_parser.py`](../../../backend/app/services/ai_parser.py): Gemma 4 캡션/태그/미학태그 출력 파서
  - `[기존]` [`photo.py`](../../../backend/app/services/photo.py): SHA-256 계산, 360px 썸네일 생성/캐싱 및 RAW 인메모리 JPEG 변환
  - `[수정]` [`photo_repository.py`](../../../backend/app/repositories/photo_repository.py): SQLite CRUD, SHA-256 경로 Relocation 및 오프라인 마킹 캡슐화
  - `[기존]` [`vector_repository.py`](../../../backend/app/repositories/vector_repository.py): ChromaDB `photo_embeddings` `upsert`/`delete`/`query`
  - `[기존]` [`atomic_transaction.py`](../../../backend/app/repositories/atomic_transaction.py): ChromaDB ↔ SQLite 원자적 보상 트랜잭션 매니저
  - `[기존]` [`image.py`](../../../backend/app/utils/image.py): `rawpy` 인메모리 디코딩, 35mm 환산 화각 및 EXIF 파싱
  - `[기존]` [`path.py`](../../../backend/app/utils/path.py): NFC/대소문자/말단슬래시/리프 심볼릭 링크 비확장 경로 정규화 및 slash-bounded 매칭 유틸리티
- **Frontend / Client (`src/`)**:
  - `[기존]` [`ActionBar.tsx`](../../../src/components/ActionBar.tsx): 다중 선택 사진 일괄 내보내기 플로팅 액션바 컨테이너
  - `[기존]` [`DetailPanel.tsx`](../../../src/components/DetailPanel.tsx): 우측 사진 상세 패널 컨테이너 (EXIF, AI 분석/재분석, 비평 연동)
  - `[기존]` [`PhotoGallery.tsx`](../../../src/components/PhotoGallery.tsx): 가상 스크롤 사진 그리드 및 즐겨찾기/선택 트리거
  - `[기존]` [`ExportActionControls.tsx`](../../../src/components/actionbar/ExportActionControls.tsx): 내보내기 테마/상태 배지 및 기본·복구 액션 버튼
  - `[기존]` [`PhotoAiAnalysisView.tsx`](../../../src/components/detail/PhotoAiAnalysisView.tsx): AI 장면 묘사/태그 편집, 사진별 재분석 진행 및 오류 배너 뷰
  - `[기존]` [`Sidebar.tsx`](../../../src/components/Sidebar.tsx): 좌측 내비게이션·검색·폴더·진행률 사이드바 컨테이너
  - `[기존]` [`SidebarViewTabs.tsx`](../../../src/components/sidebar/SidebarViewTabs.tsx): 브랜드 헤더 및 갤러리/장비분석/AI비평 탭 전환기
  - `[기존]` [`SidebarSearchControls.tsx`](../../../src/components/sidebar/SidebarSearchControls.tsx): 자연어 검색 입력, 필터 메뉴 및 즐겨찾기 토글
  - `[기존]` [`SidebarFolderActions.tsx`](../../../src/components/sidebar/SidebarFolderActions.tsx): 사진 폴더 추가 및 DB 동기화 액션 버튼
  - `[기존]` [`FolderList.tsx`](../../../src/components/sidebar/FolderList.tsx): 등록된 로컬 폴더 리스트 및 삭제 제어
  - `[수정]` [`IndexingProgressCard.tsx`](../../../src/components/sidebar/IndexingProgressCard.tsx): 2-Pass(프리뷰 스캔 / AI 분석) 진행률·일시정지·취소 위젯
  - `[기존]` [`useIndexingStatus.ts`](../../../src/hooks/useIndexingStatus.ts): 인덱싱 진행 상태 Polling 커스텀 훅
  - `[기존]` [`usePhotoDetail.ts`](../../../src/hooks/usePhotoDetail.ts): 상세 패널 상태·사진별 재분석/비평 오케스트레이션 훅
  - `[기존]` [`usePhotoExport.ts`](../../../src/hooks/usePhotoExport.ts): Zustand 선택 구독 연동 및 내보내기 수명주기 컨트롤러 위임 훅
  - `[기존]` [`usePhotosQuery.ts`](../../../src/hooks/usePhotosQuery.ts): 사진 즐겨찾기 토글 Mutation 훅 (`photoFavorite.ts` 위임)
  - `[기존]` [`api.ts`](../../../src/services/api.ts): `exportPhotos` SSE 스트림 클라이언트 및 `AbortSignal` 지원
  - `[기존]` [`useAppStore.ts`](../../../src/store/useAppStore.ts): `selectedPhotoIds` 원자적 선택/부분 해제(`deselectPhotoIds`) 상태 관리
  - `[기존]` [`exportStream.ts`](../../../src/utils/exportStream.ts): WHATWG SSE 청크 파서(`AbortSignal` 취소 방어), `ExportResult` 정규화 및 결과 판정 순수 유틸리티
  - `[기존]` [`folderDeletion.ts`](../../../src/utils/folderDeletion.ts): 폴더 삭제 시 디렉터리 경계 기반 중첩 `selectedFolder` 판별, Zustand 선택 정리 및 React Query 캐시 무효화/제거 유틸리티
  - `[기존]` [`photoExport.ts`](../../../src/utils/photoExport.ts): 내보내기 수명주기 컨트롤러(선택 해제 시 abort/세대 무효화, `partial` 피드백 보존)
  - `[기존]` [`photoFavorite.ts`](../../../src/utils/photoFavorite.ts): 즐겨찾기 토글 직렬화 큐, `['photos']`/`['photoDetail']` 양방향 캐시 동기화 및 롤백 오케스트레이터
  - `[기존]` [`photoReindex.ts`](../../../src/utils/photoReindex.ts): 사진별 재분석 상태 전이, React Query 캐시 동기화 및 사진 전환 격리 오케스트레이터

---

## 🤝 3. 타 도메인 참조 및 경계 계약 (Cross-Domain Dependencies)

* **참조하는 외부 도메인 (Inbound/Read)**:
  - [`00_core_foundation`](../00_core_foundation/README.md): [`ai_factory.py`](../../../backend/app/services/ai_factory.py)(`get_siglip_adapter`, `get_gemma_adapter`), `GPU_LOCK`, `DATABASE_URL` 및 `THUMBNAIL_CACHE_DIR` 설정 참조.
* **외부 도메인에 노출하는 계약 (Outbound/Expose)**:
  - [`02_search_curation`](../02_search_curation/README.md), [`03_ai_critique`](../03_ai_critique/README.md), [`04_studio_ui_analytics`](../04_studio_ui_analytics/README.md) 도메인이 사용할 수 있도록 `PhotoRepository`(SQLite CRUD/필터/통계) 및 `VectorRepository`(ChromaDB 유사도 질의) 인터페이스를 제공합니다.

---

## 🔒 4. 도메인 아키텍처 제약 규칙

1. **원자적 정합성 보장**: AI 분석(Pass 2) 저장 시 반드시 `CompensatingTransactionManager`를 사용하여 ChromaDB `upsert` 후 SQLite `commit`을 수행하며, SQLite 예외 발생 시 ChromaDB 벡터를 즉시 삭제(`vector_repo.delete`)합니다.
2. **SHA-256 Relocation 우선 실행 규칙**: 폴더 동기화 시 실종 레코드 정리(`mark_offline_records`)보다 신규/변경 파일 스캔 및 SHA-256 해시 대조를 먼저 수행하여, 이름 변경이나 폴더 이동된 파일이 기존 레코드(즐겨찾기, 수동 편집 태그, AI 비평)를 잃지 않고 경로만 In-place 재연결되도록 보장합니다.
3. **RAW 디코딩 메모리 보호**: `/api/photos/{id}/original`은 RAW 파일 요청 시 디스크에 임시 파일을 생성하지 않고 [`api/photos.py`](../../../backend/app/api/photos.py)의 `MAX_CONCURRENT_DECODES = 3` 세마포어(`get_decode_semaphore()`) 내부에서 `asyncio.to_thread()`로 인메모리 디코딩 스트리밍합니다.
