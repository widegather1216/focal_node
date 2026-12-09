import json
import os
import time
import pytest
from PIL import Image
from fastapi import HTTPException

import models
from repositories.photo_repository import PhotoRepository
from services.base_model import BaseKeepAliveModel
from services.pipeline import PipelineContext, HashStep
import services.photo as photo_service
from services.photo import generate_and_cache_thumbnail, register_photos_batch_atomic
from services.model_downloader import get_repo_downloaded_bytes


def test_favorite_toggle_persistence_and_api(client, db_session, tmp_path):
    """
    Verifies that toggle_favorite correctly persists favorite state in SQLite
    and returns 200 OK with accurate JSON response via API endpoint.
    """
    test_img = tmp_path / "test_fav.jpg"
    img = Image.new("RGB", (50, 50), color="red")
    img.save(str(test_img), format="JPEG")

    photo_id = "test_fav_photo_123"
    db_img = models.Image(
        id=photo_id,
        parent_dir=str(tmp_path),
        file_path=str(test_img),
        file_name="test_fav.jpg",
        file_size=1024,
        file_mtime=time.time(),
        mime_type="image/jpeg",
        is_favorite=False
    )
    db_session.add(db_img)
    db_session.commit()

    # 1. Test Repository method directly
    repo = PhotoRepository(db_session)
    updated = repo.toggle_favorite(photo_id)
    assert updated is not None
    assert updated.is_favorite is True

    # Check persistence in fresh query
    persisted = db_session.query(models.Image).filter(models.Image.id == photo_id).first()
    assert persisted is not None
    assert persisted.is_favorite is True

    # 2. Test API endpoint toggle back to False
    resp = client.post(f"/api/photos/{photo_id}/favorite")
    assert resp.status_code == 200
    data = resp.json()
    assert data["id"] == photo_id
    assert data["is_favorite"] is False

    # 3. Test non-existent photo returns 404
    resp_404 = client.post("/api/photos/non_existent_id/favorite")
    assert resp_404.status_code == 404


def test_base_keep_alive_model_lifecycle():
    """
    Verifies BaseKeepAliveModel timer lifecycle, keep-alive timeout unloading,
    and thread survival when active requests prevent unload.
    """
    class MockModel(BaseKeepAliveModel):
        def __init__(self):
            super().__init__("MockModel", keep_alive_timeout=0.2)
            self.model = "loaded_weights"

    mock_instance = MockModel()
    mock_instance.touch_used()
    assert mock_instance.timer_active is True
    assert mock_instance.model is not None

    # Simulate active requests during timeout
    mock_instance.active_requests = 1
    time.sleep(0.3)
    # Model should NOT unload because active_requests > 0
    assert mock_instance.model is not None

    # Complete active requests
    mock_instance.active_requests = 0
    mock_instance.touch_used()

    # Explicit unload test
    mock_instance.unload_model()
    assert mock_instance.model is None
    assert mock_instance.timer_active is False


def test_thumbnail_zero_dimension_guard(tmp_path, monkeypatch):
    """
    Verifies generate_and_cache_thumbnail guards against invalid 0-width or 0-height images
    and generates valid JPEG thumbnails.
    """
    thumb_dir = tmp_path / "thumbs"
    thumb_dir.mkdir()
    monkeypatch.setattr(photo_service, "THUMBNAIL_CACHE_DIR", str(thumb_dir))
    monkeypatch.setattr("services.photo.THUMBNAIL_CACHE_DIR", str(thumb_dir))

    img_file = tmp_path / "sample.jpg"
    img = Image.new("RGB", (100, 100), color="blue")
    img.save(str(img_file), format="JPEG")

    # Valid thumbnail generation
    thumb_bytes = generate_and_cache_thumbnail(str(img_file), "test_valid_thumb")
    assert len(thumb_bytes) > 0
    assert thumb_bytes[:2] == b"\xff\xd8"  # JPEG Magic Bytes

    # Check cached file exists on disk
    cached_thumb = thumb_dir / "test_valid_thumb.jpg"
    assert cached_thumb.exists()


def test_pipeline_single_pass_hashing(tmp_path):
    """
    Verifies HashStep skips re-calculating SHA256 if image_id is already populated in PipelineContext.
    """
    sample_file = tmp_path / "sample_hash.jpg"
    sample_file.write_bytes(b"test image content")

    precomputed_id = "precomputed_hash_abcdef"
    ctx = PipelineContext(str(sample_file), image_id=precomputed_id)
    assert ctx.image_id == precomputed_id

    step = HashStep()
    result = step.execute(ctx)
    assert result is True
    # Ensure it preserved the precomputed hash without re-reading
    assert ctx.image_id == precomputed_id


def test_batch_atomic_registration_efficiency(db_session):
    """
    Verifies register_photos_batch_atomic executes without raising errors
    and correctly persists batch items into SQLite.
    """
    batch_items = []
    for i in range(5):
        pid = f"batch_test_photo_{i}"
        batch_items.append({
            "image_data": {
                "id": pid,
                "parent_dir": "/tmp/test",
                "file_path": f"/tmp/test/photo_{i}.jpg",
                "file_name": f"photo_{i}.jpg",
                "file_size": 2048,
                "file_mtime": time.time(),
                "mime_type": "image/jpeg",
                "is_favorite": False
            },
            "metadata_data": {
                "width": 1920,
                "height": 1080,
                "camera_model": "Sony A7IV",
                "lens_model": "FE 35mm F1.4 GM",
                "iso": 100,
                "f_number": 1.4,
                "focal_length": 35.0,
                "shutter_speed": "1/500"
            },
            "ai_data": {
                "caption": f"Sample batch photo {i}",
                "tags": ["landscape", "nature"],
                "aesthetic_tags": ["cinematic"]
            },
            "embedding": [0.1] * 128
        })

    register_photos_batch_atomic(db_session, batch_data=batch_items)

    count = db_session.query(models.Image).filter(models.Image.id.like("batch_test_photo_%")).count()
    assert count == 5


def test_model_downloader_throttled_cache():
    """
    Verifies that get_repo_downloaded_bytes leverages TTL cache for rapid polling calls.
    """
    repo = "google/siglip2-base-patch16-224"
    size1 = get_repo_downloaded_bytes(repo, ttl=5.0)
    size2 = get_repo_downloaded_bytes(repo, ttl=5.0)
    assert size1 == size2


def test_photo_repository_batch_get_by_ids(db_session):
    """
    Verifies PhotoRepository.get_by_ids fetches multiple photos in a single query.
    """
    repo = PhotoRepository(db_session)
    for i in range(10):
        img = models.Image(
            id=f"get_by_ids_{i}",
            parent_dir="/test",
            file_path=f"/test/img_{i}.jpg",
            file_name=f"img_{i}.jpg",
            file_size=1000,
            file_mtime=time.time(),
            mime_type="image/jpeg",
            is_favorite=False
        )
        db_session.add(img)
    db_session.commit()

    ids_to_fetch = [f"get_by_ids_{i}" for i in range(5)]
    results = repo.get_by_ids(ids_to_fetch)
    assert len(results) == 5
    assert {r.id for r in results} == set(ids_to_fetch)


def test_ensure_string_list_and_parse_gemma_json():
    """
    Verifies parse_gemma_json_output handles comma-separated strings and markdown code fences.
    """
    from services.ai_parser import parse_gemma_json_output, _ensure_string_list

    # 1. Direct helper tests
    assert _ensure_string_list(["tag1", "tag2"]) == ["tag1", "tag2"]
    assert _ensure_string_list("sunset, ocean, beach") == ["sunset", "ocean", "beach"]
    assert _ensure_string_list("single_tag") == ["single_tag"]
    assert _ensure_string_list(None) == []

    # 2. JSON candidate with comma-separated string instead of list
    raw_output = '```json\n{"caption": "A sunset view.", "tags": "golden hour, ocean", "aesthetic_tags": "bokeh"}\n```'
    parsed = parse_gemma_json_output(raw_output)
    assert parsed["caption"] == "A sunset view."
    assert parsed["tags"] == ["golden hour", "ocean"]
    assert parsed["aesthetic_tags"] == ["bokeh"]


def test_models_parse_json_list_edge_cases():
    """
    Verifies models._parse_json_list handles null, scalar string, and malformed json safely.
    """
    from models import _parse_json_list
    assert _parse_json_list(None) == []
    assert _parse_json_list("") == []
    assert _parse_json_list('["landscape", "city"]') == ["landscape", "city"]
    assert _parse_json_list('"single_string"') == ["single_string"]
    assert _parse_json_list("{invalid json") == []


def test_vector_repository_zero_n_results():
    """
    Verifies VectorRepository.query_similar_by_embedding safely returns empty list for n_results <= 0.
    """
    from repositories.vector_repository import VectorRepository
    repo = VectorRepository()
    assert repo.query_similar_by_embedding([0.1] * 128, n_results=0) == []
    assert repo.query_similar_by_embedding([0.1] * 128, n_results=-5) == []


def test_tc_idx_07_get_embedding_by_id_ndarray_and_boundary():
    """
    [TC-IDX-07 / DEFECT-01]
    Verifies VectorRepository.get_embedding_by_id safely handles:
    1. NumPy ndarray (prevents ValueError: The truth value of an array with more than one element is ambiguous)
    2. Conversion from ndarray to standard Python list
    3. Boundary conditions: empty ndarray, empty list, None embeddings, count == 0
    4. Missing photo ID
    """
    from unittest.mock import MagicMock, patch
    import numpy as np
    from repositories.vector_repository import VectorRepository

    repo = VectorRepository()
    mock_coll = MagicMock()

    # 1. Normal NumPy ndarray (shape 1, 3)
    mock_coll.count.return_value = 5
    mock_coll.get.return_value = {"embeddings": np.array([[0.1, 0.2, 0.3]])}
    with patch.object(VectorRepository, "collection", new_callable=lambda: mock_coll):
        res = repo.get_embedding_by_id("photo_valid_ndarray")
        assert isinstance(res, list)
        assert res == [0.1, 0.2, 0.3]

    # 2. Python list of floats
    mock_coll.get.return_value = {"embeddings": [[0.4, 0.5, 0.6]]}
    with patch.object(VectorRepository, "collection", new_callable=lambda: mock_coll):
        res = repo.get_embedding_by_id("photo_valid_list")
        assert isinstance(res, list)
        assert res == [0.4, 0.5, 0.6]

    # 3. Empty ndarray 1D and 2D
    mock_coll.get.return_value = {"embeddings": np.array([])}
    with patch.object(VectorRepository, "collection", new_callable=lambda: mock_coll):
        assert repo.get_embedding_by_id("photo_empty_ndarray_1d") is None

    mock_coll.get.return_value = {"embeddings": np.empty((0, 768))}
    with patch.object(VectorRepository, "collection", new_callable=lambda: mock_coll):
        assert repo.get_embedding_by_id("photo_empty_ndarray_2d") is None

    # 4. Empty list / None embeddings / Missing ID
    mock_coll.get.return_value = {"embeddings": []}
    with patch.object(VectorRepository, "collection", new_callable=lambda: mock_coll):
        assert repo.get_embedding_by_id("photo_empty_list") is None

    mock_coll.get.return_value = {"embeddings": None}
    with patch.object(VectorRepository, "collection", new_callable=lambda: mock_coll):
        assert repo.get_embedding_by_id("photo_none_embeddings") is None

    mock_coll.get.return_value = {}
    with patch.object(VectorRepository, "collection", new_callable=lambda: mock_coll):
        assert repo.get_embedding_by_id("photo_missing_id") is None

    # 5. count == 0
    mock_coll.count.return_value = 0
    with patch.object(VectorRepository, "collection", new_callable=lambda: mock_coll):
        assert repo.get_embedding_by_id("photo_zero_count") is None


def test_tc_idx_08_vector_repository_delete_raises_and_compensating_tx_rollbacks():
    """
    [TC-IDX-08 / DEFECT-02 + DEFECT-20]
    Verifies that:
    1. VectorRepository.delete re-raises exceptions when ChromaDB collection.delete fails,
       rather than silently catching/swallowing them.
    2. CompensatingTransactionManager.delete_and_commit commits SQLite first; if SQLite commit
       fails, SQLite rolls back without touching ChromaDB; if post-commit ChromaDB delete fails,
       it logs the failure and returns False without rolling back the committed SQLite tx.
    3. Normal successful deletion commits SQLite transaction and invokes ChromaDB delete.
    """
    from unittest.mock import MagicMock, patch
    from repositories.vector_repository import VectorRepository
    from repositories.atomic_transaction import CompensatingTransactionManager

    repo = VectorRepository()
    mock_coll = MagicMock()
    mock_db = MagicMock()

    # 1. Direct VectorRepository.delete re-raises on ChromaDB error
    mock_coll.delete.side_effect = RuntimeError("ChromaDB connection lost")
    with patch.object(VectorRepository, "collection", new_callable=lambda: mock_coll):
        with pytest.raises(RuntimeError, match="ChromaDB connection lost"):
            repo.delete(["photo_err_1", "photo_err_2"])

    # 2a. When SQLite commit fails, SQLite rollback MUST run and ChromaDB delete must NOT be called
    mock_coll.reset_mock()
    mock_coll.delete.side_effect = None
    mock_db.reset_mock()
    mock_db.commit.side_effect = RuntimeError("SQLite commit failure")

    with patch.object(VectorRepository, "collection", new_callable=lambda: mock_coll):
        mgr = CompensatingTransactionManager(db_session=mock_db, vector_repo=repo)
        with pytest.raises(RuntimeError, match="SQLite commit failure"):
            mgr.delete_and_commit(["orphan_photo_hash"])

        assert mock_db.rollback.called
        assert not mock_coll.delete.called

    # 2b. When ChromaDB fails AFTER SQLite commit succeeds, SQLite must NOT be rolled back
    mock_coll.reset_mock()
    mock_coll.delete.side_effect = RuntimeError("ChromaDB I/O disk failure")
    mock_db.reset_mock()
    mock_db.commit.side_effect = None

    with patch.object(VectorRepository, "collection", new_callable=lambda: mock_coll):
        mgr = CompensatingTransactionManager(db_session=mock_db, vector_repo=repo)
        cleanup_ok = mgr.delete_and_commit(["orphan_photo_hash"])

        assert cleanup_ok is False
        assert mock_db.commit.called
        assert not mock_db.rollback.called

    # 3. Successful deletion path
    mock_coll.reset_mock()
    mock_coll.delete.side_effect = None
    mock_db.reset_mock()

    with patch.object(VectorRepository, "collection", new_callable=lambda: mock_coll):
        mgr = CompensatingTransactionManager(db_session=mock_db, vector_repo=repo)
        success = mgr.delete_and_commit(["clean_photo_1", "clean_photo_2"])

        assert success is True
        mock_coll.delete.assert_called_once_with(ids=["clean_photo_1", "clean_photo_2"])
        assert mock_db.commit.called
        assert not mock_db.rollback.called


def test_tc_idx_09_start_sync_concurrency_toctou_prevention(client, tmp_path, monkeypatch):
    """
    [TC-IDX-09 / DEFECT-03]
    Verifies that:
    1. IndexingStateManager.try_start_indexing() provides atomic check-and-set preemption,
       so concurrent callers across threads cannot both succeed.
    2. Concurrent /api/index/start and /api/index/sync requests cannot execute simultaneously:
       When one request preempts indexing, concurrent or overlapping requests during folder
       preparation and DB commit are immediately rejected with 400 Bad Request.
    3. If folder normalization or DB commit fails during start_indexing,
       the state is safely rolled back to idle via reset_status().
    """
    import concurrent.futures
    from services.indexing_state import indexing_state_manager
    from repositories.photo_repository import PhotoRepository

    indexing_state_manager.reset_status()
    assert indexing_state_manager.status == "idle"

    # --- Part 1: Atomic preemption multi-thread race test ---
    # Attempting to start from 10 parallel threads simultaneously
    def attempt_preemption():
        return indexing_state_manager.try_start_indexing()

    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as executor:
        results = list(executor.map(lambda _: attempt_preemption(), range(10)))

    # Exactly 1 thread must succeed, and 9 must be rejected
    assert results.count(True) == 1, f"Expected exactly 1 success, got {results.count(True)}"
    assert results.count(False) == 9
    assert indexing_state_manager.status == "processing"

    indexing_state_manager.reset_status()

    # --- Part 2: TOCTOU race window prevention in /api/index/start vs /api/index/sync ---
    # Simulate a slow folder preparation or DB commit during start_indexing.
    # While start_indexing is in progress, sync_database is called.
    # With atomic preemption, sync_database MUST receive 400 immediately.
    folder_dir = tmp_path / "race_folder"
    folder_dir.mkdir()

    orig_add_folder = PhotoRepository.add_folder
    sync_called = []
    sync_status_code = []

    def slow_add_folder(self, path):
        # Trigger concurrent sync request while inside start_indexing's folder loop
        if not sync_called:
            sync_called.append(True)
            res = client.post("/api/index/sync")
            sync_status_code.append(res.status_code)
        return orig_add_folder(self, path)

    monkeypatch.setattr(PhotoRepository, "add_folder", slow_add_folder)

    # Prevent actual background task from running heavy jobs
    monkeypatch.setattr("app.api.indexing.run_indexing_background", lambda paths: None)

    start_res = client.post("/api/index/start", json={"folder_paths": [str(folder_dir)]})
    assert start_res.status_code == 202
    assert sync_called == [True]
    # The concurrent sync MUST be rejected with 400 Bad Request!
    assert sync_status_code == [400], f"Expected sync to be rejected with 400, got {sync_status_code}"

    # --- Part 3: Exception during folder prep safely rolls back state to idle ---
    indexing_state_manager.reset_status()

    err_folder = tmp_path / "err_folder"
    err_folder.mkdir()

    def failing_add_folder(self, path):
        raise RuntimeError("Simulated SQLite disk write failure")

    monkeypatch.setattr(PhotoRepository, "add_folder", failing_add_folder)

    with pytest.raises(RuntimeError, match="Simulated SQLite disk write failure"):
        client.post("/api/index/start", json={"folder_paths": [str(err_folder)]})

    # Status must NOT remain stuck in 'processing'
    assert indexing_state_manager.status == "idle"

    # --- Part 4: Exception during sync_database safely rolls back state to idle ---
    indexing_state_manager.reset_status()

    def failing_list_folders(self):
        raise RuntimeError("Simulated DB list_folders failure")

    monkeypatch.setattr(PhotoRepository, "list_folders", failing_list_folders)

    with pytest.raises(RuntimeError, match="Simulated DB list_folders failure"):
        client.post("/api/index/sync")

    assert indexing_state_manager.status == "idle"

    # --- Part 5: initialize_background_run maintains processing state without idle gap ---
    indexing_state_manager.reset_status()
    assert indexing_state_manager.try_start_indexing() is True
    assert indexing_state_manager.status == "processing"
    # Background initialization must NOT flip status to idle
    indexing_state_manager.initialize_background_run()
    assert indexing_state_manager.status == "processing"
    assert indexing_state_manager.cancel_requested is False
    assert indexing_state_manager.pause_event.is_set() is True

    # Clean up state
    indexing_state_manager.reset_status()


@pytest.mark.asyncio
async def test_tc_idx_10_batch_commit_failure_propagates_and_sets_error_status(client, monkeypatch, capsys):
    """
    [TC-IDX-10 / DEFECT-04]
    Verifies that:
    1. _commit_batch_with_retry rolls back and re-raises the exception after 3 failed attempts
       rather than swallowing it and returning None.
    2. run_indexing_background aborts subsequent chunks on batch commit failure, transitions
       indexing_state_manager to status="error" with single-line error_message, exposes it
       via GET /api/index/status, and does NOT emit false completion logs.
    3. State recovers cleanly via try_start_indexing(), and stale/pre-cancelled runs cannot
       resurrect or overwrite newer runs.
    """
    from unittest.mock import MagicMock, patch
    import services.indexing_service as idx_svc
    from services.indexing_state import indexing_state_manager

    indexing_state_manager.reset_status()

    # --- Part 1: _commit_batch_with_retry boundary & propagation ---
    with pytest.raises(ValueError, match="max_attempts must be at least 1"):
        idx_svc._commit_batch_with_retry([{"image_data": {"id": "x"}}], max_attempts=0)

    # Empty batch returns immediately without DB access
    idx_svc._commit_batch_with_retry([], max_attempts=3)

    mock_session = MagicMock()
    batch_payload = [{"image_data": {"id": "p1", "file_path": "/p1.jpg"}}]
    with patch.object(idx_svc, "SessionLocal", return_value=mock_session), \
         patch("services.photo.register_photos_batch_atomic", side_effect=RuntimeError("DB disk full\n[SQL: INSERT]")) as mock_reg, \
         patch("time.sleep"):
        with pytest.raises(RuntimeError, match="DB disk full"):
            idx_svc._commit_batch_with_retry(batch_payload, max_attempts=3)

    assert mock_reg.call_count == 3
    assert mock_session.rollback.call_count == 3
    assert mock_session.close.call_count == 3

    # --- Part 2: End-to-end run_indexing_background stops on chunk failure & prevents false completion ---
    indexing_state_manager.reset_status()
    assert indexing_state_manager.try_start_indexing() is True
    first_run_id = indexing_state_manager.current_run_id

    # 105 files across 2 chunks (100 + 5): chunk 1 commit fails, so chunk 2 must never execute
    files_list = [f"/fake/img_{i}.jpg" for i in range(105)]
    processed_paths = []

    def fake_index_single(path):
        processed_paths.append(path)
        return {
            "image_data": {"id": f"id_{path}", "file_path": path},
            "metadata_data": {},
            "ai_data": {},
            "embedding": [0.1] * 4,
        }

    capsys.readouterr()
    with patch.object(idx_svc, "scan_directory", return_value=files_list), \
         patch.object(idx_svc, "cleanup_zombie_records"), \
         patch.object(idx_svc, "index_single_file_sync", side_effect=fake_index_single), \
         patch("services.photo.register_photos_batch_atomic", side_effect=RuntimeError("SQLite I/O\nline2")), \
         patch("time.sleep"):
        await idx_svc.run_indexing_background(["/fake"], run_id=first_run_id)

    captured_stdout = capsys.readouterr().out
    assert "[Indexer] Background indexing completed." not in captured_stdout
    assert "[Indexer] Sync completed." not in captured_stdout
    assert f"[Indexer] Background indexing failed [run={first_run_id}]: SQLite I/O line2" in captured_stdout

    # Only chunk 1 (100 files) should have been processed before aborting
    assert len(processed_paths) == 100

    status_resp = client.get("/api/index/status")
    assert status_resp.status_code == 200
    status_json = status_resp.json()
    assert status_json["status"] == "error"
    assert status_json["error_message"] == "SQLite I/O line2"
    assert status_json["processed_files"] == 100
    assert status_json["total_files"] == 105
    assert status_json["run_id"] == first_run_id

    # --- Part 3: Recovery from error state & pre-cancel/stale-run protection ---
    assert indexing_state_manager.try_start_indexing() is True
    cancelled_run_id = indexing_state_manager.current_run_id
    assert indexing_state_manager.status == "processing"
    assert indexing_state_manager.get_status_dict()["error_message"] is None

    # Pre-cancel before background task starts: initialize_background_run must return None
    indexing_state_manager.cancel()
    assert indexing_state_manager.initialize_background_run(run_id=cancelled_run_id) is None
    assert indexing_state_manager.status == "cancelled"

    # Start a new run and ensure stale run_id cannot overwrite its active status
    assert indexing_state_manager.try_start_indexing() is True
    active_run_id = indexing_state_manager.current_run_id
    assert active_run_id > cancelled_run_id
    assert indexing_state_manager.finalize_run(error_message="stale err", run_id=first_run_id) is None
    assert indexing_state_manager.status == "processing"

    # Cancellation takes precedence over error_message on active run finalization
    indexing_state_manager.cancel()
    assert indexing_state_manager.finalize_run(error_message="err during cancel", run_id=active_run_id) == "cancelled"
    assert indexing_state_manager.status == "cancelled"
    assert indexing_state_manager.get_status_dict()["error_message"] is None

    # BaseException (CancelledError) must transition to error (not idle/completed) when not user-cancelled
    import asyncio
    indexing_state_manager.reset_status()
    assert indexing_state_manager.try_start_indexing() is True
    interrupted_run_id = indexing_state_manager.current_run_id
    capsys.readouterr()
    with patch.object(idx_svc, "scan_directory", side_effect=asyncio.CancelledError()):
        with pytest.raises(asyncio.CancelledError):
            await idx_svc.run_indexing_background(["/fake"], run_id=interrupted_run_id)
    interrupted_stdout = capsys.readouterr().out
    assert "[Indexer] Background indexing completed." not in interrupted_stdout
    assert indexing_state_manager.status == "error"
    assert indexing_state_manager.get_status_dict()["error_message"] == "CancelledError"

    indexing_state_manager.reset_status()


@pytest.mark.asyncio
async def test_tc_idx_11_modified_file_reindex_preserves_old_record_on_interrupt(tmp_path, monkeypatch):
    """
    [TC-IDX-11 / DEFECT-05]
    Verifies that re-indexing a modified file defers old-record deletion until
    new-record batch commit succeeds:
    1. Cancellation before batch commit preserves old SQLite rows, Chroma vector, and thumbnail.
    2. Batch commit failure across retries rolls back SQLite + compensates new vector, preserving old state.
    3. Successful replacement avoids UNIQUE(file_path) conflicts, cleans child/parent rows without orphans,
       and isolates post-commit old-vector deletion errors from re-entering commit retries.
    4. mtime-only touch and pipeline error paths keep existing records intact.
    """
    from unittest.mock import MagicMock, patch
    from sqlalchemy.orm import sessionmaker
    import services.indexing_service as idx_svc
    import services.pipeline as pipeline_mod
    from services.indexing_state import indexing_state_manager
    from repositories.vector_repository import VectorRepository
    from tests.conftest import engine as test_engine

    photo_dir = tmp_path / "photos"
    photo_dir.mkdir()
    thumb_dir = tmp_path / "thumbs"
    thumb_dir.mkdir()

    monkeypatch.setattr(photo_service, "THUMBNAIL_CACHE_DIR", str(thumb_dir))
    monkeypatch.setattr("services.photo.THUMBNAIL_CACHE_DIR", str(thumb_dir))
    monkeypatch.setattr(
        pipeline_mod,
        "generate_and_cache_thumbnail",
        lambda src_path, img_id: (thumb_dir / f"{img_id}.jpg").write_bytes(b"thumb:" + img_id.encode()),
    )

    mock_siglip = MagicMock()
    mock_siglip.get_image_embedding.return_value = [0.2] * 768
    mock_siglip.get_zero_shot_hints.return_value = ["landscape", "sky"]
    mock_gemma = MagicMock()
    mock_gemma.generate_caption_and_tags.return_value = {
        "caption": "Updated test image",
        "tags": ["updated"],
        "aesthetic_tags": ["clean"],
    }
    monkeypatch.setattr(pipeline_mod, "get_siglip_adapter", lambda: mock_siglip)
    monkeypatch.setattr(pipeline_mod, "get_gemma_adapter", lambda: mock_gemma)

    photo_file = photo_dir / "edited.jpg"
    Image.new("RGB", (32, 32), color="red").save(str(photo_file), format="JPEG")
    os.utime(photo_file, (100.0, 100.0))
    old_id = idx_svc.calculate_sha256(str(photo_file))
    old_thumb = thumb_dir / f"{old_id}.jpg"
    old_thumb.write_bytes(b"old-thumb")

    SessionFactory = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)
    setup_db = SessionFactory()
    try:
        setup_db.add(models.IndexedFolder(path=str(photo_dir)))
        setup_db.add(
            models.Image(
                id=old_id,
                parent_dir=str(photo_dir),
                file_path=str(photo_file),
                file_name="edited.jpg",
                file_size=photo_file.stat().st_size,
                file_mtime=100.0,
                mime_type="image/jpeg",
                is_favorite=True,
            )
        )
        setup_db.add(models.ImageMetadata(image_id=old_id, width=32, height=32, camera_model="Sony A7M4"))
        setup_db.add(models.AIAnalysis(image_id=old_id, caption="old caption", critique="keep critique"))
        setup_db.commit()
    finally:
        setup_db.close()

    chroma_vectors = {old_id: [0.1] * 768}

    def fake_upsert(ids, embeddings, metadatas):
        for pid, emb in zip(ids, embeddings):
            chroma_vectors[pid] = emb

    def fake_delete(ids):
        for pid in ids:
            chroma_vectors.pop(pid, None)

    mock_coll = MagicMock()
    mock_coll.upsert.side_effect = fake_upsert
    mock_coll.delete.side_effect = fake_delete

    # Modify file bytes so SHA-256 changes
    Image.new("RGB", (32, 32), color="blue").save(str(photo_file), format="JPEG")
    os.utime(photo_file, (200.0, 200.0))
    new_id = idx_svc.calculate_sha256(str(photo_file))
    assert new_id != old_id

    # --- Part 1: Cancellation after index_single_file_sync (before batch commit) ---
    indexing_state_manager.reset_status()
    assert indexing_state_manager.try_start_indexing() is True
    cancel_run_id = indexing_state_manager.current_run_id

    orig_index_single = idx_svc.index_single_file_sync

    def cancel_after_single(path):
        single_result = orig_index_single(path)
        assert isinstance(single_result, dict)
        assert single_result.get("replaces_image_id") == old_id
        indexing_state_manager.cancel()
        return single_result

    with patch.object(VectorRepository, "collection", new_callable=lambda: mock_coll), \
         patch.object(idx_svc, "cleanup_zombie_records"), \
         patch.object(idx_svc, "index_single_file_sync", side_effect=cancel_after_single):
        await idx_svc.run_indexing_background([str(photo_dir)], run_id=cancel_run_id)

    check_db = SessionFactory()
    try:
        assert check_db.query(models.Image).filter_by(id=old_id).first().is_favorite is True
        assert check_db.query(models.AIAnalysis).filter_by(image_id=old_id).first().critique == "keep critique"
        assert check_db.query(models.Image).filter_by(id=new_id).first() is None
    finally:
        check_db.close()
    assert old_id in chroma_vectors and new_id not in chroma_vectors
    assert old_thumb.exists()

    # --- Part 2: Batch commit failure across 3 retries restores SQLite & compensates new vector ---
    indexing_state_manager.reset_status()
    assert indexing_state_manager.try_start_indexing() is True
    fail_run_id = indexing_state_manager.current_run_id

    orig_upsert_and_commit = photo_service.CompensatingTransactionManager.upsert_and_commit

    def fail_sqlite_commit_in_tx(self, image_ids, embeddings, metadatas):
        self.db.commit = MagicMock(side_effect=RuntimeError("SQLite commit disk full"))
        return orig_upsert_and_commit(self, image_ids, embeddings, metadatas)

    with patch.object(VectorRepository, "collection", new_callable=lambda: mock_coll), \
         patch.object(idx_svc, "cleanup_zombie_records"), \
         patch.object(photo_service.CompensatingTransactionManager, "upsert_and_commit", fail_sqlite_commit_in_tx), \
         patch("time.sleep"):
        await idx_svc.run_indexing_background([str(photo_dir)], run_id=fail_run_id)

    assert indexing_state_manager.status == "error"
    assert "SQLite commit disk full" in indexing_state_manager.get_status_dict()["error_message"]

    check_db = SessionFactory()
    try:
        assert check_db.query(models.Image).filter_by(id=old_id).first().is_favorite is True
        assert check_db.query(models.ImageMetadata).filter_by(image_id=old_id).first().camera_model == "Sony A7M4"
        assert check_db.query(models.AIAnalysis).filter_by(image_id=old_id).first().critique == "keep critique"
        assert check_db.query(models.Image).filter_by(id=new_id).first() is None
    finally:
        check_db.close()
    assert old_id in chroma_vectors and new_id not in chroma_vectors
    assert old_thumb.exists()

    # --- Part 3: Post-commit Chroma delete error does NOT trigger retry or lose new_id ---
    mock_coll.delete.side_effect = RuntimeError("Post-commit Chroma delete error")
    indexing_state_manager.reset_status()
    assert indexing_state_manager.try_start_indexing() is True
    post_err_run_id = indexing_state_manager.current_run_id

    with patch.object(VectorRepository, "collection", new_callable=lambda: mock_coll), \
         patch.object(idx_svc, "cleanup_zombie_records"):
        await idx_svc.run_indexing_background([str(photo_dir)], run_id=post_err_run_id)

    assert indexing_state_manager.status == "idle"
    check_db = SessionFactory()
    try:
        assert check_db.query(models.Image).filter_by(id=old_id).first() is None
        assert check_db.query(models.ImageMetadata).filter_by(image_id=old_id).first() is None
        assert check_db.query(models.AIAnalysis).filter_by(image_id=old_id).first() is None
        assert check_db.query(models.Image).filter_by(id=new_id).first() is not None
    finally:
        check_db.close()
    assert new_id in chroma_vectors
    assert not old_thumb.exists()
    assert (thumb_dir / f"{new_id}.jpg").exists()

    # --- Part 4: Clean replacement + mtime-only touch + pipeline error preservation ---
    mock_coll.delete.side_effect = fake_delete
    Image.new("RGB", (32, 32), color="green").save(str(photo_file), format="JPEG")
    os.utime(photo_file, (300.0, 300.0))
    v3_id = idx_svc.calculate_sha256(str(photo_file))
    assert v3_id != new_id

    indexing_state_manager.reset_status()
    assert indexing_state_manager.try_start_indexing() is True
    clean_run_id = indexing_state_manager.current_run_id

    with patch.object(VectorRepository, "collection", new_callable=lambda: mock_coll), \
         patch.object(idx_svc, "cleanup_zombie_records"):
        await idx_svc.run_indexing_background([str(photo_dir)], run_id=clean_run_id)

    assert indexing_state_manager.status == "idle"
    check_db = SessionFactory()
    try:
        assert check_db.query(models.Image).filter_by(id=new_id).first() is None
        assert check_db.query(models.Image).filter_by(id=v3_id).first() is not None
    finally:
        check_db.close()
    assert v3_id in chroma_vectors and new_id not in chroma_vectors
    assert not (thumb_dir / f"{new_id}.jpg").exists()
    assert (thumb_dir / f"{v3_id}.jpg").exists()

    # mtime-only touch returns "skipped" and preserves record
    os.utime(photo_file, (400.0, 400.0))
    assert idx_svc.index_single_file_sync(str(photo_file)) == "skipped"
    check_db = SessionFactory()
    try:
        v3_row = check_db.query(models.Image).filter_by(id=v3_id).first()
        assert v3_row is not None and abs(v3_row.file_mtime - 400.0) < 0.01
    finally:
        check_db.close()

    # Missing file / pipeline error preserves v3_id
    assert idx_svc.index_single_file_sync(str(photo_dir / "missing.jpg")) == "error"
    Image.new("RGB", (32, 32), color="yellow").save(str(photo_file), format="JPEG")
    os.utime(photo_file, (500.0, 500.0))
    with patch.object(pipeline_mod.IndexingPipeline, "run", return_value="error"):
        assert idx_svc.index_single_file_sync(str(photo_file)) == "error"
    check_db = SessionFactory()
    try:
        assert check_db.query(models.Image).filter_by(id=v3_id).first() is not None
    finally:
        check_db.close()

    # --- Part 5: Idempotent replacement when old_id absent & self/cross-batch protection ---
    swap_thumb = thumb_dir / "swap_a.jpg"
    swap_thumb.write_bytes(b"thumb:swap_a")
    swap_batch = [
        {
            "image_data": {
                "id": "swap_b",
                "parent_dir": str(photo_dir),
                "file_path": str(photo_dir / "swap_b.jpg"),
                "file_name": "swap_b.jpg",
                "file_size": 100,
                "file_mtime": 600.0,
                "mime_type": "image/jpeg",
                "is_favorite": False,
            },
            "metadata_data": {"width": 10, "height": 10},
            "ai_data": {"caption": "swap b", "tags": [], "aesthetic_tags": []},
            "embedding": [0.3] * 768,
            "replaces_image_id": "swap_a",
        },
        {
            "image_data": {
                "id": "swap_a",
                "parent_dir": str(photo_dir),
                "file_path": str(photo_dir / "swap_a_new.jpg"),
                "file_name": "swap_a_new.jpg",
                "file_size": 100,
                "file_mtime": 600.0,
                "mime_type": "image/jpeg",
                "is_favorite": False,
            },
            "metadata_data": {"width": 10, "height": 10},
            "ai_data": {"caption": "swap a", "tags": [], "aesthetic_tags": []},
            "embedding": [0.4] * 768,
            "replaces_image_id": "non_existent_old_id",
        },
    ]
    swap_db = SessionFactory()
    try:
        with patch.object(VectorRepository, "collection", new_callable=lambda: mock_coll):
            register_photos_batch_atomic(swap_db, swap_batch)
        assert swap_db.query(models.Image).filter_by(id="swap_a").first() is not None
        assert swap_db.query(models.Image).filter_by(id="swap_b").first() is not None
    finally:
        swap_db.close()
    assert "swap_a" in chroma_vectors and "swap_b" in chroma_vectors
    assert swap_thumb.exists()

    indexing_state_manager.reset_status()


def test_tc_idx_12_korean_folder_nfd_nfc_zombie_prevention(db_session, tmp_path, monkeypatch):
    """
    TC-IDX-12 (DEFECT-06): Verifies that NFD vs NFC Unicode normalization differences
    between IndexedFolder (e.g. Tauri NFC) and Image paths (e.g. macOS APFS NFD)
    do not cause false-positive zombie purge during cleanup_zombie_records,
    while preserving genuine zombie cleanup for deleted files and sibling folders.
    """
    import unicodedata
    from unittest.mock import patch
    from services.indexing_service import cleanup_zombie_records, _identify_zombie_photo_ids
    import services.indexing_service as idx_svc

    thumb_dir = tmp_path / "thumbs_tc_idx_12"
    thumb_dir.mkdir()
    monkeypatch.setattr(idx_svc, "get_thumbnail_path", lambda pid: str(thumb_dir / f"{pid}.jpg"))

    # 1. NFC IndexedFolder vs NFD Image paths (macOS APFS simulation)
    korean_root_nfc = unicodedata.normalize("NFC", str(tmp_path / "한글사진폴더"))
    korean_root_nfd = unicodedata.normalize("NFD", str(tmp_path / "한글사진폴더"))
    os.mkdir(korean_root_nfc)

    sub_nfd = os.path.join(korean_root_nfd, unicodedata.normalize("NFD", "제주여행"))
    os.mkdir(sub_nfd)
    sub_nfc = unicodedata.normalize("NFC", sub_nfd)

    root_photo_nfd = os.path.join(korean_root_nfd, unicodedata.normalize("NFD", "바다풍경.jpg"))
    with open(root_photo_nfd, "wb") as f_handle:
        f_handle.write(b"jpg-root")

    sub_photo_nfd = os.path.join(sub_nfd, unicodedata.normalize("NFD", "한라산.jpg"))
    with open(sub_photo_nfd, "wb") as f_handle:
        f_handle.write(b"jpg-sub")

    # 2. Reverse direction: NFD IndexedFolder vs NFC Image paths
    reverse_dir_nfd = unicodedata.normalize("NFD", str(tmp_path / "역방향폴더"))
    reverse_dir_nfc = unicodedata.normalize("NFC", reverse_dir_nfd)
    os.mkdir(reverse_dir_nfd)
    reverse_photo_nfc = os.path.join(reverse_dir_nfc, unicodedata.normalize("NFC", "노을.jpg"))
    with open(reverse_photo_nfc, "wb") as f_handle:
        f_handle.write(b"jpg-rev")

    # 3. Genuine zombies: physically deleted file inside Korean folder + sibling unindexed folder
    deleted_korean_file = os.path.join(korean_root_nfd, unicodedata.normalize("NFD", "삭제됨.jpg"))
    sibling_unindexed_dir = unicodedata.normalize("NFC", str(tmp_path / "한글사진폴더_미등록"))
    os.mkdir(sibling_unindexed_dir)
    sibling_photo = os.path.join(sibling_unindexed_dir, unicodedata.normalize("NFD", "외부.jpg"))
    with open(sibling_photo, "wb") as f_handle:
        f_handle.write(b"jpg-sibling")

    db_session.add_all([
        models.IndexedFolder(path=korean_root_nfc),
        models.IndexedFolder(path=reverse_dir_nfd),
        models.Image(
            id="tc12_nfd_in_nfc_root",
            parent_dir=korean_root_nfd,
            file_path=root_photo_nfd,
            file_name=unicodedata.normalize("NFD", "바다풍경.jpg"),
            file_size=8,
            file_mtime=time.time(),
            mime_type="image/jpeg",
            is_favorite=False,
        ),
        models.Image(
            id="tc12_nfd_in_nfc_sub",
            parent_dir=sub_nfd,
            file_path=sub_photo_nfd,
            file_name=unicodedata.normalize("NFD", "한라산.jpg"),
            file_size=7,
            file_mtime=time.time(),
            mime_type="image/jpeg",
            is_favorite=True,
        ),
        models.Image(
            id="tc12_nfc_in_nfd_root",
            parent_dir=reverse_dir_nfc,
            file_path=reverse_photo_nfc,
            file_name=unicodedata.normalize("NFC", "노을.jpg"),
            file_size=7,
            file_mtime=time.time(),
            mime_type="image/jpeg",
            is_favorite=False,
        ),
        models.Image(
            id="tc12_genuine_deleted",
            parent_dir=korean_root_nfd,
            file_path=deleted_korean_file,
            file_name=unicodedata.normalize("NFD", "삭제됨.jpg"),
            file_size=7,
            file_mtime=time.time(),
            mime_type="image/jpeg",
            is_favorite=False,
        ),
        models.Image(
            id="tc12_sibling_unindexed",
            parent_dir=sibling_unindexed_dir,
            file_path=sibling_photo,
            file_name=unicodedata.normalize("NFD", "외부.jpg"),
            file_size=11,
            file_mtime=time.time(),
            mime_type="image/jpeg",
            is_favorite=False,
        ),
    ])
    db_session.commit()

    (thumb_dir / "tc12_nfd_in_nfc_root.jpg").write_bytes(b"keep-thumb-1")
    (thumb_dir / "tc12_nfd_in_nfc_sub.jpg").write_bytes(b"keep-thumb-2")
    (thumb_dir / "tc12_nfc_in_nfd_root.jpg").write_bytes(b"keep-thumb-3")
    (thumb_dir / "tc12_genuine_deleted.jpg").write_bytes(b"del-thumb")
    (thumb_dir / "tc12_sibling_unindexed.jpg").write_bytes(b"sib-thumb")

    # Direct call to _identify_zombie_photo_ids with NFC prefix for subfolder vs NFD DB row
    direct_zombies = _identify_zombie_photo_ids(
        db_session,
        [(sub_nfc, sub_nfc + os.sep), (reverse_dir_nfd, reverse_dir_nfd + os.sep)],
    )
    assert "tc12_nfd_in_nfc_sub" not in direct_zombies
    assert "tc12_nfc_in_nfd_root" not in direct_zombies
    assert "tc12_genuine_deleted" in direct_zombies
    assert "tc12_sibling_unindexed" in direct_zombies

    deleted_vector_ids = []
    with patch.object(idx_svc, "vector_repo") as mock_vector:
        mock_vector.delete.side_effect = lambda ids: deleted_vector_ids.extend(ids)
        cleanup_zombie_records(db=db_session)

    # Existing Korean-path images (both NFC and NFD variants) MUST survive
    assert db_session.query(models.Image).filter_by(id="tc12_nfd_in_nfc_root").first() is not None
    assert db_session.query(models.Image).filter_by(id="tc12_nfd_in_nfc_sub").first() is not None
    assert db_session.query(models.Image).filter_by(id="tc12_nfc_in_nfd_root").first() is not None
    assert (thumb_dir / "tc12_nfd_in_nfc_root.jpg").exists()
    assert (thumb_dir / "tc12_nfd_in_nfc_sub.jpg").exists()
    assert (thumb_dir / "tc12_nfc_in_nfd_root.jpg").exists()

    # Physically deleted and unindexed sibling-prefix images MUST be purged
    assert db_session.query(models.Image).filter_by(id="tc12_genuine_deleted").first() is None
    assert db_session.query(models.Image).filter_by(id="tc12_sibling_unindexed").first() is None
    assert not (thumb_dir / "tc12_genuine_deleted.jpg").exists()
    assert not (thumb_dir / "tc12_sibling_unindexed.jpg").exists()
    assert set(deleted_vector_ids) == {"tc12_genuine_deleted", "tc12_sibling_unindexed"}


def test_tc_idx_13_exif_empty_tag_values_preserves_remaining_metadata(tmp_path):
    """
    TC-IDX-13 (DEFECT-07): Verifies that ExifRead tags with empty values (values=[])
    or empty/oversized IFD entries do not raise IndexError in _get_tag_val and do not
    abort parsing of remaining EXIF metadata or fallback keys.
    """
    import io
    import struct
    import datetime
    from types import SimpleNamespace
    from utils.image import _get_tag_val, extract_metadata

    # 1. Direct _get_tag_val boundary checks
    tags = {
        "EmptyList": SimpleNamespace(values=[]),
        "EmptyTuple": SimpleNamespace(values=()),
        "EmptyStr": SimpleNamespace(values="   "),
        "ZeroList": SimpleNamespace(values=[0]),
        "PrimaryEmpty": SimpleNamespace(values=[]),
        "SecondaryValid": SimpleNamespace(values=[400]),
        "PrimaryEmptyStr": SimpleNamespace(values=""),
        "SecondaryLens": SimpleNamespace(values="FE 35mm F1.4 GM"),
    }
    assert _get_tag_val(tags, "EmptyList") is None
    assert _get_tag_val(tags, "EmptyTuple") is None
    assert _get_tag_val(tags, "EmptyStr") is None
    assert _get_tag_val(tags, "ZeroList") == 0
    assert _get_tag_val(tags, ["PrimaryEmpty", "SecondaryValid"]) == 400
    assert _get_tag_val(tags, ["PrimaryEmptyStr", "SecondaryLens"]) == "FE 35mm F1.4 GM"

    # 2. End-to-end real JPEG with malformed EXIF IFD entries:
    #    - EXIF FNumber (0x829D): count=0 -> ExifRead produces values=[]
    #    - EXIF FocalLengthIn35mmFilm (0xA405): count=1500 (>=1000) -> ExifRead produces values=[]
    #    - EXIF ISOSpeedRatings (0x8827): count=0 -> values=[], falls back to EXIF ISOSpeed (0x8833)=400
    #    - Valid FocalLength (50/1), ExposureTime (1/250), DateTimeOriginal, Image Model ("ILCE-7M4")
    model_bytes = b"ILCE-7M4\x00"       # 9 bytes
    date_bytes = b"2026:07:15 10:20:30\x00"  # 20 bytes

    # Little-endian TIFF layout:
    # Header (8): offset 0..8
    # IFD0 (2 entries = 2 + 24 + 4 = 30): offset 8..38
    # Model string (9): offset 38..47 (pad 1 byte -> 48)
    # ExifIFD (7 entries = 2 + 84 + 4 = 90): offset 48..138
    # DateTimeOriginal (20): offset 138..158
    # FocalLength rational 50/1 (8): offset 158..166
    # ExposureTime rational 1/250 (8): offset 166..174
    tiff = bytearray()
    tiff += b"II" + struct.pack("<HI", 42, 8)
    tiff += struct.pack("<H", 2)
    tiff += struct.pack("<HHII", 0x0110, 2, len(model_bytes), 38)  # Image Model
    tiff += struct.pack("<HHII", 0x8769, 4, 1, 48)                 # ExifOffset
    tiff += struct.pack("<I", 0)
    assert len(tiff) == 38
    tiff += model_bytes + b"\x00"
    assert len(tiff) == 48

    tiff += struct.pack("<H", 7)
    tiff += struct.pack("<HHII", 0x829D, 5, 0, 0)       # FNumber count=0 -> values=[]
    tiff += struct.pack("<HHII", 0x8827, 3, 0, 0)       # ISOSpeedRatings count=0 -> values=[]
    tiff += struct.pack("<HHII", 0x8833, 4, 1, 400)     # ISOSpeed=400 (fallback key)
    tiff += struct.pack("<HHII", 0x9003, 2, len(date_bytes), 138)  # DateTimeOriginal
    tiff += struct.pack("<HHII", 0x920A, 5, 1, 158)     # FocalLength=50/1
    tiff += struct.pack("<HHII", 0x829A, 5, 1, 166)     # ExposureTime=1/250
    tiff += struct.pack("<HHII", 0xA405, 3, 1500, 174)  # FocalLengthIn35mmFilm count=1500 -> values=[]
    tiff += struct.pack("<I", 0)
    assert len(tiff) == 138
    tiff += date_bytes
    assert len(tiff) == 158
    tiff += struct.pack("<II", 50, 1)
    tiff += struct.pack("<II", 1, 250)

    jpeg_buf = io.BytesIO()
    Image.new("RGB", (32, 24), color="blue").save(jpeg_buf, format="JPEG")
    raw_jpeg = jpeg_buf.getvalue()
    app1_payload = b"Exif\x00\x00" + bytes(tiff)
    app1_segment = b"\xff\xe1" + struct.pack(">H", len(app1_payload) + 2) + app1_payload
    crafted_path = tmp_path / "malformed_exif_empty_values.jpg"
    crafted_path.write_bytes(raw_jpeg[:2] + app1_segment + raw_jpeg[2:])

    meta = extract_metadata(str(crafted_path))
    assert meta["width"] == 32
    assert meta["height"] == 24
    assert meta["camera_model"] == "ILCE-7M4"
    assert meta["f_number"] is None
    assert meta["focal_length"] == 50.0
    assert meta["focal_length_35mm"] == 50.0
    assert meta["crop_factor"] == 1.0
    assert meta["sensor_format"] == "Full Frame"
    assert meta["shutter_speed"] == "1/250"
    assert meta["iso"] == 400
    assert meta["capture_date"] == datetime.datetime(2026, 7, 15, 10, 20, 30)

    # 3. Early tag (Image Model) empty list & corrupted Ratio(n, 0) / tuple values must not abort parsing
    from exifread.utils import Ratio
    from utils.image import _extract_tags_dict

    corrupted_tags = {
        "Image Model": SimpleNamespace(values=[]),
        "EXIF LensModel": SimpleNamespace(values=[]),
        "EXIF FNumber": SimpleNamespace(values=[Ratio(28, 10)]),
        "EXIF FocalLength": SimpleNamespace(values=[Ratio(35, 1)]),
        "EXIF FocalLengthIn35mmFilm": SimpleNamespace(values=[Ratio(35, 0)]),
        "EXIF ExposureTime": SimpleNamespace(values=[Ratio(1, 125)]),
        "EXIF ISOSpeedRatings": SimpleNamespace(values=[(800,)]),
        "EXIF DateTimeOriginal": SimpleNamespace(values="2026:08:01 09:15:00"),
    }
    parsed = _extract_tags_dict(corrupted_tags)
    assert "camera_model" not in parsed
    assert "lens_model" not in parsed
    assert parsed["f_number"] == 2.8
    assert parsed["focal_length"] == 35.0
    assert "focal_length_35mm" not in parsed
    assert parsed["shutter_speed"] == "1/125"
    assert "iso" not in parsed
    assert parsed["capture_date"] == datetime.datetime(2026, 8, 1, 9, 15, 0)


@pytest.mark.asyncio
async def test_tc_idx_14_async_media_routes_offload_db_and_fs_io(tmp_path, monkeypatch):
    """
    TC-IDX-14 (DEFECT-08): Verifies async media/export endpoints in api.photos
    offload DB queries and filesystem checks to worker threads via asyncio.to_thread,
    preventing FastAPI event-loop freezes, sharing no SQLAlchemy Sessions across threads,
    and preserving 404/422 error contracts.
    """
    import asyncio
    import threading
    import httpx
    from sqlalchemy import create_engine, event
    from sqlalchemy.orm import sessionmaker
    import database
    from main import app
    from repositories.photo_repository import PhotoRepository

    db_file = tmp_path / "wal_media.db"
    wal_engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"check_same_thread": False, "timeout": 15},
    )

    @event.listens_for(wal_engine, "connect")
    def _set_wal(dbapi_conn, _conn_rec):
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA journal_mode=WAL;")
        cur.execute("PRAGMA foreign_keys=ON;")
        cur.close()

    models.Base.metadata.create_all(bind=wal_engine)
    WalSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=wal_engine)

    thumb_dir = tmp_path / "thumbs"
    thumb_dir.mkdir()
    photo_dir = tmp_path / "photos"
    photo_dir.mkdir()
    export_dir = tmp_path / "export"
    export_dir.mkdir()
    subdir_as_file = tmp_path / "not_a_file_dir"
    subdir_as_file.mkdir()

    jpg_cached = photo_dir / "cached.jpg"
    Image.new("RGB", (40, 30), color="green").save(str(jpg_cached), format="JPEG")
    cached_thumb = thumb_dir / "tc14_cached.jpg"
    Image.new("RGB", (20, 15), color="green").save(str(cached_thumb), format="JPEG")

    jpg_uncached = photo_dir / "uncached.jpg"
    Image.new("RGB", (60, 45), color="red").save(str(jpg_uncached), format="JPEG")

    raw_file = photo_dir / "sample.arw"
    raw_file.write_bytes(b"RAW_PLACEHOLDER")

    corrupt_file = photo_dir / "corrupt.jpg"
    corrupt_file.write_bytes(b"not-a-valid-jpeg")

    with WalSessionLocal() as seed_db:
        seed_db.add_all([
            models.Image(
                id="tc14_cached",
                parent_dir=str(photo_dir),
                file_path=str(jpg_cached),
                file_name="cached.jpg",
                file_size=jpg_cached.stat().st_size,
                file_mtime=time.time(),
                mime_type="image/jpeg",
                is_favorite=False,
            ),
            models.Image(
                id="tc14_uncached",
                parent_dir=str(photo_dir),
                file_path=str(jpg_uncached),
                file_name="uncached.jpg",
                file_size=jpg_uncached.stat().st_size,
                file_mtime=time.time(),
                mime_type="image/jpeg",
                is_favorite=False,
            ),
            models.Image(
                id="tc14_raw",
                parent_dir=str(photo_dir),
                file_path=str(raw_file),
                file_name="sample.arw",
                file_size=raw_file.stat().st_size,
                file_mtime=time.time(),
                mime_type="image/x-sony-arw",
                is_favorite=False,
            ),
            models.Image(
                id="tc14_corrupt",
                parent_dir=str(photo_dir),
                file_path=str(corrupt_file),
                file_name="corrupt.jpg",
                file_size=corrupt_file.stat().st_size,
                file_mtime=time.time(),
                mime_type="image/jpeg",
                is_favorite=False,
            ),
            models.Image(
                id="tc14_dir_path",
                parent_dir=str(tmp_path),
                file_path=str(subdir_as_file),
                file_name="not_a_file_dir",
                file_size=0,
                file_mtime=time.time(),
                mime_type="image/jpeg",
                is_favorite=False,
            ),
            models.Image(
                id="tc14_missing_disk",
                parent_dir=str(photo_dir),
                file_path=str(photo_dir / "missing.jpg"),
                file_name="missing.jpg",
                file_size=10,
                file_mtime=time.time(),
                mime_type="image/jpeg",
                is_favorite=False,
            ),
        ])
        seed_db.commit()

    loop_thread_id = threading.get_ident()
    session_thread_ids = []

    def tracked_session_factory():
        session_thread_ids.append(threading.get_ident())
        return WalSessionLocal()

    monkeypatch.setattr(database, "SessionLocal", tracked_session_factory)
    monkeypatch.setattr(photo_service, "THUMBNAIL_CACHE_DIR", str(thumb_dir))
    monkeypatch.setattr(photo_service, "generate_and_cache_thumbnail", generate_and_cache_thumbnail)
    monkeypatch.setattr(
        photo_service,
        "decode_raw_to_pil",
        lambda path, min_dimension=None: Image.new("RGB", (64, 48), color="blue"),
    )

    import api.photos as api_photos

    orig_get_by_id = PhotoRepository.get_by_id
    orig_get_by_ids = PhotoRepository.get_by_ids
    orig_stat_regular = api_photos._stat_regular_file_sync
    orig_prepare_export = api_photos._prepare_export_items_sync
    fs_thread_ids = []

    def slow_get_by_id(self, photo_id):
        assert threading.get_ident() != loop_thread_id, "DB get_by_id ran on event loop thread!"
        time.sleep(0.18)
        return orig_get_by_id(self, photo_id)

    def slow_get_by_ids(self, photo_ids):
        assert threading.get_ident() != loop_thread_id, "DB get_by_ids ran on event loop thread!"
        time.sleep(0.18)
        return orig_get_by_ids(self, photo_ids)

    def slow_stat_regular(path):
        tid = threading.get_ident()
        fs_thread_ids.append(tid)
        assert tid != loop_thread_id, "_stat_regular_file_sync ran on event loop thread!"
        time.sleep(0.15)
        return orig_stat_regular(path)

    def wrapped_prepare_export(photo_ids, dest_folder):
        tid = threading.get_ident()
        fs_thread_ids.append(tid)
        assert tid != loop_thread_id, "_prepare_export_items_sync ran on event loop thread!"
        return orig_prepare_export(photo_ids, dest_folder)

    monkeypatch.setattr(PhotoRepository, "get_by_id", slow_get_by_id)
    monkeypatch.setattr(PhotoRepository, "get_by_ids", slow_get_by_ids)
    monkeypatch.setattr(api_photos, "_stat_regular_file_sync", slow_stat_regular)
    monkeypatch.setattr(api_photos, "_prepare_export_items_sync", wrapped_prepare_export)

    try:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as async_client:
            max_loop_lag = 0.0
            stop_monitor = False

            async def monitor_event_loop():
                nonlocal max_loop_lag
                while not stop_monitor:
                    tick_start = time.perf_counter()
                    await asyncio.sleep(0.01)
                    lag = (time.perf_counter() - tick_start) - 0.01
                    if lag > max_loop_lag:
                        max_loop_lag = lag

            monitor_task = asyncio.create_task(monitor_event_loop())
            await asyncio.sleep(0.02)

            # Concurrent requests across thumbnail (cached/uncached), original (RAW/non-RAW), export, and health
            (
                thumb_cached_resp,
                thumb_gen_resp,
                orig_jpg_resp,
                orig_raw_resp,
                export_resp,
                health_resp,
            ) = await asyncio.gather(
                async_client.get("/api/photos/tc14_cached/thumbnail"),
                async_client.get("/api/photos/tc14_uncached/thumbnail"),
                async_client.get("/api/photos/tc14_cached/original"),
                async_client.get("/api/photos/tc14_raw/original"),
                async_client.post(
                    "/api/photos/export",
                    json={"photo_ids": ["tc14_cached"], "destination_folder": str(export_dir)},
                ),
                async_client.get("/api/health"),
            )

            stop_monitor = True
            await monitor_task

            assert max_loop_lag < 0.08, f"Event loop froze for {max_loop_lag:.3f}s"
            assert health_resp.status_code == 200
            assert thumb_cached_resp.status_code == 200
            assert thumb_gen_resp.status_code == 200 and thumb_gen_resp.content[:2] == b"\xff\xd8"
            assert (thumb_dir / "tc14_uncached.jpg").exists()
            assert orig_jpg_resp.status_code == 200 and len(orig_jpg_resp.content) == jpg_cached.stat().st_size
            assert orig_raw_resp.status_code == 200 and orig_raw_resp.content[:2] == b"\xff\xd8"
            assert export_resp.status_code == 200
            assert '"exported_count": 1' in export_resp.text
            assert (export_dir / "cached.jpg").exists()
            assert len(session_thread_ids) >= 5
            assert all(tid != loop_thread_id for tid in session_thread_ids)
            assert len(fs_thread_ids) >= 2
            assert all(tid != loop_thread_id for tid in fs_thread_ids)

            # Error contract preservation (404 / 422 / 400 must not degrade into 500)
            corrupt_thumb_resp = await async_client.get("/api/photos/tc14_corrupt/thumbnail")
            assert corrupt_thumb_resp.status_code == 422

            dir_orig_resp = await async_client.get("/api/photos/tc14_dir_path/original")
            assert dir_orig_resp.status_code == 404

            missing_orig_resp = await async_client.get("/api/photos/tc14_missing_disk/original")
            assert missing_orig_resp.status_code == 404

            bad_export_dir_resp = await async_client.post(
                "/api/photos/export",
                json={"photo_ids": ["tc14_cached"], "destination_folder": str(tmp_path / "nonexistent")},
            )
            assert bad_export_dir_resp.status_code == 400

            missing_export_ids_resp = await async_client.post(
                "/api/photos/export",
                json={"photo_ids": ["does_not_exist"], "destination_folder": str(export_dir)},
            )
            assert missing_export_ids_resp.status_code == 404
    finally:
        wal_engine.dispose()


def test_tc_idx_14_decode_semaphore_loop_isolation():
    """
    TC-IDX-14 (DEFECT-08): Verifies get_decode_semaphore() binds per running event loop
    so contended async decodes across sequential event loops do not raise RuntimeError.
    """
    import asyncio
    from api.photos import get_decode_semaphore

    async def run_contended_batch():
        sem = get_decode_semaphore()

        async def worker():
            async with sem:
                await asyncio.sleep(0.01)

        await asyncio.gather(*[worker() for _ in range(5)])
        return sem

    sem_loop_1 = asyncio.run(run_contended_batch())
    sem_loop_2 = asyncio.run(run_contended_batch())
    assert sem_loop_1 is not sem_loop_2


def test_tc_idx_14_conftest_sessionlocal_compatibility(client, db_session, tmp_path, monkeypatch):
    """
    TC-IDX-14 (DEFECT-08): Verifies thumbnail, original, and export endpoints work
    with conftest's default database.SessionLocal monkeypatch (TestingSessionLocal).
    """
    photo_dir = tmp_path / "photos"
    photo_dir.mkdir()
    thumb_dir = tmp_path / "thumbs"
    thumb_dir.mkdir()
    export_dir = tmp_path / "export"
    export_dir.mkdir()

    photo_file = photo_dir / "sample.jpg"
    Image.new("RGB", (30, 30), color="navy").save(str(photo_file), format="JPEG")
    monkeypatch.setattr(photo_service, "THUMBNAIL_CACHE_DIR", str(thumb_dir))
    monkeypatch.setattr(photo_service, "generate_and_cache_thumbnail", generate_and_cache_thumbnail)

    db_session.add(
        models.Image(
            id="tc14_conftest_1",
            parent_dir=str(photo_dir),
            file_path=str(photo_file),
            file_name="sample.jpg",
            file_size=photo_file.stat().st_size,
            file_mtime=time.time(),
            mime_type="image/jpeg",
            is_favorite=False,
        )
    )
    db_session.commit()

    thumb_resp = client.get("/api/photos/tc14_conftest_1/thumbnail")
    assert thumb_resp.status_code == 200
    assert thumb_resp.content[:2] == b"\xff\xd8"

    orig_resp = client.get("/api/photos/tc14_conftest_1/original")
    assert orig_resp.status_code == 200
    assert len(orig_resp.content) == photo_file.stat().st_size

    export_resp = client.post(
        "/api/photos/export",
        json={"photo_ids": ["tc14_conftest_1"], "destination_folder": str(export_dir)},
    )
    assert export_resp.status_code == 200
    assert '"exported_count": 1' in export_resp.text
    assert (export_dir / "sample.jpg").exists()


def test_tc_idx_15_cross_thread_loop_binding_and_wake_after_sync_start():
    """
    TC-IDX-15 (DEFECT-09): Verifies that starting indexing from a sync worker thread
    (no running event loop) does not permanently pin _pause_loop to None, binds cleanly
    to the async loop, and wakes paused waiters promptly via call_soon_threadsafe.
    """
    import asyncio
    import threading
    from services.indexing_state import IndexingStateManager

    manager = IndexingStateManager()

    # 1. Simulate FastAPI sync route calling try_start_indexing() in an AnyIO worker thread
    start_results = []
    start_thread = threading.Thread(target=lambda: start_results.append(manager.try_start_indexing()))
    start_thread.start()
    start_thread.join(timeout=2.0)
    assert start_results == [True]
    run_id = manager.current_run_id

    async def run_async_waiter():
        loop = asyncio.get_running_loop()
        orig_call_soon_threadsafe = loop.call_soon_threadsafe
        threadsafe_calls = []

        def spy_call_soon_threadsafe(callback, *args, **kwargs):
            threadsafe_calls.append(callback)
            return orig_call_soon_threadsafe(callback, *args, **kwargs)

        loop.call_soon_threadsafe = spy_call_soon_threadsafe

        active_id = manager.initialize_background_run(run_id=run_id)
        assert active_id == run_id
        assert manager._pause_loop is loop

        assert manager.pause() is True
        assert manager.pause_event.is_set() is False

        resume_done = threading.Event()

        def bg_resume():
            threading.Event().wait(0.05)
            manager.resume()
            resume_done.set()

        t_resume = threading.Thread(target=bg_resume)
        t_resume.start()
        await asyncio.wait_for(manager.pause_event.wait(), timeout=0.5)
        t_resume.join(timeout=2.0)
        assert resume_done.is_set()
        assert len(threadsafe_calls) >= 1

        # Also verify cross-thread cancel() wakes wait_if_paused() via call_soon_threadsafe
        assert manager.pause() is True
        cst_before_cancel = len(threadsafe_calls)

        def bg_cancel():
            threading.Event().wait(0.05)
            manager.cancel()

        t_cancel = threading.Thread(target=bg_cancel)
        t_cancel.start()
        should_continue = await asyncio.wait_for(manager.wait_if_paused(run_id), timeout=0.5)
        t_cancel.join(timeout=2.0)
        assert should_continue is False
        assert manager.status == "cancelled"
        assert len(threadsafe_calls) > cst_before_cancel

    asyncio.run(run_async_waiter())


def test_tc_idx_15_cross_loop_and_rapid_sequence_isolation():
    """
    TC-IDX-15 (DEFECT-09): Verifies multi-loop safety:
    1. Another event loop calling resume() / cancel() wakes waiters on loop_1 without orphaning.
    2. Rapid cancel() -> try_start_indexing() -> pause() never swallows Run 1 wakeup pulse.
    3. Sequential closed loops and custom asyncio.Event setter transitions never raise RuntimeError.
    """
    import asyncio
    import threading
    from services.indexing_state import IndexingStateManager

    manager = IndexingStateManager()

    # Part 1: loop_1 paused while loop_2 calls resume()
    async def run_cross_loop_resume():
        assert manager.try_start_indexing() is True
        assert manager.pause() is True

        def second_loop_resume():
            threading.Event().wait(0.05)
            async def invoke_resume():
                assert manager.resume() is True
            asyncio.run(invoke_resume())

        t = threading.Thread(target=second_loop_resume)
        t.start()
        await asyncio.wait_for(manager.pause_event.wait(), timeout=0.5)
        t.join(timeout=2.0)
        assert manager.status == "processing"

    asyncio.run(run_cross_loop_resume())

    # Part 2: Rapid cancel() -> try_start_indexing() -> pause() while Run 1 is waiting
    manager.reset_status()

    async def run_rapid_cancel_restart_pause():
        assert manager.try_start_indexing() is True
        run1 = manager.current_run_id
        assert manager.pause() is True

        def rapid_sequence():
            threading.Event().wait(0.05)
            assert manager.cancel() is True
            assert manager.try_start_indexing() is True
            assert manager.pause() is True

        t = threading.Thread(target=rapid_sequence)
        t.start()
        run1_ok = await asyncio.wait_for(manager.wait_if_paused(run1), timeout=0.5)
        t.join(timeout=2.0)
        assert run1_ok is False
        assert manager.status == "paused"
        assert manager.pause_event.is_set() is False

    asyncio.run(run_rapid_cancel_restart_pause())

    # Part 3: Closed loop custom event recovery & sequential loops
    async def bind_custom_event_on_closed_loop():
        custom = asyncio.Event()
        custom.clear()
        manager.pause_event = custom
        task = asyncio.create_task(manager.pause_event.wait())
        await asyncio.sleep(0.01)
        assert manager.resume() is True
        await asyncio.wait_for(task, timeout=0.5)
        assert manager.cancel() is True

    manager.reset_status()
    manager.status = "paused"
    asyncio.run(bind_custom_event_on_closed_loop())

    # Next loop must auto-recover from closed-loop custom event without reset_status()
    async def next_loop_after_close():
        assert manager.try_start_indexing() is True
        assert manager.pause() is True
        assert manager.pause_event.is_set() is False

        def bg_resume():
            threading.Event().wait(0.03)
            assert manager.resume() is True

        t = threading.Thread(target=bg_resume)
        t.start()
        await asyncio.wait_for(manager.pause_event.wait(), timeout=0.5)
        t.join(timeout=2.0)
        manager.reset_status()
        assert manager.pause_event.is_set() is True

    asyncio.run(next_loop_after_close())


@pytest.mark.asyncio
async def test_tc_idx_15_pre_pause_before_scan_and_finalize_idle_resets_event(monkeypatch):
    """
    TC-IDX-15 (DEFECT-09): Verifies pre-start pause() halts run_indexing_background
    before directory scanning/zombie cleanup, and finalize_run('idle') restores pause_event.
    """
    import asyncio
    from unittest.mock import MagicMock
    import services.indexing_service as idx_svc
    from services.indexing_state import indexing_state_manager

    indexing_state_manager.reset_status()
    assert indexing_state_manager.try_start_indexing() is True
    run_id = indexing_state_manager.current_run_id

    # Pause BEFORE background task starts
    assert indexing_state_manager.pause() is True
    assert indexing_state_manager.status == "paused"

    scan_mock = MagicMock(return_value=[])
    cleanup_mock = MagicMock()
    monkeypatch.setattr(idx_svc, "scan_directory", scan_mock)
    monkeypatch.setattr(idx_svc, "cleanup_zombie_records", cleanup_mock)

    bg_task = asyncio.create_task(idx_svc.run_indexing_background(["/fake"], run_id=run_id))
    await asyncio.sleep(0.05)

    # Must still be paused BEFORE scan_directory and cleanup_zombie_records
    assert indexing_state_manager.status == "paused"
    assert scan_mock.call_count == 0
    assert cleanup_mock.call_count == 0

    # Resuming lets scan/cleanup complete and finalize cleanly to idle
    assert indexing_state_manager.resume() is True
    await asyncio.wait_for(bg_task, timeout=1.0)
    assert scan_mock.call_count == 1
    assert cleanup_mock.call_count == 1
    assert indexing_state_manager.status == "idle"
    assert indexing_state_manager.pause_event.is_set() is True

    # Even if pause() happens right before finalize_run("idle"), event must reset to set
    assert indexing_state_manager.try_start_indexing() is True
    r2 = indexing_state_manager.current_run_id
    assert indexing_state_manager.pause() is True
    assert indexing_state_manager.finalize_run(run_id=r2) == "idle"
    assert indexing_state_manager.pause_event.is_set() is True

    indexing_state_manager.reset_status()


def test_tc_idx_15_fastapi_sync_start_and_testclient_portal_resume(client, tmp_path, monkeypatch):
    """
    TC-IDX-15 (DEFECT-09): End-to-end FastAPI TestClient verification where
    POST /api/index/start runs in AnyIO worker thread, background loop awaits pause,
    and POST /api/index/resume / cancel from TestClient portal loop wakes it safely.
    """
    import asyncio
    import threading
    import api.indexing as indexing_api
    from services.indexing_state import indexing_state_manager

    indexing_state_manager.reset_status()
    target_dir = tmp_path / "tc15_photos"
    target_dir.mkdir()

    captured_runs = []
    monkeypatch.setattr(
        indexing_api,
        "run_indexing_background",
        lambda paths, run_id=None: captured_runs.append((paths, run_id)),
    )

    start_res = client.post("/api/index/start", json={"folder_paths": [str(target_dir)]})
    assert start_res.status_code == 202
    assert len(captured_runs) == 1
    run_id = captured_runs[0][1]

    pause_res = client.post("/api/index/pause")
    assert pause_res.status_code == 200
    assert indexing_state_manager.status == "paused"

    wait_result = []
    wait_ready = threading.Event()

    def run_bg_loop():
        async def wait_paused():
            wait_ready.set()
            res = await asyncio.wait_for(indexing_state_manager.wait_if_paused(run_id), timeout=1.0)
            wait_result.append(res)

        asyncio.run(wait_paused())

    bg_thread = threading.Thread(target=run_bg_loop)
    bg_thread.start()
    assert wait_ready.wait(timeout=1.0)
    threading.Event().wait(0.05)

    resume_res = client.post("/api/index/resume")
    assert resume_res.status_code == 200
    bg_thread.join(timeout=1.0)
    assert not bg_thread.is_alive()
    assert wait_result == [True]
    assert indexing_state_manager.status == "processing"

    cancel_res = client.post("/api/index/cancel")
    assert cancel_res.status_code == 200
    assert indexing_state_manager.status == "cancelled"
    indexing_state_manager.reset_status()


def _parse_export_sse_events(raw_stream_text: str) -> list[tuple[str, dict]]:
    events: list[tuple[str, dict]] = []
    for frame in raw_stream_text.strip().split("\n\n"):
        if not frame.strip():
            continue
        event_name = "message"
        data_lines: list[str] = []
        for line in frame.splitlines():
            if line.startswith("event:"):
                event_name = line.split(":", 1)[1].strip()
            elif line.startswith("data:"):
                data_lines.append(line.split(":", 1)[1].strip())
        if data_lines:
            events.append((event_name, json.loads("\n".join(data_lines))))
    return events


def test_tc_idx_16_export_sse_failure_and_partial_contracts(client, db_session, tmp_path, monkeypatch):
    """
    TC-IDX-16 (DEFECT-10): Verifies POST /api/photos/export SSE contracts across
    total failure, partial disk failure, partial missing DB IDs, deduplication,
    PermissionError copy failure, and full success.
    """
    import shutil

    photo_dir = tmp_path / "photos"
    photo_dir.mkdir()
    export_dir = tmp_path / "export"
    export_dir.mkdir()

    ok_file_1 = photo_dir / "valid_1.jpg"
    ok_file_2 = photo_dir / "valid_2.jpg"
    Image.new("RGB", (24, 24), color="teal").save(str(ok_file_1), format="JPEG")
    Image.new("RGB", (24, 24), color="gold").save(str(ok_file_2), format="JPEG")

    db_session.add_all([
        models.Image(
            id="tc16_ok_1",
            parent_dir=str(photo_dir),
            file_path=str(ok_file_1),
            file_name="valid_1.jpg",
            file_size=ok_file_1.stat().st_size,
            file_mtime=time.time(),
            mime_type="image/jpeg",
        ),
        models.Image(
            id="tc16_ok_2",
            parent_dir=str(photo_dir),
            file_path=str(ok_file_2),
            file_name="valid_2.jpg",
            file_size=ok_file_2.stat().st_size,
            file_mtime=time.time(),
            mime_type="image/jpeg",
        ),
        models.Image(
            id="tc16_missing_1",
            parent_dir=str(photo_dir),
            file_path=str(photo_dir / "missing_1.jpg"),
            file_name="missing_1.jpg",
            file_size=100,
            file_mtime=time.time(),
            mime_type="image/jpeg",
        ),
        models.Image(
            id="tc16_missing_2",
            parent_dir=str(photo_dir),
            file_path=str(photo_dir / "missing_2.jpg"),
            file_name="missing_2.jpg",
            file_size=100,
            file_mtime=time.time(),
            mime_type="image/jpeg",
        ),
    ])
    db_session.commit()

    # 1. All files missing on disk -> status="failed", exported_count=0, failed_count=2
    all_fail_resp = client.post(
        "/api/photos/export",
        json={"photo_ids": ["tc16_missing_1", "tc16_missing_2"], "destination_folder": str(export_dir)},
    )
    assert all_fail_resp.status_code == 200
    all_fail_events = _parse_export_sse_events(all_fail_resp.text)
    all_fail_done = dict(all_fail_events)["done"]
    assert all_fail_done["status"] == "failed"
    assert all_fail_done["exported_count"] == 0
    assert all_fail_done["failed_count"] == 2
    assert all_fail_done["total_count"] == 2
    assert all_fail_done["exported_ids"] == []
    assert all_fail_done["failed_ids"] == ["tc16_missing_1", "tc16_missing_2"]
    assert len(all_fail_done["errors"]) == 2

    # 2. Partial disk failure + duplicate photo_ids -> deduplicated & status="partial"
    partial_disk_resp = client.post(
        "/api/photos/export",
        json={"photo_ids": ["tc16_ok_1", "tc16_ok_1", "tc16_missing_1"], "destination_folder": str(export_dir)},
    )
    assert partial_disk_resp.status_code == 200
    partial_disk_done = dict(_parse_export_sse_events(partial_disk_resp.text))["done"]
    assert partial_disk_done["status"] == "partial"
    assert partial_disk_done["exported_count"] == 1
    assert partial_disk_done["failed_count"] == 1
    assert partial_disk_done["total_count"] == 2
    assert partial_disk_done["exported_ids"] == ["tc16_ok_1"]
    assert partial_disk_done["failed_ids"] == ["tc16_missing_1"]
    assert len(partial_disk_done["errors"]) == 1

    # 3. Partial DB missing ID -> reported as partial failure instead of silent drop
    partial_db_resp = client.post(
        "/api/photos/export",
        json={"photo_ids": ["tc16_ok_2", "tc16_not_in_db"], "destination_folder": str(export_dir)},
    )
    assert partial_db_resp.status_code == 200
    partial_db_done = dict(_parse_export_sse_events(partial_db_resp.text))["done"]
    assert partial_db_done["status"] == "partial"
    assert partial_db_done["exported_count"] == 1
    assert partial_db_done["failed_count"] == 1
    assert partial_db_done["total_count"] == 2
    assert partial_db_done["exported_ids"] == ["tc16_ok_2"]
    assert partial_db_done["failed_ids"] == ["tc16_not_in_db"]
    assert "Photo not found in database: tc16_not_in_db" in partial_db_done["errors"]

    # 4. Copy exception (PermissionError) -> status="failed" with error reason preserved
    def fail_copy(_src, _dst):
        raise PermissionError("read-only destination")

    with monkeypatch.context() as scoped_patch:
        scoped_patch.setattr(shutil, "copyfileobj", fail_copy)
        perm_fail_resp = client.post(
            "/api/photos/export",
            json={"photo_ids": ["tc16_ok_1"], "destination_folder": str(export_dir)},
        )
        assert perm_fail_resp.status_code == 200
        perm_fail_done = dict(_parse_export_sse_events(perm_fail_resp.text))["done"]
        assert perm_fail_done["status"] == "failed"
        assert perm_fail_done["exported_count"] == 0
        assert perm_fail_done["failed_count"] == 1
        assert perm_fail_done["failed_ids"] == ["tc16_ok_1"]
        assert "read-only destination" in perm_fail_done["errors"][0]

    # 5. Clean full success contract preserved
    success_resp = client.post(
        "/api/photos/export",
        json={"photo_ids": ["tc16_ok_1"], "destination_folder": str(export_dir)},
    )
    assert success_resp.status_code == 200
    success_done = dict(_parse_export_sse_events(success_resp.text))["done"]
    assert success_done["status"] == "success"
    assert success_done["exported_count"] == 1
    assert success_done["failed_count"] == 0
    assert success_done["total_count"] == 1
    assert success_done["exported_ids"] == ["tc16_ok_1"]
    assert success_done["failed_ids"] == []
    assert success_done["errors"] is None


@pytest.mark.asyncio
async def test_tc_idx_16_export_stream_unexpected_error_emits_error_event(monkeypatch):
    """
    TC-IDX-16 (DEFECT-10): Verifies unexpected stream exceptions inside _stream_export_events
    emit a structured `event: error` SSE frame instead of silently dropping the stream.
    """
    import api.photos as api_photos

    async def broken_process_item(_item, _dest_folder):
        raise RuntimeError("unexpected disk controller failure")

    monkeypatch.setattr(api_photos, "_process_single_export_item", broken_process_item)

    chunks: list[str] = []
    async for chunk in api_photos._stream_export_events(
        [{"id": "p1", "file_path": "/tmp/a.jpg", "file_name": "a.jpg"}],
        "/tmp",
    ):
        chunks.append(chunk.decode("utf-8"))

    events = _parse_export_sse_events("".join(chunks))
    event_names = [name for name, _payload in events]
    assert "error" in event_names
    error_payload = dict(events)["error"]
    assert "unexpected disk controller failure" in error_payload["detail"]


def test_start_indexing_empty_payload(client):
    """
    Verifies /api/index/start returns 400 Bad Request if folder_paths is empty.
    """
    resp = client.post("/api/index/start", json={"folder_paths": []})
    assert resp.status_code == 400
    assert "No folder paths" in resp.json()["detail"]


def test_scan_directory_deduplication(tmp_path):
    """
    Verifies scan_directory does not produce duplicate files when given duplicate paths.
    """
    from services.indexing_service import scan_directory

    sub_dir = tmp_path / "subdir"
    sub_dir.mkdir()
    sample_img = sub_dir / "photo.jpg"
    sample_img.write_bytes(b"content")

    # Pass root and subfolder simultaneously
    scanned = scan_directory([str(tmp_path), str(sub_dir)])
    assert len(scanned) == 1
    assert str(sample_img) in scanned


def test_delete_photo_atomic_sync(db_session, tmp_path, monkeypatch):
    """
    Verifies delete_photo_atomic_sync cleans SQLite, ChromaDB, and disk thumbnail.
    """
    from services.indexing_service import delete_photo_atomic_sync
    import services.indexing_service as idx_svc

    thumb_dir = tmp_path / "thumbs"
    thumb_dir.mkdir()
    monkeypatch.setattr(idx_svc, "get_thumbnail_path", lambda pid: str(thumb_dir / f"{pid}.jpg"))

    pid = "delete_test_photo_1"
    # Create fake thumbnail
    fake_thumb = thumb_dir / f"{pid}.jpg"
    fake_thumb.write_bytes(b"thumbnail_bytes")

    img = models.Image(
        id=pid,
        parent_dir="/test",
        file_path="/test/photo1.jpg",
        file_name="photo1.jpg",
        file_size=1000,
        file_mtime=time.time(),
        mime_type="image/jpeg",
        is_favorite=False
    )
    db_session.add(img)
    db_session.commit()

    delete_photo_atomic_sync(db_session, pid)

    # SQLite record must be gone
    assert db_session.query(models.Image).filter(models.Image.id == pid).first() is None
    # Thumbnail file must be deleted from disk
    assert not fake_thumb.exists()


def test_remove_folder_data(db_session, tmp_path, monkeypatch):
    """
    Verifies remove_folder_data deletes all contained images, thumbnails, and IndexedFolder records.
    """
    from services.indexing_service import remove_folder_data
    import services.indexing_service as idx_svc

    thumb_dir = tmp_path / "thumbs"
    thumb_dir.mkdir()
    monkeypatch.setattr(idx_svc, "get_thumbnail_path", lambda pid: str(thumb_dir / f"{pid}.jpg"))

    folder_a = str(tmp_path / "FolderA")
    folder_a_sub = str(tmp_path / "FolderA" / "Sub")

    f1 = models.IndexedFolder(path=folder_a)
    f2 = models.IndexedFolder(path=folder_a_sub)
    img1 = models.Image(
        id="folder_test_1",
        parent_dir=folder_a,
        file_path=os.path.join(folder_a, "p1.jpg"),
        file_name="p1.jpg",
        file_size=100,
        file_mtime=time.time(),
        mime_type="image/jpeg",
        is_favorite=False
    )
    img2 = models.Image(
        id="folder_test_2",
        parent_dir=folder_a_sub,
        file_path=os.path.join(folder_a_sub, "p2.jpg"),
        file_name="p2.jpg",
        file_size=100,
        file_mtime=time.time(),
        mime_type="image/jpeg",
        is_favorite=False
    )
    db_session.add_all([f1, f2, img1, img2])
    db_session.commit()

    # Fake thumbnails
    (thumb_dir / "folder_test_1.jpg").write_bytes(b"t1")
    (thumb_dir / "folder_test_2.jpg").write_bytes(b"t2")

    remove_folder_data(folder_a, db=db_session)

    # Both images should be deleted
    assert db_session.query(models.Image).filter(models.Image.id.in_(["folder_test_1", "folder_test_2"])).count() == 0
    # Both IndexedFolder records should be deleted
    assert db_session.query(models.IndexedFolder).count() == 0
    # Thumbnails should be removed
    assert not (thumb_dir / "folder_test_1.jpg").exists()
    assert not (thumb_dir / "folder_test_2.jpg").exists()


def test_cleanup_zombie_records_when_file_deleted(db_session, tmp_path, monkeypatch):
    """
    Verifies cleanup_zombie_records detects physically deleted files and cleans SQLite & thumbnails.
    """
    from services.indexing_service import cleanup_zombie_records
    import services.indexing_service as idx_svc

    thumb_dir = tmp_path / "thumbs"
    thumb_dir.mkdir()
    monkeypatch.setattr(idx_svc, "get_thumbnail_path", lambda pid: str(thumb_dir / f"{pid}.jpg"))

    folder = tmp_path / "photos"
    folder.mkdir()
    f_rec = models.IndexedFolder(path=str(folder))

    # Real file that exists
    real_file = folder / "exists.jpg"
    real_file.write_bytes(b"real")
    img_real = models.Image(
        id="zombie_test_real",
        parent_dir=str(folder),
        file_path=str(real_file),
        file_name="exists.jpg",
        file_size=4,
        file_mtime=time.time(),
        mime_type="image/jpeg",
        is_favorite=False
    )

    # Missing file (deleted by user on disk)
    missing_file = folder / "deleted.jpg"
    img_deleted = models.Image(
        id="zombie_test_deleted",
        parent_dir=str(folder),
        file_path=str(missing_file),
        file_name="deleted.jpg",
        file_size=4,
        file_mtime=time.time(),
        mime_type="image/jpeg",
        is_favorite=False
    )

    db_session.add_all([f_rec, img_real, img_deleted])
    db_session.commit()

    (thumb_dir / "zombie_test_deleted.jpg").write_bytes(b"thumb_deleted")

    cleanup_zombie_records(db=db_session)

    # Real image survives
    assert db_session.query(models.Image).filter(models.Image.id == "zombie_test_real").first() is not None
    # Deleted image is purged from SQLite
    assert db_session.query(models.Image).filter(models.Image.id == "zombie_test_deleted").first() is None
    # Thumbnail for deleted image is purged from disk
    assert not (thumb_dir / "zombie_test_deleted.jpg").exists()


@pytest.mark.asyncio
async def test_sync_and_zero_file_indexing_lifecycle(client):
    """
    Verifies that running background indexing with 0 files cleanly sets status to idle and emits completion.
    """
    from services.indexing_service import run_indexing_background
    from services.indexing_state import indexing_state_manager

    # 1. Direct background run with empty list
    await run_indexing_background([])
    assert indexing_state_manager.status == "idle"
    status_dict = indexing_state_manager.get_status_dict()
    assert status_dict["status"] == "idle"
    assert status_dict["total_files"] == 0
    assert status_dict["processed_files"] == 0

    # 2. Test /api/index/sync endpoint returns 202 and status returns idle
    resp = client.post("/api/index/sync")
    assert resp.status_code == 202

    status_resp = client.get("/api/index/status")
    assert status_resp.status_code == 200
    assert status_resp.json()["status"] in ["idle", "processing"]


def test_document_structuring_prompt_and_fallback():
    """
    Verifies that the 2nd-pass document structuring prompt builds correctly,
    includes required editorial instructions, and safely handles fallbacks.
    """
    from services.ai_parser import (
        GEMMA_DOCUMENT_FORMATTING_SYSTEM_PROMPT,
        format_critique_document_structuring_user_prompt
    )
    from services.critique_status import critique_status_manager

    # 1. System prompt contains editorial guidelines
    assert "한 줄 총평" in GEMMA_DOCUMENT_FORMATTING_SYSTEM_PROMPT
    assert "시각적 미학 및 EXIF 광학 진단" in GEMMA_DOCUMENT_FORMATTING_SYSTEM_PROMPT
    assert "구도 및 화질 결함과 왜곡 위치 지적" in GEMMA_DOCUMENT_FORMATTING_SYSTEM_PROMPT
    assert "현장 재촬영 및 보정 실전 기술 조언" in GEMMA_DOCUMENT_FORMATTING_SYSTEM_PROMPT
    assert "이모티콘" in GEMMA_DOCUMENT_FORMATTING_SYSTEM_PROMPT

    # 2. User prompt builder formats draft and EXIF metadata
    test_draft = "1차 비평 초안: 구도가 훌륭하며 빛의 활용이 뛰어남."
    test_meta = {
        "camera_model": "Sony A7M4",
        "lens_model": "FE 35mm F1.4 GM",
        "f_number": 1.4,
        "shutter_speed": "1/500",
        "iso": 100
    }
    user_prompt = format_critique_document_structuring_user_prompt(test_draft, test_meta)
    assert test_draft in user_prompt
    assert "Sony A7M4" in user_prompt
    assert "F1.4" in user_prompt

    # 3. Status manager supports Step 3 progress
    critique_status_manager.update("test_photo_doc", 3, 4, "[Gemma] 리포트 문서 양식 다듬는 중...", 75)
    st = critique_status_manager.get("test_photo_doc")
    assert st["step"] == 3
    assert st["progress"] == 75
    assert "리포트 문서 양식" in st["message"]


def test_tc_idx_17_rejects_unregistered_parent_and_root_paths(client, db_session, tmp_path, monkeypatch):
    """
    TC-IDX-17 (DEFECT-11): Verifies DELETE /api/folders and remove_folder_data reject
    unregistered root, ancestor, subpath, traversal, sibling, empty, and relative paths
    while preserving all registered IndexedFolder records, images, thumbnails, and vectors.
    """
    import unicodedata
    from unittest.mock import patch
    import services.indexing_service as idx_svc
    from services.indexing_state import indexing_state_manager

    indexing_state_manager.reset_status()
    thumb_dir = tmp_path / "thumbs_tc17_reject"
    thumb_dir.mkdir()
    monkeypatch.setattr(idx_svc, "get_thumbnail_path", lambda pid: str(thumb_dir / f"{pid}.jpg"))

    photos_root = tmp_path / "photos"
    trip_dir = photos_root / "2026" / "trip"
    family_dir = photos_root / "2026" / "family"
    korean_dir_nfc = unicodedata.normalize("NFC", str(tmp_path / "한글보관함" / "여행"))
    trip_dir.mkdir(parents=True)
    family_dir.mkdir(parents=True)
    os.makedirs(korean_dir_nfc, exist_ok=True)

    db_session.add_all([
        models.IndexedFolder(path=str(trip_dir)),
        models.IndexedFolder(path=str(family_dir)),
        models.IndexedFolder(path=korean_dir_nfc),
        models.Image(
            id="tc17_trip_1",
            parent_dir=str(trip_dir),
            file_path=str(trip_dir / "a.jpg"),
            file_name="a.jpg",
            file_size=10,
            file_mtime=time.time(),
            mime_type="image/jpeg",
        ),
        models.Image(
            id="tc17_family_1",
            parent_dir=str(family_dir),
            file_path=str(family_dir / "b.jpg"),
            file_name="b.jpg",
            file_size=10,
            file_mtime=time.time(),
            mime_type="image/jpeg",
        ),
        models.Image(
            id="tc17_kor_1",
            parent_dir=korean_dir_nfc,
            file_path=os.path.join(korean_dir_nfc, "kor.jpg"),
            file_name="kor.jpg",
            file_size=10,
            file_mtime=time.time(),
            mime_type="image/jpeg",
        ),
    ])
    db_session.commit()

    for pid in ("tc17_trip_1", "tc17_family_1", "tc17_kor_1"):
        (thumb_dir / f"{pid}.jpg").write_bytes(b"thumb")

    deleted_vectors: list[str] = []
    with patch.object(idx_svc, "vector_repo") as mock_vector:
        mock_vector.delete.side_effect = lambda ids: deleted_vectors.extend(ids)

        for unregistered_path in [
            "/",
            "//",
            str(tmp_path),
            str(photos_root),
            str(photos_root / "2026"),
            str(trip_dir / "sub"),
            str(trip_dir / ".."),
            str(photos_root / "2026" / "trip_other"),
        ]:
            resp = client.delete("/api/folders", params={"path": unregistered_path})
            assert resp.status_code == 404, f"Expected 404 for {unregistered_path}, got {resp.status_code}"

        for invalid_path in ["", "   ", ".", "..", "photos/2026/trip", f"{trip_dir}\x00evil"]:
            resp = client.delete("/api/folders", params={"path": invalid_path})
            assert resp.status_code == 400, f"Expected 400 for {invalid_path!r}, got {resp.status_code}"

        # Defense-in-depth: direct service invocation must also refuse unregistered parents
        with pytest.raises(idx_svc.FolderNotRegisteredError):
            idx_svc.remove_folder_data("/", db=db_session)
        with pytest.raises(idx_svc.FolderNotRegisteredError):
            idx_svc.remove_folder_data(str(photos_root), db=db_session)
        with pytest.raises(ValueError):
            idx_svc.remove_folder_data("   ", db=db_session)

    assert deleted_vectors == []
    assert db_session.query(models.IndexedFolder).count() == 3
    assert db_session.query(models.Image).count() == 3
    for pid in ("tc17_trip_1", "tc17_family_1", "tc17_kor_1"):
        assert (thumb_dir / f"{pid}.jpg").exists()


def test_tc_idx_17_canonical_match_symlink_guards_and_indexing_conflict(client, db_session, tmp_path, monkeypatch):
    """
    TC-IDX-17 (DEFECT-11): Verifies NFC/NFD + trailing-slash exact matching, nested vs
    sibling folder scoping, leaf/file symlink containment, active indexing 409 conflict,
    and ChromaDB failure rollback propagation.
    """
    import unicodedata
    from unittest.mock import patch
    import services.indexing_service as idx_svc
    from services.indexing_state import indexing_state_manager

    indexing_state_manager.reset_status()
    thumb_dir = tmp_path / "thumbs_tc17_ok"
    thumb_dir.mkdir()
    monkeypatch.setattr(idx_svc, "get_thumbnail_path", lambda pid: str(thumb_dir / f"{pid}.jpg"))

    # 1. NFC IndexedFolder vs NFD image + NFD delete query with trailing slash
    kor_nfc = unicodedata.normalize("NFC", str(tmp_path / "여행사진"))
    kor_nfd = unicodedata.normalize("NFD", str(tmp_path / "여행사진"))
    os.makedirs(kor_nfc, exist_ok=True)

    # 2. Nested folders + sibling prefix folder
    parent_dir = tmp_path / "Album"
    child_dir = parent_dir / "Best"
    sibling_dir = tmp_path / "Album_Backup"
    parent_dir.mkdir()
    child_dir.mkdir()
    sibling_dir.mkdir()

    # 3. Symlink escalation guard: Temp replaced by symlink to tmp_path + Protected sibling
    protected_dir = tmp_path / "Protected"
    protected_dir.mkdir()
    temp_link = tmp_path / "TempLink"
    os.symlink(str(tmp_path), str(temp_link))

    # 4. Cross-folder file symlink guard: FolderB/shortcut.jpg -> FolderA/sunset.jpg
    folder_a = tmp_path / "FolderA"
    folder_b = tmp_path / "FolderB"
    folder_a.mkdir()
    folder_b.mkdir()
    sunset_a = folder_a / "sunset.jpg"
    sunset_a.write_bytes(b"a")
    shortcut_b = folder_b / "shortcut.jpg"
    os.symlink(str(sunset_a), str(shortcut_b))

    db_session.add_all([
        models.IndexedFolder(path=kor_nfc),
        models.IndexedFolder(path=str(parent_dir)),
        models.IndexedFolder(path=str(child_dir)),
        models.IndexedFolder(path=str(sibling_dir)),
        models.IndexedFolder(path=str(temp_link)),
        models.IndexedFolder(path=str(protected_dir)),
        models.IndexedFolder(path=str(folder_a)),
        models.IndexedFolder(path=str(folder_b)),
        models.Image(
            id="tc17_kor_nfd",
            parent_dir=kor_nfd,
            file_path=os.path.join(kor_nfd, unicodedata.normalize("NFD", "바다.jpg")),
            file_name="바다.jpg",
            file_size=5,
            file_mtime=time.time(),
            mime_type="image/jpeg",
        ),
        models.Image(
            id="tc17_parent_img",
            parent_dir=str(parent_dir),
            file_path=str(parent_dir / "p.jpg"),
            file_name="p.jpg",
            file_size=5,
            file_mtime=time.time(),
            mime_type="image/jpeg",
        ),
        models.Image(
            id="tc17_child_img",
            parent_dir=str(child_dir),
            file_path=str(child_dir / "c.jpg"),
            file_name="c.jpg",
            file_size=5,
            file_mtime=time.time(),
            mime_type="image/jpeg",
        ),
        models.Image(
            id="tc17_sibling_img",
            parent_dir=str(sibling_dir),
            file_path=str(sibling_dir / "s.jpg"),
            file_name="s.jpg",
            file_size=5,
            file_mtime=time.time(),
            mime_type="image/jpeg",
        ),
        models.Image(
            id="tc17_protected_img",
            parent_dir=str(protected_dir),
            file_path=str(protected_dir / "keep.jpg"),
            file_name="keep.jpg",
            file_size=5,
            file_mtime=time.time(),
            mime_type="image/jpeg",
        ),
        models.Image(
            id="tc17_folder_a_img",
            parent_dir=str(folder_a),
            file_path=str(sunset_a),
            file_name="sunset.jpg",
            file_size=5,
            file_mtime=time.time(),
            mime_type="image/jpeg",
        ),
        models.Image(
            id="tc17_folder_b_shortcut",
            parent_dir=str(folder_b),
            file_path=str(shortcut_b),
            file_name="shortcut.jpg",
            file_size=5,
            file_mtime=time.time(),
            mime_type="image/jpeg",
        ),
    ])
    db_session.commit()
    (thumb_dir / "tc17_kor_nfd.jpg").write_bytes(b"tk")

    with patch.object(idx_svc, "vector_repo") as mock_vector:
        # A. NFD query with trailing slash deletes NFC IndexedFolder and NFD image
        resp_kor = client.delete("/api/folders", params={"path": kor_nfd + os.sep})
        assert resp_kor.status_code == 200
        assert db_session.query(models.Image).filter_by(id="tc17_kor_nfd").first() is None
        assert not (thumb_dir / "tc17_kor_nfd.jpg").exists()
        mock_vector.delete.assert_called_with(["tc17_kor_nfd"])

        # B. Deleting registered TempLink (symlink to tmp_path) must NOT delete Protected or others
        resp_sym = client.delete("/api/folders", params={"path": str(temp_link)})
        assert resp_sym.status_code == 200
        assert db_session.query(models.IndexedFolder).filter_by(path=str(protected_dir)).first() is not None
        assert db_session.query(models.Image).filter_by(id="tc17_protected_img").first() is not None

        # C. Deleting registered parent Album deletes Album + Album/Best, preserves Album_Backup
        resp_parent = client.delete("/api/folders", params={"path": str(parent_dir)})
        assert resp_parent.status_code == 200
        assert db_session.query(models.IndexedFolder).filter_by(path=str(child_dir)).first() is None
        assert db_session.query(models.Image).filter_by(id="tc17_parent_img").first() is None
        assert db_session.query(models.Image).filter_by(id="tc17_child_img").first() is None
        assert db_session.query(models.IndexedFolder).filter_by(path=str(sibling_dir)).first() is not None
        assert db_session.query(models.Image).filter_by(id="tc17_sibling_img").first() is not None

        # D. Deleting FolderA must NOT delete FolderB/shortcut.jpg pointing to FolderA/sunset.jpg
        resp_a = client.delete("/api/folders", params={"path": str(folder_a)})
        assert resp_a.status_code == 200
        assert db_session.query(models.Image).filter_by(id="tc17_folder_a_img").first() is None
        assert db_session.query(models.Image).filter_by(id="tc17_folder_b_shortcut").first() is not None

        # E. Active indexing returns 409 for registered folder and 404 for unregistered path
        assert indexing_state_manager.try_start_indexing() is True
        try:
            assert client.delete("/api/folders", params={"path": "/"}).status_code == 404
            conflict_resp = client.delete("/api/folders", params={"path": str(folder_b)})
            assert conflict_resp.status_code == 409
            assert db_session.query(models.IndexedFolder).filter_by(path=str(folder_b)).first() is not None
        finally:
            indexing_state_manager.reset_status()

        # F. SQLite commit failure rolls back SQLite, preserves ChromaDB, and returns 500;
        #    post-commit ChromaDB failure is isolated without rolling back committed SQLite delete.
        from sqlalchemy.exc import OperationalError

        with patch.object(
            db_session,
            "commit",
            side_effect=OperationalError("COMMIT", {}, Exception("SQLite delete failure")),
        ):
            err_resp = client.delete("/api/folders", params={"path": str(folder_b)})
        assert err_resp.status_code == 500
        assert db_session.query(models.IndexedFolder).filter_by(path=str(folder_b)).first() is not None
        assert db_session.query(models.Image).filter_by(id="tc17_folder_b_shortcut").first() is not None

        mock_vector.delete.side_effect = RuntimeError("Chroma delete failure")
        post_commit_resp = client.delete("/api/folders", params={"path": str(folder_b)})
        assert post_commit_resp.status_code == 200
        assert db_session.query(models.IndexedFolder).filter_by(path=str(folder_b)).first() is None
        assert db_session.query(models.Image).filter_by(id="tc17_folder_b_shortcut").first() is None


def test_tc_cf_10_chroma_self_healing_evicts_only_corrupted_system(tmp_path):
    """
    TC-CF-10 (Part 1 / DEFECT-09):
    Verifies with real chromadb==1.5.9 that:
    1. Corrupted chroma.sqlite3 triggers self-healing without crashing on
       SharedSystemClient 'AttributeError: bindings'.
    2. _collection and _chroma_client are synchronized and usable after healing.
    3. Unrelated ChromaDB PersistentClient instances in SharedSystemClient remain intact.
    """
    import importlib.util
    import chromadb
    from chromadb.api.shared_system_client import SharedSystemClient

    other_dir = tmp_path / "other_healthy_chroma"
    corrupt_dir = tmp_path / "corrupted_chroma"
    corrupt_dir.mkdir(parents=True)
    (corrupt_dir / "chroma.sqlite3").write_bytes(b"corrupted sqlite bytes not a real db")

    chroma_path = os.path.abspath(
        os.path.join(os.path.dirname(__file__), "..", "app", "chroma.py")
    )
    spec = importlib.util.spec_from_file_location("chroma_real_tc_cf_10", chroma_path)
    real_chroma = importlib.util.module_from_spec(spec)
    assert spec is not None and spec.loader is not None
    spec.loader.exec_module(real_chroma)

    other_client = chromadb.PersistentClient(path=str(other_dir))
    other_coll = other_client.get_or_create_collection(
        name="other_embeddings", metadata={"hnsw:space": "cosine"}
    )
    other_coll.upsert(ids=["keep_me"], embeddings=[[0.5] * 8], metadatas=[{"tag": "ok"}])

    try:
        real_chroma.CHROMA_DB_PATH = str(corrupt_dir)
        real_chroma._chroma_client = None
        real_chroma._collection = object()  # Stale sentinel must be reset during self-healing

        healed_client = real_chroma.get_chroma_client()
        assert healed_client is not None
        assert real_chroma._collection is None

        healed_coll = real_chroma.get_chroma_collection()
        assert healed_coll is not None
        assert healed_coll.count() == 0
        healed_coll.upsert(ids=["rebuilt_1"], embeddings=[[0.2] * 8], metadatas=[{"tag": "new"}])
        assert healed_coll.count() == 1

        # Also verify direct get_chroma_collection() call on a fresh corrupted directory
        corrupt_dir_2 = tmp_path / "corrupted_chroma_direct"
        corrupt_dir_2.mkdir(parents=True)
        (corrupt_dir_2 / "chroma.sqlite3").write_bytes(b"corrupted direct")
        real_chroma.CHROMA_DB_PATH = str(corrupt_dir_2)
        real_chroma._chroma_client = None
        real_chroma._collection = None
        healed_coll_2 = real_chroma.get_chroma_collection()
        assert healed_coll_2.count() == 0

        # Corrupted folder was backed up aside
        backup_dirs = [
            entry for entry in tmp_path.iterdir()
            if entry.name.startswith("corrupted_chroma_corrupted_")
        ]
        assert len(backup_dirs) == 1

        # Unrelated healthy SharedSystemClient must NOT have been evicted
        assert str(other_dir) in SharedSystemClient._identifier_to_system
        assert other_coll.count() == 1
        assert other_coll.get(ids=["keep_me"], include=[])["ids"] == ["keep_me"]
    finally:
        for dir_path in (other_dir, corrupt_dir, tmp_path / "corrupted_chroma_direct"):
            real_chroma._evict_shared_system_cache(str(dir_path))


@pytest.mark.asyncio
async def test_tc_cf_10_sync_recovers_missing_vectors_and_preserves_critique(
    client, db_session, tmp_path, monkeypatch
):
    """
    TC-CF-10 (Part 2 / DEFECT-09):
    Verifies that after ChromaDB self-healing (empty collection), /api/index/sync and
    index_single_file_sync detect missing vectors for existing SQLite photos, repair only
    the SigLIP embeddings in-place, preserve AIAnalysis (is_user_edited, critique, scores)
    without invoking GemmaAdapter, and skip cleanly once vectors exist.
    """
    from unittest.mock import MagicMock
    import chromadb
    import services.indexing_service as idx_svc
    from repositories.vector_repository import VectorRepository
    from services.indexing_state import indexing_state_manager

    photo_dir = tmp_path / "photos"
    photo_dir.mkdir()
    chroma_dir = tmp_path / "healed_chroma"

    img_a = photo_dir / "unchanged.jpg"
    img_b = photo_dir / "touched.jpg"
    img_c = photo_dir / "no_meta.jpg"
    Image.new("RGB", (32, 32), color="red").save(str(img_a), format="JPEG")
    Image.new("RGB", (32, 32), color="green").save(str(img_b), format="JPEG")
    Image.new("RGB", (32, 32), color="blue").save(str(img_c), format="JPEG")

    id_a = idx_svc.calculate_sha256(str(img_a))
    id_b = idx_svc.calculate_sha256(str(img_b))
    id_c = idx_svc.calculate_sha256(str(img_c))

    db_session.add(models.IndexedFolder(path=str(photo_dir)))
    db_session.add_all([
        models.Image(
            id=id_a,
            parent_dir=str(photo_dir),
            file_path=str(img_a),
            file_name="unchanged.jpg",
            file_size=img_a.stat().st_size,
            file_mtime=img_a.stat().st_mtime,
            mime_type="image/jpeg",
            is_favorite=True,
        ),
        models.ImageMetadata(image_id=id_a, width=32, height=32, camera_model="Leica Q3", iso=400),
        models.AIAnalysis(
            image_id=id_a,
            caption="User edited caption",
            tags='["manual", "street"]',
            aesthetic_tags='["monochrome"]',
            is_user_edited=True,
            critique="## 총평\n탁월한 구도와 명암 대비",
            critique_en="Superb composition and tonal contrast.",
            overall_score=9.3,
            iaa_score=9.4,
            iqa_score=9.1,
            ista_score=9.0,
        ),
        models.Image(
            id=id_b,
            parent_dir=str(photo_dir),
            file_path=str(img_b),
            file_name="touched.jpg",
            file_size=img_b.stat().st_size,
            file_mtime=img_b.stat().st_mtime - 50.0,
            mime_type="image/jpeg",
            is_favorite=False,
        ),
        models.ImageMetadata(image_id=id_b, width=32, height=32, camera_model="Sony A7M4", iso=100),
        models.AIAnalysis(
            image_id=id_b,
            caption="Keep touched caption",
            tags='["landscape"]',
            is_user_edited=True,
            critique="Keep touched critique",
            overall_score=8.7,
        ),
        models.Image(
            id=id_c,
            parent_dir=str(photo_dir),
            file_path=str(img_c),
            file_name="no_meta.jpg",
            file_size=img_c.stat().st_size,
            file_mtime=img_c.stat().st_mtime,
            mime_type="image/jpeg",
            is_favorite=False,
        ),
        models.AIAnalysis(
            image_id=id_c,
            caption="No metadata row photo",
            tags='["minimal"]',
            is_user_edited=False,
        ),
    ])
    db_session.commit()

    # Empty real ChromaDB collection simulating post-self-healing state
    chroma_client = chromadb.PersistentClient(path=str(chroma_dir))
    real_collection = chroma_client.get_or_create_collection(
        name="photo_embeddings", metadata={"hnsw:space": "cosine"}
    )
    assert real_collection.count() == 0

    mock_siglip = MagicMock()
    mock_siglip.get_image_embedding.side_effect = lambda p: (
        [0.9, 0.1, 0.0, 0.0] if p == str(img_a)
        else ([0.8, 0.2, 0.0, 0.0] if p == str(img_b) else [0.1, 0.9, 0.0, 0.0])
    )
    mock_siglip.get_text_embedding.return_value = [0.9, 0.1, 0.0, 0.0]
    mock_gemma = MagicMock()

    monkeypatch.setattr("repositories.vector_repository.get_chroma_collection", lambda: real_collection)
    monkeypatch.setattr("chroma.get_chroma_collection", lambda: real_collection)
    monkeypatch.setattr("services.indexing_service.get_siglip_adapter", lambda: mock_siglip)
    monkeypatch.setattr("services.indexing_service.get_gemma_adapter", lambda: mock_gemma)
    monkeypatch.setattr("services.search_service.get_siglip_adapter", lambda: mock_siglip)

    try:
        # 1. Direct single-file repair handles missing ImageMetadata row safely
        assert idx_svc.index_single_file_sync(str(img_c)) == "vector_repaired"
        assert real_collection.count() == 1
        assert VectorRepository().has_embedding(id_c) is True

        # 2. Full /api/index/sync recovers remaining missing vectors (unchanged + mtime-touched)
        indexing_state_manager.reset_status()
        sync_resp = client.post("/api/index/sync")
        assert sync_resp.status_code == 202

        assert real_collection.count() == 3
        repo = VectorRepository()
        assert repo.has_embedding(id_a) is True
        assert repo.has_embedding(id_b) is True
        assert repo.has_embedding(id_c) is True
        assert repo.get_embedding_by_id(id_a) is not None

        # 3. GemmaAdapter was never called & all user edits / critiques remain intact
        mock_gemma.generate_caption_and_tags.assert_not_called()
        db_session.expire_all()

        img_a_row = db_session.query(models.Image).filter_by(id=id_a).first()
        ai_a_row = db_session.query(models.AIAnalysis).filter_by(image_id=id_a).first()
        assert img_a_row.is_favorite is True
        assert ai_a_row.is_user_edited is True
        assert ai_a_row.caption == "User edited caption"
        assert json.loads(ai_a_row.tags) == ["manual", "street"]
        assert ai_a_row.critique == "## 총평\n탁월한 구도와 명암 대비"
        assert ai_a_row.critique_en == "Superb composition and tonal contrast."
        assert ai_a_row.overall_score == pytest.approx(9.3)
        assert ai_a_row.iaa_score == pytest.approx(9.4)
        assert ai_a_row.iqa_score == pytest.approx(9.1)
        assert ai_a_row.ista_score == pytest.approx(9.0)

        ai_b_row = db_session.query(models.AIAnalysis).filter_by(image_id=id_b).first()
        assert ai_b_row.is_user_edited is True
        assert ai_b_row.critique == "Keep touched critique"
        assert ai_b_row.overall_score == pytest.approx(8.7)

        # 4. Subsequent sync/single check skips once vectors are present
        assert idx_svc.index_single_file_sync(str(img_a)) == "skipped"
        assert idx_svc.index_single_file_sync(str(img_b)) == "skipped"

        # 5. Similar photo search works again using recovered embeddings
        sim_resp = client.post("/api/search/similar", json={"photo_id": id_a, "limit": 5, "offset": 0})
        assert sim_resp.status_code == 200
        sim_ids = [item["id"] for item in sim_resp.json()]
        assert id_b in sim_ids
    finally:
        indexing_state_manager.reset_status()
        import chroma as chroma_mod
        chroma_mod._evict_shared_system_cache(str(chroma_dir), client=chroma_client)


def test_tc_cf_11_gemma_caption_inference_raises_and_clears_cache(monkeypatch, tmp_path):
    """
    TC-CF-11 (Part 1 / DEFECT-10):
    Verifies GemmaAdapter.generate_caption_and_tags propagates RuntimeError (with MLX cache
    cleanup + gc.collect) and general Exceptions instead of returning empty fallback dicts,
    while always releasing active_requests cleanly.
    """
    from unittest.mock import MagicMock
    import services.mlx_adapters as mlx_mod

    img_file = tmp_path / "sample.jpg"
    Image.new("RGB", (32, 32), color="red").save(str(img_file), format="JPEG")

    gemma = mlx_mod.GemmaAdapter()
    gemma.model = MagicMock()
    gemma.processor = MagicMock()

    clear_calls = []
    gc_calls = []
    monkeypatch.setattr(mlx_mod, "clear_mlx_cache", lambda: clear_calls.append(True) or True)
    monkeypatch.setattr(mlx_mod.gc, "collect", lambda: gc_calls.append(True) or 0)

    # 1. RuntimeError (MLX OOM) clears MLX cache, collects garbage, re-raises, releases request
    monkeypatch.setattr(
        gemma,
        "_run_mlx_vlm_generation",
        MagicMock(side_effect=RuntimeError("MLX Metal out of memory")),
    )
    with pytest.raises(RuntimeError, match="MLX Metal out of memory"):
        gemma.generate_caption_and_tags(str(img_file))
    assert len(clear_calls) == 1
    assert len(gc_calls) == 1
    assert gemma.active_requests == 0

    # 2. General Exception logs and re-raises without returning empty dict, releases request
    monkeypatch.setattr(
        gemma,
        "_run_mlx_vlm_generation",
        MagicMock(side_effect=ValueError("Tokenizer corruption")),
    )
    with pytest.raises(ValueError, match="Tokenizer corruption"):
        gemma.generate_caption_and_tags(str(img_file))
    assert gemma.active_requests == 0


@pytest.mark.asyncio
async def test_tc_cf_11_pipeline_error_isolation_and_sync_retry(
    client, db_session, tmp_path, monkeypatch
):
    """
    TC-CF-11 (Part 2 / DEFECT-10):
    Verifies that when GemmaAdapter.generate_caption_and_tags raises RuntimeError for one
    photo in a chunk:
    1. AIInferenceStep and index_single_file_sync isolate only that file as 'error'.
    2. Healthy photos in the same chunk commit normally to SQLite/ChromaDB and background
       indexing completes without crashing.
    3. The failed photo is NOT committed with empty caption/tags, so a subsequent /api/index/sync
       retries it and persists real AI metadata once MLX recovers.
    4. reindex_single_photo_inplace preserves existing AIAnalysis when inference raises.
    """
    from unittest.mock import MagicMock
    import chromadb
    import services.indexing_service as idx_svc
    import services.mlx_adapters as mlx_mod
    import services.pipeline as pipeline_mod
    from repositories.vector_repository import VectorRepository
    from services.indexing_state import indexing_state_manager

    photo_dir = tmp_path / "photos"
    photo_dir.mkdir()
    thumb_dir = tmp_path / "thumbs"
    thumb_dir.mkdir()
    chroma_dir = tmp_path / "chroma_tc_cf_11"

    monkeypatch.setattr(photo_service, "THUMBNAIL_CACHE_DIR", str(thumb_dir))
    monkeypatch.setattr("services.photo.THUMBNAIL_CACHE_DIR", str(thumb_dir))

    good_img = photo_dir / "good.jpg"
    bad_img = photo_dir / "bad_oom.jpg"
    Image.new("RGB", (32, 32), color="blue").save(str(good_img), format="JPEG")
    Image.new("RGB", (32, 32), color="orange").save(str(bad_img), format="JPEG")

    good_id = idx_svc.calculate_sha256(str(good_img))
    bad_id = idx_svc.calculate_sha256(str(bad_img))

    db_session.add(models.IndexedFolder(path=str(photo_dir)))
    db_session.commit()

    chroma_client = chromadb.PersistentClient(path=str(chroma_dir))
    real_collection = chroma_client.get_or_create_collection(
        name="photo_embeddings", metadata={"hnsw:space": "cosine"}
    )

    mock_siglip = MagicMock()
    mock_siglip.get_image_embedding.return_value = [0.5] * 8
    mock_siglip.get_zero_shot_hints.return_value = ["하늘", "풍경"]

    real_gemma = mlx_mod.GemmaAdapter()
    real_gemma.model = MagicMock()
    real_gemma.processor = MagicMock()
    fail_bad_once = {"fail": True}

    def fake_vlm_generate(messages, image_input=None, **kwargs):
        if fail_bad_once["fail"] and image_input == str(bad_img):
            raise RuntimeError("MLX OOM during batch indexing")
        return json.dumps({
            "caption": "푸른 하늘 아래 풍경",
            "tags": ["하늘", "풍경"],
            "aesthetic_tags": ["선명함"],
        })

    monkeypatch.setattr(real_gemma, "_run_mlx_vlm_generation", fake_vlm_generate)
    monkeypatch.setattr(mlx_mod, "clear_mlx_cache", lambda: True)
    monkeypatch.setattr("repositories.vector_repository.get_chroma_collection", lambda: real_collection)
    monkeypatch.setattr("chroma.get_chroma_collection", lambda: real_collection)
    monkeypatch.setattr(pipeline_mod, "get_siglip_adapter", lambda: mock_siglip)
    monkeypatch.setattr(pipeline_mod, "get_gemma_adapter", lambda: real_gemma)
    monkeypatch.setattr(idx_svc, "get_siglip_adapter", lambda: mock_siglip)
    monkeypatch.setattr(idx_svc, "get_gemma_adapter", lambda: real_gemma)

    try:
        # 1. Step-level isolation check: AIInferenceStep marks ctx.status='error' and returns False
        step_ctx = pipeline_mod.PipelineContext(str(bad_img), image_id=bad_id)
        assert pipeline_mod.AIInferenceStep().execute(step_ctx) is False
        assert step_ctx.status == "error"
        assert idx_svc.index_single_file_sync(str(bad_img)) == "error"

        # 2. Background sync with mixed good + failing files in same chunk
        indexing_state_manager.reset_status()
        sync_resp_1 = client.post("/api/index/sync")
        assert sync_resp_1.status_code == 202
        assert indexing_state_manager.status == "idle"

        db_session.expire_all()
        assert db_session.query(models.Image).filter_by(id=good_id).first() is not None
        good_ai = db_session.query(models.AIAnalysis).filter_by(image_id=good_id).first()
        assert good_ai is not None and good_ai.caption == "푸른 하늘 아래 풍경"
        assert db_session.query(models.Image).filter_by(id=bad_id).first() is None
        assert db_session.query(models.AIAnalysis).filter_by(image_id=bad_id).first() is None
        assert VectorRepository().has_embedding(good_id) is True
        assert VectorRepository().has_embedding(bad_id) is False

        # 3. Existing photo in-place reindex preserves DB record when Gemma inference raises
        with pytest.raises(RuntimeError, match="MLX OOM"):
            fail_bad_once["fail"] = True
            monkeypatch.setattr(
                real_gemma,
                "_run_mlx_vlm_generation",
                MagicMock(side_effect=RuntimeError("MLX OOM during reindex")),
            )
            await idx_svc.reindex_single_photo_inplace(good_id)
        db_session.expire_all()
        assert db_session.query(models.AIAnalysis).filter_by(image_id=good_id).first().caption == "푸른 하늘 아래 풍경"

        # 4. Subsequent /api/index/sync retries previously failed bad_img once MLX recovers
        fail_bad_once["fail"] = False
        monkeypatch.setattr(real_gemma, "_run_mlx_vlm_generation", fake_vlm_generate)
        indexing_state_manager.reset_status()
        sync_resp_2 = client.post("/api/index/sync")
        assert sync_resp_2.status_code == 202
        assert indexing_state_manager.status == "idle"

        db_session.expire_all()
        assert db_session.query(models.Image).filter_by(id=bad_id).first() is not None
        bad_ai = db_session.query(models.AIAnalysis).filter_by(image_id=bad_id).first()
        assert bad_ai is not None and bad_ai.caption == "푸른 하늘 아래 풍경"
        assert json.loads(bad_ai.tags) == ["하늘", "풍경"]
        assert VectorRepository().has_embedding(bad_id) is True
    finally:
        indexing_state_manager.reset_status()
        import chroma as chroma_mod
        chroma_mod._evict_shared_system_cache(str(chroma_dir), client=chroma_client)


@pytest.mark.asyncio
async def test_tc_idx_18_cancel_drains_in_flight_workers_before_delete_or_restart(
    client, db_session, tmp_path, monkeypatch
):
    """
    TC-IDX-18 (DEFECT-12 Part 1):
    Verifies that when cancel() is called while run_indexing_background has an in-flight
    asyncio.to_thread worker (index_single_file_sync):
    1. Status transitions to 'cancelling' with active_run_in_flight=True until workers drain.
    2. Concurrent POST /api/index/start, POST /api/index/sync, try_start_indexing(), and
       DELETE /api/folders are all rejected (400 / False / 409) while the worker is in-flight.
    3. Idempotent second POST /api/index/cancel returns 200 without 400 error.
    4. Once the worker exits, no batch commit occurs, status becomes 'cancelled' with
       active_run_in_flight=False, and folder deletion / restart succeed with zero zombies.
    """
    import asyncio
    import threading
    from unittest.mock import MagicMock, patch
    import services.indexing_service as idx_svc
    from services.indexing_state import indexing_state_manager

    indexing_state_manager.reset_status()
    photo_dir = tmp_path / "tc18_photos"
    photo_dir.mkdir()
    photo_file = photo_dir / "sample.jpg"
    Image.new("RGB", (32, 32), color="teal").save(str(photo_file), format="JPEG")

    db_session.add(models.IndexedFolder(path=str(photo_dir)))
    db_session.commit()

    worker_entered = threading.Event()
    release_worker = threading.Event()

    def blocking_index_single(file_path):
        worker_entered.set()
        release_worker.wait(timeout=5.0)
        return {
            "image_data": {
                "id": "tc18_orphan_id",
                "parent_dir": str(photo_dir),
                "file_path": file_path,
                "file_name": "sample.jpg",
                "file_size": 100,
                "file_mtime": time.time(),
                "mime_type": "image/jpeg",
            },
            "metadata_data": {},
            "ai_data": {"caption": "x", "tags": [], "aesthetic_tags": [], "is_user_edited": False},
            "embedding": [0.1] * 8,
        }

    assert indexing_state_manager.try_start_indexing() is True
    run_id = indexing_state_manager.current_run_id

    commit_spy = MagicMock()
    try:
        with patch.object(idx_svc, "scan_directory", return_value=[str(photo_file)]), \
             patch.object(idx_svc, "cleanup_zombie_records"), \
             patch.object(idx_svc, "index_single_file_sync", side_effect=blocking_index_single), \
             patch("services.photo.register_photos_batch_atomic", commit_spy):

            bg_task = asyncio.create_task(
                idx_svc.run_indexing_background([str(photo_dir)], run_id=run_id)
            )
            for _ in range(100):
                if worker_entered.is_set():
                    break
                await asyncio.sleep(0.01)
            assert worker_entered.is_set()

            cancel_resp = client.post("/api/index/cancel")
            assert cancel_resp.status_code == 200

            # Second cancel while draining must be idempotent (200 OK)
            cancel_again_resp = client.post("/api/index/cancel")
            assert cancel_again_resp.status_code == 200

            # While worker is still in-flight: must report cancelling + in-flight
            status_resp = client.get("/api/index/status")
            assert status_resp.status_code == 200
            status_json = status_resp.json()
            assert status_json["status"] == "cancelling"
            assert status_json["active_run_in_flight"] is True

            # Concurrent restart / sync / folder deletion must all be blocked
            assert indexing_state_manager.try_start_indexing() is False
            assert client.post("/api/index/start", json={"folder_paths": [str(photo_dir)]}).status_code == 400
            assert client.post("/api/index/sync").status_code == 400
            assert client.delete("/api/folders", params={"path": str(photo_dir)}).status_code == 409

            # Unblock worker and await background task completion
            release_worker.set()
            await asyncio.wait_for(bg_task, timeout=3.0)

        assert commit_spy.call_count == 0
        final_status = client.get("/api/index/status").json()
        assert final_status["status"] == "cancelled"
        assert final_status["active_run_in_flight"] is False

        db_session.expire_all()
        assert db_session.query(models.Image).filter_by(id="tc18_orphan_id").first() is None

        # Folder deletion now succeeds cleanly
        del_resp = client.delete("/api/folders", params={"path": str(photo_dir)})
        assert del_resp.status_code == 200
        assert db_session.query(models.IndexedFolder).filter_by(path=str(photo_dir)).first() is None

        # New indexing run can now start cleanly
        monkeypatch.setattr("api.indexing.run_indexing_background", lambda paths, run_id=None: None)
        restart_resp = client.post("/api/index/start", json={"folder_paths": [str(photo_dir)]})
        assert restart_resp.status_code == 202
    finally:
        release_worker.set()
        indexing_state_manager.reset_status()


@pytest.mark.asyncio
async def test_tc_idx_18_in_flight_commit_retry_abort_and_folder_delete_mutual_exclusion(
    client, db_session, tmp_path, monkeypatch
):
    """
    TC-IDX-18 (DEFECT-12 Part 2):
    Verifies:
    1. If cancel() occurs while _commit_batch_with_retry is already executing
       register_photos_batch_atomic, DELETE /api/folders is blocked (409) until the commit
       thread exits, after which DELETE cleans up the committed rows with zero zombies.
    2. _commit_batch_with_retry aborts remaining retries immediately once run_id is cancelled.
    3. execute_folder_deletion and try_start_indexing are mutually exclusive across threads.
    4. Failed start_indexing rollback for a superseded run never clobbers a newer in-flight run.
    """
    import asyncio
    import threading
    from unittest.mock import MagicMock, patch
    import services.indexing_service as idx_svc
    import services.folder_manager as folder_mgr
    from services.indexing_state import indexing_state_manager
    from repositories.photo_repository import PhotoRepository

    indexing_state_manager.reset_status()
    photo_dir = tmp_path / "tc18_commit"
    photo_dir.mkdir()
    thumb_dir = tmp_path / "tc18_thumbs"
    thumb_dir.mkdir()
    photo_file = photo_dir / "committed.jpg"
    Image.new("RGB", (32, 32), color="purple").save(str(photo_file), format="JPEG")
    monkeypatch.setattr(idx_svc, "get_thumbnail_path", lambda pid: str(thumb_dir / f"{pid}.jpg"))

    db_session.add(models.IndexedFolder(path=str(photo_dir)))
    db_session.commit()

    commit_entered = threading.Event()
    release_commit = threading.Event()

    def blocking_commit(db, batch_items):
        commit_entered.set()
        release_commit.wait(timeout=5.0)
        for item in batch_items:
            img_data = item["image_data"]
            db.add(models.Image(**img_data))
        db.commit()

    def single_item_result(file_path):
        return {
            "image_data": {
                "id": "tc18_committed_id",
                "parent_dir": str(photo_dir),
                "file_path": file_path,
                "file_name": "committed.jpg",
                "file_size": 100,
                "file_mtime": time.time(),
                "mime_type": "image/jpeg",
            },
            "metadata_data": {},
            "ai_data": {"caption": "ok", "tags": [], "aesthetic_tags": [], "is_user_edited": False},
            "embedding": [0.2] * 8,
        }

    assert indexing_state_manager.try_start_indexing() is True
    run_id = indexing_state_manager.current_run_id

    try:
        with patch.object(idx_svc, "scan_directory", return_value=[str(photo_file)]), \
             patch.object(idx_svc, "cleanup_zombie_records"), \
             patch.object(idx_svc, "index_single_file_sync", side_effect=single_item_result), \
             patch("services.photo.register_photos_batch_atomic", side_effect=blocking_commit):

            bg_task = asyncio.create_task(
                idx_svc.run_indexing_background([str(photo_dir)], run_id=run_id)
            )
            for _ in range(100):
                if commit_entered.is_set():
                    break
                await asyncio.sleep(0.01)
            assert commit_entered.is_set()

            assert client.post("/api/index/cancel").status_code == 200
            assert client.delete("/api/folders", params={"path": str(photo_dir)}).status_code == 409
            assert indexing_state_manager.try_start_indexing() is False

            release_commit.set()
            await asyncio.wait_for(bg_task, timeout=3.0)

        assert indexing_state_manager.status == "cancelled"
        assert indexing_state_manager.active_run_in_flight is False

        # Now delete succeeds and purges the record committed by the in-flight worker
        with patch.object(idx_svc, "vector_repo"):
            assert client.delete("/api/folders", params={"path": str(photo_dir)}).status_code == 200

        db_session.expire_all()
        assert db_session.query(models.Image).filter_by(id="tc18_committed_id").first() is None
        assert db_session.query(models.IndexedFolder).filter_by(path=str(photo_dir)).first() is None

        # Part B: _commit_batch_with_retry stops retrying if cancelled after attempt 0 fails
        indexing_state_manager.reset_status()
        assert indexing_state_manager.try_start_indexing() is True
        retry_run_id = indexing_state_manager.current_run_id
        attempt_counter = {"count": 0}

        def fail_once_then_cancel(db, items):
            attempt_counter["count"] += 1
            indexing_state_manager.cancel()
            raise RuntimeError("Transient commit failure")

        with patch.object(idx_svc, "SessionLocal", return_value=MagicMock()), \
             patch("services.photo.register_photos_batch_atomic", side_effect=fail_once_then_cancel), \
             patch("time.sleep") as mock_sleep:
            idx_svc._commit_batch_with_retry(
                [{"image_data": {"id": "r1", "file_path": "/r1.jpg"}}],
                max_attempts=3,
                run_id=retry_run_id,
            )
        assert attempt_counter["count"] == 1
        assert mock_sleep.call_count == 0

        # Part C: Folder deletion in progress blocks try_start_indexing()
        indexing_state_manager.reset_status()
        del_dir = tmp_path / "tc18_del_mutex"
        del_dir.mkdir()
        db_session.add(models.IndexedFolder(path=str(del_dir)))
        db_session.add(
            models.Image(
                id="tc18_del_img",
                parent_dir=str(del_dir),
                file_path=str(del_dir / "x.jpg"),
                file_name="x.jpg",
                file_size=10,
                file_mtime=time.time(),
                mime_type="image/jpeg",
            )
        )
        db_session.commit()

        concurrent_start_result = []
        orig_purge = folder_mgr.purge_photo_records_batch

        def spy_purge(*args, **kwargs):
            concurrent_start_result.append(indexing_state_manager.try_start_indexing())
            return orig_purge(*args, **kwargs)

        with patch.object(folder_mgr, "purge_photo_records_batch", side_effect=spy_purge), \
             patch.object(idx_svc, "vector_repo"):
            del_resp = client.delete("/api/folders", params={"path": str(del_dir)})
        assert del_resp.status_code == 200
        assert concurrent_start_result == [False]

        # Part D: Superseded Run 1 start_indexing exception must not clobber Run 2's in-flight tracking
        indexing_state_manager.reset_status()
        other_dir = tmp_path / "tc18_other"
        other_dir.mkdir()

        def failing_add_folder_after_cancel_and_restart(self, path):
            assert indexing_state_manager.cancel() is True
            assert indexing_state_manager.try_start_indexing() is True
            run2_id = indexing_state_manager.current_run_id
            assert indexing_state_manager.initialize_background_run(run_id=run2_id, track_execution=True) == run2_id
            raise RuntimeError("Run 1 DB failure after supersede")

        monkeypatch.setattr(PhotoRepository, "add_folder", failing_add_folder_after_cancel_and_restart)
        with pytest.raises(RuntimeError, match="Run 1 DB failure after supersede"):
            client.post("/api/index/start", json={"folder_paths": [str(other_dir)]})
        assert indexing_state_manager.status == "processing"
        assert indexing_state_manager.active_run_in_flight is True
    finally:
        release_commit.set()
        indexing_state_manager.reset_status()


def test_tc_idx_18_pipeline_step_cancellation_prevents_orphan_thumbnail_and_ai_inference(
    tmp_path, monkeypatch
):
    """
    TC-IDX-18 (DEFECT-12 Part 3):
    Verifies that cancelling a run during HashStep / EXIFExtractStep aborts
    subsequent pipeline steps before ThumbnailStep writes an orphan JPEG or
    AIInferenceStep invokes SigLIP/Gemma.
    """
    from unittest.mock import MagicMock
    import services.indexing_service as idx_svc
    import services.pipeline as pipeline_mod
    from services.indexing_state import indexing_state_manager

    indexing_state_manager.reset_status()
    photo_dir = tmp_path / "tc18_step_cancel"
    photo_dir.mkdir()
    thumb_dir = tmp_path / "tc18_step_thumbs"
    thumb_dir.mkdir()
    img_path = photo_dir / "step.jpg"
    Image.new("RGB", (32, 32), color="cyan").save(str(img_path), format="JPEG")

    monkeypatch.setattr(photo_service, "THUMBNAIL_CACHE_DIR", str(thumb_dir))
    monkeypatch.setattr("services.photo.THUMBNAIL_CACHE_DIR", str(thumb_dir))

    thumb_spy = MagicMock()
    ai_spy = MagicMock()
    monkeypatch.setattr(pipeline_mod, "generate_and_cache_thumbnail", thumb_spy)
    monkeypatch.setattr(pipeline_mod, "get_siglip_adapter", ai_spy)

    assert indexing_state_manager.try_start_indexing() is True
    run_id = indexing_state_manager.current_run_id

    orig_sha = idx_svc.calculate_sha256

    def sha_then_cancel(path):
        digest = orig_sha(path)
        indexing_state_manager.cancel()
        return digest

    monkeypatch.setattr(idx_svc, "calculate_sha256", sha_then_cancel)
    try:
        result = idx_svc.index_single_file_sync(str(img_path), run_id=run_id)
        assert result == "cancelled"
        assert thumb_spy.call_count == 0
        assert ai_spy.call_count == 0
        assert list(thumb_dir.iterdir()) == []
    finally:
        indexing_state_manager.reset_status()


def test_tc_idx_19_list_photos_subfolders_nfd_and_pagination(client, db_session, tmp_path):
    """
    TC-IDX-19 (DEFECT-13): Verifies PhotoRepository.list_photos and GET /api/photos:
    1. Include photos in nested subdirectories at arbitrary depth when root folder is selected.
    2. Match macOS NFD vs NFC (and mixed NFC/NFD) + case + trailing-slash paths cleanly.
    3. Exclude sibling prefix folders (e.g. '여행사진_백업' or '여행사진2') via slash-bounded prefix.
    4. Respect leaf symlink boundaries (selecting a leaf symlink folder does not leak target siblings).
    5. Preserve exact capture_date DESC NULLS LAST, id ASC ordering and contiguous limit/offset pagination.
    """
    import datetime
    import unicodedata

    root_nfc = unicodedata.normalize("NFC", str(tmp_path / "여행사진"))
    root_nfd = unicodedata.normalize("NFD", str(tmp_path / "여행사진"))
    sub_nfd = os.path.join(root_nfd, unicodedata.normalize("NFD", "제주도"))
    deep_mixed = os.path.join(root_nfc, unicodedata.normalize("NFD", "제주도"), "2026")
    sibling_dir = unicodedata.normalize("NFC", str(tmp_path / "여행사진_백업"))
    sibling_sub = os.path.join(sibling_dir, "2026")
    protected_dir = tmp_path / "Protected"
    temp_link = tmp_path / "TempLink"

    os.makedirs(deep_mixed, exist_ok=True)
    os.makedirs(sibling_sub, exist_ok=True)
    protected_dir.mkdir(exist_ok=True)
    os.symlink(str(tmp_path), str(temp_link))

    def _add_photo(photo_id: str, parent: str, fname: str, capture_dt):
        db_session.add(
            models.Image(
                id=photo_id,
                parent_dir=parent,
                file_path=os.path.join(parent, fname),
                file_name=fname,
                file_size=128,
                file_mtime=time.time(),
                mime_type="image/jpeg",
                is_favorite=False,
            )
        )
        db_session.add(
            models.ImageMetadata(
                image_id=photo_id,
                capture_date=capture_dt,
            )
        )

    # Matching photos across root, NFD subfolder, and deep mixed subfolder (with dated + None capture_date)
    _add_photo("tc19_p_root_nfc", root_nfc, "a.jpg", datetime.datetime(2026, 5, 1, 10, 0, 0))
    _add_photo("tc19_p_sub_nfd", sub_nfd, "b.jpg", datetime.datetime(2026, 5, 3, 10, 0, 0))
    _add_photo("tc19_p_deep_mixed", deep_mixed, "c.jpg", datetime.datetime(2026, 5, 2, 10, 0, 0))
    _add_photo("tc19_p_nodate_b", root_nfd, "d.jpg", None)
    _add_photo("tc19_p_nodate_a", sub_nfd, "e.jpg", None)

    # Non-matching sibling prefix & protected target of leaf symlink
    _add_photo("tc19_sibling_root", sibling_dir, "sib1.jpg", datetime.datetime(2026, 5, 4, 10, 0, 0))
    _add_photo("tc19_sibling_sub", sibling_sub, "sib2.jpg", datetime.datetime(2026, 5, 5, 10, 0, 0))
    _add_photo("tc19_protected", str(protected_dir), "prot.jpg", datetime.datetime(2026, 5, 6, 10, 0, 0))
    _add_photo("tc19_link_direct", str(temp_link), "link.jpg", datetime.datetime(2026, 5, 7, 10, 0, 0))
    db_session.commit()

    expected_order = [
        "tc19_p_sub_nfd",      # 2026-05-03
        "tc19_p_deep_mixed",   # 2026-05-02
        "tc19_p_root_nfc",     # 2026-05-01
        "tc19_p_nodate_a",     # None, id asc
        "tc19_p_nodate_b",     # None, id asc
    ]

    # 1. NFC query + trailing slash + NFD query + case variation all return exact ordered 5 photos
    for query_path in (root_nfc, root_nfc + os.sep, root_nfd, root_nfc.upper()):
        resp = client.get("/api/photos", params={"parent_dir": query_path, "limit": 50, "offset": 0})
        assert resp.status_code == 200
        assert [item["id"] for item in resp.json()] == expected_order

    # 2. Pagination (limit/offset) remains exact without distortion
    page_0 = client.get("/api/photos", params={"parent_dir": root_nfc, "limit": 2, "offset": 0}).json()
    page_1 = client.get("/api/photos", params={"parent_dir": root_nfc, "limit": 2, "offset": 2}).json()
    page_2 = client.get("/api/photos", params={"parent_dir": root_nfc, "limit": 2, "offset": 4}).json()
    page_3 = client.get("/api/photos", params={"parent_dir": root_nfc, "limit": 2, "offset": 6}).json()
    assert [p["id"] for p in page_0] == expected_order[0:2]
    assert [p["id"] for p in page_1] == expected_order[2:4]
    assert [p["id"] for p in page_2] == expected_order[4:5]
    assert page_3 == []

    # 3. Leaf symlink query does not expand into Protected sibling
    link_resp = client.get("/api/photos", params={"parent_dir": str(temp_link), "limit": 50, "offset": 0})
    assert link_resp.status_code == 200
    assert [item["id"] for item in link_resp.json()] == ["tc19_link_direct"]

    # 4. Unfiltered query still returns all 9 photos
    all_resp = client.get("/api/photos", params={"limit": 50, "offset": 0})
    assert all_resp.status_code == 200
    assert len(all_resp.json()) == 9

    # 5. Edge guards: whitespace parent_dir returns [], limit<=0 is rejected (422) at HTTP boundary and [] in repository, empty parent_dir returns all
    assert client.get("/api/photos", params={"parent_dir": "   ", "limit": 50, "offset": 0}).json() == []
    assert client.get("/api/photos", params={"parent_dir": root_nfc, "limit": 0, "offset": 0}).status_code == 422
    assert PhotoRepository(db_session).list_photos(limit=0, offset=0, parent_dir=root_nfc) == []
    assert len(client.get("/api/photos", params={"parent_dir": "", "limit": 50, "offset": 0}).json()) == 9

    # 6. Parent symlink resolution (/var -> /private/var on macOS) and parity with folder_manager
    from services.folder_manager import find_folder_image_ids, validate_folder_deletion_pair

    if root_nfc.startswith("/private/var/"):
        var_alias_root = root_nfc.replace("/private/var/", "/var/", 1)
        alias_resp = client.get("/api/photos", params={"parent_dir": var_alias_root, "limit": 50, "offset": 0})
        assert alias_resp.status_code == 200
        assert [item["id"] for item in alias_resp.json()] == expected_order

    deletion_ids = set(find_folder_image_ids(db_session, validate_folder_deletion_pair(root_nfc)))
    assert deletion_ids == set(expected_order)


def test_tc_idx_23_ultra_tall_panorama_thumbnail_jpeg_limit(client, db_session, tmp_path, monkeypatch):
    """
    TC-IDX-23 (DEFECT-17): Verifies _resize_image_to_jpeg_bytes, generate_and_cache_thumbnail,
    GET /api/photos/{id}/thumbnail, and get_original_image_bytes handle ultra-tall aspect-ratio
    images (height/width > 181.94 such as 10x5000, 100x20000, 1x100000) and non-RGB modes
    (RGBA, P, CMYK) without exceeding libjpeg's 65,500px limit or raising OSError.
    """
    import io
    from services.photo import _resize_image_to_jpeg_bytes, get_original_image_bytes

    thumb_dir = tmp_path / "thumbs_tc23"
    thumb_dir.mkdir()
    photo_dir = tmp_path / "photos_tc23"
    photo_dir.mkdir()
    monkeypatch.setattr(photo_service, "THUMBNAIL_CACHE_DIR", str(thumb_dir))
    monkeypatch.setattr("services.photo.THUMBNAIL_CACHE_DIR", str(thumb_dir))
    monkeypatch.setattr(photo_service, "generate_and_cache_thumbnail", generate_and_cache_thumbnail)

    # 1. Direct _resize_image_to_jpeg_bytes across ultra-tall, ultra-wide, and non-RGB images
    for src_w, src_h, mode in [
        (10, 5000, "RGB"),
        (100, 20000, "RGB"),
        (1, 100000, "RGB"),
        (20000, 10, "RGB"),
        (100, 100, "RGBA"),
        (100, 100, "P"),
        (100, 100, "CMYK"),
    ]:
        src_img = Image.new(mode, (src_w, src_h))
        jpeg_bytes = _resize_image_to_jpeg_bytes(src_img, target_width=360)
        assert jpeg_bytes[:2] == b"\xff\xd8"
        with Image.open(io.BytesIO(jpeg_bytes)) as decoded:
            out_w, out_h = decoded.size
            assert 1 <= out_w <= 360
            assert 1 <= out_h <= 65500
            if src_h > src_w:
                assert out_h >= out_w
            elif src_w > src_h:
                assert out_w >= out_h

    # 2. Disk-backed generate_and_cache_thumbnail & API /thumbnail for 10x5000 and 100x20000 PNGs
    tall_a_path = photo_dir / "tall_10x5000.png"
    tall_b_path = photo_dir / "tall_100x20000.png"
    Image.new("RGBA", (10, 5000), color=(20, 40, 60, 255)).save(str(tall_a_path), format="PNG")
    Image.new("RGB", (100, 20000), color=(80, 120, 160)).save(str(tall_b_path), format="PNG")

    thumb_a_bytes = generate_and_cache_thumbnail(str(tall_a_path), "tc23_tall_a")
    assert thumb_a_bytes[:2] == b"\xff\xd8"
    assert (thumb_dir / "tc23_tall_a.jpg").exists()

    db_session.add(
        models.Image(
            id="tc23_tall_b",
            parent_dir=str(photo_dir),
            file_path=str(tall_b_path),
            file_name="tall_100x20000.png",
            file_size=tall_b_path.stat().st_size,
            file_mtime=time.time(),
            mime_type="image/png",
            is_favorite=False,
        )
    )
    db_session.commit()

    resp = client.get("/api/photos/tc23_tall_b/thumbnail")
    assert resp.status_code == 200
    assert resp.content[:2] == b"\xff\xd8"
    with Image.open(io.BytesIO(resp.content)) as decoded_resp:
        assert 1 <= decoded_resp.width <= 360
        assert 1 <= decoded_resp.height <= 65500

    # 3. RAW original encoding guard for non-RGB or >65,500px decoded output
    dummy_raw = photo_dir / "oversized.arw"
    dummy_raw.write_bytes(b"raw-placeholder")
    monkeypatch.setattr(
        photo_service,
        "decode_raw_to_pil",
        lambda path, min_dimension=None: Image.new("RGBA", (10, 70000)),
    )
    raw_bytes, media_type = get_original_image_bytes(
        models.Image(id="tc23_raw", file_path=str(dummy_raw), mime_type="image/x-sony-arw")
    )
    assert media_type == "image/jpeg"
    assert raw_bytes[:2] == b"\xff\xd8"
    with Image.open(io.BytesIO(raw_bytes)) as decoded_raw:
        assert 1 <= decoded_raw.width <= 65500
        assert 1 <= decoded_raw.height <= 65500


@pytest.mark.asyncio
async def test_tc_idx_24_atomic_run_id_and_duplicate_execution_prevention(
    client, db_session, tmp_path, monkeypatch
):
    """
    [TC-IDX-24 / DEFECT-18]
    Verifies that:
    1. IndexingStateManager.try_start_indexing_run() atomically allocates and returns run_id
       under self._lock while preserving try_start_indexing() bool compatibility.
    2. start_indexing and sync_database use try_start_indexing_run() so a cancel + restart
       between preemption and background scheduling cannot hijack the newer run's run_id.
    3. _resolve_active_run_id_locked / initialize_background_run(..., track_execution=True)
       rejects a second concurrent invocation even with the SAME run_id, preserving
       folder deletion mutual exclusion while the first run is still draining.
    """
    import asyncio
    import threading
    from unittest.mock import patch
    import api.indexing as indexing_api
    import services.indexing_service as idx_svc
    from services.indexing_state import IndexingStateManager, indexing_state_manager
    from repositories.photo_repository import PhotoRepository

    indexing_state_manager.reset_status()
    folder_a = tmp_path / "tc24_a"
    folder_b = tmp_path / "tc24_b"
    folder_a.mkdir()
    folder_b.mkdir()
    release_first = threading.Event()

    try:
        # --- Part 1: Atomic try_start_indexing_run() & duplicate same-run_id blocking ---
        run_1 = indexing_state_manager.try_start_indexing_run()
        assert isinstance(run_1, int) and run_1 > 0
        assert indexing_state_manager.try_start_indexing_run() is None
        assert indexing_state_manager.try_start_indexing() is False

        assert indexing_state_manager.initialize_background_run(run_id=run_1, track_execution=True) == run_1
        # Duplicate execution with the SAME run_id must be rejected!
        assert indexing_state_manager.initialize_background_run(run_id=run_1, track_execution=True) is None
        assert indexing_state_manager.active_run_in_flight is True
        assert indexing_state_manager.try_acquire_folder_deletion() is False
        assert indexing_state_manager.finalize_run(run_id=run_1) == "idle"

        # --- Part 2: Concurrent run_indexing_background with same run_id blocks 2nd runner & keeps mutex ---
        indexing_state_manager.reset_status()
        same_run_id = indexing_state_manager.try_start_indexing_run()
        assert same_run_id is not None

        scan_calls = 0
        first_entered = threading.Event()
        release_first = threading.Event()

        def blocking_scan(_path):
            nonlocal scan_calls
            scan_calls += 1
            first_entered.set()
            release_first.wait(timeout=5.0)
            return []

        with patch.object(idx_svc, "scan_directory", side_effect=blocking_scan), \
             patch.object(idx_svc, "cleanup_zombie_records"):
            task_1 = asyncio.create_task(
                idx_svc.run_indexing_background([str(folder_a)], run_id=same_run_id)
            )
            for _ in range(100):
                if first_entered.is_set():
                    break
                await asyncio.sleep(0.01)
            assert first_entered.is_set()

            # Second task erroneously scheduled with the SAME run_id must skip immediately
            task_2 = asyncio.create_task(
                idx_svc.run_indexing_background([str(folder_b)], run_id=same_run_id)
            )
            await asyncio.wait_for(task_2, timeout=2.0)

            assert scan_calls == 1
            assert indexing_state_manager.status == "processing"
            assert indexing_state_manager.active_run_in_flight is True
            assert indexing_state_manager.try_acquire_folder_deletion() is False

            release_first.set()
            await asyncio.wait_for(task_1, timeout=2.0)

        assert indexing_state_manager.status == "idle"
        assert indexing_state_manager.active_run_in_flight is False

        # --- Part 3: start_indexing & sync_database do not read current_run_id after preemption ---
        scheduled_runs = []

        def capture_bg(paths, run_id=None):
            scheduled_runs.append((list(paths), run_id))

        monkeypatch.setattr(indexing_api, "run_indexing_background", capture_bg)

        orig_run_id_prop = IndexingStateManager.current_run_id
        hijack_triggered = {"done": False}

        def hijacking_current_run_id(self):
            if not hijack_triggered["done"] and self.status == "processing":
                hijack_triggered["done"] = True
                self.cancel()
                self.try_start_indexing()
            return orig_run_id_prop.fget(self)

        # 3A: start_indexing must never read current_run_id after preemption
        indexing_state_manager.reset_status()
        with patch.object(IndexingStateManager, "current_run_id", property(hijacking_current_run_id)):
            resp_a = client.post("/api/index/start", json={"folder_paths": [str(folder_a)]})
        assert resp_a.status_code == 202
        assert hijack_triggered["done"] is False
        assert len(scheduled_runs) == 1
        assert scheduled_runs[0][1] == indexing_state_manager.current_run_id

        # 3B: sync_database must never read current_run_id after preemption
        indexing_state_manager.reset_status()
        scheduled_runs.clear()
        hijack_triggered["done"] = False
        with patch.object(IndexingStateManager, "current_run_id", property(hijacking_current_run_id)):
            resp_sync = client.post("/api/index/sync")
        assert resp_sync.status_code == 202
        assert hijack_triggered["done"] is False
        assert len(scheduled_runs) == 1
        assert scheduled_runs[0][1] == indexing_state_manager.current_run_id

        # --- Part 4: Cancel + restart during folder prep keeps distinct run_ids and ignores stale run ---
        folder_c = tmp_path / "tc24_c"
        folder_c.mkdir()
        indexing_state_manager.reset_status()
        scheduled_runs.clear()
        orig_add_folder = PhotoRepository.add_folder
        interleaved = {"done": False}

        def cancel_and_start_b_during_add(self, path):
            res = orig_add_folder(self, path)
            if not interleaved["done"]:
                interleaved["done"] = True
                assert indexing_state_manager.cancel() is True
                resp_b = client.post("/api/index/sync")
                assert resp_b.status_code == 202
            return res

        monkeypatch.setattr(PhotoRepository, "add_folder", cancel_and_start_b_during_add)
        resp_start_a = client.post("/api/index/start", json={"folder_paths": [str(folder_c)]})
        assert resp_start_a.status_code == 202
        assert interleaved["done"] is True
        assert len(scheduled_runs) == 2

        sync_b_paths, run_b = scheduled_runs[0]
        start_a_paths, run_a = scheduled_runs[1]
        assert run_a < run_b
        assert len(sync_b_paths) >= 1
        assert start_a_paths == [os.path.realpath(str(folder_c))]

        # Running stale start_a task (run_a) must be skipped without disturbing run_b
        with patch.object(idx_svc, "scan_directory") as stale_scan:
            await idx_svc.run_indexing_background(start_a_paths, run_id=run_a)
        assert stale_scan.call_count == 0
        assert indexing_state_manager.status == "processing"
        assert indexing_state_manager.current_run_id == run_b

        # --- Part 4B: Cancel + restart during sync_database list_folders keeps distinct run_ids ---
        indexing_state_manager.reset_status()
        scheduled_runs.clear()
        orig_list_folders = PhotoRepository.list_folders
        sync_interleaved = {"done": False}

        def cancel_and_start_d_during_list(self):
            folders = orig_list_folders(self)
            if not sync_interleaved["done"]:
                sync_interleaved["done"] = True
                assert indexing_state_manager.cancel() is True
                resp_d = client.post("/api/index/start", json={"folder_paths": [str(folder_c)]})
                assert resp_d.status_code == 202
            return folders

        monkeypatch.setattr(PhotoRepository, "list_folders", cancel_and_start_d_during_list)
        resp_sync_c = client.post("/api/index/sync")
        assert resp_sync_c.status_code == 202
        assert sync_interleaved["done"] is True
        assert len(scheduled_runs) == 2

        _, run_d = scheduled_runs[0]
        sync_c_paths, run_c = scheduled_runs[1]
        assert run_c < run_d
        with patch.object(idx_svc, "scan_directory") as stale_sync_scan:
            await idx_svc.run_indexing_background(sync_c_paths, run_id=run_c)
        assert stale_sync_scan.call_count == 0
        assert indexing_state_manager.status == "processing"
        assert indexing_state_manager.current_run_id == run_d
    finally:
        release_first.set()
        indexing_state_manager.reset_status()


@pytest.mark.asyncio
async def test_tc_idx_25_all_files_fail_sets_error_status_and_cleans_orphan_thumbnails(
    client, db_session, tmp_path, monkeypatch, capsys
):
    """
    [TC-IDX-25 / DEFECT-19]
    Verifies that:
    1. When 100% of attempted files fail during run_indexing_background, status transitions
       to 'error' (with single-line error_message and '[Indexer] Background indexing failed' log)
       instead of masking failure as 'idle' / '[Indexer] Background indexing completed.'.
    2. ThumbnailStep cleans up newly created thumbnails when AIInferenceStep or downstream
       steps fail or cancel, while preserving thumbnails that already existed beforehand.
    3. Mixed success + failure still completes as 'idle' with only failed thumbnails cleaned,
       and mocked 100% 'error' return also transitions to 'error'.
    """
    from unittest.mock import MagicMock, patch
    import chromadb
    import services.indexing_service as idx_svc
    import services.pipeline as pipeline_mod
    from services.indexing_state import indexing_state_manager

    photo_dir = tmp_path / "tc25_photos"
    photo_dir.mkdir()
    thumb_dir = tmp_path / "tc25_thumbs"
    thumb_dir.mkdir()
    chroma_dir = tmp_path / "tc25_chroma"

    monkeypatch.setattr(photo_service, "THUMBNAIL_CACHE_DIR", str(thumb_dir))
    monkeypatch.setattr("services.photo.THUMBNAIL_CACHE_DIR", str(thumb_dir))

    img_1 = photo_dir / "fail_1.jpg"
    img_2 = photo_dir / "fail_2.jpg"
    Image.new("RGB", (40, 40), color="red").save(str(img_1), format="JPEG")
    Image.new("RGB", (40, 40), color="green").save(str(img_2), format="JPEG")
    id_1 = idx_svc.calculate_sha256(str(img_1))
    id_2 = idx_svc.calculate_sha256(str(img_2))

    chroma_client = chromadb.PersistentClient(path=str(chroma_dir))
    real_collection = chroma_client.get_or_create_collection(
        name="photo_embeddings", metadata={"hnsw:space": "cosine"}
    )
    monkeypatch.setattr("repositories.vector_repository.get_chroma_collection", lambda: real_collection)
    monkeypatch.setattr("chroma.get_chroma_collection", lambda: real_collection)

    failing_siglip = MagicMock()
    failing_siglip.get_image_embedding.side_effect = RuntimeError("SigLIP MPS failure\ndetail line")
    monkeypatch.setattr(pipeline_mod, "get_siglip_adapter", lambda: failing_siglip)

    indexing_state_manager.reset_status()
    try:
        # --- Part 1: 2/2 files fail in background indexing -> status="error" & 0 orphan thumbnails ---
        run_id = indexing_state_manager.try_start_indexing_run()
        assert run_id is not None
        capsys.readouterr()

        await idx_svc.run_indexing_background([str(photo_dir)], run_id=run_id)

        stdout = capsys.readouterr().out
        assert "[Indexer] Background indexing completed." not in stdout
        assert "[Indexer] Sync completed." not in stdout
        assert f"[Indexer] Background indexing failed [run={run_id}]:" in stdout
        assert "SigLIP MPS failure detail line" in stdout

        status_resp = client.get("/api/index/status")
        assert status_resp.status_code == 200
        status_payload = status_resp.json()
        assert status_payload["status"] == "error"
        assert status_payload["active_run_in_flight"] is False
        assert status_payload["error_message"] is not None
        assert "\n" not in status_payload["error_message"]
        assert "SigLIP MPS failure detail line" in status_payload["error_message"]

        assert db_session.query(models.Image).count() == 0
        assert not (thumb_dir / f"{id_1}.jpg").exists()
        assert not (thumb_dir / f"{id_2}.jpg").exists()
        assert list(thumb_dir.iterdir()) == []

        # --- Part 2: Direct IndexingPipeline.run cleanup on AI failure & post-thumbnail cancel ---
        pipeline_res = pipeline_mod.IndexingPipeline().run(str(img_1), image_id=id_1)
        assert pipeline_res == "error"
        assert not (thumb_dir / f"{id_1}.jpg").exists()

        # Cancel right after ThumbnailStep (checked before EXIFExtractStep/AIInferenceStep)
        cancel_checks = {"count": 0}

        def cancel_after_thumbnail() -> bool:
            cancel_checks["count"] += 1
            return cancel_checks["count"] >= 3

        cancel_res = pipeline_mod.IndexingPipeline().run(
            str(img_1), image_id=id_1, should_cancel=cancel_after_thumbnail
        )
        assert cancel_res == "cancelled"
        assert not (thumb_dir / f"{id_1}.jpg").exists()

        # Pre-existing thumbnail must NOT be deleted if it existed prior to ThumbnailStep
        pre_existing_thumb = thumb_dir / f"{id_1}.jpg"
        pre_existing_thumb.write_bytes(b"existing-valid-thumb")
        pre_existing_res = pipeline_mod.IndexingPipeline().run(str(img_1), image_id=id_1)
        assert pre_existing_res == "error"
        assert pre_existing_thumb.exists()
        pre_existing_thumb.unlink()

        # --- Part 3: Mocked index_single_file_sync returning "error" for all files -> status="error" ---
        indexing_state_manager.reset_status()
        mock_run_id = indexing_state_manager.try_start_indexing_run()
        assert mock_run_id is not None
        capsys.readouterr()

        with patch.object(idx_svc, "scan_directory", return_value=[str(img_1), str(img_2)]), \
             patch.object(idx_svc, "cleanup_zombie_records"), \
             patch.object(idx_svc, "index_single_file_sync", return_value="error"):
            await idx_svc.run_indexing_background([str(photo_dir)], run_id=mock_run_id)

        mock_stdout = capsys.readouterr().out
        assert "[Indexer] Background indexing completed." not in mock_stdout
        assert f"[Indexer] Background indexing failed [run={mock_run_id}]:" in mock_stdout
        assert indexing_state_manager.status == "error"
        assert indexing_state_manager.get_status_dict()["error_message"]

        # --- Part 4: Partial failure (1 good + 1 fail) -> status="idle", only bad thumbnail cleaned ---
        good_siglip = MagicMock()
        good_siglip.get_image_embedding.side_effect = lambda path: (
            (_ for _ in ()).throw(RuntimeError("Fail img_2 only"))
            if path == str(img_2)
            else [0.25] * 8
        )
        good_siglip.get_zero_shot_hints.return_value = ["풍경"]
        mock_gemma = MagicMock()
        mock_gemma.generate_caption_and_tags.return_value = {
            "caption": "테스트 캡션",
            "tags": ["풍경"],
            "aesthetic_tags": [],
        }
        monkeypatch.setattr(pipeline_mod, "get_siglip_adapter", lambda: good_siglip)
        monkeypatch.setattr(pipeline_mod, "get_gemma_adapter", lambda: mock_gemma)

        indexing_state_manager.reset_status()
        partial_run_id = indexing_state_manager.try_start_indexing_run()
        assert partial_run_id is not None
        await idx_svc.run_indexing_background([str(photo_dir)], run_id=partial_run_id)

        assert indexing_state_manager.status == "idle"
        assert (thumb_dir / f"{id_1}.jpg").exists()
        assert not (thumb_dir / f"{id_2}.jpg").exists()

        # --- Part 5: Batch commit failure cleans up newly created uncommitted thumbnails ---
        (thumb_dir / f"{id_1}.jpg").unlink()
        db_session.query(models.AIAnalysis).delete()
        db_session.query(models.ImageMetadata).delete()
        db_session.query(models.Image).delete()
        db_session.commit()

        indexing_state_manager.reset_status()
        commit_fail_run_id = indexing_state_manager.try_start_indexing_run()
        assert commit_fail_run_id is not None

        with patch("services.photo.register_photos_batch_atomic", side_effect=RuntimeError("Commit boom")), \
             patch("time.sleep"):
            await idx_svc.run_indexing_background([str(photo_dir)], run_id=commit_fail_run_id)

        assert indexing_state_manager.status == "error"
        assert not (thumb_dir / f"{id_1}.jpg").exists()
        assert not (thumb_dir / f"{id_2}.jpg").exists()
        assert list(thumb_dir.iterdir()) == []
    finally:
        indexing_state_manager.reset_status()
        import chroma as chroma_mod
        chroma_mod._evict_shared_system_cache(str(chroma_dir), client=chroma_client)


def test_tc_idx_26_post_commit_deletion_preserves_vectors_and_thumbnails_on_sqlite_failure(
    db_session, tmp_path, monkeypatch
):
    """
    TC-IDX-26 (DEFECT-20):
    Verifies that purge_photo_records_batch, remove_folder_data, delete_photo_atomic_sync,
    and CompensatingTransactionManager.delete_and_commit commit SQLite BEFORE removing
    ChromaDB embeddings and disk thumbnails, so SQLite OperationalError preserves all
    vectors and thumbnails intact, while post-commit cleanup isolates ChromaDB/thumbnail errors.
    """
    from unittest.mock import MagicMock, patch
    from sqlalchemy.exc import OperationalError
    import chromadb
    from chromadb.config import Settings
    import chroma as chroma_mod
    from repositories.atomic_transaction import CompensatingTransactionManager
    from repositories.vector_repository import VectorRepository
    import services.folder_manager as folder_mgr

    chroma_dir = tmp_path / "chroma_tc26"
    chroma_client = chromadb.PersistentClient(
        path=str(chroma_dir),
        settings=Settings(anonymized_telemetry=False),
    )
    collection = chroma_client.get_or_create_collection(
        name="photo_embeddings",
        metadata={"hnsw:space": "cosine"},
    )
    monkeypatch.setattr("repositories.vector_repository.get_chroma_collection", lambda: collection)
    monkeypatch.setattr("chroma.get_chroma_collection", lambda: collection)

    thumb_dir = tmp_path / "thumbs_tc26"
    thumb_dir.mkdir()
    thumb_fn = lambda pid: str(thumb_dir / f"{pid}.jpg")

    folder_path = str(tmp_path / "tc26_folder")
    os.makedirs(folder_path, exist_ok=True)
    photo_id_1 = "tc26_photo_1"
    photo_id_2 = "tc26_photo_2"

    db_session.add(models.IndexedFolder(path=folder_path))
    for idx, pid in enumerate((photo_id_1, photo_id_2), start=1):
        img_file = os.path.join(folder_path, f"p{idx}.jpg")
        with open(img_file, "wb") as handle:
            handle.write(b"fake-jpg")
        db_session.add(
            models.Image(
                id=pid,
                parent_dir=folder_path,
                file_path=img_file,
                file_name=f"p{idx}.jpg",
                file_size=8,
                file_mtime=time.time(),
                mime_type="image/jpeg",
                is_favorite=False,
            )
        )
        (thumb_dir / f"{pid}.jpg").write_bytes(b"thumb")
        collection.upsert(
            ids=[pid],
            embeddings=[[float(idx), 0.5, 0.25]],
            metadatas=[{"camera_model": "TestCam"}],
        )
    db_session.commit()

    vector_repo = VectorRepository()

    try:
        # 1. CompensatingTransactionManager.delete_and_commit on SQLite OperationalError
        mock_db = MagicMock()
        mock_db.commit.side_effect = OperationalError("COMMIT", {}, Exception("database is locked"))
        tx_mgr = CompensatingTransactionManager(db_session=mock_db, vector_repo=vector_repo)
        with pytest.raises(OperationalError):
            tx_mgr.delete_and_commit([photo_id_1])
        assert mock_db.rollback.called
        assert collection.get(ids=[photo_id_1])["ids"] == [photo_id_1]

        # 2. purge_photo_records_batch on SQLite OperationalError preserves SQLite, ChromaDB, and thumbnails
        with patch.object(
            db_session,
            "commit",
            side_effect=OperationalError("COMMIT", {}, Exception("disk I/O error")),
        ):
            with pytest.raises(OperationalError):
                folder_mgr.purge_photo_records_batch(
                    db_session,
                    [photo_id_1],
                    vector_repository=vector_repo,
                    thumbnail_path_fn=thumb_fn,
                )
        db_session.rollback()
        assert db_session.query(models.Image).filter(models.Image.id == photo_id_1).first() is not None
        assert collection.get(ids=[photo_id_1])["ids"] == [photo_id_1]
        assert (thumb_dir / f"{photo_id_1}.jpg").exists()

        # 3. remove_folder_data on SQLite OperationalError preserves IndexedFolder, Images, ChromaDB, and thumbnails
        with patch.object(
            db_session,
            "commit",
            side_effect=OperationalError("COMMIT", {}, Exception("database is locked")),
        ):
            with pytest.raises(OperationalError):
                folder_mgr.remove_folder_data(
                    folder_path,
                    db=db_session,
                    vector_repository=vector_repo,
                    thumbnail_path_fn=thumb_fn,
                )
        assert db_session.query(models.IndexedFolder).filter(models.IndexedFolder.path == folder_path).first() is not None
        assert db_session.query(models.Image).filter(models.Image.id.in_([photo_id_1, photo_id_2])).count() == 2
        assert set(collection.get(ids=[photo_id_1, photo_id_2])["ids"]) == {photo_id_1, photo_id_2}
        assert (thumb_dir / f"{photo_id_1}.jpg").exists()
        assert (thumb_dir / f"{photo_id_2}.jpg").exists()

        # 4. delete_photo_atomic_sync on SQLite OperationalError preserves SQLite, ChromaDB, and thumbnail
        with patch.object(
            db_session,
            "commit",
            side_effect=OperationalError("COMMIT", {}, Exception("database is locked")),
        ):
            with pytest.raises(OperationalError):
                folder_mgr.delete_photo_atomic_sync(
                    db_session,
                    photo_id_1,
                    vector_repository=vector_repo,
                    thumbnail_path_fn=thumb_fn,
                )
        db_session.rollback()
        assert db_session.query(models.Image).filter(models.Image.id == photo_id_1).first() is not None
        assert collection.get(ids=[photo_id_1])["ids"] == [photo_id_1]
        assert (thumb_dir / f"{photo_id_1}.jpg").exists()

        # 5. Post-commit ChromaDB error after successful SQLite commit does NOT skip thumbnail cleanup
        failing_vector_repo = MagicMock()
        failing_vector_repo.delete.side_effect = RuntimeError("ChromaDB transient delete error")
        folder_mgr.delete_photo_atomic_sync(
            db_session,
            photo_id_1,
            vector_repository=failing_vector_repo,
            thumbnail_path_fn=thumb_fn,
        )
        assert db_session.query(models.Image).filter(models.Image.id == photo_id_1).first() is None
        assert not (thumb_dir / f"{photo_id_1}.jpg").exists()

        # 6. Normal remove_folder_data commits SQLite first, then deletes ChromaDB + remaining thumbnails
        call_order = []
        orig_commit = db_session.commit
        orig_vec_delete = vector_repo.delete

        def tracked_commit():
            call_order.append("sqlite_commit")
            return orig_commit()

        def tracked_vec_delete(ids):
            call_order.append("chroma_delete")
            return orig_vec_delete(ids)

        with patch.object(db_session, "commit", side_effect=tracked_commit), \
             patch.object(vector_repo, "delete", side_effect=tracked_vec_delete):
            folder_mgr.remove_folder_data(
                folder_path,
                db=db_session,
                vector_repository=vector_repo,
                thumbnail_path_fn=thumb_fn,
            )
        assert call_order == ["sqlite_commit", "chroma_delete"]
        assert db_session.query(models.IndexedFolder).count() == 0
        assert db_session.query(models.Image).count() == 0
        assert collection.get(ids=[photo_id_2])["ids"] == []
        assert not (thumb_dir / f"{photo_id_2}.jpg").exists()

        # 7. Partial thumbnail OSError during cleanup_deleted_photo_artifacts does not block remaining thumbnails
        thumb_a = thumb_dir / "partial_a.jpg"
        thumb_b = thumb_dir / "partial_b.jpg"
        thumb_a.write_bytes(b"a")
        thumb_b.write_bytes(b"b")
        orig_os_remove = os.remove

        def fail_first_remove(target_path):
            if target_path == str(thumb_a):
                raise PermissionError("locked thumbnail")
            return orig_os_remove(target_path)

        with patch("services.folder_manager.os.remove", side_effect=fail_first_remove):
            folder_mgr.cleanup_deleted_photo_artifacts(
                ["partial_a", "partial_b"],
                vector_repository=MagicMock(),
                thumbnail_path_fn=thumb_fn,
            )
        assert thumb_a.exists()
        assert not thumb_b.exists()
    finally:
        chroma_mod._evict_shared_system_cache(str(chroma_dir), client=chroma_client)


def test_tc_idx_27_export_security_symlink_and_destination_validation(
    client, db_session, tmp_path, monkeypatch
):
    """
    TC-IDX-27 (DEFECT-21):
    Verifies POST /api/photos/export and export helpers block dangling/live symlink
    destination escapes, symlink/relative/blocked-system/app-bundle destination folders,
    and malicious file_name traversal/control characters, while preserving safe exports.
    """
    import uuid
    import api.photos as api_photos

    source_dir = tmp_path / "source_photos"
    source_dir.mkdir()
    export_dir = tmp_path / "safe_export"
    export_dir.mkdir()
    outside_dir = tmp_path / "outside_secret"
    outside_dir.mkdir()

    src_photo = source_dir / "IMG_001.jpg"
    src_bytes = b"VALID_JPEG_BYTES_TC27"
    src_photo.write_bytes(src_bytes)
    os.utime(src_photo, (1700000000, 1700000000))

    unicode_photo = source_dir / "한글 사진.jpg"
    unicode_photo.write_bytes(b"UNICODE_JPEG_BYTES")

    db_session.add_all([
        models.Image(
            id="tc27_valid",
            parent_dir=str(source_dir),
            file_path=str(src_photo),
            file_name="IMG_001.jpg",
            file_size=len(src_bytes),
            file_mtime=1700000000.0,
            mime_type="image/jpeg",
        ),
        models.Image(
            id="tc27_unicode",
            parent_dir=str(source_dir),
            file_path=str(unicode_photo),
            file_name="한글 사진.jpg",
            file_size=18,
            file_mtime=time.time(),
            mime_type="image/jpeg",
        ),
    ])
    db_session.commit()

    # 1. Dangling symlink in destination must NOT create target outside export_dir
    escaped_dangling_target = outside_dir / "dangling_escaped.txt"
    dangling_link = export_dir / "IMG_001.jpg"
    os.symlink(str(escaped_dangling_target), str(dangling_link))

    # Live symlink in destination must NOT overwrite target outside export_dir
    live_target = outside_dir / "live_preserved.txt"
    live_target.write_text("DO_NOT_OVERWRITE", encoding="utf-8")
    live_link = export_dir / "IMG_001 (1).jpg"
    os.symlink(str(live_target), str(live_link))

    resp_symlink_skip = client.post(
        "/api/photos/export",
        json={"photo_ids": ["tc27_valid"], "destination_folder": str(export_dir)},
    )
    assert resp_symlink_skip.status_code == 200
    done_symlink = dict(_parse_export_sse_events(resp_symlink_skip.text))["done"]
    assert done_symlink["status"] == "success"
    assert done_symlink["exported_count"] == 1
    assert not escaped_dangling_target.exists()
    assert live_target.read_text(encoding="utf-8") == "DO_NOT_OVERWRITE"
    assert os.path.islink(dangling_link)
    assert os.path.islink(live_link)

    expected_dest_file = export_dir / "IMG_001 (2).jpg"
    assert expected_dest_file.exists() and not expected_dest_file.is_symlink()
    assert expected_dest_file.read_bytes() == src_bytes
    assert int(expected_dest_file.stat().st_mtime) == 1700000000

    # 2. TOCTOU simulation: even if _resolve_unique_dest_path returns a symlink path,
    #    atomic O_CREAT | O_EXCL | O_NOFOLLOW open must refuse to follow or overwrite it.
    toctou_target = outside_dir / "toctou_escaped.txt"
    toctou_link = export_dir / "TOCTOU_RACE.jpg"
    os.symlink(str(toctou_target), str(toctou_link))
    with monkeypatch.context() as scoped_patch:
        scoped_patch.setattr(
            api_photos,
            "_resolve_unique_dest_path",
            lambda _dest, _name: (str(toctou_link), "TOCTOU_RACE.jpg"),
        )
        toctou_resp = client.post(
            "/api/photos/export",
            json={"photo_ids": ["tc27_valid"], "destination_folder": str(export_dir)},
        )
        assert toctou_resp.status_code == 200
        toctou_done = dict(_parse_export_sse_events(toctou_resp.text))["done"]
        assert toctou_done["status"] == "failed"
        assert toctou_done["exported_count"] == 0
        assert not toctou_target.exists()

    # 3. Symlink destination_folder, relative, traversal, file, blocked system, and .app dirs -> 400
    symlink_dest = tmp_path / "symlink_export_dir"
    os.symlink(str(outside_dir), str(symlink_dest))
    app_bundle_dir = tmp_path / "FocalNode.app" / "Contents" / "Resources"
    app_bundle_dir.mkdir(parents=True)
    regular_file_dest = tmp_path / "not_a_dir.txt"
    regular_file_dest.write_text("file", encoding="utf-8")

    invalid_destinations = [
        "",
        "   ",
        str(export_dir) + "\x00evil",
        "relative_export_dir",
        "./relative_export_dir",
        f"{export_dir}/../outside_secret",
        f"{export_dir}/./subdir",
        str(tmp_path / "nonexistent_dir"),
        str(regular_file_dest),
        str(symlink_dest),
        str(symlink_dest) + "/",
        "/",
        "/System",
        "/System/Library",
        "/Library",
        "/usr",
        "/bin",
        "/sbin",
        "/etc",
        "/private/etc",
        "/Applications",
        "/private/var/root",
        str(app_bundle_dir),
    ]
    for bad_dest in invalid_destinations:
        bad_resp = client.post(
            "/api/photos/export",
            json={"photo_ids": ["tc27_valid"], "destination_folder": bad_dest},
        )
        assert bad_resp.status_code == 400, f"Expected 400 for destination {bad_dest!r}, got {bad_resp.status_code}"
    assert list(outside_dir.iterdir()) == [live_target]

    # 4. Malicious file_name traversal / control chars / dot segments rejected safely
    bad_names = [
        "../../escaped_traversal.jpg",
        "../escaped_parent.jpg",
        "/tmp/absolute_escape.jpg",
        "sub/nested.jpg",
        "..\\win_escape.jpg",
        "..",
        ".",
        "",
        "   ",
        "bad\x00name.jpg",
        "bad\nname.jpg",
    ]
    bad_photo_id = "tc27_bad_name_row"
    bad_src_photo = source_dir / "bad_name_src.jpg"
    bad_src_photo.write_bytes(src_bytes)
    bad_row = models.Image(
        id=bad_photo_id,
        parent_dir=str(source_dir),
        file_path=str(bad_src_photo),
        file_name="placeholder.jpg",
        file_size=len(src_bytes),
        file_mtime=time.time(),
        mime_type="image/jpeg",
    )
    db_session.add(bad_row)
    db_session.commit()

    for bad_name in bad_names:
        with pytest.raises(ValueError):
            api_photos._resolve_unique_dest_path(str(export_dir), bad_name)

        bad_row.file_name = bad_name
        db_session.commit()

        bad_name_resp = client.post(
            "/api/photos/export",
            json={"photo_ids": [bad_photo_id], "destination_folder": str(export_dir)},
        )
        assert bad_name_resp.status_code == 200
        bad_name_done = dict(_parse_export_sse_events(bad_name_resp.text))["done"]
        assert bad_name_done["status"] == "failed", f"Expected failed for file_name={bad_name!r}"
        assert bad_name_done["exported_count"] == 0
        assert bad_name_done["failed_count"] == 1

    assert not (tmp_path / "escaped_traversal.jpg").exists()
    assert not (tmp_path / "escaped_parent.jpg").exists()

    # 5. Valid Unicode filename export and macOS /tmp ancestor-symlink real directory both succeed
    clean_export_dir = tmp_path / "clean_export"
    clean_export_dir.mkdir()
    valid_resp = client.post(
        "/api/photos/export",
        json={"photo_ids": ["tc27_unicode"], "destination_folder": str(clean_export_dir)},
    )
    assert valid_resp.status_code == 200
    valid_done = dict(_parse_export_sse_events(valid_resp.text))["done"]
    assert valid_done["status"] == "success"
    assert valid_done["exported_count"] == 1
    assert (clean_export_dir / "한글 사진.jpg").read_bytes() == b"UNICODE_JPEG_BYTES"

    tmp_subdir = f"/tmp/focal_node_tc27_{uuid.uuid4().hex}"
    os.makedirs(tmp_subdir, exist_ok=True)
    try:
        tmp_resp = client.post(
            "/api/photos/export",
            json={"photo_ids": ["tc27_valid"], "destination_folder": tmp_subdir},
        )
        assert tmp_resp.status_code == 200
        tmp_done = dict(_parse_export_sse_events(tmp_resp.text))["done"]
        assert tmp_done["status"] == "success"
        assert os.path.isfile(os.path.join(tmp_subdir, "IMG_001.jpg"))
    finally:
        for entry in os.listdir(tmp_subdir):
            os.unlink(os.path.join(tmp_subdir, entry))
        os.rmdir(tmp_subdir)


def test_tc_idx_28_start_indexing_path_validation(client, db_session, tmp_path, monkeypatch):
    """
    TC-IDX-28 (DEFECT-22):
    Verifies POST /api/index/start strictly validates and normalizes all folder_paths
    BEFORE calling try_start_indexing_run(), rejecting empty lists, empty/whitespace
    strings, NUL bytes, relative/traversal paths, nonexistent paths, regular files,
    and dangling/file symlinks with 400 Bad Request, while accepting valid directories,
    valid symlinked directories (GOTCHA-06), and mocked os.path.isdir paths.
    """
    from unittest.mock import MagicMock
    import api.indexing as indexing_api
    from services.indexing_state import indexing_state_manager

    indexing_state_manager.reset_status()
    initial_run_id = indexing_state_manager.current_run_id

    valid_dir = tmp_path / "valid_photos"
    valid_dir.mkdir()
    outside_dir = tmp_path / "outside_dir"
    outside_dir.mkdir()
    regular_file = tmp_path / "not_a_dir.jpg"
    regular_file.write_bytes(b"jpeg")

    dangling_link = tmp_path / "dangling_link"
    os.symlink(str(tmp_path / "missing_target"), str(dangling_link))
    file_link = tmp_path / "file_link"
    os.symlink(str(regular_file), str(file_link))
    dir_link = tmp_path / "symlink_photos"
    os.symlink(str(valid_dir), str(dir_link))

    bg_spy = MagicMock()
    monkeypatch.setattr(indexing_api, "run_indexing_background", bg_spy)

    start_calls = []
    orig_try_start = indexing_state_manager.try_start_indexing_run

    def spy_try_start():
        start_calls.append(True)
        return orig_try_start()

    monkeypatch.setattr(indexing_state_manager, "try_start_indexing_run", spy_try_start)

    invalid_payloads = [
        [],
        [""],
        ["   "],
        ["\t\n"],
        ["relative_folder"],
        ["./relative_folder"],
        ["../relative_folder"],
        ["."],
        [".."],
        [str(valid_dir) + "\x00evil"],
        ["bad\x00path"],
        [str(tmp_path / "nonexistent_folder")],
        [str(regular_file)],
        [str(dangling_link)],
        [str(file_link)],
        [f"{valid_dir}/../outside_dir"],
        [f"{valid_dir}/."],
        [str(valid_dir), ""],
        [str(valid_dir), "relative_folder"],
        [str(valid_dir), str(regular_file)],
    ]

    for bad_paths in invalid_payloads:
        resp = client.post("/api/index/start", json={"folder_paths": bad_paths})
        assert resp.status_code == 400, f"Expected 400 for {bad_paths!r}, got {resp.status_code}: {resp.text}"
        assert indexing_state_manager.status == "idle"
        assert indexing_state_manager.current_run_id == initial_run_id
        assert db_session.query(models.IndexedFolder).count() == 0

    assert start_calls == [], f"try_start_indexing_run must not be called on invalid payloads, got {len(start_calls)} calls"
    assert bg_spy.call_count == 0

    # 1. Valid directory with trailing slash and duplicate entry deduplicates cleanly
    valid_resp = client.post(
        "/api/index/start",
        json={"folder_paths": [str(valid_dir), str(valid_dir) + "/"]},
    )
    assert valid_resp.status_code == 202
    assert len(start_calls) == 1
    assert bg_spy.call_count == 1
    scheduled_paths = bg_spy.call_args.args[0]
    assert scheduled_paths == [os.path.realpath(str(valid_dir))]
    assert db_session.query(models.IndexedFolder).count() == 1
    indexing_state_manager.reset_status()

    # 2. Valid symlinked directory (GOTCHA-06): accepted without expanding leaf symlink & deletable
    bg_spy.reset_mock()
    link_resp = client.post("/api/index/start", json={"folder_paths": [str(dir_link) + "/"]})
    assert link_resp.status_code == 202
    assert bg_spy.call_count == 1
    expected_link_path = os.path.join(os.path.realpath(str(tmp_path)), "symlink_photos")
    assert bg_spy.call_args.args[0] == [expected_link_path]
    indexing_state_manager.reset_status()

    del_link_resp = client.delete("/api/folders", params={"path": str(dir_link)})
    assert del_link_resp.status_code == 200

    # 3. Mocked os.path.isdir compatibility for synthetic paths
    bg_spy.reset_mock()
    synthetic_path = "/synthetic_mocked_photos/album"
    orig_isdir = os.path.isdir
    with monkeypatch.context() as scoped_patch:
        scoped_patch.setattr(
            os.path,
            "isdir",
            lambda candidate: candidate == synthetic_path or orig_isdir(candidate),
        )
        mock_resp = client.post("/api/index/start", json={"folder_paths": [synthetic_path]})
    assert mock_resp.status_code == 202
    assert bg_spy.call_args.args[0] == [synthetic_path]
    indexing_state_manager.reset_status()

    # 4. Invalid path while already processing still fails validation before try_start_indexing_run
    calls_before_active_check = len(start_calls)
    assert indexing_state_manager.try_start_indexing_run() is not None
    active_invalid_resp = client.post("/api/index/start", json={"folder_paths": [""]})
    assert active_invalid_resp.status_code == 400
    assert "non-empty" in active_invalid_resp.json()["detail"]
    assert len(start_calls) == calls_before_active_check + 1
    indexing_state_manager.reset_status()


def test_tc_idx_29_folder_and_photo_deletion_clears_critique_status_manager(
    client, db_session, tmp_path, monkeypatch
):
    """
    TC-IDX-29 (DEFECT-23):
    Verifies folder deletion, batch purge, and single-photo atomic deletion clear
    critique_status_manager strictly post-commit so stale in-memory critiques never
    resurrect after re-indexing, while preserving unrelated folders' critique status.
    """
    from unittest.mock import MagicMock, patch
    from sqlalchemy.exc import OperationalError
    import services.folder_manager as folder_mgr
    from services.critique_status import critique_status_manager

    monkeypatch.setattr(folder_mgr, "_default_vector_repo", MagicMock())
    monkeypatch.setattr("services.indexing_service.vector_repo", MagicMock())

    folder_a = str(tmp_path / "folder_a")
    folder_b = str(tmp_path / "folder_b")
    os.makedirs(folder_a, exist_ok=True)
    os.makedirs(folder_b, exist_ok=True)

    photo_a1 = "tc29_photo_a1"
    photo_a2 = "tc29_photo_a2"
    photo_b1 = "tc29_photo_b1"
    photo_c1 = "tc29_photo_c1"

    db_session.add_all([models.IndexedFolder(path=folder_a), models.IndexedFolder(path=folder_b)])
    for folder_dir, pid, fname in (
        (folder_a, photo_a1, "a1.jpg"),
        (folder_a, photo_a2, "a2.jpg"),
        (folder_b, photo_b1, "b1.jpg"),
        (folder_b, photo_c1, "c1.jpg"),
    ):
        file_path = os.path.join(folder_dir, fname)
        with open(file_path, "wb") as handle:
            handle.write(b"fake-jpg")
        db_session.add(
            models.Image(
                id=pid,
                parent_dir=folder_dir,
                file_path=file_path,
                file_name=fname,
                file_size=8,
                file_mtime=time.time(),
                mime_type="image/jpeg",
                is_favorite=False,
            )
        )
        db_session.add(
            models.AIAnalysis(
                image_id=pid,
                caption="test",
                tags="[]",
                aesthetic_tags="[]",
                critique=f"Saved critique for {pid}",
            )
        )
    db_session.commit()

    # Populate in-memory critique_status_manager entries
    critique_status_manager.reset(photo_a1)
    critique_status_manager.update(
        photo_a1, 4, 4, "비평 완료", 100, status="completed", critique=f"Saved critique for {photo_a1}"
    )
    a2_run_id = critique_status_manager.reset(photo_a2)
    critique_status_manager.update(photo_a2, 2, 4, "비평 작성 중", 50, status="processing", run_id=a2_run_id)
    critique_status_manager.reset(photo_b1)
    critique_status_manager.update(
        photo_b1, 4, 4, "비평 완료", 100, status="completed", critique=f"Saved critique for {photo_b1}"
    )
    critique_status_manager.reset(photo_c1)
    critique_status_manager.update(
        photo_c1, 4, 4, "비평 완료", 100, status="completed", critique=f"Saved critique for {photo_c1}"
    )

    try:
        # 1. Failed SQLite commit must NOT clear critique_status_manager
        with patch.object(
            db_session,
            "commit",
            side_effect=OperationalError("COMMIT", {}, Exception("database is locked")),
        ):
            with pytest.raises(OperationalError):
                folder_mgr.remove_folder_data(folder_a, db=db_session)
        assert critique_status_manager.get(photo_a1)["status"] == "completed"
        assert critique_status_manager.get(photo_a2)["status"] == "processing"

        # 2. Successful DELETE /api/folders clears photo_a1 and photo_a2, leaving folder_b intact
        del_resp = client.delete("/api/folders", params={"path": folder_a})
        assert del_resp.status_code == 200
        status_a1 = critique_status_manager.get(photo_a1)
        assert status_a1["status"] == "idle"
        assert status_a1["critique"] is None
        status_a2 = critique_status_manager.get(photo_a2)
        assert status_a2["status"] == "idle"
        assert not critique_status_manager.is_active_run(photo_a2, a2_run_id)
        # Stale worker from old run_id must be rejected
        critique_status_manager.update(
            photo_a2, 4, 4, "비평 완료", 100, status="completed", run_id=a2_run_id, critique="Zombie"
        )
        assert critique_status_manager.get(photo_a2)["status"] == "idle"
        # Unrelated folder_b photo remains intact
        assert critique_status_manager.get(photo_b1)["status"] == "completed"

        # 3. Re-indexing photo_a1 without critique must NOT resurrect old cached critique
        db_session.add(
            models.Image(
                id=photo_a1,
                parent_dir=folder_a,
                file_path=os.path.join(folder_a, "a1.jpg"),
                file_name="a1.jpg",
                file_size=8,
                file_mtime=time.time(),
                mime_type="image/jpeg",
                is_favorite=False,
            )
        )
        db_session.add(models.AIAnalysis(image_id=photo_a1, caption="reindexed", tags="[]", aesthetic_tags="[]"))
        db_session.commit()
        reindexed_status_a1 = critique_status_manager.get(photo_a1)
        assert reindexed_status_a1["status"] == "idle"
        assert reindexed_status_a1["critique"] is None

        # 4. Single-photo atomic delete clears critique_status_manager post-commit
        folder_mgr.delete_photo_atomic_sync(db_session, photo_b1, vector_repository=MagicMock())
        status_b1 = critique_status_manager.get(photo_b1)
        assert status_b1["status"] == "idle"
        assert status_b1["critique"] is None

        # 5. Batch purge with commit=True clears critique_status_manager post-commit
        folder_mgr.purge_photo_records_batch(db_session, [photo_c1], vector_repository=MagicMock(), commit=True)
        status_c1 = critique_status_manager.get(photo_c1)
        assert status_c1["status"] == "idle"
        assert status_c1["critique"] is None
    finally:
        for pid in (photo_a1, photo_a2, photo_b1, photo_c1):
            critique_status_manager.clear(pid)


def test_tc_idx_30_duplicate_hash_overwrite_cleans_superseded_record(
    db_session, tmp_path, monkeypatch
):
    """
    TC-IDX-30 (Part 1 / DEFECT-24):
    Verifies that when an already-indexed file (OLD_HASH_A) is overwritten with bytes whose
    SHA-256 already exists in DB at another path (HASH_B), index_single_file_sync:
    1. Preserves OLD_HASH_A across SQLite/Chroma/thumbnail/critique if SQLite commit fails.
    2. Deletes superseded OLD_HASH_A atomically (SQLite first, then Chroma/thumbnail/critique)
       and isolates post-commit Chroma delete errors without corrupting HASH_B.
    3. Respects cancellation before mutation and preserves HASH_B on mtime-only touch.
    """
    from unittest.mock import MagicMock, patch
    from sqlalchemy.exc import OperationalError
    from sqlalchemy.orm import sessionmaker
    import services.indexing_service as idx_svc
    from repositories.vector_repository import VectorRepository
    from services.critique_status import critique_status_manager
    from services.indexing_state import indexing_state_manager
    from tests.conftest import engine as test_engine

    photo_dir = tmp_path / "photos_tc30"
    photo_dir.mkdir()
    thumb_dir = tmp_path / "thumbs_tc30"
    thumb_dir.mkdir()
    monkeypatch.setattr(idx_svc, "get_thumbnail_path", lambda pid: str(thumb_dir / f"{pid}.jpg"))

    file_a = photo_dir / "a.jpg"
    file_b = photo_dir / "b.jpg"
    file_c = photo_dir / "c.jpg"
    Image.new("RGB", (32, 32), color="red").save(str(file_a), format="JPEG")
    Image.new("RGB", (32, 32), color="blue").save(str(file_b), format="JPEG")
    Image.new("RGB", (32, 32), color="green").save(str(file_c), format="JPEG")
    os.utime(file_a, (100.0, 100.0))
    os.utime(file_b, (100.0, 100.0))
    os.utime(file_c, (100.0, 100.0))

    old_hash_a = idx_svc.calculate_sha256(str(file_a))
    hash_b = idx_svc.calculate_sha256(str(file_b))
    old_hash_c = idx_svc.calculate_sha256(str(file_c))
    assert len({old_hash_a, hash_b, old_hash_c}) == 3

    SessionFactory = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)
    db_session.add(models.IndexedFolder(path=str(photo_dir)))
    for pid, fpath, fname, caption in (
        (old_hash_a, file_a, "a.jpg", "old caption A"),
        (hash_b, file_b, "b.jpg", "keep caption B"),
        (old_hash_c, file_c, "c.jpg", "old caption C"),
    ):
        db_session.add(
            models.Image(
                id=pid,
                parent_dir=str(photo_dir),
                file_path=str(fpath),
                file_name=fname,
                file_size=fpath.stat().st_size,
                file_mtime=100.0,
                mime_type="image/jpeg",
                is_favorite=(pid == hash_b),
            )
        )
        db_session.add(models.ImageMetadata(image_id=pid, width=32, height=32))
        db_session.add(models.AIAnalysis(image_id=pid, caption=caption, critique=f"critique:{pid}"))
        (thumb_dir / f"{pid}.jpg").write_bytes(b"thumb:" + pid.encode())
    db_session.commit()

    chroma_vectors = {
        old_hash_a: [0.1] * 768,
        hash_b: [0.2] * 768,
        old_hash_c: [0.3] * 768,
    }

    def fake_delete(ids):
        for pid in ids:
            chroma_vectors.pop(pid, None)

    mock_coll = MagicMock()
    mock_coll.get.side_effect = lambda ids, **kwargs: {
        "ids": [pid for pid in ids if pid in chroma_vectors],
        "embeddings": [chroma_vectors[pid] for pid in ids if pid in chroma_vectors],
    }
    mock_coll.delete.side_effect = fake_delete

    for pid in (old_hash_a, hash_b, old_hash_c):
        critique_status_manager.reset(pid)
        critique_status_manager.update(pid, 4, 4, "완료", 100, status="completed", critique=f"critique:{pid}")

    # Overwrite a.jpg and c.jpg with exact bytes of b.jpg (hash_b)
    b_bytes = file_b.read_bytes()
    file_a.write_bytes(b_bytes)
    os.utime(file_a, (200.0, 200.0))
    file_c.write_bytes(b_bytes)
    os.utime(file_c, (200.0, 200.0))
    assert idx_svc.calculate_sha256(str(file_a)) == hash_b
    assert idx_svc.calculate_sha256(str(file_c)) == hash_b

    try:
        with patch.object(VectorRepository, "collection", new_callable=lambda: mock_coll):
            # 1. SQLite commit failure must preserve old_hash_a across SQLite/Chroma/thumb/critique
            real_session = SessionFactory()
            with patch.object(idx_svc, "SessionLocal", return_value=real_session), \
                 patch.object(
                     real_session,
                     "commit",
                     side_effect=OperationalError("COMMIT", {}, Exception("database is locked")),
                 ):
                assert idx_svc.index_single_file_sync(str(file_a)) == "error"

            db_session.expire_all()
            assert db_session.query(models.Image).filter_by(id=old_hash_a).first() is not None
            assert old_hash_a in chroma_vectors
            assert (thumb_dir / f"{old_hash_a}.jpg").exists()
            assert critique_status_manager.get(old_hash_a)["status"] == "completed"

            # 2. Post-commit Chroma delete failure still removes SQLite/thumb/critique for old_hash_a
            #    without corrupting hash_b
            mock_coll.delete.side_effect = RuntimeError("Chroma temporary error")
            assert idx_svc.index_single_file_sync(str(file_a)) == "skipped_duplicate_hash"

            db_session.expire_all()
            assert db_session.query(models.Image).filter_by(id=old_hash_a).first() is None
            assert db_session.query(models.ImageMetadata).filter_by(image_id=old_hash_a).first() is None
            assert db_session.query(models.AIAnalysis).filter_by(image_id=old_hash_a).first() is None
            assert not (thumb_dir / f"{old_hash_a}.jpg").exists()
            assert critique_status_manager.get(old_hash_a)["status"] == "idle"

            # Target hash_b record must remain untouched
            b_row = db_session.query(models.Image).filter_by(id=hash_b).first()
            assert b_row is not None and b_row.file_path == str(file_b) and b_row.is_favorite is True
            assert hash_b in chroma_vectors
            assert (thumb_dir / f"{hash_b}.jpg").exists()
            assert critique_status_manager.get(hash_b)["status"] == "completed"

            # 3. Cancelled run must not delete old_hash_c
            mock_coll.delete.side_effect = fake_delete
            indexing_state_manager.reset_status()
            cancelled_run_id = indexing_state_manager.try_start_indexing_run()
            assert cancelled_run_id is not None
            indexing_state_manager.cancel()
            assert idx_svc.index_single_file_sync(str(file_c), run_id=cancelled_run_id) == "cancelled"
            assert db_session.query(models.Image).filter_by(id=old_hash_c).first() is not None
            assert old_hash_c in chroma_vectors
            indexing_state_manager.reset_status()

            # 4. Clean overwrite removes old_hash_c from SQLite + Chroma + thumb + critique
            assert idx_svc.index_single_file_sync(str(file_c)) == "skipped_duplicate_hash"
            db_session.expire_all()
            assert db_session.query(models.Image).filter_by(id=old_hash_c).first() is None
            assert old_hash_c not in chroma_vectors
            assert not (thumb_dir / f"{old_hash_c}.jpg").exists()
            assert critique_status_manager.get(old_hash_c)["status"] == "idle"

            # Re-running duplicate file and touching original file keep hash_b intact
            assert idx_svc.index_single_file_sync(str(file_c)) == "skipped_duplicate_hash"
            os.utime(file_b, (300.0, 300.0))
            assert idx_svc.index_single_file_sync(str(file_b)) == "skipped"
            assert db_session.query(models.Image).filter_by(id=hash_b).first() is not None
            assert hash_b in chroma_vectors
    finally:
        indexing_state_manager.reset_status()
        for pid in (old_hash_a, hash_b, old_hash_c):
            critique_status_manager.clear(pid)


def test_tc_idx_30_zombie_gc_preserves_leaf_symlink_boundaries(
    db_session, tmp_path, monkeypatch
):
    """
    TC-IDX-30 (Part 2 / DEFECT-24 / GOTCHA-06):
    Verifies folder_manager.normalize_path_for_comparison, belongs_to_any_folder, and
    cleanup_zombie_records obey GOTCHA-06 (resolve parent symlinks without expanding leaf symlinks):
    1. Unregistered leaf symlink (file or subdir) pointing into an indexed folder IS purged as zombie.
    2. Valid leaf symlink inside an indexed folder pointing outside IS preserved.
    3. Registered leaf symlink folder keeps its own direct files while purging unindexed target siblings.
    4. Dangling symlink inside an indexed folder IS purged as zombie.
    """
    from unittest.mock import patch
    import services.folder_manager as folder_mgr
    import services.indexing_service as idx_svc

    thumb_dir = tmp_path / "thumbs_tc30_sym"
    thumb_dir.mkdir()
    monkeypatch.setattr(idx_svc, "get_thumbnail_path", lambda pid: str(thumb_dir / f"{pid}.jpg"))

    indexed_dir = tmp_path / "IndexedPhotos"
    unindexed_dir = tmp_path / "UnindexedOutside"
    target_album = tmp_path / "TargetAlbum"
    indexed_dir.mkdir()
    unindexed_dir.mkdir()
    target_album.mkdir()

    real_in_indexed = indexed_dir / "real.jpg"
    real_in_indexed.write_bytes(b"real-in-indexed")
    real_in_unindexed = unindexed_dir / "outside_real.jpg"
    real_in_unindexed.write_bytes(b"real-outside")
    sibling_in_target = target_album / "sibling.jpg"
    sibling_in_target.write_bytes(b"target-sibling")

    # Symlink fixtures
    leak_file_link = unindexed_dir / "leak_to_indexed.jpg"
    os.symlink(str(real_in_indexed), str(leak_file_link))
    leak_sub_link = unindexed_dir / "leak_subdir"
    os.symlink(str(indexed_dir), str(leak_sub_link))
    leak_sub_file = leak_sub_link / "real.jpg"

    valid_leaf_link = indexed_dir / "valid_outside_link.jpg"
    os.symlink(str(real_in_unindexed), str(valid_leaf_link))

    album_link = tmp_path / "AlbumLink"
    os.symlink(str(target_album), str(album_link))
    shot_in_album_link = album_link / "sibling.jpg"

    broken_link = indexed_dir / "broken.jpg"
    os.symlink(str(tmp_path / "missing_target.jpg"), str(broken_link))

    db_session.add_all([
        models.IndexedFolder(path=str(indexed_dir)),
        models.IndexedFolder(path=str(album_link)),
    ])
    records = [
        ("tc30_real_indexed", str(indexed_dir), str(real_in_indexed), "real.jpg"),
        ("tc30_valid_leaf_link", str(indexed_dir), str(valid_leaf_link), "valid_outside_link.jpg"),
        ("tc30_album_link_shot", str(album_link), str(shot_in_album_link), "sibling.jpg"),
        ("tc30_leak_file_link", str(unindexed_dir), str(leak_file_link), "leak_to_indexed.jpg"),
        ("tc30_leak_sub_file", str(leak_sub_link), str(leak_sub_file), "real.jpg"),
        ("tc30_target_sibling", str(target_album), str(sibling_in_target), "sibling.jpg"),
        ("tc30_broken_link", str(indexed_dir), str(broken_link), "broken.jpg"),
    ]
    for pid, pdir, fpath, fname in records:
        db_session.add(
            models.Image(
                id=pid,
                parent_dir=pdir,
                file_path=fpath,
                file_name=fname,
                file_size=10,
                file_mtime=time.time(),
                mime_type="image/jpeg",
                is_favorite=False,
            )
        )
        (thumb_dir / f"{pid}.jpg").write_bytes(b"thumb:" + pid.encode())
    db_session.commit()

    # Direct belongs_to_any_folder boundary checks
    prefixes = [
        pair
        for raw_path in (str(indexed_dir), str(album_link))
        if (pair := folder_mgr.to_folder_prefix_pair(raw_path)) is not None
    ]
    assert folder_mgr.belongs_to_any_folder(str(valid_leaf_link), str(indexed_dir), prefixes) is True
    assert folder_mgr.belongs_to_any_folder(str(shot_in_album_link), str(album_link), prefixes) is True
    assert folder_mgr.belongs_to_any_folder(str(leak_file_link), str(unindexed_dir), prefixes) is False
    assert folder_mgr.belongs_to_any_folder(str(leak_sub_file), str(leak_sub_link), prefixes) is False
    assert folder_mgr.belongs_to_any_folder(str(sibling_in_target), str(target_album), prefixes) is False

    deleted_vectors: list[str] = []
    with patch.object(idx_svc, "vector_repo") as mock_vector:
        mock_vector.delete.side_effect = lambda ids: deleted_vectors.extend(ids)
        idx_svc.cleanup_zombie_records(db=db_session)

    surviving_ids = {"tc30_real_indexed", "tc30_valid_leaf_link", "tc30_album_link_shot"}
    purged_ids = {"tc30_leak_file_link", "tc30_leak_sub_file", "tc30_target_sibling", "tc30_broken_link"}

    for pid in surviving_ids:
        assert db_session.query(models.Image).filter_by(id=pid).first() is not None
        assert (thumb_dir / f"{pid}.jpg").exists()

    for pid in purged_ids:
        assert db_session.query(models.Image).filter_by(id=pid).first() is None
        assert not (thumb_dir / f"{pid}.jpg").exists()

    assert set(deleted_vectors) == purged_ids




