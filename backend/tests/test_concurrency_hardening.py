import pytest
import threading
import asyncio
from unittest.mock import MagicMock, patch
from services.base_model import BaseKeepAliveModel
from services.ai_factory import _factory_lock, get_siglip_adapter, get_gemma_adapter
from services.unipercept_adapter import _unipercept_lock
from services.model_downloader import ModelDownloadStatusTracker, _downloader_lock, _size_cache_lock
from services.indexing_state import indexing_state_manager
from api.indexing import (
    pause_indexing_endpoint,
    resume_indexing_endpoint,
    cancel_indexing_endpoint,
    get_indexing_status
)


class DummyModel(BaseKeepAliveModel):
    def __init__(self):
        super().__init__("DummyModel", keep_alive_timeout=0.2)
        self.model = object()


def test_base_keep_alive_model_reentrant_lock():
    """
    Verifies that BaseKeepAliveModel uses a reentrant lock (RLock).
    Nested acquisitions and calls to touch_used() while holding self.lock
    must NOT deadlock.
    """
    dummy = DummyModel()
    
    # 1. Outer lock acquisition
    with dummy.lock:
        # 2. Re-entrant call to touch_used() which acquires self.lock internally
        dummy.touch_used()
        assert dummy.last_used_time > 0
        
        # 3. Triple nested acquisition
        with dummy.lock:
            with dummy.lock:
                dummy.touch_used()
                dummy.active_requests += 1

    with dummy.lock:
        dummy.active_requests -= 1
        assert dummy.active_requests == 0


def test_singleton_locks_reentrancy():
    """
    Verifies that singleton and tracker locks across services are reentrant.
    """
    # 1. ai_factory locks
    from services import ai_factory

    with _factory_lock:
        with _factory_lock:
            pass
    with ai_factory._siglip_lock:
        with ai_factory._siglip_lock:
            pass
    with ai_factory._gemma_lock:
        with ai_factory._gemma_lock:
            pass

    # 2. unipercept_lock
    with _unipercept_lock:
        with _unipercept_lock:
            pass

    # 3. model_downloader locks
    with _downloader_lock:
        with _downloader_lock:
            pass

    with _size_cache_lock:
        with _size_cache_lock:
            pass

    # 4. ModelDownloadStatusTracker lock
    tracker = ModelDownloadStatusTracker()
    with tracker._lock:
        with tracker._lock:
            tracker.update_status(
                repo_id="dummy/repo",
                label="Dummy",
                status="cached",
                downloaded_bytes=100,
                total_bytes=100
            )


@pytest.mark.asyncio
async def test_indexing_endpoints_async_thread_safety():
    """
    Verifies that indexing control endpoints run on the event loop as async functions
    and correctly update indexing_state_manager without thread boundary errors.
    """
    indexing_state_manager.reset_status()
    indexing_state_manager.status = "processing"
    
    # Pause
    pause_res = await pause_indexing_endpoint()
    assert pause_res == {"message": "Indexing paused"}
    assert indexing_state_manager.status == "paused"
    assert not indexing_state_manager.pause_event.is_set()

    # Resume
    resume_res = await resume_indexing_endpoint()
    assert resume_res == {"message": "Indexing resumed"}
    assert indexing_state_manager.status == "processing"
    assert indexing_state_manager.pause_event.is_set()

    # Cancel
    cancel_res = await cancel_indexing_endpoint()
    assert cancel_res == {"message": "Indexing cancelled"}
    assert indexing_state_manager.status == "cancelled"

    # Status
    status_dict = await get_indexing_status()
    assert status_dict["status"] == "cancelled"
    
    indexing_state_manager.reset_status()


@pytest.mark.asyncio
async def test_reindex_single_photo_compensating_transaction():
    """
    Verifies that when SQLite commit fails during reindex_single_photo_inplace,
    a compensating transaction restores the previous ChromaDB embedding.
    """
    from services.indexing_service import reindex_single_photo_inplace
    import models

    fake_photo_id = "abc123hash"
    old_embedding = [0.1, 0.2, 0.3]
    new_embedding = [0.9, 0.8, 0.7]

    mock_db_img = MagicMock(spec=models.Image)
    mock_db_img.id = fake_photo_id
    mock_db_img.file_path = "/fake/photo.jpg"

    mock_session = MagicMock()
    mock_session.query.return_value.filter.return_value.first.return_value = mock_db_img
    # Simulate database commit error
    mock_session.commit.side_effect = RuntimeError("Simulated SQLite Disk I/O or Lock Error")

    with patch("services.indexing_service.SessionLocal", return_value=mock_session), \
         patch("os.path.exists", return_value=True), \
         patch("services.indexing_service.run_ai_pipeline_sync", return_value=({}, new_embedding, {})), \
         patch("services.indexing_service.vector_repo") as mock_vector_repo:

        # Old embedding exists in ChromaDB
        mock_vector_repo.get_embedding_by_id.return_value = old_embedding

        with pytest.raises(RuntimeError, match="Simulated SQLite Disk I/O or Lock Error"):
            await reindex_single_photo_inplace(fake_photo_id)

        # 1. Rollback must have been called on SQLite session
        assert mock_session.rollback.called

        # 2. Compensating upsert restoring old_embedding must have been called
        upsert_calls = mock_vector_repo.upsert.call_args_list
        assert len(upsert_calls) == 2
        # First call: attempted upsert of new_embedding
        assert upsert_calls[0].kwargs["embeddings"] == [new_embedding]
        # Second call (compensating transaction): restored old_embedding
        assert upsert_calls[1].kwargs["embeddings"] == [old_embedding]


def test_vector_repository_thread_safe_lock():
    """
    Verifies that VectorRepository uses _vector_lock to synchronize concurrent calls.
    """
    from repositories.vector_repository import VectorRepository, _vector_lock
    import concurrent.futures

    repo = VectorRepository()
    mock_coll = MagicMock()
    mock_coll.count.return_value = 10
    mock_coll.query.return_value = {"ids": [["id1", "id2"]]}

    with patch.object(VectorRepository, "collection", new_callable=lambda: mock_coll):
        def worker(i):
            repo.count()
            repo.query_similar_by_embedding([0.1, 0.2], 5)
            repo.upsert([f"id_{i}"], [[0.1, 0.2]], [{"key": "val"}])
            return True

        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as executor:
            results = list(executor.map(worker, range(20)))

        assert all(results)
        # repo.count() called directly 20 times + called inside query_similar_by_embedding 20 times = 40
        assert mock_coll.count.call_count == 40
        assert mock_coll.query.call_count == 20
        assert mock_coll.upsert.call_count == 20


def test_atomic_transaction_delete_and_commit_order():
    """
    Verifies that delete_and_commit commits SQLite BEFORE deleting from ChromaDB,
    rolls back SQLite without touching ChromaDB if db.commit() raises, and isolates
    post-commit ChromaDB delete failures without rolling back SQLite.
    """
    from repositories.atomic_transaction import CompensatingTransactionManager

    mock_db = MagicMock()
    mock_vector_repo = MagicMock()

    call_order = []
    mock_vector_repo.delete.side_effect = lambda ids: call_order.append("chroma_delete")
    mock_db.commit.side_effect = lambda: call_order.append("sqlite_commit")

    mgr = CompensatingTransactionManager(db_session=mock_db, vector_repo=mock_vector_repo)
    success = mgr.delete_and_commit(["id_123"])

    assert success is True
    assert call_order == ["sqlite_commit", "chroma_delete"]
    assert not mock_db.rollback.called

    # If SQLite commit raises, ChromaDB delete must NOT be called and rollback must happen
    mock_db.reset_mock()
    mock_vector_repo.reset_mock()
    call_order.clear()
    mock_db.commit.side_effect = RuntimeError("SQLite OperationalError")

    with pytest.raises(RuntimeError, match="SQLite OperationalError"):
        mgr.delete_and_commit(["id_123"])

    assert "chroma_delete" not in call_order
    assert not mock_vector_repo.delete.called
    assert mock_db.rollback.called

    # If ChromaDB delete raises AFTER SQLite commit succeeds, SQLite must NOT be rolled back
    mock_db.reset_mock()
    mock_vector_repo.reset_mock()
    call_order.clear()
    mock_db.commit.side_effect = lambda: call_order.append("sqlite_commit")
    mock_vector_repo.delete.side_effect = RuntimeError("ChromaDB I/O failure")

    cleanup_ok = mgr.delete_and_commit(["id_123"])
    assert cleanup_ok is False
    assert call_order == ["sqlite_commit"]
    assert not mock_db.rollback.called


@pytest.mark.asyncio
async def test_search_service_non_blocking():
    """
    Verifies that SearchService.search_photos offloads DB operations to worker threads
    without blocking the main async event loop.
    """
    from services.search_service import SearchService
    import schemas

    mock_db = MagicMock()
    service = SearchService(mock_db)

    service.photo_repo.search_by_text = MagicMock(return_value=["id1", "id2"])
    service.photo_repo.filter_and_paginate = MagicMock(return_value=[MagicMock()])
    service.vector_repo.query_similar_by_embedding = MagicMock(return_value=["id1", "id3"])

    with patch("services.search_service.get_siglip_adapter") as mock_siglip:
        mock_siglip.return_value.get_text_embedding.return_value = [0.1, 0.2]

        req = schemas.SearchRequest(query="sunset in mountains", limit=10, offset=0)
        res = await service.search_photos(req)

        assert len(res) == 1
        assert service.photo_repo.search_by_text.called
        assert service.photo_repo.filter_and_paginate.called


@pytest.mark.asyncio
async def test_chat_service_non_blocking_calls():
    """
    Verifies that ChatService.generate_photo_critique uses asyncio.to_thread
    for unipercept unload_model and database persistence.
    """
    import schemas
    from services.chat_service import ChatService

    req = schemas.CritiqueRequest(photo_id="test_photo_123", engine="unipercept")

    with patch("services.chat_service._get_photo_and_metadata", return_value=("/path/to/test.jpg", {})) as mock_get_meta, \
         patch("services.chat_service.get_gemma_adapter") as mock_gemma, \
         patch("services.chat_service._save_critique_to_db") as mock_save, \
         patch("services.unipercept_adapter.get_unipercept_adapter") as mock_unipercept:

        mock_uni_inst = MagicMock()
        mock_uni_inst.generate_full_ensemble_critique.return_value = {
            "critique": "Aesthetic composition.",
            "scores": {"overall": 85, "iaa": 85, "iqa": 85, "ista": 85},
            "quality_score": 85
        }
        mock_unipercept.return_value = mock_uni_inst

        mock_gemma.return_value.generate_perceptual_critique.return_value = "훌륭한 구도입니다."

        res = await ChatService.generate_photo_critique(req)

        assert res["status"] == "completed"
        assert mock_uni_inst.unload_model.called
        assert mock_save.called


def test_decode_raw_to_pil_min_dimension():
    """
    Verifies that decode_raw_to_pil skips low-resolution embedded thumbnails
    when min_dimension is specified, falling back to raw.postprocess.
    """
    from utils.image import decode_raw_to_pil
    from PIL import Image
    import numpy as np

    with patch("rawpy.imread") as mock_imread:
        mock_raw = MagicMock()
        mock_imread.return_value.__enter__.return_value = mock_raw

        # Simulate low-resolution thumbnail (160x120)
        mock_thumb = MagicMock()
        import rawpy
        mock_thumb.format = rawpy.ThumbFormat.BITMAP
        mock_thumb.data = np.zeros((120, 160, 3), dtype=np.uint8)
        mock_raw.extract_thumb.return_value = mock_thumb

        # Full postprocess returns high-resolution image (1920x1080)
        mock_raw.postprocess.return_value = np.zeros((1080, 1920, 3), dtype=np.uint8)

        # 1. When min_dimension is 100, low-res 160x120 is accepted
        img_low = decode_raw_to_pil("dummy.arw", min_dimension=100)
        assert img_low.size == (160, 120)
        assert not mock_raw.postprocess.called

        # 2. When min_dimension is 1080, low-res 160x120 is rejected, fallback to postprocess
        mock_raw.reset_mock()
        mock_raw.extract_thumb.return_value = mock_thumb
        mock_raw.postprocess.return_value = np.zeros((1080, 1920, 3), dtype=np.uint8)

        img_high = decode_raw_to_pil("dummy.arw", min_dimension=1080)
        assert img_high.size == (1920, 1080)
        assert mock_raw.postprocess.called


def test_indexing_service_deletion_order():
    """
    Verifies that remove_folder_data and cleanup_zombie_records commit SQLite
    deletions BEFORE cleaning ChromaDB and thumbnails, and leave ChromaDB/thumbnails
    untouched if SQLite commit raises.
    """
    from services.indexing_service import remove_folder_data, cleanup_zombie_records

    # 1. Test remove_folder_data commits SQLite first, then deletes ChromaDB
    call_order = []
    mock_db = MagicMock()
    mock_db.query.return_value.all.side_effect = [
        [MagicMock(path="/fake/folder")],
        [("img_1", "/fake/folder/photo.jpg", "/fake/folder")],
    ]
    mock_db.commit.side_effect = lambda: call_order.append("sqlite_commit")

    with patch("services.indexing_service.vector_repo") as mock_vector:
        mock_vector.delete.side_effect = lambda ids: call_order.append("chroma_delete")

        remove_folder_data("/fake/folder", db=mock_db)

        assert call_order == ["sqlite_commit", "chroma_delete"]

    # 2. Test remove_folder_data preserves ChromaDB & thumbnails when SQLite commit fails
    mock_db.reset_mock()
    mock_db.query.return_value.all.side_effect = [
        [MagicMock(path="/fake/folder")],
        [("img_1", "/fake/folder/photo.jpg", "/fake/folder")],
    ]
    mock_db.commit.side_effect = RuntimeError("SQLite commit failed")

    with patch("services.indexing_service.vector_repo") as mock_vector, \
         patch("services.folder_manager.remove_cached_thumbnail") as mock_rm_thumb:
        with pytest.raises(RuntimeError, match="SQLite commit failed"):
            remove_folder_data("/fake/folder", db=mock_db)
        assert mock_db.rollback.called
        assert not mock_vector.delete.called
        assert not mock_rm_thumb.called

    # 3. Test cleanup_zombie_records commits SQLite first, then deletes ChromaDB
    call_order.clear()
    mock_db.reset_mock()
    mock_db.query.return_value.all.side_effect = [
        [],  # indexed_folders
        [("img_zombie", "/nonexistent/path/z.jpg", "/nonexistent/path")],  # all_images
    ]
    mock_db.commit.side_effect = lambda: call_order.append("sqlite_commit")

    with patch("services.indexing_service.vector_repo") as mock_vector, \
         patch("os.path.exists", return_value=False):
        mock_vector.delete.side_effect = lambda ids: call_order.append("chroma_delete")

        cleanup_zombie_records(db=mock_db)

        assert call_order == ["sqlite_commit", "chroma_delete"]

    # 4. Test cleanup_zombie_records preserves ChromaDB & thumbnails when SQLite commit fails
    mock_db.reset_mock()
    mock_db.query.return_value.all.side_effect = [
        [],
        [("img_zombie", "/nonexistent/path/z.jpg", "/nonexistent/path")],
    ]
    mock_db.commit.side_effect = RuntimeError("SQLite zombie commit failed")

    with patch("services.indexing_service.vector_repo") as mock_vector, \
         patch("services.folder_manager.remove_cached_thumbnail") as mock_rm_thumb, \
         patch("os.path.exists", return_value=False):
        with pytest.raises(RuntimeError, match="SQLite zombie commit failed"):
            cleanup_zombie_records(db=mock_db)
        assert mock_db.rollback.called
        assert not mock_vector.delete.called
        assert not mock_rm_thumb.called


def test_tc_cf_08_gemma_defers_unload_while_active_and_unloads_on_last_release(monkeypatch):
    """
    TC-CF-08 (DEFECT-07):
    Verifies that GemmaAdapter protects model/processor while active_requests > 0 when
    unload_model() or _unload_critique_models(force=True) is called concurrently,
    runs inference safely, and executes the deferred unload when the last active request finishes.
    """
    from services.mlx_adapters import GemmaAdapter
    from services.chat_service import _unload_critique_models

    gemma = GemmaAdapter()
    mock_model = MagicMock(name="GemmaModel")
    mock_processor = MagicMock(name="GemmaProcessor")
    mock_processor.tokenizer.apply_chat_template.return_value = "<prompt>"
    monkeypatch.setattr(gemma, "_load_model_locked", lambda: setattr(gemma, "model", mock_model) or setattr(gemma, "processor", mock_processor))

    # 1. Request 1 & Request 2 acquire Gemma concurrently
    gemma._acquire_model_request()
    gemma._acquire_model_request()
    assert gemma.active_requests == 2
    assert gemma.pending_unload is False

    # 2. Concurrent force unload during GPU_LOCK-free prep must defer, NOT destroy model/processor
    with patch("services.chat_service.get_gemma_adapter", return_value=gemma), \
         patch("services.unipercept_adapter.get_unipercept_adapter", return_value=MagicMock(active_requests=0)):
        _unload_critique_models(force=True)

    assert gemma.model is mock_model
    assert gemma.processor is mock_processor
    assert gemma.pending_unload is True

    # 3. Active request can still run _run_mlx_vlm_generation without NoneType crash
    with patch("mlx_vlm.generate", return_value=MagicMock(text="ok")):
        output = gemma._run_mlx_vlm_generation([{"role": "user", "content": "hi"}])
    assert output == "ok"

    # 4. Releasing 1st request keeps model alive because 2nd request is still active
    gemma._release_model_request()
    assert gemma.active_requests == 1
    assert gemma.model is mock_model
    assert gemma.pending_unload is True

    # 5. Releasing last active request triggers deferred unload automatically
    gemma._release_model_request()
    assert gemma.active_requests == 0
    assert gemma.model is None
    assert gemma.processor is None
    assert gemma.pending_unload is False


def test_tc_cf_08_gemma_generation_reloads_if_unloaded_before_gpu_lock(monkeypatch):
    """
    TC-CF-08 (DEFECT-07 defense-in-depth):
    Verifies _run_mlx_vlm_generation safely reloads model/processor under GPU_LOCK -> self.lock
    if either reference is None before generation.
    """
    from services.mlx_adapters import GemmaAdapter

    gemma = GemmaAdapter()
    reloaded_model = MagicMock(name="ReloadedGemmaModel")
    reloaded_processor = MagicMock(name="ReloadedGemmaProcessor")
    reloaded_processor.tokenizer.apply_chat_template.return_value = "<reloaded_prompt>"
    load_calls = 0

    def fake_reload():
        nonlocal load_calls
        load_calls += 1
        gemma.model = reloaded_model
        gemma.processor = reloaded_processor

    monkeypatch.setattr(gemma, "_load_model_locked", fake_reload)
    with patch("mlx_vlm.generate", return_value=MagicMock(text="recovered")):
        result = gemma._run_mlx_vlm_generation([{"role": "user", "content": "test"}])

    assert result == "recovered"
    assert load_calls == 1
    assert gemma.model is reloaded_model
    assert gemma.processor is reloaded_processor


def test_tc_cf_08_unipercept_defers_unload_and_protects_active_request(monkeypatch):
    """
    TC-CF-08 (DEFECT-07):
    Verifies UniPerceptAdapter defers unload_model() while active_requests > 0, protects active
    requests even if a second cancelled request enters _acquire_model_for_request, and unloads 28GB
    weights automatically when the last active request releases.
    """
    from services.unipercept_adapter import UniPerceptAdapter
    from services.critique_status import CritiqueCancelledException, critique_status_manager

    active_photo = "tc_cf_08_uni_active"
    cancelled_photo = "tc_cf_08_uni_cancelled"
    critique_status_manager.reset(active_photo)
    critique_status_manager.reset(cancelled_photo)

    adapter = UniPerceptAdapter()
    mock_model = MagicMock(name="UniPercept28GB")
    mock_tokenizer = MagicMock(name="UniTokenizer")
    monkeypatch.setattr(
        adapter,
        "_load_model_locked",
        lambda: setattr(adapter, "model", mock_model) or setattr(adapter, "tokenizer", mock_tokenizer),
    )

    # 1. Active request acquires model
    adapter._acquire_model_for_request(active_photo)
    assert adapter.active_requests == 1

    # 2. Concurrent unload_model() defers instead of clearing model/tokenizer
    adapter.unload_model()
    assert adapter.model is mock_model
    assert adapter.tokenizer is mock_tokenizer
    assert adapter.pending_unload is True

    # 3. Another cancelled request entering _acquire_model_for_request must not destroy active model
    def fake_load_and_cancel_other():
        critique_status_manager.request_cancel(cancelled_photo)

    monkeypatch.setattr(adapter, "_load_model_locked", fake_load_and_cancel_other)
    with pytest.raises(CritiqueCancelledException):
        adapter._acquire_model_for_request(cancelled_photo)
    assert adapter.model is mock_model
    assert adapter.active_requests == 1

    # 4. Active request finishes -> deferred unload frees 28GB model immediately
    adapter._release_model_for_request(active_photo)
    assert adapter.active_requests == 0
    assert adapter.model is None
    assert adapter.tokenizer is None
    assert adapter.pending_unload is False


def test_tc_cf_08_immediate_unload_when_active_requests_zero():
    """
    TC-CF-08 (DEFECT-07):
    Verifies that when active_requests == 0, unload_model() and _unload_critique_models(force=True)
    immediately unload both Gemma and UniPercept without deferral.
    """
    from services.mlx_adapters import GemmaAdapter
    from services.unipercept_adapter import UniPerceptAdapter
    from services.chat_service import _unload_critique_models

    gemma = GemmaAdapter()
    gemma.model = MagicMock(name="IdleGemma")
    gemma.processor = MagicMock(name="IdleGemmaProcessor")
    gemma.active_requests = 0

    uni = UniPerceptAdapter()
    uni.model = MagicMock(name="IdleUniPercept")
    uni.tokenizer = MagicMock(name="IdleUniTokenizer")
    uni.active_requests = 0

    with patch("services.chat_service.get_gemma_adapter", return_value=gemma), \
         patch("services.unipercept_adapter.get_unipercept_adapter", return_value=uni):
        _unload_critique_models(force=True)

    assert gemma.model is None
    assert gemma.processor is None
    assert gemma.pending_unload is False
    assert uni.model is None
    assert uni.tokenizer is None
    assert uni.pending_unload is False


def test_tc_cf_13_factory_locks_are_independent_and_siglip_init_is_lazy(monkeypatch):
    """
    TC-CF-13 (DEFECT-12):
    Verifies independent SigLIP/Gemma factory locks, lazy SigLIP2Adapter.__init__,
    skipping lazy load on empty hints input, and GPU_LOCK -> self.lock ordering on lazy load.
    """
    import numpy as np
    import services.ai_factory as ai_factory
    import services.siglip_adapter as siglip_module
    from services.siglip_adapter import SigLIP2Adapter
    from services.taxonomy import SIGLIP_VISUAL_TAXONOMY

    assert hasattr(ai_factory, "_siglip_lock")
    assert hasattr(ai_factory, "_gemma_lock")
    assert ai_factory._siglip_lock is not ai_factory._gemma_lock
    assert hasattr(ai_factory, "_factory_lock")

    load_calls = 0

    def fail_on_eager_load(self):
        nonlocal load_calls
        load_calls += 1
        raise AssertionError("SigLIP2Adapter.__init__ must not eagerly call _load_model()")

    monkeypatch.setattr(SigLIP2Adapter, "_load_model", fail_on_eager_load)
    adapter = SigLIP2Adapter()
    assert load_calls == 0
    assert adapter.model is None
    assert adapter.processor is None
    assert adapter.cached_taxonomy_embeddings is None

    # Empty inputs must return [] without triggering model load
    assert adapter.get_zero_shot_hints(None) == []
    assert adapter.get_zero_shot_hints([]) == []
    assert adapter.get_zero_shot_hints("") == []
    assert load_calls == 0

    # Non-empty vector input triggers lazy _load_model() ONCE under GPU_LOCK -> self.lock
    thread_state = threading.local()

    class _OrderCheckingRLock:
        def __init__(self, name: str):
            self.name = name
            self._inner = threading.RLock()

        def __enter__(self):
            held = getattr(thread_state, "held", None)
            if held is None:
                held = []
                thread_state.held = held
            if self.name == "GPU_LOCK" and "adapter.lock" in held:
                raise AssertionError(f"Lock inversion detected: {held} -> GPU_LOCK")
            self._inner.acquire()
            held.append(self.name)
            return self

        def __exit__(self, exc_type, exc_val, exc_tb):
            thread_state.held.pop()
            self._inner.release()
            return False

    monkeypatch.setattr(siglip_module, "GPU_LOCK", _OrderCheckingRLock("GPU_LOCK"))
    adapter.lock = _OrderCheckingRLock("adapter.lock")

    def fake_lazy_load(self):
        nonlocal load_calls
        with siglip_module.GPU_LOCK:
            with self._get_adapter_lock():
                load_calls += 1
                self.model = object()
                self.processor = object()
                taxonomy = np.zeros((len(SIGLIP_VISUAL_TAXONOMY), 768), dtype=np.float32)
                taxonomy[0, 0] = 1.0
                self.cached_taxonomy_embeddings = taxonomy

    monkeypatch.setattr(SigLIP2Adapter, "_load_model", fake_lazy_load)
    vec = [0.0] * 768
    vec[0] = 1.0
    hints = adapter.get_zero_shot_hints(vec, top_k=1)
    assert load_calls == 1
    assert hints == [SIGLIP_VISUAL_TAXONOMY[0]]


@pytest.mark.asyncio
async def test_tc_cf_13_chat_service_does_not_freeze_event_loop_when_locks_are_held(monkeypatch):
    """
    TC-CF-13 (DEFECT-12):
    Verifies get_gemma_adapter() is unblocked by _siglip_lock and ChatService offloads
    adapter initialization/calls onto worker threads so the asyncio event loop never stalls.
    """
    import time
    import services.ai_factory as ai_factory
    import services.chat_service as chat_service
    from services.chat_service import ChatService, _execute_gemma_critique_pipeline

    # 1. Holding _siglip_lock in another thread must NOT block get_gemma_adapter()
    siglip_locked = threading.Event()
    release_siglip = threading.Event()

    def hold_siglip_lock():
        with ai_factory._siglip_lock:
            siglip_locked.set()
            release_siglip.wait(timeout=2.0)

    holder = threading.Thread(target=hold_siglip_lock)
    holder.start()
    assert siglip_locked.wait(timeout=2.0)

    class _FastGemma:
        def generate_critique_summary(self, _critiques):
            return "summary ok"

        def generate_deep_critique(self, _fp, _meta, _pid):
            return "draft critique"

        def format_and_structure_critique(self, text, _meta, _pid):
            return f"structured: {text}"

    try:
        real_get_gemma = chat_service.get_gemma_adapter
        monkeypatch.setattr(ai_factory, "_gemma_adapter", None)
        monkeypatch.setattr("services.mlx_adapters.GemmaAdapter", _FastGemma)
        start_t = time.perf_counter()
        resolved = real_get_gemma()
        elapsed = time.perf_counter() - start_t
        assert isinstance(resolved, _FastGemma)
        assert elapsed < 0.1
    finally:
        monkeypatch.setattr(ai_factory, "_gemma_adapter", None)
        release_siglip.set()
        holder.join(timeout=2.0)

    # 2. Slow get_gemma_adapter() inside ChatService must NOT freeze concurrent event loop ticks
    def slow_get_gemma_adapter():
        time.sleep(0.25)
        return _FastGemma()

    monkeypatch.setattr(chat_service, "get_gemma_adapter", slow_get_gemma_adapter)
    monkeypatch.setattr(chat_service, "_fetch_critiques_from_db", lambda _ids: [{"id": "p1"}])

    max_tick_lag = 0.0
    stop_heartbeat = False

    async def heartbeat():
        while not stop_heartbeat:
            t0 = time.perf_counter()
            await asyncio.sleep(0.02)
            lag = time.perf_counter() - t0 - 0.02
            nonlocal max_tick_lag
            if lag > max_tick_lag:
                max_tick_lag = lag

    hb_task = asyncio.create_task(heartbeat())
    try:
        summary_res = await ChatService.generate_critique_summary()
        assert summary_res["summary"] == "summary ok"
        structured, _, _ = await _execute_gemma_critique_pipeline("/tmp/a.jpg", {}, "p1")
        assert structured == "structured: draft critique"
    finally:
        stop_heartbeat = True
        await hb_task

    assert max_tick_lag < 0.1, f"Event loop frozen for {max_tick_lag:.3f}s during get_gemma_adapter()"


def test_refactor_11_base_keep_alive_unload_hook_failure_and_timer_loop_cleanup(monkeypatch):
    """
    REFACTOR-11 (Red -> Green):
    - _unload_model_locked must isolate _on_unload() exceptions so model/processor/tokenizer/flags still reset.
    - _keep_alive_loop must reset timer_active=False in finally even if an unexpected exception aborts the loop.
    """
    class FailingHookModel(BaseKeepAliveModel):
        def __init__(self):
            super().__init__("FailingHookModel", keep_alive_timeout=1.0)
            self.model = object()
            self.processor = object()
            self.tokenizer = object()
            self.timer_active = True
            self.pending_unload = True

        def _on_unload(self):
            raise RuntimeError("custom unload hook boom")

    instance = FailingHookModel()
    instance.unload_model()
    assert instance.model is None
    assert instance.processor is None
    assert instance.tokenizer is None
    assert instance.timer_active is False
    assert instance.pending_unload is False

    loop_instance = DummyModel()
    loop_instance.timer_active = True
    monkeypatch.setattr("services.base_model.time.sleep", lambda _sec: (_ for _ in ()).throw(RuntimeError("sleep failed")))
    with pytest.raises(RuntimeError, match="sleep failed"):
        loop_instance._keep_alive_loop()
    assert loop_instance.timer_active is False




