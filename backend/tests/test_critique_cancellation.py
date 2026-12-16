import pytest
from unittest.mock import patch, MagicMock
from fastapi.testclient import TestClient
from services.critique_status import (
    critique_status_manager,
    CritiqueCancelledException
)
import schemas
from services.chat_service import ChatService
import models


@pytest.fixture(autouse=True)
def _cleanup_critique_status_manager():
    with critique_status_manager._lock:
        before_ids = (
            set(critique_status_manager._statuses.keys())
            | set(critique_status_manager._cancelled_ids)
            | set(critique_status_manager._active_run_ids.keys())
        )
    yield
    with critique_status_manager._lock:
        after_ids = (
            set(critique_status_manager._statuses.keys())
            | set(critique_status_manager._cancelled_ids)
            | set(critique_status_manager._active_run_ids.keys())
        )
    for pid in after_ids - before_ids:
        critique_status_manager.clear(pid)


def test_critique_status_manager_cancellation():
    test_id = "test_cancel_photo_1"
    critique_status_manager.reset(test_id)
    assert not critique_status_manager.is_cancelled(test_id)

    # Status update during processing
    critique_status_manager.update(test_id, 1, 4, "테스트 진행 중", 25)
    st = critique_status_manager.get(test_id)
    assert st["status"] == "processing"

    # Request cancel
    critique_status_manager.request_cancel(test_id)
    assert critique_status_manager.is_cancelled(test_id)
    st = critique_status_manager.get(test_id)
    assert st["status"] == "cancelled"
    assert "중단" in st["message"]

    # check_cancelled raises exception
    with pytest.raises(CritiqueCancelledException):
        critique_status_manager.check_cancelled(test_id)

    # Subsequent update does not overwrite cancelled status
    critique_status_manager.update(test_id, 2, 4, "비평 작성 중", 50)
    assert critique_status_manager.get(test_id)["status"] == "cancelled"

    # Reset clears cancellation
    critique_status_manager.reset(test_id)
    assert not critique_status_manager.is_cancelled(test_id)

def test_cancel_api_endpoint(client: TestClient):
    test_id = "test_api_cancel_photo"
    critique_status_manager.reset(test_id)

    response = client.post(f"/api/chat/critique/cancel/{test_id}")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "cancelled"
    assert data["photo_id"] == test_id
    assert critique_status_manager.is_cancelled(test_id)

    # Alternate route /api/chat/critique/{photo_id}/cancel
    test_id_alt = "test_api_cancel_photo_alt"
    critique_status_manager.reset(test_id_alt)
    resp_alt = client.post(f"/api/chat/critique/{test_id_alt}/cancel")
    assert resp_alt.status_code == 200
    assert resp_alt.json()["status"] == "cancelled"
    assert critique_status_manager.is_cancelled(test_id_alt)

from contextlib import contextmanager

@pytest.mark.asyncio
async def test_chat_service_generate_critique_cancelled(db_session, monkeypatch):
    test_id = "test_cancel_service_photo"
    critique_status_manager.reset(test_id)

    @contextmanager
    def mock_session_scope():
        yield db_session

    monkeypatch.setattr("services.chat_service.SessionLocal", mock_session_scope)

    # Create dummy image in db with required fields
    img = models.Image(
        id=test_id,
        parent_dir="/fake",
        file_name="test.jpg",
        file_path="/fake/test.jpg",
        file_size=1024,
        file_mtime=1234567.0,
        mime_type="image/jpeg",
        is_favorite=False
    )
    db_session.add(img)
    db_session.commit()

    # Simulate cancellation triggered while in progress (e.g. during Gemma inference)
    with patch("services.chat_service.get_gemma_adapter") as mock_adapter_getter:
        mock_adapter = MagicMock()
        def cancel_during_generation(*args, **kwargs):
            # Cancel requested during model execution
            critique_status_manager.request_cancel(test_id)
            critique_status_manager.check_cancelled(test_id)
            return "This should not be reached"

        mock_adapter.generate_deep_critique.side_effect = cancel_during_generation
        mock_adapter_getter.return_value = mock_adapter

        req = schemas.CritiqueRequest(photo_id=test_id, engine="gemma")
        res = await ChatService.generate_photo_critique(req)

        assert res["status"] == "cancelled"
        assert res["critique"] == ""

        # Verify no critique was committed to DB
        ai = db_session.query(models.AIAnalysis).filter(models.AIAnalysis.image_id == test_id).first()
        assert ai is None or not ai.critique


@pytest.mark.asyncio
async def test_critique_cancellation_unloads_models(db_session, monkeypatch):
    """
    Verifies that when critique is cancelled, both UniPercept and Gemma models
    are immediately unloaded from RAM to prevent memory accumulation.
    """
    test_id = "test_cancel_unload_photo"
    critique_status_manager.reset(test_id)

    @contextmanager
    def mock_session_scope():
        yield db_session

    monkeypatch.setattr("services.chat_service.SessionLocal", mock_session_scope)

    img = models.Image(
        id=test_id,
        parent_dir="/fake",
        file_name="unload_test.jpg",
        file_path="/fake/unload_test.jpg",
        file_size=1024,
        file_mtime=1234567.0,
        mime_type="image/jpeg",
        is_favorite=False
    )
    db_session.add(img)
    db_session.commit()

    with patch("services.unipercept_adapter.get_unipercept_adapter") as mock_uni_getter, \
         patch("services.chat_service.get_gemma_adapter") as mock_gemma_getter:

        mock_uni = MagicMock()
        mock_gemma = MagicMock()
        mock_gemma.active_requests = 0

        def cancel_during_unipercept(*args, **kwargs):
            critique_status_manager.request_cancel(test_id)
            critique_status_manager.check_cancelled(test_id)
            return {}

        mock_uni.generate_full_ensemble_critique.side_effect = cancel_during_unipercept
        mock_uni_getter.return_value = mock_uni
        mock_gemma_getter.return_value = mock_gemma

        req = schemas.CritiqueRequest(photo_id=test_id, engine="unipercept")
        res = await ChatService.generate_photo_critique(req)

        assert res["status"] == "cancelled"
        # UniPercept must be unloaded immediately upon cancellation!
        mock_uni.unload_model.assert_called()
        # Gemma must also be unloaded upon cancellation!
        mock_gemma.unload_model.assert_called()


def test_cancel_critique_forces_gemma_unload_when_active_requests_nonzero():
    """
    TC-CRT-10 reproduction:
    Verifies that ChatService.cancel_critique forces Gemma unloading even when
    active_requests > 0 (during an ongoing critique request).
    """
    test_id = "test_force_unload_photo"
    with patch("services.chat_service.get_gemma_adapter") as mock_gemma_getter, \
         patch("services.unipercept_adapter.get_unipercept_adapter") as mock_uni_getter:
        mock_gemma = MagicMock()
        mock_gemma.active_requests = 1
        mock_gemma_getter.return_value = mock_gemma

        mock_uni = MagicMock()
        mock_uni_getter.return_value = mock_uni

        ChatService.cancel_critique(test_id)

        # In DEFECT-01, this fails because active_requests > 0 prevented unload!
        mock_gemma.unload_model.assert_called_once()
        mock_uni.unload_model.assert_called_once()


def test_cancel_critique_cancels_asyncio_task():
    """
    TC-CRT-10 reproduction:
    Verifies that ChatService.cancel_critique calls task.cancel() on the ongoing task
    stored in _critique_tasks.
    """
    import services.chat_service as cs
    test_id = "test_cancel_task_photo"
    mock_task = MagicMock()
    mock_task.done.return_value = False

    with cs._critique_tasks_lock:
        cs._critique_tasks[test_id] = mock_task

    try:
        cs.ChatService.cancel_critique(test_id)
        mock_task.cancel.assert_called_once()
    finally:
        with cs._critique_tasks_lock:
            cs._critique_tasks.pop(test_id, None)


@pytest.mark.asyncio
async def test_cancel_critique_from_worker_thread_uses_call_soon_threadsafe():
    """
    REFACTOR-05 verification:
    When cancel_critique is called from a synchronous worker thread while a real
    asyncio.Task is running on the event loop, it must schedule cancellation safely
    across the thread boundary via loop.call_soon_threadsafe(task.cancel).
    """
    import asyncio
    import services.chat_service as cs

    test_id = "test_threadsafe_cancel_photo"
    task_started = asyncio.Event()

    async def long_running_coro():
        task_started.set()
        await asyncio.sleep(10)

    real_task = asyncio.create_task(long_running_coro())
    await task_started.wait()

    with cs._critique_tasks_lock:
        cs._critique_tasks[test_id] = real_task

    try:
        with patch("services.chat_service._unload_critique_models"):
            await asyncio.to_thread(cs.ChatService.cancel_critique, test_id)

        with pytest.raises(asyncio.CancelledError):
            await real_task
        assert real_task.cancelled()
    finally:
        with cs._critique_tasks_lock:
            cs._critique_tasks.pop(test_id, None)


def test_clear_device_caches_calls_mps_synchronize():
    """
    TC-CRT-10 reproduction:
    Verifies that _clear_device_caches synchronizes torch MPS queue before empty_cache.
    """
    import sys
    mock_torch = MagicMock()
    mock_torch.mps = MagicMock()

    with patch.dict(sys.modules, {"torch": mock_torch}):
        from services.chat_service import _clear_device_caches
        _clear_device_caches()

        mock_torch.mps.synchronize.assert_called_once()
        mock_torch.mps.empty_cache.assert_called_once()


def test_base_model_unload_locked_synchronizes_mps():
    """
    TC-CRT-10 reproduction:
    Verifies that BaseKeepAliveModel._unload_model_locked synchronizes MPS before empty_cache.
    """
    import sys
    from services.base_model import BaseKeepAliveModel

    class DummyModel(BaseKeepAliveModel):
        def _load_model(self):
            return "dummy"

    dummy = DummyModel(model_name="dummy", keep_alive_timeout=60)
    dummy.model = "loaded"

    mock_torch = MagicMock()
    mock_torch.mps = MagicMock()

    with patch.dict(sys.modules, {"torch": mock_torch}):
        dummy._unload_model_locked()
        mock_torch.mps.synchronize.assert_called_once()
        mock_torch.mps.empty_cache.assert_called_once()


def test_defect_02_cancelled_during_model_load_immediately_unloads():
    """
    DEFECT-02 reproduction (Case 1):
    If user cancels while Worker Thread A is inside _load_model_locked() (10-15s disk load),
    cancel_critique's unload_model() sees self.model is None and does nothing.
    Once _load_model_locked() finishes loading the 28GB model, Thread A must detect
    cancellation, immediately unload self.model (and _cached_weight_tensor), and raise
    CritiqueCancelledException so 28GB is never stranded in RAM.
    """
    from services.unipercept_adapter import UniPerceptAdapter

    photo_id = "test_defect02_load_race"
    critique_status_manager.reset(photo_id)
    adapter = UniPerceptAdapter()
    adapter._cached_weight_tensor = "mock_mps_weight_tensor"

    def fake_slow_disk_load():
        # Simulate user pressing cancel while 28GB weights are loading from disk
        critique_status_manager.request_cancel(photo_id)
        adapter.model = MagicMock(name="UniPercept28GBModel")

    adapter._load_model_locked = fake_slow_disk_load

    with pytest.raises(CritiqueCancelledException):
        adapter.generate_vr_scores("/fake/img.jpg", photo_id=photo_id)

    assert adapter.model is None, "28GB model remained stranded in RAM after cancellation during load!"
    assert adapter._cached_weight_tensor is None, "_cached_weight_tensor was not cleared on unload!"
    assert adapter.active_requests == 0


def test_defect_02_cancelled_before_vqa_prevents_28gb_reload():
    """
    DEFECT-02 reproduction (Case 2):
    If photo_id is already cancelled when entering generate_perceptual_anchor_vqa
    (or generate_vr_scores), _load_model_locked() must NOT be called to reload 28GB from disk.
    """
    from services.unipercept_adapter import UniPerceptAdapter

    photo_id = "test_defect02_no_reload"
    critique_status_manager.reset(photo_id)
    critique_status_manager.request_cancel(photo_id)

    adapter = UniPerceptAdapter()
    load_calls = []

    def forbidden_reload():
        load_calls.append(1)
        adapter.model = MagicMock(name="Reloaded28GBModel")

    adapter._load_model_locked = forbidden_reload

    with pytest.raises(CritiqueCancelledException):
        adapter.generate_perceptual_anchor_vqa("/fake/img.jpg", photo_id=photo_id)

    assert len(load_calls) == 0, "_load_model_locked() was called for an already-cancelled photo_id!"
    assert adapter.model is None
    assert adapter.active_requests == 0


def test_defect_02_full_ensemble_worker_thread_unloads_in_finally(monkeypatch):
    """
    DEFECT-02 reproduction (Case 3):
    Verifies that generate_full_ensemble_critique runs real acquire/visual-context/release/unload
    paths using a real PIL.Image(8x8) and minimal tensor/embedding stubs, and still cleans up
    and unloads in finally even when cancelled mid-pipeline.
    """
    from PIL import Image
    from services.unipercept_adapter import UniPerceptAdapter

    photo_id = "test_defect02_ensemble_finally"
    critique_status_manager.reset(photo_id)
    adapter = UniPerceptAdapter()

    dummy_model = MagicMock(name="UniPercept28GB")
    dummy_model.language_model = MagicMock()
    dummy_model.vision_model = MagicMock()
    dummy_model.mlp1 = MagicMock()
    shared_vit_embeds = MagicMock(name="SharedVitEmbeds")
    dummy_model.extract_feature.return_value = shared_vit_embeds
    adapter.model = dummy_model
    adapter._cached_weight_tensor = "cached_mps_tensor"
    adapter._cached_preferential_ids = [1, 2, 3]

    acquire_calls = []
    release_calls = []
    orig_acquire = adapter._acquire_model_for_request
    orig_release = adapter._release_model_for_request

    def tracked_acquire(pid=None, run_id=None):
        acquire_calls.append((pid, run_id))
        return orig_acquire(pid, run_id=run_id)

    def tracked_release(pid=None, run_id=None):
        release_calls.append((pid, run_id))
        return orig_release(pid, run_id=run_id)

    monkeypatch.setattr(adapter, "_acquire_model_for_request", tracked_acquire)
    monkeypatch.setattr(adapter, "_release_model_for_request", tracked_release)
    monkeypatch.setattr(adapter, "_load_pil_image", lambda path, min_dimension=1024: Image.new("RGB", (8, 8)))
    monkeypatch.setattr(
        adapter,
        "_prepare_pixel_values",
        lambda pil_img, **kw: MagicMock(name="PixelValues", shape=(1, 3, 224, 224)),
    )
    monkeypatch.setattr(adapter, "compute_official_vr_score", lambda pv, desc, **kw: 85.0)
    monkeypatch.setattr(adapter, "_run_single_vqa_domain_inference", lambda *a, **kw: "Valid English anchor.")

    res = adapter.generate_full_ensemble_critique("/fake/img.jpg", photo_id=photo_id)
    assert res["critique"] == "Valid English anchor."
    assert len(acquire_calls) == 1 and acquire_calls[0][0] == photo_id
    assert len(release_calls) == 1 and release_calls[0][0] == photo_id
    dummy_model.extract_feature.assert_called_once()
    assert adapter.active_requests == 0
    assert adapter.model is None, "generate_full_ensemble_critique did not unload model in finally!"
    assert adapter._cached_weight_tensor is None
    assert adapter._cached_preferential_ids is None
    assert dummy_model.language_model is None

    # Cancellation during ensemble execution with real Image(8x8) must still release & unload
    cancel_photo_id = "test_defect02_ensemble_cancel_finally"
    critique_status_manager.reset(cancel_photo_id)
    cancel_model = MagicMock(name="UniPercept28GBCancel")
    cancel_model.language_model = MagicMock()
    cancel_model.vision_model = MagicMock()
    cancel_model.mlp1 = MagicMock()
    cancel_model.extract_feature.return_value = MagicMock(name="SharedVitEmbedsCancel")
    adapter.model = cancel_model
    adapter._cached_weight_tensor = "cached_mps_tensor_cancel"
    adapter._cached_preferential_ids = [4, 5]
    acquire_calls.clear()
    release_calls.clear()

    def cancel_on_vqa(*args, **kwargs):
        critique_status_manager.request_cancel(cancel_photo_id)
        critique_status_manager.check_cancelled(cancel_photo_id)
        return "unreachable"

    monkeypatch.setattr(adapter, "_run_single_vqa_domain_inference", cancel_on_vqa)
    with pytest.raises(CritiqueCancelledException):
        adapter.generate_full_ensemble_critique("/fake/img.jpg", photo_id=cancel_photo_id)

    assert len(acquire_calls) == 1 and acquire_calls[0][0] == cancel_photo_id
    assert len(release_calls) == 1 and release_calls[0][0] == cancel_photo_id
    assert adapter.active_requests == 0
    assert adapter.model is None
    assert adapter._cached_weight_tensor is None
    assert adapter._cached_preferential_ids is None
    assert cancel_model.language_model is None


def test_defect_04_cancelled_while_waiting_gpu_lock_prevents_12gb_load():
    """
    DEFECT-04 / TC-CRT-16 (Case 1):
    If photo_id is cancelled while waiting on GPU_LOCK before _acquire_model_request
    enters _load_model_locked(), GemmaAdapter must NOT load the 12GB model and must
    raise CritiqueCancelledException immediately.
    """
    import threading
    from services.base_model import GPU_LOCK
    from services.mlx_adapters import GemmaAdapter

    photo_id = "test_defect04_gpu_lock_wait"
    critique_status_manager.reset(photo_id)

    adapter = GemmaAdapter()
    load_calls = []

    def forbidden_load():
        load_calls.append(1)
        adapter.model = MagicMock(name="Gemma12GBModel")
        adapter.processor = MagicMock(name="GemmaProcessor")

    adapter._load_model_locked = forbidden_load

    gpu_locked = threading.Event()
    release_gpu = threading.Event()
    worker_errors = []

    def hold_gpu_then_cancel():
        with GPU_LOCK:
            gpu_locked.set()
            release_gpu.wait(timeout=2.0)
            critique_status_manager.request_cancel(photo_id)

    def run_gemma():
        try:
            adapter.generate_perceptual_critique(
                image_path="/fake/img.jpg",
                perceptual_anchor="Balanced light.",
                photo_id=photo_id,
            )
        except Exception as err:
            worker_errors.append(err)

    holder = threading.Thread(target=hold_gpu_then_cancel)
    holder.start()
    assert gpu_locked.wait(timeout=2.0)

    worker = threading.Thread(target=run_gemma)
    worker.start()

    # Give worker a moment to pass initial check_cancelled and block on GPU_LOCK
    import time
    time.sleep(0.05)
    release_gpu.set()

    holder.join(timeout=2.0)
    worker.join(timeout=2.0)

    assert len(worker_errors) == 1
    assert isinstance(worker_errors[0], CritiqueCancelledException)
    assert len(load_calls) == 0, f"12GB Gemma loaded after cancel! load_calls={len(load_calls)}"
    assert adapter.model is None
    assert adapter.active_requests == 0


def test_defect_04_cancelled_during_load_immediately_unloads_12gb():
    """
    DEFECT-04 / TC-CRT-16 (Case 2):
    If user cancels while _load_model_locked() is loading the 12GB model,
    GemmaAdapter must immediately unload self.model and self.processor before
    raising CritiqueCancelledException so 12GB is never stranded in RAM.
    """
    from services.mlx_adapters import GemmaAdapter

    photo_id = "test_defect04_cancel_during_load"
    critique_status_manager.reset(photo_id)

    adapter = GemmaAdapter()

    def slow_load_with_cancel():
        critique_status_manager.request_cancel(photo_id)
        adapter.model = MagicMock(name="Gemma12GBModel")
        adapter.processor = MagicMock(name="GemmaProcessor")

    adapter._load_model_locked = slow_load_with_cancel

    with pytest.raises(CritiqueCancelledException):
        adapter.generate_deep_critique("/fake/img.jpg", photo_id=photo_id)

    assert adapter.model is None, "12GB Gemma model leaked in RAM after cancel during load!"
    assert adapter.processor is None
    assert adapter.active_requests == 0


def test_defect_04_release_model_request_unloads_when_cancelled_without_pending_flag(monkeypatch):
    """
    DEFECT-04 / TC-CRT-16 (Case 3):
    If photo_id is cancelled during inference without pending_unload having been set
    (e.g., request_cancel arrived before unload_model or unload_model raced),
    _release_model_request(photo_id) must still unload Gemma immediately instead of
    retaining 12GB for the 60s keep-alive window.
    """
    from services.mlx_adapters import GemmaAdapter

    photo_id = "test_defect04_release_unloads"
    critique_status_manager.reset(photo_id)

    adapter = GemmaAdapter()
    adapter.model = MagicMock(name="Gemma12GBModel")
    mock_processor = MagicMock(name="GemmaProcessor")
    mock_processor.tokenizer.apply_chat_template.return_value = "<prompt>"
    adapter.processor = mock_processor
    monkeypatch.setattr(adapter, "_load_model_locked", lambda: None)

    def cancel_inside_stream(*args, **kwargs):
        critique_status_manager.request_cancel(photo_id)
        yield MagicMock(text="unreachable", is_draft=False)

    with patch("mlx_vlm.stream_generate", side_effect=cancel_inside_stream):
        with pytest.raises(CritiqueCancelledException):
            adapter.generate_perceptual_critique(
                image_path="/fake/img.jpg",
                perceptual_anchor="Sharp detail.",
                photo_id=photo_id,
            )

    assert adapter.model is None, "Gemma 12GB model remained in RAM after cancelled release!"
    assert adapter.processor is None
    assert adapter.active_requests == 0
    assert adapter.pending_unload is False


def test_defect_04_format_and_structure_cancelled_does_not_load_or_leak():
    """
    DEFECT-04 / TC-CRT-16 (Case 4):
    Calling format_and_structure_critique for an already-cancelled photo_id must raise
    CritiqueCancelledException without loading 12GB Gemma or leaving it in RAM.
    """
    from services.mlx_adapters import GemmaAdapter

    photo_id = "test_defect04_format_cancelled"
    critique_status_manager.reset(photo_id)
    critique_status_manager.request_cancel(photo_id)

    adapter = GemmaAdapter()
    load_calls = []

    def forbidden_load():
        load_calls.append(1)
        adapter.model = MagicMock(name="Gemma12GBModel")
        adapter.processor = MagicMock(name="GemmaProcessor")

    adapter._load_model_locked = forbidden_load

    with pytest.raises(CritiqueCancelledException):
        adapter.format_and_structure_critique("Draft critique text longer than twenty chars.", photo_id=photo_id)

    assert len(load_calls) == 0
    assert adapter.model is None
    assert adapter.active_requests == 0


def test_defect_04_format_short_draft_still_honors_cancellation():
    """
    DEFECT-04 / TC-CRT-16 (Case 5 - Devil's Advocate):
    Even when critique_draft is shorter than 20 chars, a cancelled photo_id must raise
    CritiqueCancelledException rather than silently returning the draft early.
    """
    from services.mlx_adapters import GemmaAdapter

    photo_id = "test_defect04_short_draft_cancelled"
    critique_status_manager.reset(photo_id)
    critique_status_manager.request_cancel(photo_id)

    adapter = GemmaAdapter()
    with pytest.raises(CritiqueCancelledException):
        adapter.format_and_structure_critique("short", photo_id=photo_id)


def test_defect_04_cancelled_acquire_protects_concurrent_active_request_and_defers_unload():
    """
    DEFECT-04 / TC-CRT-16 (Case 6 - Devil's Advocate):
    If Request A is active (active_requests == 1) and Request B is cancelled during
    _load_model_locked(), GemmaAdapter must NOT destroy Request A's model immediately;
    it must set pending_unload=True, raise CritiqueCancelledException for B, and unload
    when Request A releases.
    """
    from services.mlx_adapters import GemmaAdapter

    active_photo = "test_defect04_active_a"
    cancelled_photo = "test_defect04_cancelled_b"
    critique_status_manager.reset(active_photo)
    critique_status_manager.reset(cancelled_photo)

    adapter = GemmaAdapter()
    mock_model = MagicMock(name="Gemma12GBActive")
    mock_processor = MagicMock(name="GemmaProcessorActive")

    def normal_load():
        adapter.model = mock_model
        adapter.processor = mock_processor

    adapter._load_model_locked = normal_load
    adapter._acquire_model_request(active_photo)
    assert adapter.active_requests == 1

    def cancel_b_during_load():
        critique_status_manager.request_cancel(cancelled_photo)

    adapter._load_model_locked = cancel_b_during_load
    with pytest.raises(CritiqueCancelledException):
        adapter._acquire_model_request(cancelled_photo)

    assert adapter.model is mock_model
    assert adapter.processor is mock_processor
    assert adapter.active_requests == 1
    assert adapter.pending_unload is True

    adapter._release_model_request(active_photo)
    assert adapter.active_requests == 0
    assert adapter.model is None
    assert adapter.processor is None
    assert adapter.pending_unload is False


def test_defect_04_base_model_unloads_partial_components_and_preserves_deferred_unload(monkeypatch):
    """
    DEFECT-04 / TC-CRT-16 (Case 7 - Devil's Advocate):
    1. BaseKeepAliveModel.unload_model() must clear leftover processor/tokenizer even if self.model is None.
    2. Concurrent _acquire_model_request(None) while active_requests > 0 must preserve pending_unload=True.
    """
    from services.mlx_adapters import GemmaAdapter

    adapter = GemmaAdapter()
    adapter.model = None
    adapter.processor = MagicMock(name="LeftoverProcessor")
    adapter.tokenizer = MagicMock(name="LeftoverTokenizer")
    adapter.unload_model()
    assert adapter.processor is None
    assert adapter.tokenizer is None

    mock_model = MagicMock(name="Gemma12GB")
    mock_processor = MagicMock(name="GemmaProcessor")
    monkeypatch.setattr(
        adapter,
        "_load_model_locked",
        lambda: setattr(adapter, "model", mock_model) or setattr(adapter, "processor", mock_processor),
    )

    adapter._acquire_model_request()
    adapter.unload_model()
    assert adapter.pending_unload is True

    adapter._acquire_model_request()
    assert adapter.active_requests == 2
    assert adapter.pending_unload is True

    adapter._release_model_request()
    assert adapter.model is mock_model
    adapter._release_model_request()
    assert adapter.model is None
    assert adapter.processor is None
    assert adapter.pending_unload is False


@pytest.mark.asyncio
async def test_defect_05_zombie_worker_after_cancel_retry_cannot_reload_28gb_or_corrupt_status(db_session, monkeypatch):
    """
    DEFECT-05 / TC-CRT-17 (Case 1 - Red/Green):
    When Run 1 (UniPercept) is cancelled and immediately retried (Run 2 calls reset()),
    the orphaned OS worker thread from Run 1 must remain isolated by its generation token:
    - Run 1 worker must NOT pass check_cancelled() or reload 28GB UniPercept for VQA.
    - Run 1 worker's status updates (or CancelledError/CritiqueCancelledException handler)
      must NOT overwrite Run 2's progress or terminal status.
    - Run 2 must complete cleanly without 28GB+12GB dual-residency OOM risk.
    """
    import asyncio
    import threading
    from contextlib import contextmanager
    from PIL import Image
    from services.unipercept_adapter import UniPerceptAdapter

    photo_id = "test_defect05_zombie_uni"
    critique_status_manager.reset(photo_id)

    @contextmanager
    def mock_session_scope():
        yield db_session

    monkeypatch.setattr("services.chat_service.SessionLocal", mock_session_scope)
    db_session.add(
        models.Image(
            id=photo_id,
            parent_dir="/fake",
            file_name="zombie.jpg",
            file_path="/fake/zombie.jpg",
            file_size=1024,
            file_mtime=1.0,
            mime_type="image/jpeg",
            is_favorite=False,
        )
    )
    db_session.commit()

    uni_adapter = UniPerceptAdapter()
    load_count = 0
    worker1_entered_vr = threading.Event()
    release_worker1 = threading.Event()
    worker1_done = threading.Event()
    worker1_thread_ident = None
    worker1_resurrected = False
    worker1_exit_error = None

    def fake_load_uni():
        nonlocal load_count
        load_count += 1
        model = MagicMock(name=f"UniPercept28GB_{load_count}")
        model.extract_feature.return_value = MagicMock(name="SharedVitEmbeds")
        uni_adapter.model = model
        uni_adapter.tokenizer = MagicMock(name="UniTokenizer")

    monkeypatch.setattr(uni_adapter, "_load_model_locked", fake_load_uni)
    monkeypatch.setattr(uni_adapter, "_load_pil_image", lambda path, min_dimension=1024: Image.new("RGB", (8, 8)))
    monkeypatch.setattr(
        uni_adapter,
        "_prepare_pixel_values",
        lambda pil_img, **kw: MagicMock(name="PixelValues", shape=(1, 3, 224, 224)),
    )

    vr_call_kwargs = []
    run1_vr_paused = False

    def spy_vr_score(pixel_values, desc, **kwargs):
        nonlocal run1_vr_paused, worker1_thread_ident
        vr_call_kwargs.append(kwargs)
        if not run1_vr_paused:
            run1_vr_paused = True
            worker1_thread_ident = threading.get_ident()
            worker1_entered_vr.set()
            release_worker1.wait(timeout=3.0)
            # After cancel + retry reset(), simulate stale worker calling update
            critique_status_manager.update(photo_id, 1, 4, "stale worker1 progress", 12)
        return 85.0

    monkeypatch.setattr(uni_adapter, "compute_official_vr_score", spy_vr_score)

    def tracked_vqa_inference(*args, **kwargs):
        nonlocal worker1_resurrected
        if worker1_thread_ident is not None and threading.get_ident() == worker1_thread_ident:
            worker1_resurrected = True
            return "Should never resurrect for cancelled Run 1"
        return "Clean Run 2 perceptual anchor."

    monkeypatch.setattr(uni_adapter, "_run_single_vqa_domain_inference", tracked_vqa_inference)

    orig_full_ensemble = uni_adapter.generate_full_ensemble_critique

    def tracked_full_ensemble(*args, **kwargs):
        nonlocal worker1_exit_error
        try:
            return orig_full_ensemble(*args, **kwargs)
        except Exception as err:
            if worker1_thread_ident is not None and threading.get_ident() == worker1_thread_ident:
                worker1_exit_error = err
            raise
        finally:
            if worker1_thread_ident is not None and threading.get_ident() == worker1_thread_ident:
                worker1_done.set()

    monkeypatch.setattr(uni_adapter, "generate_full_ensemble_critique", tracked_full_ensemble)
    monkeypatch.setattr("services.unipercept_adapter.get_unipercept_adapter", lambda: uni_adapter)

    mock_gemma = MagicMock()
    mock_gemma.active_requests = 0
    mock_gemma.generate_perceptual_critique.return_value = "Run 2 Gemma critique"
    monkeypatch.setattr("services.chat_service.get_gemma_adapter", lambda: mock_gemma)

    # Run 1 starts via ChatService
    req = schemas.CritiqueRequest(photo_id=photo_id, engine="unipercept")
    task1 = asyncio.create_task(ChatService.generate_photo_critique(req))

    # Wait until Worker 1 is blocked inside VR scoring
    for _ in range(100):
        if worker1_entered_vr.is_set():
            break
        await asyncio.sleep(0.01)
    assert worker1_entered_vr.is_set(), "Worker 1 did not reach VR scoring"
    assert load_count == 1

    # Cancel Run 1
    ChatService.cancel_critique(photo_id)
    res1 = await task1
    assert res1["status"] == "cancelled"

    # Immediately retry Run 2 BEFORE Worker 1 wakes up
    task2 = asyncio.create_task(ChatService.generate_photo_critique(req))
    await asyncio.sleep(0.02)

    # Now wake Worker 1 (the zombie OS thread from Run 1)!
    release_worker1.set()
    res2 = await task2
    assert worker1_done.wait(timeout=3.0), "Worker 1 did not exit cleanly after unblock"

    assert not worker1_resurrected, "Cancelled Worker 1 resurrected into VQA inference!"
    assert isinstance(worker1_exit_error, CritiqueCancelledException), (
        f"Expected Worker 1 to exit with CritiqueCancelledException, got {worker1_exit_error!r}"
    )
    assert load_count == 2, f"Expected exactly 2 model loads (Run 1 + Run 2), got {load_count}"
    assert res2["status"] == "completed"
    assert res2["critique"].endswith("Run 2 Gemma critique")
    # Every compute_official_vr_score call must have received photo_id=photo_id
    assert len(vr_call_kwargs) >= 1
    assert all(kw.get("photo_id") == photo_id for kw in vr_call_kwargs), (
        f"compute_official_vr_score missing photo_id: {vr_call_kwargs}"
    )
    # Run 1's stale update must NOT corrupt Run 2's completed status
    final_status = critique_status_manager.get(photo_id)
    assert final_status["status"] == "completed", f"Run 2 status corrupted: {final_status}"
    assert final_status["progress"] == 100


def test_defect_05_zombie_worker_direct_adapter_resurrection_blocked(monkeypatch):
    """
    DEFECT-05 / TC-CRT-17 (Case 2 - Red/Green):
    Directly verifies that if Worker 1 enters UniPerceptAdapter.generate_full_ensemble_critique
    in Run 1, gets cancelled, and Run 2 calls critique_status_manager.reset(photo_id),
    Worker 1 STILL raises CritiqueCancelledException at VR/VQA boundary and does NOT
    reload the 28GB model or overwrite Run 2's progress.
    """
    import threading
    from services.unipercept_adapter import UniPerceptAdapter

    photo_id = "test_defect05_direct_zombie"
    critique_status_manager.reset(photo_id)

    adapter = UniPerceptAdapter()
    loads = []
    worker1_in_vr = threading.Event()
    allow_worker1_resume = threading.Event()
    worker1_errors = []

    def fake_load():
        loads.append(threading.current_thread().name)
        adapter.model = MagicMock(name="UniPercept28GB")
        adapter.tokenizer = MagicMock(name="UniTokenizer")

    monkeypatch.setattr(adapter, "_load_model_locked", fake_load)
    monkeypatch.setattr(adapter, "_safe_load_pil_image", lambda path: "fake_pil")
    monkeypatch.setattr(adapter, "_safe_prepare_pixel_values", lambda pil_img, **kw: None)
    monkeypatch.setattr(adapter, "_run_single_vqa_domain_inference", lambda *a, **kw: "VQA output")

    def slow_vr(pixel_values, desc, **kwargs):
        if desc == "aesthetics":
            worker1_in_vr.set()
            allow_worker1_resume.wait(timeout=3.0)
        return 80.0

    monkeypatch.setattr(adapter, "compute_official_vr_score", slow_vr)

    def run_worker1():
        try:
            adapter.generate_full_ensemble_critique("/fake/img.jpg", photo_id=photo_id)
        except Exception as err:
            worker1_errors.append(err)

    t1 = threading.Thread(target=run_worker1, name="zombie_worker_1")
    t1.start()
    assert worker1_in_vr.wait(timeout=3.0)

    # Cancel Run 1, unload model, then immediately reset for Run 2 retry
    critique_status_manager.request_cancel(photo_id)
    adapter.unload_model()
    critique_status_manager.reset(photo_id)
    critique_status_manager.update(photo_id, 1, 4, "Run 2 active", 10)

    # Unblock Worker 1: it must NOT reload 28GB for domain 2/VQA and must raise CritiqueCancelledException
    allow_worker1_resume.set()
    t1.join(timeout=3.0)

    assert len(worker1_errors) == 1
    assert isinstance(worker1_errors[0], CritiqueCancelledException), (
        f"Zombie Worker 1 resurrected instead of cancelling! errors={worker1_errors}, loads={loads}"
    )
    assert len(loads) == 1, f"Zombie Worker 1 reloaded 28GB model after reset! loads={loads}"
    assert critique_status_manager.get(photo_id)["message"] == "Run 2 active"
    assert critique_status_manager.get(photo_id)["progress"] == 10


@pytest.mark.asyncio
async def test_defect_05_immediate_retry_before_cancelled_task_unwinds_and_gemma_isolation(db_session, monkeypatch):
    """
    DEFECT-05 / TC-CRT-17 (Case 3 - Red/Green):
    1. When cancel_critique is called while Task 1 is awaiting to_thread and retry arrives
       immediately (before Task 1 finishes its CancelledError cleanup), Task 2 must NOT
       attach to the dying Task 1.
    2. Task 1's late CancelledError handler must NOT overwrite Task 2's status with 'cancelled'.
    3. Zombie Gemma Worker 1 must raise CritiqueCancelledException instead of reloading 12GB.
    """
    import asyncio
    import threading
    from contextlib import contextmanager
    from services.mlx_adapters import GemmaAdapter

    photo_id = "test_defect05_gemma_retry"
    critique_status_manager.reset(photo_id)

    @contextmanager
    def mock_session_scope():
        yield db_session

    monkeypatch.setattr("services.chat_service.SessionLocal", mock_session_scope)
    db_session.add(
        models.Image(
            id=photo_id,
            parent_dir="/fake",
            file_name="gemma_retry.jpg",
            file_path="/fake/gemma_retry.jpg",
            file_size=1024,
            file_mtime=1.0,
            mime_type="image/jpeg",
            is_favorite=False,
        )
    )
    db_session.commit()

    gemma = GemmaAdapter()
    gemma_loads = []
    worker1_blocked = threading.Event()
    release_worker1 = threading.Event()
    run1_id = None

    def fake_gemma_load(photo_id=None, run_id=None):
        if gemma.model is not None:
            return
        gemma_loads.append(run_id)
        gemma.model = MagicMock(name="Gemma12GB")
        mock_proc = MagicMock(name="GemmaProc")
        mock_proc.tokenizer.apply_chat_template.return_value = "<prompt>"
        gemma.processor = mock_proc

    monkeypatch.setattr(gemma, "_load_model_locked", fake_gemma_load)
    monkeypatch.setattr("services.chat_service.get_gemma_adapter", lambda: gemma)

    call_idx = 0

    def controlled_stream_generate(model, processor, **kwargs):
        nonlocal call_idx, run1_id
        call_idx += 1
        current_call = call_idx
        if current_call == 1:
            run1_id = critique_status_manager.resolve_run_id(photo_id)
            worker1_blocked.set()
            release_worker1.wait(timeout=3.0)
            yield MagicMock(
                text="Zombie draft from Run 1 (>20 chars long).",
                is_draft=False,
                prompt_tokens=10,
                prompt_tps=1.0,
                generation_tokens=10,
                generation_tps=1.0,
            )
            return
        yield MagicMock(
            text="Clean Run 2 Gemma output (>20 chars long).",
            is_draft=False,
            prompt_tokens=10,
            prompt_tps=1.0,
            generation_tokens=10,
            generation_tps=1.0,
        )

    try:
        with patch("mlx_vlm.stream_generate", side_effect=controlled_stream_generate):
            req = schemas.CritiqueRequest(photo_id=photo_id, engine="gemma")
            task1 = asyncio.create_task(ChatService.generate_photo_critique(req))

            for _ in range(100):
                if worker1_blocked.is_set():
                    break
                await asyncio.sleep(0.01)
            assert worker1_blocked.is_set()

            # Cancel Task 1 and immediately trigger Task 2 BEFORE awaiting Task 1!
            ChatService.cancel_critique(photo_id)
            task2 = asyncio.create_task(ChatService.generate_photo_critique(req))

            # Let Task 1 unwind cancellation cleanly while Task 2 runs
            res1 = await task1
            assert res1["status"] == "cancelled"

            # Unblock Worker 1 (Zombie) so it reaches _release_model_request without reloading 12GB
            release_worker1.set()
            res2 = await task2

            assert res2["status"] == "completed"
            assert "Clean Run 2 Gemma output" in res2["critique"]
            assert critique_status_manager.get(photo_id)["status"] == "completed"
            assert len(gemma_loads) in (1, 2), f"Unexpected Gemma load count: {gemma_loads}"
            assert run1_id is not None
            assert gemma_loads.count(run1_id) == 1, (
                f"Cancelled Run 1 reloaded 12GB Gemma! gemma_loads={gemma_loads}, run1_id={run1_id}"
            )
            assert call_idx == 3  # Run 1 deep (1) + Run 2 deep & structuring (2)
    finally:
        gemma.unload_model()


def test_defect_05_compute_official_vr_score_aborts_on_cancellation(monkeypatch, tmp_path):
    """
    DEFECT-05 / TC-CRT-17 (Case 4 - Red/Green):
    Verifies that generate_vr_scores passes photo_id (and run_id) into compute_official_vr_score
    and compute_official_vr_score immediately raises CritiqueCancelledException instead of
    running inference or returning fallback 70.0 when photo_id is cancelled mid-VR.
    """
    from services.unipercept_adapter import UniPerceptAdapter

    photo_id = "test_defect05_vr_cancel"
    critique_status_manager.reset(photo_id)

    adapter = UniPerceptAdapter()
    monkeypatch.setattr(
        adapter,
        "_load_model_locked",
        lambda: setattr(adapter, "model", MagicMock(name="UniPercept28GB"))
        or setattr(adapter, "tokenizer", MagicMock(name="UniTokenizer")),
    )
    monkeypatch.setattr(adapter, "_safe_load_pil_image", lambda path: "fake_pil")
    monkeypatch.setattr(adapter, "_safe_prepare_pixel_values", lambda pil_img, **kw: None)

    original_compute = adapter.compute_official_vr_score
    captured_calls = []

    def spy_and_cancel_before_domain2(pixel_values, desc, photo_id=None, run_id=None):
        captured_calls.append({"desc": desc, "photo_id": photo_id, "run_id": run_id})
        if desc == "aesthetics":
            critique_status_manager.request_cancel(photo_id)
            return 88.0
        return original_compute(pixel_values, desc, photo_id=photo_id, run_id=run_id)

    monkeypatch.setattr(adapter, "compute_official_vr_score", spy_and_cancel_before_domain2)

    img_file = tmp_path / "vr_cancel.jpg"
    img_file.write_bytes(b"fake-image")

    with pytest.raises(CritiqueCancelledException):
        adapter.generate_vr_scores(str(img_file), photo_id=photo_id)

    assert len(captured_calls) == 1
    assert captured_calls[0]["photo_id"] == photo_id
    assert captured_calls[0]["run_id"] is not None
    assert adapter.model is None


def test_defect_05_peer_heavy_model_mutual_exclusion_prevents_40gb_oom(monkeypatch):
    """
    DEFECT-05 / TC-CRT-17 (Case 5 - Devil's Advocate Counter-example):
    Even if UniPercept (28GB) is still releasing active_requests after a cancelled run
    while Gemma (12GB) starts acquiring GPU_LOCK (cross-engine retry or fallback),
    acquire_gpu_excluding_peer must wait for UniPercept to finish releasing and unload 28GB
    before Gemma loads 12GB so 28GB+12GB (40GB) dual residency never occurs.
    """
    import threading
    import time
    import services.ai_factory as ai_factory
    import services.unipercept_adapter as uni_module
    from services.mlx_adapters import GemmaAdapter
    from services.unipercept_adapter import UniPerceptAdapter

    uni = UniPerceptAdapter()
    uni.model = MagicMock(name="UniPercept28GB")
    uni.tokenizer = MagicMock(name="UniTokenizer")
    uni.active_requests = 1

    gemma = GemmaAdapter()
    photo_id = "test_defect05_40gb_guard"
    critique_status_manager.reset(photo_id)

    dual_loaded_during_gemma_load = False

    def fake_gemma_load():
        nonlocal dual_loaded_during_gemma_load
        if uni.model is not None or uni.tokenizer is not None:
            dual_loaded_during_gemma_load = True
        gemma.model = MagicMock(name="Gemma12GB")
        gemma.processor = MagicMock(name="GemmaProc")

    monkeypatch.setattr(gemma, "_load_model_locked", fake_gemma_load)
    monkeypatch.setattr(uni_module, "_unipercept_adapter_instance", uni)
    monkeypatch.setattr(ai_factory, "_gemma_adapter", gemma)

    def delayed_uni_release():
        time.sleep(0.05)
        critique_status_manager.request_cancel("old_uni_photo")
        uni._release_model_for_request("old_uni_photo")

    releaser = threading.Thread(target=delayed_uni_release)
    releaser.start()
    try:
        gemma._acquire_model_request(photo_id)
        assert not dual_loaded_during_gemma_load, "28GB UniPercept and 12GB Gemma were resident simultaneously!"
        assert uni.model is None
        assert gemma.model is not None
    finally:
        gemma._release_model_request(photo_id)
        gemma.unload_model()
        releaser.join(timeout=2.0)


def test_defect_05_eviction_and_active_cancelled_update_isolation():
    """
    DEFECT-05 / TC-CRT-17 (Case 6 - Devil's Advocate Counter-example):
    1. Within the same run, after request_cancel(photo_id), a stale processing update
       with the same run_id must NOT overwrite status='cancelled'.
    2. Evicting stale statuses when exceeding max_history must NOT resurrect an old run_id.
    """
    from services.critique_status import CritiqueStatusManager

    mgr = CritiqueStatusManager(max_history=3)
    run_1 = mgr.reset("target_photo")
    mgr.update("target_photo", 1, 4, "step 1", 10, run_id=run_1)
    mgr.request_cancel("target_photo")
    mgr.update("target_photo", 2, 4, "stale step 2", 50, run_id=run_1)
    assert mgr.get("target_photo")["status"] == "cancelled"

    # Trigger eviction across more photos than max_history
    for idx in range(10):
        rid = mgr.reset(f"other_{idx}")
        mgr.update(f"other_{idx}", 4, 4, "done", 100, status="completed", run_id=rid)

    assert mgr.is_cancelled("target_photo", run_id=run_1)
    with pytest.raises(CritiqueCancelledException):
        mgr.check_cancelled("target_photo", run_id=run_1)


@pytest.mark.asyncio
async def test_defect_07_cancel_critique_returns_cancelled_response_over_http(db_session, monkeypatch):
    """
    DEFECT-07 / TC-CRT-19 (Backend Case 1 - Red/Green):
    When POST /api/chat/critique is awaiting asyncio.to_thread and user cancels via
    ChatService.cancel_critique(photo_id) (which triggers task.cancel() -> asyncio.CancelledError),
    the pipeline must NOT let CancelledError escape to ASGI; it must return HTTP 200
    with status='cancelled'.
    """
    import asyncio
    import threading
    from contextlib import contextmanager
    import httpx
    from main import app

    photo_id = "test_defect07_http_cancel"
    critique_status_manager.reset(photo_id)

    @contextmanager
    def mock_session_scope():
        yield db_session

    monkeypatch.setattr("services.chat_service.SessionLocal", mock_session_scope)
    db_session.add(
        models.Image(
            id=photo_id,
            parent_dir="/fake",
            file_name="defect07.jpg",
            file_path="/fake/defect07.jpg",
            file_size=1024,
            file_mtime=1.0,
            mime_type="image/jpeg",
            is_favorite=False,
        )
    )
    db_session.commit()

    worker_started = threading.Event()
    release_worker = threading.Event()

    mock_gemma = MagicMock()
    mock_gemma.active_requests = 0

    def blocking_generate(*args, **kwargs):
        worker_started.set()
        release_worker.wait(timeout=3.0)
        return "Should not complete"

    mock_gemma.generate_deep_critique.side_effect = blocking_generate
    monkeypatch.setattr("services.chat_service.get_gemma_adapter", lambda: mock_gemma)

    transport = httpx.ASGITransport(app=app)
    try:
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as async_client:
            critique_task = asyncio.create_task(
                async_client.post("/api/chat/critique", json={"photo_id": photo_id, "engine": "gemma"})
            )
            for _ in range(100):
                if worker_started.is_set():
                    break
                await asyncio.sleep(0.01)
            assert worker_started.is_set(), "Worker did not enter blocking_generate"

            cancel_resp = await async_client.post(f"/api/chat/critique/cancel/{photo_id}")
            assert cancel_resp.status_code == 200
            assert cancel_resp.json()["status"] == "cancelled"

            critique_resp = await critique_task
            assert critique_resp.status_code == 200
            body = critique_resp.json()
            assert body["status"] == "cancelled"
            assert body["critique"] == ""
            assert critique_status_manager.get(photo_id)["status"] == "cancelled"
    finally:
        release_worker.set()


@pytest.mark.asyncio
async def test_defect_07_early_task_cancel_before_pipeline_body_returns_cancelled(db_session, monkeypatch):
    """
    DEFECT-07 / TC-CRT-19 (Backend Case 2 - Devil's Advocate):
    If cancel_critique() cancels the background task immediately after create_task()
    before _run_critique_pipeline enters its try block (task.cancelled() == True),
    generate_photo_critique must still return normalized status='cancelled' instead of raising.
    """
    import asyncio
    from contextlib import contextmanager

    photo_id = "test_defect07_early_cancel"
    critique_status_manager.reset(photo_id)

    @contextmanager
    def mock_session_scope():
        yield db_session

    monkeypatch.setattr("services.chat_service.SessionLocal", mock_session_scope)

    with patch("services.chat_service._unload_critique_models"):
        caller = asyncio.create_task(
            ChatService.generate_photo_critique(schemas.CritiqueRequest(photo_id=photo_id, engine="gemma"))
        )
        # Step caller onto await asyncio.shield(task) before inner task runs its body
        await asyncio.sleep(0)
        ChatService.cancel_critique(photo_id)
        result = await caller

    assert result["status"] == "cancelled"
    assert result["critique"] == ""
    assert critique_status_manager.get(photo_id)["status"] == "cancelled"


@pytest.mark.asyncio
async def test_defect_07_external_shutdown_and_sleep_disconnect_still_propagate_cancelled_error(db_session, monkeypatch):
    """
    DEFECT-07 / TC-CRT-19 (Backend Case 3 - Devil's Advocate):
    1. If the inner pipeline task is cancelled externally without user cancellation
       (e.g., server shutdown), _run_critique_pipeline must re-raise CancelledError.
    2. If Run 1 completes normally and Run 2 calls reset(photo_id), a delayed caller_task
       cancellation (client sleep/disconnect) must still raise asyncio.CancelledError.
    """
    import asyncio
    import services.chat_service as cs
    from contextlib import contextmanager

    photo_id = "test_defect07_shutdown_and_sleep"
    critique_status_manager.reset(photo_id)

    @contextmanager
    def mock_session_scope():
        yield db_session

    monkeypatch.setattr("services.chat_service.SessionLocal", mock_session_scope)
    monkeypatch.setattr(
        "services.chat_service._get_photo_and_metadata",
        lambda pid: ("/fake/img.jpg", {}),
    )

    pipeline_started = asyncio.Event()

    async def slow_pipeline(*args, **kwargs):
        pipeline_started.set()
        await asyncio.sleep(5)
        return "Completed critique"

    monkeypatch.setattr("services.chat_service._execute_gemma_critique_pipeline", slow_pipeline)

    # 1. External task.cancel() without request_cancel (server shutdown) -> must propagate CancelledError
    req = schemas.CritiqueRequest(photo_id=photo_id, engine="gemma")
    caller_task = asyncio.create_task(ChatService.generate_photo_critique(req))
    await pipeline_started.wait()
    with cs._critique_tasks_lock:
        inner_task = cs._critique_tasks[photo_id]
    inner_task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await caller_task

    # 2. Client sleep/disconnect on caller_task even after Run 2 reset -> must propagate CancelledError
    pipeline_started.clear()
    run1_ready = asyncio.Event()

    async def fast_then_wait(*args, **kwargs):
        run1_ready.set()
        await asyncio.sleep(0.05)
        return "Completed critique"

    monkeypatch.setattr("services.chat_service._execute_gemma_critique_pipeline", fast_then_wait)
    caller_sleep = asyncio.create_task(ChatService.generate_photo_critique(req))
    await run1_ready.wait()
    caller_sleep.cancel()
    with pytest.raises(asyncio.CancelledError):
        await caller_sleep
    # Wait for shielded inner task to finish cleanly
    await asyncio.sleep(0.08)
    assert critique_status_manager.get(photo_id)["status"] == "completed"


def test_defect_13_peer_wait_succeeds_past_15s_without_timeout_or_gemma_downgrade(monkeypatch):
    """
    DEFECT-13 / TC-CRT-32 (Case 1 - Red/Green):
    When Gemma runs longer than 15s (simulated monotonic clock +25s),
    UniPerceptAdapter._acquire_model_for_request must wait cleanly without raising
    15s timeout RuntimeError, unload Gemma before loading UniPercept (zero 40GB dual residency),
    and leave gemma._peer_waiters == 0.
    """
    import threading
    import time
    import services.ai_factory as ai_factory
    import services.base_model as base_model_mod
    import services.unipercept_adapter as uni_module
    from services.base_model import GPU_LOCK
    from services.mlx_adapters import GemmaAdapter
    from services.unipercept_adapter import UniPerceptAdapter

    gemma = GemmaAdapter()
    gemma.model = MagicMock(name="Gemma12GB")
    gemma.processor = MagicMock(name="GemmaProc")
    gemma.active_requests = 1

    uni = UniPerceptAdapter()
    photo_id = "test_defect13_uni_waits_past_15s"
    critique_status_manager.reset(photo_id)

    real_monotonic = time.monotonic
    clock_offset = [0.0]
    monkeypatch.setattr(base_model_mod.time, "monotonic", lambda: real_monotonic() + clock_offset[0])
    monkeypatch.setattr(ai_factory, "_gemma_adapter", gemma)
    monkeypatch.setattr(uni_module, "_unipercept_adapter_instance", uni)

    dual_residency_seen = False

    def fake_uni_load():
        nonlocal dual_residency_seen
        if gemma.model is not None or gemma.processor is not None:
            dual_residency_seen = True
        uni.model = MagicMock(name="UniPercept28GB")
        uni.tokenizer = MagicMock(name="UniTokenizer")

    monkeypatch.setattr(uni, "_load_model_locked", fake_uni_load)

    gpu_held = threading.Event()
    release_gemma_signal = threading.Event()

    def hold_gemma_past_15s():
        with GPU_LOCK:
            gpu_held.set()
            release_gemma_signal.wait(timeout=2.0)
            clock_offset[0] = 25.0
        # Gap between GPU_LOCK release and _release_model_request (mirrors real Gemma lifecycle)
        time.sleep(0.05)
        gemma._release_model_request()

    gemma_thread = threading.Thread(target=hold_gemma_past_15s)
    gemma_thread.start()
    assert gpu_held.wait(timeout=2.0)

    def trigger_release():
        time.sleep(0.05)
        release_gemma_signal.set()

    releaser = threading.Thread(target=trigger_release)
    releaser.start()

    try:
        uni._acquire_model_for_request(photo_id)
        assert not dual_residency_seen, "40GB dual residency occurred during UniPercept load!"
        assert gemma.model is None and gemma.processor is None
        assert uni.model is not None
        assert gemma._peer_waiters == 0
    finally:
        if uni.active_requests > 0:
            uni._release_model_for_request(photo_id)
        uni.unload_model()
        gemma_thread.join(timeout=2.0)
        releaser.join(timeout=2.0)


def test_defect_13_gemma_waits_for_long_unipercept_without_500_error(monkeypatch):
    """
    DEFECT-13 / TC-CRT-32 (Case 2 - Red/Green):
    Reverse direction: when UniPercept runs >15s (simulated +25s monotonic advance),
    GemmaAdapter.generate_critique_summary and generate_perceptual_critique must wait cleanly,
    unload UniPercept, and complete without RuntimeError.
    """
    import threading
    import time
    import services.ai_factory as ai_factory
    import services.base_model as base_model_mod
    import services.unipercept_adapter as uni_module
    from services.base_model import GPU_LOCK
    from services.mlx_adapters import GemmaAdapter
    from services.unipercept_adapter import UniPerceptAdapter

    uni = UniPerceptAdapter()
    uni.model = MagicMock(name="UniPercept28GB")
    uni.tokenizer = MagicMock(name="UniTokenizer")
    uni.active_requests = 1

    gemma = GemmaAdapter()
    photo_id = "test_defect13_gemma_waits_past_15s"
    critique_status_manager.reset(photo_id)

    real_monotonic = time.monotonic
    clock_offset = [0.0]
    monkeypatch.setattr(base_model_mod.time, "monotonic", lambda: real_monotonic() + clock_offset[0])
    monkeypatch.setattr(ai_factory, "_gemma_adapter", gemma)
    monkeypatch.setattr(uni_module, "_unipercept_adapter_instance", uni)

    def fake_gemma_load():
        assert uni.model is None and uni.tokenizer is None
        gemma.model = MagicMock(name="Gemma12GB")
        proc = MagicMock(name="GemmaProc")
        proc.tokenizer.apply_chat_template.return_value = "<prompt>"
        gemma.processor = proc

    monkeypatch.setattr(gemma, "_load_model_locked", fake_gemma_load)

    def hold_uni_past_15s():
        with GPU_LOCK:
            time.sleep(0.04)
            clock_offset[0] = 25.0
        time.sleep(0.05)
        uni._release_model_for_request()

    uni_thread = threading.Thread(target=hold_uni_past_15s)
    uni_thread.start()

    try:
        with patch("mlx_vlm.generate", return_value=MagicMock(text="포트폴리오 총평 완료")), \
             patch("mlx_vlm.stream_generate", return_value=iter([MagicMock(text="한국어 비평 완료", is_draft=False)])):
            summary = gemma.generate_critique_summary([{"file_name": "a.jpg", "critique": "good"}])
            assert summary == "포트폴리오 총평 완료"

            # Re-arm UniPercept active >15s for generate_perceptual_critique
            uni.model = MagicMock(name="UniPercept28GB_2")
            uni.tokenizer = MagicMock(name="UniTokenizer_2")
            uni.active_requests = 1
            uni_thread2 = threading.Thread(target=hold_uni_past_15s)
            uni_thread2.start()
            try:
                perceptual = gemma.generate_perceptual_critique(
                    image_path="/fake/img.jpg",
                    perceptual_anchor="Sharp subject.",
                    photo_id=photo_id,
                )
                assert "한국어 비평 완료" in perceptual
            finally:
                uni_thread2.join(timeout=2.0)

        assert uni.model is None
        assert uni._peer_waiters == 0
    finally:
        uni_thread.join(timeout=2.0)
        gemma.unload_model()


def test_defect_13_cancel_while_waiting_on_busy_peer_or_gpu_lock_aborts_immediately_and_preserves_peer_cache(monkeypatch):
    """
    DEFECT-13 / TC-CRT-32 (Case 3 - Devil's Advocate):
    A: Peer holds GPU_LOCK + peer.lock (simulating slow _load_model_locked); cancelled waiter
       must raise CritiqueCancelledException in <0.5s and leave peer._peer_waiters == 0.
    B: Idle loaded Gemma (12GB keep-alive, pending_unload=False) while another thread holds GPU_LOCK;
       cancelled UniPercept waiter must raise CritiqueCancelledException without unloading Gemma or
       setting gemma.pending_unload = True.
    """
    import threading
    import time
    import services.ai_factory as ai_factory
    from services.base_model import GPU_LOCK, acquire_gpu_excluding_peer
    from services.mlx_adapters import GemmaAdapter

    # Case A: Peer holds GPU_LOCK + peer.lock for 1.2s
    gemma = GemmaAdapter()
    gemma.model = MagicMock(name="Gemma12GB")
    gemma.processor = MagicMock(name="GemmaProc")
    gemma.active_requests = 1
    monkeypatch.setattr(ai_factory, "_gemma_adapter", gemma)

    photo_a = "test_defect13_cancel_case_a"
    critique_status_manager.reset(photo_a)
    both_locks_held = threading.Event()
    release_locks = threading.Event()

    def hold_peer_and_gpu():
        with GPU_LOCK:
            with gemma.lock:
                both_locks_held.set()
                release_locks.wait(timeout=2.0)

    holder_a = threading.Thread(target=hold_peer_and_gpu)
    holder_a.start()
    assert both_locks_held.wait(timeout=2.0)

    waiter_a_errors = []

    def run_waiter_a():
        try:
            with acquire_gpu_excluding_peer(lambda: gemma, photo_id=photo_a):
                pass
        except Exception as err:
            waiter_a_errors.append(err)

    t0 = time.monotonic()
    waiter_a = threading.Thread(target=run_waiter_a)
    waiter_a.start()
    time.sleep(0.06)
    critique_status_manager.request_cancel(photo_a)
    waiter_a.join(timeout=0.5)
    elapsed_a = time.monotonic() - t0
    release_locks.set()
    holder_a.join(timeout=2.0)

    assert not waiter_a.is_alive(), "Waiter A blocked on peer.lock/GPU_LOCK past 0.5s after cancel!"
    assert elapsed_a < 0.5
    assert len(waiter_a_errors) == 1 and isinstance(waiter_a_errors[0], CritiqueCancelledException)
    assert gemma._peer_waiters == 0

    # Case B: Idle loaded Gemma keep-alive must NOT be evicted when cancelled waiter wakes on GPU_LOCK
    gemma.active_requests = 0
    gemma.pending_unload = False
    photo_b = "test_defect13_cancel_case_b"
    critique_status_manager.reset(photo_b)

    gpu_held_b = threading.Event()
    release_gpu_b = threading.Event()

    def hold_gpu_then_cancel_before_release():
        with GPU_LOCK:
            gpu_held_b.set()
            release_gpu_b.wait(timeout=2.0)
            critique_status_manager.request_cancel(photo_b)

    holder_b = threading.Thread(target=hold_gpu_then_cancel_before_release)
    holder_b.start()
    assert gpu_held_b.wait(timeout=2.0)

    waiter_b_errors = []

    def run_waiter_b():
        try:
            with acquire_gpu_excluding_peer(lambda: gemma, photo_id=photo_b):
                pass
        except Exception as err:
            waiter_b_errors.append(err)

    waiter_b = threading.Thread(target=run_waiter_b)
    waiter_b.start()
    time.sleep(0.08)
    release_gpu_b.set()
    waiter_b.join(timeout=2.0)
    holder_b.join(timeout=2.0)

    assert len(waiter_b_errors) == 1 and isinstance(waiter_b_errors[0], CritiqueCancelledException)
    assert gemma.model is not None, "Cancelled waiter evicted idle 12GB Gemma keep-alive!"
    assert gemma.pending_unload is False, "Cancelled waiter polluted gemma.pending_unload!"


def test_defect_13_peer_waiter_prevents_indexing_starvation_and_avoids_self_deadlock(monkeypatch):
    """
    DEFECT-13 / TC-CRT-32 (Case 4 - Red/Green):
    1. When Gemma Request 1 is active and UniPercept is waiting (_peer_waiters == 1),
       a new Gemma Request 2 on another thread yields at _wait_for_peer_handoff() so
       UniPercept acquires GPU before Request 2 re-acquires Gemma.
    2. Same-thread reentrant _acquire_model_request() never self-deadlocks even with _peer_waiters > 0.
    """
    import threading
    import time
    import services.ai_factory as ai_factory
    import services.unipercept_adapter as uni_module
    from services.mlx_adapters import GemmaAdapter
    from services.unipercept_adapter import UniPerceptAdapter

    gemma = GemmaAdapter()
    uni = UniPerceptAdapter()
    monkeypatch.setattr(ai_factory, "_gemma_adapter", gemma)
    monkeypatch.setattr(uni_module, "_unipercept_adapter_instance", uni)

    monkeypatch.setattr(
        gemma,
        "_load_model_locked",
        lambda: setattr(gemma, "model", MagicMock(name="Gemma12GB"))
        or setattr(gemma, "processor", MagicMock(name="GemmaProc")),
    )
    monkeypatch.setattr(
        uni,
        "_load_model_locked",
        lambda: setattr(uni, "model", MagicMock(name="UniPercept28GB"))
        or setattr(uni, "tokenizer", MagicMock(name="UniTokenizer")),
    )

    order = []
    uni_waiting = threading.Event()

    # Request 1 acquires Gemma (simulating active indexing worker)
    gemma._acquire_model_request()
    assert gemma.active_requests == 1

    # Same-thread reentrant acquire must NOT deadlock even when _peer_waiters > 0
    with gemma.lock:
        gemma._peer_waiters = 1
    gemma._acquire_model_request()
    assert gemma.active_requests == 2
    gemma._release_model_request()
    with gemma.lock:
        gemma._peer_waiters = 0
    assert gemma.active_requests == 1

    def run_unipercept():
        uni._acquire_model_for_request()
        order.append("uni_acquired")
        uni._release_model_for_request()

    uni_thread = threading.Thread(target=run_unipercept)
    gemma2_thread = None
    uni_thread.start()
    try:
        # Wait until UniPercept registers itself as a peer waiter on gemma
        for _ in range(50):
            if gemma._peer_waiters > 0:
                uni_waiting.set()
                break
            time.sleep(0.01)
        assert uni_waiting.is_set(), "UniPercept did not register _peer_waiters on busy Gemma"

        def run_gemma2():
            gemma._acquire_model_request()
            order.append("gemma2_acquired")
            gemma._release_model_request()

        gemma2_thread = threading.Thread(target=run_gemma2)
        gemma2_thread.start()
        time.sleep(0.08)
    finally:
        # Request 1 finishes -> UniPercept must go before Gemma Request 2
        if gemma.active_requests > 0:
            gemma._release_model_request()
        uni_thread.join(timeout=2.0)
        if gemma2_thread is not None:
            gemma2_thread.join(timeout=2.0)

    assert order == ["uni_acquired", "gemma2_acquired"], f"Starvation/wrong handoff order: {order}"
    assert gemma._peer_waiters == 0
    assert gemma.active_requests == 0
    assert uni.active_requests == 0
    gemma.unload_model()
    uni.unload_model()


def test_defect_13_explicit_timeout_still_raises_and_cleans_up_peer_waiters():
    """
    DEFECT-13 / TC-CRT-32 (Case 5 - Boundary):
    Explicit timeout_seconds (including 0.0) still raises RuntimeError promptly
    when peer remains active, without leaking peer._peer_waiters or polluting pending_unload.
    """
    import time
    from services.base_model import acquire_gpu_excluding_peer
    from services.mlx_adapters import GemmaAdapter

    gemma = GemmaAdapter()
    gemma.model = MagicMock(name="Gemma12GB")
    gemma.processor = MagicMock(name="GemmaProc")
    gemma.active_requests = 1
    gemma.pending_unload = False

    for timeout_val in (0.05, 0.0):
        started = time.monotonic()
        with pytest.raises(RuntimeError, match="Timed out waiting for peer model unload"):
            with acquire_gpu_excluding_peer(lambda: gemma, timeout_seconds=timeout_val):
                pass
        assert time.monotonic() - started < 0.5
        assert gemma._peer_waiters == 0
        assert gemma.pending_unload is False


def test_defect_13_gemma_prep_runs_outside_active_requests_and_unload_model_unblocks_if_peer_already_unloaded(monkeypatch):
    """
    DEFECT-13 / TC-CRT-32 (Case 6 - Boundary):
    1. _resolve_image_input inside generate_caption_and_tags, generate_deep_critique,
       and generate_perceptual_critique observes gemma.active_requests == 0.
    2. unload_model() unblocks in <0.5s if GPU_LOCK is held by a peer that already unloaded gemma.
    """
    import threading
    import time
    from PIL import Image
    import services.mlx_adapters as mlx_mod
    from services.base_model import GPU_LOCK
    from services.mlx_adapters import GemmaAdapter

    gemma = GemmaAdapter()
    observed_active_during_resolve = []
    fake_pil = Image.new("RGB", (4, 4))

    def spy_resolve(image_path):
        if isinstance(image_path, Image.Image):
            return image_path
        observed_active_during_resolve.append(gemma.active_requests)
        return fake_pil

    monkeypatch.setattr(mlx_mod, "_resolve_image_input", spy_resolve)
    monkeypatch.setattr(
        gemma,
        "_load_model_locked",
        lambda: setattr(gemma, "model", MagicMock(name="Gemma12GB"))
        or setattr(gemma, "processor", MagicMock(name="GemmaProc")),
    )
    monkeypatch.setattr(gemma, "_run_mlx_vlm_generation", lambda *a, **kw: '{"caption":"ok","tags":[],"aesthetic_tags":[]}')
    monkeypatch.setattr(gemma, "_run_mlx_vlm_stream_generation", lambda *a, **kw: "비평 생성 완료 결과 텍스트")

    gemma.generate_caption_and_tags("/fake/1.jpg")
    gemma.generate_deep_critique("/fake/2.jpg")
    gemma.generate_perceptual_critique("/fake/3.jpg", "anchor text")

    assert observed_active_during_resolve == [0, 0, 0], (
        f"_resolve_image_input ran while active_requests > 0: {observed_active_during_resolve}"
    )
    assert gemma.active_requests == 0

    # Part 2: unload_model() must exit in <0.5s once peer clears gemma while holding GPU_LOCK
    gemma.model = MagicMock(name="Gemma12GB")
    gemma.processor = MagicMock(name="GemmaProc")
    gpu_held = threading.Event()
    release_gpu = threading.Event()

    def peer_holds_gpu_after_unload():
        with GPU_LOCK:
            gpu_held.set()
            time.sleep(0.06)
            with gemma.lock:
                gemma.model = None
                gemma.processor = None
            release_gpu.wait(timeout=2.0)

    peer_thread = threading.Thread(target=peer_holds_gpu_after_unload)
    peer_thread.start()
    assert gpu_held.wait(timeout=2.0)

    t0 = time.monotonic()
    gemma.unload_model()
    elapsed = time.monotonic() - t0
    release_gpu.set()
    peer_thread.join(timeout=2.0)

    assert elapsed < 0.5, f"unload_model blocked {elapsed:.2f}s waiting on GPU_LOCK after peer unloaded!"


def test_tc_crt_33_defect_14_cache_cleanup_requires_gpu_lock(monkeypatch, tmp_path):
    """
    TC-CRT-33 / DEFECT-14 (Red -> Green):
    All MPS/MLX cache clearing in _clear_device_caches, _unload_critique_models,
    UniPerceptAdapter cleanup (_release_pixel_values, generate_full_ensemble_critique),
    and GemmaAdapter RuntimeError recovery paths must hold GPU_LOCK (and never invert
    adapter.lock -> GPU_LOCK per GOTCHA-04).
    """
    import threading
    from PIL import Image
    import services.base_model as base_mod
    import services.chat_service as chat_mod
    import services.mlx_adapters as mlx_mod
    import services.unipercept_adapter as uni_mod

    state = threading.local()

    def _held_list():
        held = getattr(state, "held", None)
        if held is None:
            held = []
            state.held = held
        return held

    class _TrackedRLock:
        def __init__(self, name: str):
            self.name = name
            self._lock = threading.RLock()

        def acquire(self, blocking: bool = True, timeout: float = -1):
            if self.name == "GPU_LOCK" and any(n.endswith(".lock") for n in _held_list()):
                raise AssertionError(f"GOTCHA-04 lock inversion: {_held_list()} -> GPU_LOCK")
            acquired = self._lock.acquire(blocking) if timeout < 0 else self._lock.acquire(blocking, timeout)
            if acquired:
                _held_list().append(self.name)
            return acquired

        def release(self):
            held = _held_list()
            if held and held[-1] == self.name:
                held.pop()
            elif self.name in held:
                held.remove(self.name)
            self._lock.release()

        def __enter__(self):
            self.acquire()
            return self

        def __exit__(self, exc_type, exc, tb):
            self.release()
            return False

        def _is_owned(self) -> bool:
            return self.depth > 0

        def _release_save(self):
            count = self.depth
            held = _held_list()
            for _ in range(count):
                if held and held[-1] == self.name:
                    held.pop()
                elif self.name in held:
                    held.remove(self.name)
            return self._lock._release_save()

        def _acquire_restore(self, state_tuple):
            self._lock._acquire_restore(state_tuple)
            count = state_tuple[0] if isinstance(state_tuple, tuple) else 1
            held = _held_list()
            for _ in range(count):
                held.append(self.name)

        @property
        def depth(self) -> int:
            return sum(1 for n in _held_list() if n == self.name)

    tracked_gpu = _TrackedRLock("GPU_LOCK")
    for mod in (base_mod, chat_mod, uni_mod, mlx_mod):
        monkeypatch.setattr(mod, "GPU_LOCK", tracked_gpu, raising=False)

    mps_events = []
    mlx_events = []
    main_tid = threading.get_ident()

    def _record_mps(synchronize: bool = False):
        if threading.get_ident() == main_tid:
            mps_events.append((tracked_gpu.depth > 0, synchronize))
        return True

    def _record_mlx():
        if threading.get_ident() == main_tid:
            mlx_events.append(tracked_gpu.depth > 0)
        return True

    for mod in (base_mod, chat_mod, uni_mod):
        monkeypatch.setattr(mod, "clear_mps_cache", _record_mps, raising=False)
    for mod in (base_mod, chat_mod, mlx_mod):
        monkeypatch.setattr(mod, "clear_mlx_cache", _record_mlx, raising=False)

    # 1. chat_service._clear_device_caches and _unload_critique_models
    uni_adapter = uni_mod.UniPerceptAdapter()
    uni_adapter.lock = _TrackedRLock("uni.lock")
    uni_adapter._state_cond = threading.Condition(uni_adapter.lock)
    gemma_adapter = mlx_mod.GemmaAdapter()
    gemma_adapter.lock = _TrackedRLock("gemma.lock")
    gemma_adapter._state_cond = threading.Condition(gemma_adapter.lock)

    monkeypatch.setattr(uni_mod, "get_unipercept_adapter", lambda: uni_adapter)
    monkeypatch.setattr(chat_mod, "get_gemma_adapter", lambda: gemma_adapter)

    chat_mod._clear_device_caches()
    chat_mod._unload_critique_models(force=True)
    assert mps_events and all(held for held, _ in mps_events), (
        f"clear_mps_cache called outside GPU_LOCK in chat_service: {mps_events}"
    )
    assert mlx_events and all(mlx_events), (
        f"clear_mlx_cache called outside GPU_LOCK in chat_service: {mlx_events}"
    )

    # 2. UniPerceptAdapter._release_pixel_values and generate_full_ensemble_critique finally
    mps_events.clear()
    uni_adapter._release_pixel_values(object())
    assert mps_events == [(True, False)], (
        f"_release_pixel_values must clear MPS under GPU_LOCK: {mps_events}"
    )

    mps_events.clear()
    uni_adapter.model = MagicMock(name="UniModel")
    uni_adapter.tokenizer = MagicMock(name="UniTok")
    monkeypatch.setattr(
        uni_adapter, "_load_model_locked",
        lambda **kw: setattr(uni_adapter, "model", MagicMock(name="UniModel"))
        or setattr(uni_adapter, "tokenizer", MagicMock(name="UniTok")),
    )
    monkeypatch.setattr(uni_adapter, "_safe_load_pil_image", lambda p: Image.new("RGB", (8, 8)))
    monkeypatch.setattr(uni_adapter, "_safe_prepare_pixel_values", lambda pil, **kw: object())
    monkeypatch.setattr(uni_adapter, "_extract_shared_visual_embeddings", lambda pv, **kw: object())
    monkeypatch.setattr(
        uni_adapter, "_run_ensemble_stages",
        lambda *a, **kw: (_ for _ in ()).throw(RuntimeError("ensemble boom")),
    )
    with pytest.raises(RuntimeError, match="ensemble boom"):
        uni_adapter.generate_full_ensemble_critique("/fake/img.jpg")
    assert len(mps_events) >= 2 and all(held for held, _ in mps_events), (
        f"generate_full_ensemble_critique finally cleared MPS outside GPU_LOCK: {mps_events}"
    )

    # 3. GemmaAdapter all 5 RuntimeError recovery paths
    img_file = tmp_path / "sample.jpg"
    Image.new("RGB", (16, 16), color="blue").save(str(img_file), format="JPEG")
    monkeypatch.setattr(
        gemma_adapter, "_load_model_locked",
        lambda: setattr(gemma_adapter, "model", MagicMock(name="GemmaModel"))
        or setattr(gemma_adapter, "processor", MagicMock(name="GemmaProc")),
    )
    monkeypatch.setattr(
        gemma_adapter, "_run_mlx_vlm_generation",
        MagicMock(side_effect=RuntimeError("MLX OOM gen")),
    )
    monkeypatch.setattr(
        gemma_adapter, "_run_mlx_vlm_stream_generation",
        MagicMock(side_effect=RuntimeError("MLX OOM stream")),
    )

    mlx_events.clear()
    with pytest.raises(RuntimeError, match="MLX OOM gen"):
        gemma_adapter.generate_caption_and_tags(str(img_file))
    with pytest.raises(RuntimeError, match="MLX OOM stream"):
        gemma_adapter.generate_deep_critique(str(img_file))
    with pytest.raises(RuntimeError, match="MLX OOM stream"):
        gemma_adapter.generate_perceptual_critique(str(img_file), "anchor")
    with pytest.raises(RuntimeError, match="MLX OOM gen"):
        gemma_adapter.generate_critique_summary([{"file_name": "a.jpg", "critique": "ok"}])
    fallback = gemma_adapter.format_and_structure_critique("This is a sufficiently long critique draft for polish.")
    assert "sufficiently long critique draft" in fallback

    assert len(mlx_events) == 5 and all(mlx_events), (
        f"GemmaAdapter RuntimeError recovery cleared MLX outside GPU_LOCK: {mlx_events}"
    )
    assert gemma_adapter.active_requests == 0
    assert uni_adapter.active_requests == 0


@pytest.mark.asyncio
async def test_defect_19_delete_critique_cancels_active_task_unloads_and_blocks_hijack(
    db_session, monkeypatch
):
    """
    DEFECT-19 / TC-CRT-48 (Backend Case 1 - Red/Green):
    1. DELETE /api/chat/critique/{photo_id} while a critique task is active cancels & pops
       _critique_tasks[photo_id], unloads active models, clears status to idle, and prevents
       a subsequent POST /api/chat/critique from hijacking the old cancelled task.
    2. Deleting an idle photo's stored critique must NOT trigger unnecessary Gemma keep-alive unload.
    """
    import asyncio
    from contextlib import contextmanager
    import services.chat_service as cs
    from api.chat import delete_photo_critique

    @contextmanager
    def mock_session_scope():
        yield db_session

    monkeypatch.setattr("services.chat_service.SessionLocal", mock_session_scope)

    active_id = "def19_active_delete"
    idle_id = "def19_idle_delete"
    for pid in (active_id, idle_id):
        db_session.add(
            models.Image(
                id=pid,
                parent_dir="/photos/a",
                file_name=f"{pid}.jpg",
                file_path=f"/photos/a/{pid}.jpg",
                file_size=1024,
                file_mtime=1.0,
                mime_type="image/jpeg",
            )
        )
    db_session.add(
        models.AIAnalysis(image_id=idle_id, critique="Saved idle critique")
    )
    db_session.commit()

    monkeypatch.setattr(
        "services.chat_service._get_photo_and_metadata",
        lambda pid: (f"/photos/a/{pid}.jpg", {}),
    )

    unload_calls = []
    mock_gemma = MagicMock()
    mock_gemma.active_requests = 0
    mock_gemma.unload_model.side_effect = lambda: unload_calls.append("gemma")
    monkeypatch.setattr("services.chat_service.get_gemma_adapter", lambda: mock_gemma)

    mock_uni = MagicMock()
    mock_uni.active_requests = 0
    mock_uni.unload_model.side_effect = lambda: unload_calls.append("unipercept")
    monkeypatch.setattr("services.unipercept_adapter.get_unipercept_adapter", lambda: mock_uni)

    # 1. Idle critique delete must NOT unload Gemma keep-alive
    delete_photo_critique(idle_id, db=db_session)
    assert unload_calls == [], f"Idle delete unexpectedly unloaded models: {unload_calls}"
    assert db_session.query(models.AIAnalysis).filter_by(image_id=idle_id).first().critique is None

    # 2. Active critique delete cancels task, pops _critique_tasks, unloads, and blocks re-request hijack
    run_counter = {"count": 0}
    run1_started = asyncio.Event()
    release_run1 = asyncio.Event()

    async def controllable_pipeline(file_path, meta_data, photo_id, run_id=None, **kwargs):
        run_counter["count"] += 1
        current = run_counter["count"]
        if current == 1:
            run1_started.set()
            await release_run1.wait()
            return "Old run should be cancelled", None, None
        return "Fresh run 2 critique", None, None

    monkeypatch.setattr("services.chat_service._execute_gemma_critique_pipeline", controllable_pipeline)

    req = schemas.CritiqueRequest(photo_id=active_id, engine="gemma4")
    first_caller = asyncio.create_task(ChatService.generate_photo_critique(req))
    await asyncio.wait_for(run1_started.wait(), timeout=2.0)

    with cs._critique_tasks_lock:
        assert active_id in cs._critique_tasks

    # Delete while active task is running
    await asyncio.to_thread(delete_photo_critique, active_id, db_session)

    with cs._critique_tasks_lock:
        assert active_id not in cs._critique_tasks, "_critique_tasks retained stale task after delete"
    assert "gemma" in unload_calls, f"Active delete skipped model unload: {unload_calls}"
    assert critique_status_manager.get(active_id)["status"] == "idle"

    # Subsequent POST must start a fresh task rather than hijacking the deleted/cancelled run 1 task
    second_result = await ChatService.generate_photo_critique(req)
    assert second_result["status"] == "completed"
    assert second_result["critique"] == "Fresh run 2 critique"

    release_run1.set()
    first_result = await first_caller
    assert first_result["status"] == "cancelled"


@pytest.mark.asyncio
async def test_defect_19_save_critique_after_delete_does_not_resurrect_zombie_db_row(
    db_session, monkeypatch
):
    """
    DEFECT-19 / TC-CRT-48 (Backend Case 2 - Red/Green):
    If an active worker reaches _save_critique_to_db while DELETE /api/chat/critique/{photo_id}
    executes concurrently, the stale worker must not resurrect a zombie critique in SQLite.
    """
    import asyncio
    import threading
    from contextlib import contextmanager
    import services.chat_service as cs
    from api.chat import delete_photo_critique
    from services.critique_db_helpers import save_critique_with_session

    @contextmanager
    def mock_session_scope():
        yield db_session

    monkeypatch.setattr("services.chat_service.SessionLocal", mock_session_scope)

    photo_id = "def19_zombie_save"
    db_session.add(
        models.Image(
            id=photo_id,
            parent_dir="/photos/a",
            file_name=f"{photo_id}.jpg",
            file_path=f"/photos/a/{photo_id}.jpg",
            file_size=1024,
            file_mtime=1.0,
            mime_type="image/jpeg",
        )
    )
    db_session.commit()

    monkeypatch.setattr(
        "services.chat_service._get_photo_and_metadata",
        lambda pid: (f"/photos/a/{pid}.jpg", {}),
    )
    mock_gemma = MagicMock()
    mock_gemma.active_requests = 0
    monkeypatch.setattr("services.chat_service.get_gemma_adapter", lambda: mock_gemma)
    mock_uni = MagicMock()
    mock_uni.active_requests = 0
    monkeypatch.setattr("services.unipercept_adapter.get_unipercept_adapter", lambda: mock_uni)

    async def fast_pipeline(file_path, meta_data, pid, run_id=None, **kwargs):
        return "NEW_ZOMBIE_CRITIQUE", None, None

    monkeypatch.setattr("services.chat_service._execute_gemma_critique_pipeline", fast_pipeline)

    entered_save = threading.Event()
    release_save = threading.Event()
    orig_save = cs._save_critique_to_db

    def gated_save(*args, **kwargs):
        entered_save.set()
        assert release_save.wait(timeout=3.0), "Timed out waiting to resume _save_critique_to_db"
        return orig_save(*args, **kwargs)

    monkeypatch.setattr("services.chat_service._save_critique_to_db", gated_save)

    caller = asyncio.create_task(
        ChatService.generate_photo_critique(schemas.CritiqueRequest(photo_id=photo_id, engine="gemma4"))
    )
    assert await asyncio.to_thread(entered_save.wait, 3.0)

    # Delete runs before gated_save proceeds to DB write/commit
    delete_task = asyncio.create_task(asyncio.to_thread(delete_photo_critique, photo_id, db_session))
    await asyncio.sleep(0.05)
    release_save.set()

    await delete_task
    caller_result = await caller

    assert caller_result["status"] == "cancelled"
    ai_row = db_session.query(models.AIAnalysis).filter_by(image_id=photo_id).first()
    assert ai_row is None or ai_row.critique is None, (
        f"Zombie critique resurrected in DB after delete: {ai_row.critique if ai_row else None}"
    )
    assert critique_status_manager.get(photo_id)["status"] == "idle"


@pytest.mark.asyncio
async def test_defect_19_folder_deletion_cancels_active_critique_unloads_and_preserves_other_folder(
    db_session, monkeypatch
):
    """
    DEFECT-19 / TC-CRT-48 (Backend Case 3 - Red/Green):
    Deleting a folder with an active critique cancels & unloads it, blocks zombie DB resurrection,
    preserves active critiques in unrelated folders, and skips unload for idle-only folders.
    """
    import asyncio
    import threading
    from contextlib import contextmanager
    import services.chat_service as cs
    from services.indexing_service import remove_folder_data

    @contextmanager
    def mock_session_scope():
        yield db_session

    monkeypatch.setattr("services.chat_service.SessionLocal", mock_session_scope)

    folder_a = "/photos/folder_a"
    folder_b = "/photos/folder_b"
    photo_a = "def19_folder_a_photo"
    photo_b = "def19_folder_b_photo"
    photo_idle = "def19_folder_idle_photo"
    folder_idle = "/photos/folder_idle"

    db_session.add_all([
        models.IndexedFolder(path=folder_a),
        models.IndexedFolder(path=folder_b),
        models.IndexedFolder(path=folder_idle),
        models.Image(
            id=photo_a, parent_dir=folder_a, file_name="a.jpg", file_path=f"{folder_a}/a.jpg",
            file_size=100, file_mtime=1.0, mime_type="image/jpeg",
        ),
        models.Image(
            id=photo_b, parent_dir=folder_b, file_name="b.jpg", file_path=f"{folder_b}/b.jpg",
            file_size=100, file_mtime=1.0, mime_type="image/jpeg",
        ),
        models.Image(
            id=photo_idle, parent_dir=folder_idle, file_name="idle.jpg", file_path=f"{folder_idle}/idle.jpg",
            file_size=100, file_mtime=1.0, mime_type="image/jpeg",
        ),
    ])
    db_session.commit()

    monkeypatch.setattr(
        "services.chat_service._get_photo_and_metadata",
        lambda pid: (f"/photos/{pid}.jpg", {}),
    )
    unload_calls = []
    mock_gemma = MagicMock()
    mock_gemma.active_requests = 0
    mock_gemma.unload_model.side_effect = lambda: unload_calls.append("gemma")
    monkeypatch.setattr("services.chat_service.get_gemma_adapter", lambda: mock_gemma)
    mock_uni = MagicMock()
    mock_uni.active_requests = 0
    mock_uni.unload_model.side_effect = lambda: unload_calls.append("unipercept")
    monkeypatch.setattr("services.unipercept_adapter.get_unipercept_adapter", lambda: mock_uni)

    # 1. Idle folder deletion must not unload Gemma keep-alive
    remove_folder_data(folder_idle, db=db_session)
    assert unload_calls == []

    # 2. Active critique in folder_a and folder_b simultaneously
    entered_save_a = threading.Event()
    release_save_a = threading.Event()
    orig_save = cs._save_critique_to_db

    def gated_save(photo_id, *args, **kwargs):
        if photo_id == photo_a:
            entered_save_a.set()
            assert release_save_a.wait(timeout=3.0)
        return orig_save(photo_id, *args, **kwargs)

    monkeypatch.setattr("services.chat_service._save_critique_to_db", gated_save)

    b_started = asyncio.Event()
    release_b = asyncio.Event()

    async def pipeline_router(file_path, meta_data, pid, run_id=None, **kwargs):
        if pid == photo_a:
            return "ZOMBIE_FOLDER_A_CRITIQUE", None, None
        b_started.set()
        await release_b.wait()
        return "VALID_FOLDER_B_CRITIQUE", None, None

    monkeypatch.setattr("services.chat_service._execute_gemma_critique_pipeline", pipeline_router)

    caller_a = asyncio.create_task(
        ChatService.generate_photo_critique(schemas.CritiqueRequest(photo_id=photo_a, engine="gemma4"))
    )
    caller_b = asyncio.create_task(
        ChatService.generate_photo_critique(schemas.CritiqueRequest(photo_id=photo_b, engine="gemma4"))
    )
    assert await asyncio.to_thread(entered_save_a.wait, 3.0)
    await asyncio.wait_for(b_started.wait(), timeout=2.0)

    # Delete folder_a while photo_a is saving and photo_b is running
    del_task = asyncio.create_task(asyncio.to_thread(remove_folder_data, folder_a, db_session))
    await asyncio.sleep(0.05)
    release_save_a.set()

    await del_task
    res_a = await caller_a

    assert res_a["status"] == "cancelled"
    assert "gemma" in unload_calls, f"Folder deletion with active critique skipped unload: {unload_calls}"
    with cs._critique_tasks_lock:
        assert photo_a not in cs._critique_tasks
        assert photo_b in cs._critique_tasks, "Unrelated folder_b task was cancelled!"

    assert db_session.query(models.Image).filter_by(id=photo_a).first() is None
    assert db_session.query(models.AIAnalysis).filter_by(image_id=photo_a).first() is None
    assert critique_status_manager.get(photo_a)["status"] == "idle"

    # Folder B completes normally
    release_b.set()
    res_b = await caller_b
    assert res_b["status"] == "completed"
    assert res_b["critique"] == "VALID_FOLDER_B_CRITIQUE"
    assert db_session.query(models.AIAnalysis).filter_by(image_id=photo_b).first().critique == "VALID_FOLDER_B_CRITIQUE"


def test_refactor_19_rwlock_read_to_write_upgrade_raises_and_aborted_write_wakes_readers():
    """
    REFACTOR-19:
    1. Same-thread Read -> Write upgrade raises RuntimeError instead of self-deadlocking.
    2. Reentrant Write -> Read -> Write remains allowed.
    3. If a waiting writer fails out of _cond.wait(), finally wakes blocked readers (no starvation).
    """
    import threading
    from services.critique_db_helpers import _CritiqueMutationRWLock

    rwlock = _CritiqueMutationRWLock()

    # 1. Same-thread read -> write upgrade must raise RuntimeError
    rwlock.acquire_read()
    try:
        with pytest.raises(RuntimeError, match="upgrade"):
            rwlock.acquire_write()
    finally:
        rwlock.release_read()

    # Lock must remain usable after rejected upgrade
    rwlock.acquire_write()
    rwlock.acquire_read()
    rwlock.acquire_write()
    rwlock.release_write()
    rwlock.release_read()
    rwlock.release_write()

    # 3. Interrupted writer wait must notify blocked readers even while initial reader remains active
    rw_starve = _CritiqueMutationRWLock()
    writer_entered_wait = threading.Event()
    reader_entered_wait = threading.Event()
    reader_acquired = threading.Event()
    writer_error = []
    writer_tid_box = {}
    orig_cond_wait = rw_starve._cond.wait

    def instrumented_wait(timeout=None):
        tid = threading.get_ident()
        if tid == writer_tid_box.get("tid"):
            writer_entered_wait.set()
            orig_cond_wait(timeout=timeout)
            raise RuntimeError("simulated writer wait interrupt")
        reader_entered_wait.set()
        return orig_cond_wait(timeout=timeout)

    rw_starve._cond.wait = instrumented_wait

    def writer_worker():
        writer_tid_box["tid"] = threading.get_ident()
        try:
            rw_starve.acquire_write()
        except RuntimeError as err:
            writer_error.append(str(err))

    def reader_worker():
        rw_starve.acquire_read()
        try:
            reader_acquired.set()
        finally:
            rw_starve.release_read()

    # Main thread holds read lock so writer blocks in _cond.wait()
    rw_starve.acquire_read()
    try:
        t_writer = threading.Thread(target=writer_worker)
        t_writer.start()
        assert writer_entered_wait.wait(timeout=2.0)

        t_reader = threading.Thread(target=reader_worker)
        t_reader.start()
        assert reader_entered_wait.wait(timeout=2.0)

        # Wake writer so its wait() raises RuntimeError; finally must wake t_reader
        with rw_starve._cond:
            rw_starve._cond.notify_all()

        t_writer.join(timeout=2.0)
        assert writer_error == ["simulated writer wait interrupt"]
        assert reader_acquired.wait(timeout=2.0), "Blocked reader starved after writer wait aborted!"
        t_reader.join(timeout=2.0)
    finally:
        rw_starve.release_read()


def test_refactor_19_photo_critique_mutation_lock_releases_entry_on_acquire_error(monkeypatch):
    """
    REFACTOR-19:
    If photo_lock.acquire() raises inside photo_critique_mutation_lock,
    _release_photo_lock_entry must still run so _photo_locks does not leak refcounts.
    """
    import services.critique_db_helpers as db_helpers

    photo_id = "ref19_acquire_fail"
    assert photo_id not in db_helpers._photo_locks

    class FailingAcquireLock:
        def __init__(self):
            self.release_called = False

        def acquire(self):
            raise RuntimeError("lock acquire interrupted")

        def release(self):
            self.release_called = True

    failing_lock = FailingAcquireLock()
    with db_helpers._photo_locks_guard:
        db_helpers._photo_locks[photo_id] = (failing_lock, 1)

    monkeypatch.setattr(
        db_helpers,
        "_acquire_photo_lock_entry",
        lambda pid: failing_lock,
    )

    try:
        with pytest.raises(RuntimeError, match="lock acquire interrupted"):
            with db_helpers.photo_critique_mutation_lock(photo_id):
                pass
        assert failing_lock.release_called is False
        assert photo_id not in db_helpers._photo_locks
    finally:
        with db_helpers._photo_locks_guard:
            db_helpers._photo_locks.pop(photo_id, None)


@pytest.mark.asyncio
async def test_refactor_19_delete_critique_db_exception_still_unloads_active_models(
    client, db_session, monkeypatch
):
    """
    REFACTOR-19:
    Even if PhotoRepository.delete_critique raises during ChatService.delete_critique or
    DELETE /api/chat/critique/{id}, active critique models must still be unloaded in finally.
    """
    import asyncio
    from contextlib import contextmanager
    import services.chat_service as cs
    from repositories.photo_repository import PhotoRepository

    @contextmanager
    def mock_session_scope():
        yield db_session

    monkeypatch.setattr("services.chat_service.SessionLocal", mock_session_scope)

    photo_active = "ref19_del_err_active"
    photo_idle = "ref19_del_err_idle"
    for pid in (photo_active, photo_idle):
        db_session.add(
            models.Image(
                id=pid,
                parent_dir="/photos/ref19",
                file_name=f"{pid}.jpg",
                file_path=f"/photos/ref19/{pid}.jpg",
                file_size=1024,
                file_mtime=1.0,
                mime_type="image/jpeg",
            )
        )
    db_session.commit()

    monkeypatch.setattr(
        "services.chat_service._get_photo_and_metadata",
        lambda pid: (f"/photos/ref19/{pid}.jpg", {}),
    )
    unload_calls = []
    mock_gemma = MagicMock()
    mock_gemma.active_requests = 0
    mock_gemma.unload_model.side_effect = lambda: unload_calls.append("gemma")
    monkeypatch.setattr("services.chat_service.get_gemma_adapter", lambda: mock_gemma)
    mock_uni = MagicMock()
    mock_uni.active_requests = 0
    monkeypatch.setattr("services.unipercept_adapter.get_unipercept_adapter", lambda: mock_uni)

    monkeypatch.setattr(
        PhotoRepository,
        "delete_critique",
        lambda self, pid: (_ for _ in ()).throw(RuntimeError("sqlite commit failed")),
    )

    # 1. Idle photo DB error must NOT unload Gemma keep-alive
    with pytest.raises(RuntimeError, match="sqlite commit failed"):
        ChatService.delete_critique(photo_idle, db_session)
    assert unload_calls == []

    # 2. Active critique DB error via DELETE /api/chat/critique/{id} must still unload models
    started = asyncio.Event()
    release = asyncio.Event()

    async def slow_pipeline(*args, **kwargs):
        started.set()
        await release.wait()
        return "Should be cancelled", None, None

    monkeypatch.setattr("services.chat_service._execute_gemma_critique_pipeline", slow_pipeline)

    task = asyncio.create_task(
        ChatService.generate_photo_critique(schemas.CritiqueRequest(photo_id=photo_active, engine="gemma4"))
    )
    await asyncio.wait_for(started.wait(), timeout=2.0)

    with pytest.raises(RuntimeError, match="sqlite commit failed"):
        await asyncio.to_thread(client.delete, f"/api/chat/critique/{photo_active}")

    assert "gemma" in unload_calls, f"Model unload skipped on DB exception: {unload_calls}"
    with cs._critique_tasks_lock:
        assert photo_active not in cs._critique_tasks

    release.set()
    res = await task
    assert res["status"] == "cancelled"


def test_refactor_20_gc_collect_precedes_cache_clear_in_mlx_and_chat_service(monkeypatch):
    """
    REFACTOR-20 (Red -> Green):
    _clear_mlx_cache_locked() and _clear_device_caches() must run gc.collect()
    strictly BEFORE clear_mps_cache/clear_mlx_cache (even when clear_mlx_cache returns False).
    """
    import services.chat_service as chat_mod
    import services.mlx_adapters as mlx_mod

    events: list[str] = []
    monkeypatch.setattr(mlx_mod.gc, "collect", lambda: events.append("gc.collect") or 0)
    monkeypatch.setattr(chat_mod.gc, "collect", lambda: events.append("gc.collect") or 0)
    monkeypatch.setattr(mlx_mod, "clear_mlx_cache", lambda: events.append("clear_mlx_cache") or False)
    monkeypatch.setattr(chat_mod, "clear_mlx_cache", lambda: events.append("clear_mlx_cache") or False)
    monkeypatch.setattr(
        chat_mod,
        "clear_mps_cache",
        lambda synchronize=False: events.append(f"clear_mps_cache(sync={synchronize})") or True,
    )

    mlx_mod._clear_mlx_cache_locked()
    assert events == ["gc.collect", "clear_mlx_cache"]

    events.clear()
    chat_mod._clear_device_caches()
    assert events == ["gc.collect", "clear_mps_cache(sync=True)", "clear_mlx_cache"]


def test_refactor_20_gemma_oom_runtime_error_clears_exception_frames(monkeypatch, tmp_path):
    """
    REFACTOR-20 (Red -> Green):
    All 5 GemmaAdapter MLX OOM RuntimeError branches must clear exception traceback frames
    and run gc.collect() before clear_mlx_cache() under GPU_LOCK.
    """
    import gc
    import weakref
    from PIL import Image
    import services.mlx_adapters as mlx_mod

    img_file = tmp_path / "oom_sample.jpg"
    Image.new("RGB", (16, 16), color="green").save(str(img_file), format="JPEG")

    gemma_adapter = mlx_mod.GemmaAdapter()
    monkeypatch.setattr(
        gemma_adapter,
        "_load_model_locked",
        lambda: setattr(gemma_adapter, "model", MagicMock(name="GemmaModel"))
        or setattr(gemma_adapter, "processor", MagicMock(name="GemmaProc")),
    )

    events: list[str] = []
    pinned_refs: list[weakref.ref] = []
    orig_clear_frames = mlx_mod.clear_exception_frames
    orig_gc_collect = gc.collect

    class _CyclicPayload:
        def __init__(self, tag: str):
            self.tag = tag
            self.cycle = self

    def spy_clear_frames(err):
        events.append("clear_exception_frames")
        return orig_clear_frames(err)

    def spy_gc_collect():
        events.append("gc.collect")
        return orig_gc_collect()

    monkeypatch.setattr(mlx_mod, "clear_exception_frames", spy_clear_frames)
    monkeypatch.setattr(mlx_mod.gc, "collect", spy_gc_collect)
    monkeypatch.setattr(mlx_mod, "clear_mlx_cache", lambda: events.append("clear_mlx_cache") or True)

    def failing_gen(*args, **kwargs):
        local_payload = _CyclicPayload("gen")
        pinned_refs.append(weakref.ref(local_payload))
        raise RuntimeError("MLX OOM gen")

    def failing_stream(*args, **kwargs):
        local_payload = _CyclicPayload("stream")
        pinned_refs.append(weakref.ref(local_payload))
        raise RuntimeError("MLX OOM stream")

    monkeypatch.setattr(gemma_adapter, "_run_mlx_vlm_generation", failing_gen)
    monkeypatch.setattr(gemma_adapter, "_run_mlx_vlm_stream_generation", failing_stream)

    for invoker in (
        lambda: gemma_adapter.generate_caption_and_tags(str(img_file)),
        lambda: gemma_adapter.generate_deep_critique(str(img_file)),
        lambda: gemma_adapter.generate_perceptual_critique(str(img_file), "anchor"),
        lambda: gemma_adapter.generate_critique_summary([{"file_name": "a.jpg", "critique": "ok"}]),
    ):
        events.clear()
        with pytest.raises(RuntimeError, match="MLX OOM"):
            invoker()
        assert events == ["clear_exception_frames", "gc.collect", "clear_mlx_cache"]

    events.clear()
    fallback = gemma_adapter.format_and_structure_critique("This is a sufficiently long critique draft for polish.")
    assert "sufficiently long critique draft" in fallback
    assert events == ["clear_exception_frames", "gc.collect", "clear_mlx_cache"]
    assert pinned_refs[-1]() is None
    assert gemma_adapter.active_requests == 0




