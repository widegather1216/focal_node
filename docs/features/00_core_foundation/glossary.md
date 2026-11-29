> 🧭 [Master Hub](../../README.md) / [00_core_foundation](./README.md) / **Glossary** · [Arch](./architecture.md) · [Spec](./spec.md) · [QA](./verification.md) · [ADR](./decisions.md) · [Gotchas](./gotchas.md)

# 📖 [00_core_foundation] Ubiquitous Glossary & Error Codes

## 1. 공통 엔티티, Enum 및 캐시 키 사전

| 표준 용어 / 타입 | 소유 도메인 | 규격 및 값 정의 |
| :--- | :---: | :--- |
| `image_id` (`images.id`) | `01_indexing_storage` | 원본 파일의 SHA-256 64자리 해시값 (SQLite `images.id` 및 ChromaDB `photo_embeddings` 공통 PK) |
| `IndexingStatus` | `01_indexing_storage` | `idle` \| `processing` \| `paused` \| `cancelling` \| `cancelled` \| `error` |
| `IndexingPhase` (`[To-Be]`) | `01_indexing_storage` | `idle` \| `fast_preview` (Pass 1: 해시+EXIF+썸네일) \| `ai_enrichment` (Pass 2: SigLIP 2+Gemma 4) |
| `CritiqueEngine` | `03_ai_critique` | `unipercept` (UniPercept 8B VR+VQA ➔ Gemma 4 직접 비평) \| `gemma4` (단독 심층 비평/폴백) |
| `ExportOutcome` | `01_indexing_storage` | SSE 스트림 최종 판정 상태: `success` \| `partial` (`failed_ids` 보존) \| `failed` |
| `AdaptiveScoringMode` | `03_ai_critique` | EXIF 기반 4대 가중치 모드: `인물/감성 (F<=2.8)` \| `풍경/건축 (F>=5.6)` \| `야경/스트리트 (ISO>=1600)` \| `표준` |
| `TanStack Query Keys` | `01~04` 공통 | `['photos', ...]` · `['photoDetail', photoId]` · `['critiques', ...]` · `['analyticsStats']` |

---

## 2. 표준 HTTP 응답 및 Tauri IPC / 이벤트 계약

| 코드 / 심볼 | 소유 경계 | 발생 조건 및 클라이언트 처리 규칙 |
| :--- | :---: | :--- |
| `400 Bad Request` | `01_indexing_storage` | 빈/상대/널바이트 폴더 경로 입력, 이미 실행 중인 인덱싱/동기화 중복 시작 |
| `404 Not Found` | `01~03` 공통 | 존재하지 않는 `photo_id`, 미등록 폴더 삭제 요청, 벡터 인덱스 공백 또는 임베딩 누락(`/api/search/similar`) |
| `409 Conflict` | `01_indexing_storage` | 활성 인덱싱(`processing`/`paused`/`cancelling`)과 폴더 삭제 경합 시 상호 배제 차단 |
| `422 Unprocessable` | `02_search_curation` | Pydantic `SearchRequest`/`SimilarSearchRequest` 범위 위반(`limit` 1~500, `offset` >= 0) 또는 빈 스마트 앨범 생성 |
| `500 Internal Error` | 전역 | 보상 트랜잭션 실패, 파일시스템 권한 오류 또는 복구 불가 추론 실패 (`ApiHttpError` 전파) |
| `Tauri IPC Commands` | `00_core_foundation` | `get_api_port` (사이드카 포트) · `reveal_in_finder` (`open -R`) · `save_binary_file` (경로/확장자 검증 `.pdf`/`.md` 저장) |
| `Tauri Native Events` | `00_core_foundation` | `model-download-{started,progress,completed}` · `indexing-{progress,completed,paused,resumed,cancelled,error}` · `sync-completed` |
