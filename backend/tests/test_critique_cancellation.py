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
    Verifies that generate_full_ensemble_critique guarantees self.unload_model() in its own
    outermost finally block and cleans up _cached_weight_tensor and submodule references.
    """
    from services.unipercept_adapter import UniPerceptAdapter

    photo_id = "test_defect02_ensemble_finally"
    critique_status_manager.reset(photo_id)
    adapter = UniPerceptAdapter()

    dummy_model = MagicMock(name="UniPercept28GB")
    dummy_model.language_model = MagicMock()
    dummy_model.vision_model = MagicMock()
    dummy_model.mlp1 = MagicMock()
    adapter.model = dummy_model
    adapter._cached_weight_tensor = "cached_mps_tensor"
    adapter._cached_preferential_ids = [1, 2, 3]

    monkeypatch.setattr(adapter, "compute_official_vr_score", lambda pv, desc, **kw: 85.0)
    monkeypatch.setattr(adapter, "_load_pil_image", lambda path: None)
    monkeypatch.setattr(adapter, "_prepare_pixel_values", lambda pil_img, **kw: None)
    monkeypatch.setattr(adapter, "_run_single_vqa_domain_inference", lambda *a, **kw: "Valid English anchor.")

    res = adapter.generate_full_ensemble_critique("/fake/img.jpg", photo_id=photo_id)
    assert res["critique"] == "Valid English anchor."
    assert adapter.model is None, "generate_full_ensemble_critique did not unload model in finally!"
    assert adapter._cached_weight_tensor is None
    assert adapter._cached_preferential_ids is None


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

    def cancel_inside_generate(*args, **kwargs):
        critique_status_manager.request_cancel(photo_id)
        critique_status_manager.check_cancelled(photo_id)
        return MagicMock(text="unreachable")

    with patch("mlx_vlm.generate", side_effect=cancel_inside_generate):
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






