from contextlib import contextmanager
import gc
import time
import logging
import threading
from typing import Any, Callable, Optional

logger = logging.getLogger("focal_node.base_model")

# Global lock to prevent MLX and PyTorch MPS from crashing due to concurrent GPU access
GPU_LOCK = threading.RLock()


def clear_mps_cache(synchronize: bool = False) -> bool:
    """Safely clear PyTorch MPS cache only when an MPS backend device is available."""
    try:
        import torch
    except Exception as import_err:
        logger.debug("PyTorch import skipped during MPS cache clear: %s", import_err)
        return False

    mps_backend = getattr(getattr(torch, "backends", None), "mps", None)
    is_available_fn = getattr(mps_backend, "is_available", None)
    if not callable(is_available_fn) or not is_available_fn():
        return False

    mps_module = getattr(torch, "mps", None)
    if mps_module is None:
        return False

    try:
        sync_fn = getattr(mps_module, "synchronize", None)
        if synchronize and callable(sync_fn):
            sync_fn()
        empty_cache_fn = getattr(mps_module, "empty_cache", None)
        if callable(empty_cache_fn):
            empty_cache_fn()
            return True
    except Exception as mps_err:
        logger.debug("torch.mps memory clearing failed: %s", mps_err)
    return False


def clear_mlx_cache() -> bool:
    """Safely clear MLX cache when Metal is available, suppressing headless runtime errors."""
    try:
        import mlx.core as mx
        clear_fn = getattr(mx, "clear_cache", None)
        if callable(clear_fn):
            clear_fn()
            return True
    except Exception as mlx_err:
        logger.debug("mx.clear_cache failed or mlx unavailable: %s", mlx_err)
    return False


class BaseKeepAliveModel:
    """
    Base class for AI model adapters requiring lazy loading, 
    active request tracking, and automatic keep-alive unloading (default 60s timeout).
    """

    def __init__(self, model_name: str, keep_alive_timeout: float = 60.0):
        self.model_name = model_name
        self.keep_alive_timeout = keep_alive_timeout

        self.model: Optional[Any] = None
        self.processor: Optional[Any] = None
        self.tokenizer: Optional[Any] = None

        self.last_used_time: float = 0.0
        self.active_requests: int = 0
        self.pending_unload: bool = False
        self.lock = threading.RLock()
        self.timer_thread: Optional[threading.Thread] = None
        self.timer_active: bool = False

    def touch_used(self):
        """Updates last used timestamp and ensures keep-alive timer is running."""
        with self.lock:
            self.last_used_time = time.time()
            self._start_keep_alive_timer_locked()

    def _start_keep_alive_timer_locked(self):
        if self.keep_alive_timeout <= 0:
            return
        if not self.timer_active:
            self.timer_active = True
            self.timer_thread = threading.Thread(target=self._keep_alive_loop, daemon=True)
            self.timer_thread.start()

    def _has_loaded_components_locked(self) -> bool:
        """Returns True if any model, processor, or tokenizer component remains in memory."""
        return (
            self.model is not None
            or self.processor is not None
            or self.tokenizer is not None
        )

    def _keep_alive_loop(self):
        while True:
            time.sleep(5)
            with self.lock:
                if self.active_requests > 0:
                    continue
                if not self._has_loaded_components_locked():
                    self.timer_active = False
                    break
                elapsed = time.time() - self.last_used_time
                if elapsed < self.keep_alive_timeout:
                    continue

            with GPU_LOCK:
                with self.lock:
                    if self.active_requests == 0 and self._has_loaded_components_locked():
                        elapsed = time.time() - self.last_used_time
                        if elapsed >= self.keep_alive_timeout:
                            print(f"[{self.model_name}] Keep-alive timeout reached ({self.keep_alive_timeout}s). Unloading model...", flush=True)
                            self._unload_model_locked()
                            break
                    elif not self._has_loaded_components_locked():
                        self.timer_active = False
                        break

    def _unload_model_locked(self):
        """Internal locked method to clear references and trigger memory garbage collection."""
        self._on_unload()

        self.model = None
        self.processor = None
        self.tokenizer = None
        self.timer_active = False
        self.pending_unload = False

        gc.collect()
        clear_mps_cache(synchronize=True)

        gc.collect()
        clear_mlx_cache()

    def _on_unload(self):
        """Override in subclass for custom unload steps if necessary."""
        pass

    def _defer_or_skip_unload_locked(self) -> bool:
        """Marks unload pending if requests are active; returns True if immediate unload must skip."""
        if not self._has_loaded_components_locked():
            self.pending_unload = False
            return True
        if self.active_requests > 0:
            self.pending_unload = True
            print(
                f"[{self.model_name}] Deferring unload while {self.active_requests} request(s) remain active.",
                flush=True,
            )
            return True
        return False

    def unload_model(self):
        """Explicitly unload model from memory, deferring safely while active requests run."""
        with self.lock:
            if self._defer_or_skip_unload_locked():
                return

        with GPU_LOCK:
            with self.lock:
                if self._defer_or_skip_unload_locked():
                    return
                print(f"[{self.model_name}] Explicitly unloading model to free memory...", flush=True)
                self._unload_model_locked()
                print(f"[{self.model_name}] Model explicitly unloaded.", flush=True)


def unload_peer_model_if_idle(peer_adapter: Optional[BaseKeepAliveModel]) -> bool:
    """Unloads loaded peer adapter under GPU_LOCK when idle; defers if peer has active requests."""
    if peer_adapter is None:
        return True
    with peer_adapter.lock:
        if not peer_adapter._has_loaded_components_locked():
            return True
        if peer_adapter.active_requests > 0:
            peer_adapter.pending_unload = True
            return False
        peer_adapter._unload_model_locked()
        return True


@contextmanager
def acquire_gpu_excluding_peer(
    peer_getter: Callable[[], Optional[BaseKeepAliveModel]],
    photo_id: Optional[str] = None,
    run_id: Optional[int] = None,
    timeout_seconds: float = 15.0,
):
    """Acquires GPU_LOCK only after any loaded peer heavy model is cleanly unloaded."""
    deadline = time.monotonic() + timeout_seconds
    while True:
        if photo_id:
            from services.critique_status import critique_status_manager

            critique_status_manager.check_cancelled(photo_id, run_id=run_id)
        GPU_LOCK.acquire()
        try:
            if unload_peer_model_if_idle(peer_getter()):
                break
        except Exception:
            GPU_LOCK.release()
            raise
        GPU_LOCK.release()
        if time.monotonic() >= deadline:
            raise RuntimeError("Timed out waiting for peer model unload before acquiring GPU_LOCK.")
        time.sleep(0.01)

    try:
        yield
    finally:
        GPU_LOCK.release()
