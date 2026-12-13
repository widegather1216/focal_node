from contextlib import contextmanager
import gc
import time
import logging
import threading
from typing import Any, Callable, Optional

logger = logging.getLogger("focal_node.base_model")

# Global lock to prevent MLX and PyTorch MPS from crashing due to concurrent GPU access
GPU_LOCK = threading.RLock()
DEFAULT_GPU_POLL_SLICE_SEC = 0.05


def _acquire_lock_slice(lock_obj: Any, timeout: float) -> bool:
    """Attempts to acquire an RLock or Condition within timeout without indefinite blocking."""
    try:
        return bool(lock_obj.acquire(timeout=timeout))
    except TypeError:
        return bool(lock_obj.acquire())


def _compute_wait_slice(deadline: Optional[float]) -> float:
    if deadline is None:
        return DEFAULT_GPU_POLL_SLICE_SEC
    return min(DEFAULT_GPU_POLL_SLICE_SEC, max(0.0, deadline - time.monotonic()))


def _check_waiter_cancelled(photo_id: Optional[str], run_id: Optional[int]) -> None:
    if not photo_id:
        return
    from services.critique_status import critique_status_manager

    critique_status_manager.check_cancelled(photo_id, run_id=run_id)


def _check_waiter_deadline(deadline: Optional[float]) -> None:
    if deadline is not None and time.monotonic() >= deadline:
        raise RuntimeError("Timed out waiting for peer model unload before acquiring GPU_LOCK.")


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
        self._state_cond = threading.Condition(self.lock)
        self._peer_waiters: int = 0
        self._request_thread_state = threading.local()
        self.timer_thread: Optional[threading.Thread] = None
        self.timer_active: bool = False

    def _get_thread_request_depth(self) -> int:
        return int(getattr(self._request_thread_state, "depth", 0))

    def _adjust_thread_request_depth(self, delta: int) -> None:
        self._request_thread_state.depth = max(0, self._get_thread_request_depth() + delta)

    def _notify_state_changed_locked(self) -> None:
        with self._state_cond:
            self._state_cond.notify_all()

    def _wait_for_peer_handoff(
        self, photo_id: Optional[str] = None, run_id: Optional[int] = None
    ) -> None:
        """Yields outside GPU_LOCK while a peer adapter is waiting to take over GPU."""
        if self._get_thread_request_depth() > 0:
            return
        while True:
            _check_waiter_cancelled(photo_id, run_id)
            if not _acquire_lock_slice(self._state_cond, DEFAULT_GPU_POLL_SLICE_SEC):
                continue
            try:
                if self._peer_waiters <= 0:
                    return
                self._state_cond.wait(timeout=DEFAULT_GPU_POLL_SLICE_SEC)
            finally:
                self._state_cond.release()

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

    def _try_keep_alive_unload(self) -> bool:
        """Attempts timeout unload under GPU_LOCK -> self.lock; returns True if loop should stop."""
        with GPU_LOCK:
            with self.lock:
                if not self._has_loaded_components_locked():
                    self.timer_active = False
                    return True
                if self.active_requests > 0:
                    return False
                if (time.time() - self.last_used_time) < self.keep_alive_timeout:
                    return False
                print(
                    f"[{self.model_name}] Keep-alive timeout reached ({self.keep_alive_timeout}s). Unloading model...",
                    flush=True,
                )
                self._unload_model_locked()
                return True

    def _keep_alive_loop(self):
        try:
            while True:
                time.sleep(5)
                with self.lock:
                    if self.active_requests > 0:
                        continue
                    if not self._has_loaded_components_locked():
                        self.timer_active = False
                        break
                    if (time.time() - self.last_used_time) < self.keep_alive_timeout:
                        continue
                if self._try_keep_alive_unload():
                    break
        finally:
            with self.lock:
                if self.timer_thread is None or self.timer_thread is threading.current_thread():
                    self.timer_active = False

    def _unload_model_locked(self):
        """Internal locked method to clear references and trigger memory garbage collection."""
        try:
            self._on_unload()
        except Exception as unload_err:
            logger.exception("[%s] Custom _on_unload hook failed during unload: %s", self.model_name, unload_err)

        self.model = None
        self.processor = None
        self.tokenizer = None
        self.timer_active = False
        self.pending_unload = False

        gc.collect()
        clear_mps_cache(synchronize=True)

        gc.collect()
        clear_mlx_cache()
        self._notify_state_changed_locked()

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
        while True:
            with self.lock:
                if self._defer_or_skip_unload_locked():
                    return
            if not _acquire_lock_slice(GPU_LOCK, DEFAULT_GPU_POLL_SLICE_SEC):
                continue
            try:
                with self.lock:
                    if self._defer_or_skip_unload_locked():
                        return
                    print(f"[{self.model_name}] Explicitly unloading model to free memory...", flush=True)
                    self._unload_model_locked()
                    print(f"[{self.model_name}] Model explicitly unloaded.", flush=True)
                    return
            finally:
                GPU_LOCK.release()


def unload_peer_model_if_idle(peer_adapter: Optional[BaseKeepAliveModel]) -> bool:
    """Unloads loaded peer adapter under GPU_LOCK when idle; defers if peer has active requests."""
    if peer_adapter is None:
        return True
    with peer_adapter.lock:
        if peer_adapter.active_requests > 0:
            return False
        if not peer_adapter._has_loaded_components_locked():
            return True
        peer_adapter._unload_model_locked()
        return True


def _unregister_peer_waiter(registered_peer: Optional[BaseKeepAliveModel]) -> None:
    if registered_peer is None:
        return
    cond = getattr(registered_peer, "_state_cond", None)
    if cond is None:
        return
    with cond:
        registered_peer._peer_waiters = max(0, registered_peer._peer_waiters - 1)
        cond.notify_all()


def _wait_peer_if_busy_slice(
    peer: Optional[Any],
    registered_peer: Optional[BaseKeepAliveModel],
    deadline: Optional[float],
) -> tuple[bool, Optional[BaseKeepAliveModel]]:
    if peer is None:
        return False, registered_peer
    cond = getattr(peer, "_state_cond", None)
    if cond is None:
        if getattr(peer, "active_requests", 0) > 0:
            _check_waiter_deadline(deadline)
            time.sleep(min(0.01, _compute_wait_slice(deadline)))
            return True, registered_peer
        return False, registered_peer
    wait_slice = _compute_wait_slice(deadline)
    if not _acquire_lock_slice(cond, wait_slice):
        _check_waiter_deadline(deadline)
        return True, registered_peer
    try:
        if peer.active_requests <= 0:
            return False, registered_peer
        _check_waiter_deadline(deadline)
        if registered_peer is None:
            peer._peer_waiters += 1
            registered_peer = peer
        remaining = _compute_wait_slice(deadline)
        if remaining > 0:
            cond.wait(timeout=remaining)
        return True, registered_peer
    finally:
        cond.release()


def _try_acquire_gpu_and_unload_peer(
    peer_getter: Callable[[], Optional[BaseKeepAliveModel]],
    photo_id: Optional[str],
    run_id: Optional[int],
    deadline: Optional[float],
) -> bool:
    if not _acquire_lock_slice(GPU_LOCK, _compute_wait_slice(deadline)):
        _check_waiter_deadline(deadline)
        return False
    try:
        _check_waiter_cancelled(photo_id, run_id)
        if unload_peer_model_if_idle(peer_getter()):
            return True
    except Exception:
        GPU_LOCK.release()
        raise
    GPU_LOCK.release()
    _check_waiter_deadline(deadline)
    return False


@contextmanager
def acquire_gpu_excluding_peer(
    peer_getter: Callable[[], Optional[BaseKeepAliveModel]],
    photo_id: Optional[str] = None,
    run_id: Optional[int] = None,
    timeout_seconds: Optional[float] = None,
):
    """Acquires GPU_LOCK only after any loaded peer heavy model is cleanly unloaded."""
    deadline = (time.monotonic() + timeout_seconds) if timeout_seconds is not None else None
    registered_peer: Optional[BaseKeepAliveModel] = None
    gpu_acquired = False
    try:
        while True:
            _check_waiter_cancelled(photo_id, run_id)
            peer = peer_getter()
            if registered_peer is not None and registered_peer is not peer:
                _unregister_peer_waiter(registered_peer)
                registered_peer = None
            should_wait, registered_peer = _wait_peer_if_busy_slice(peer, registered_peer, deadline)
            if should_wait:
                continue
            if _try_acquire_gpu_and_unload_peer(peer_getter, photo_id, run_id, deadline):
                gpu_acquired = True
                break
        yield
    finally:
        if gpu_acquired:
            try:
                _unregister_peer_waiter(registered_peer)
            finally:
                GPU_LOCK.release()
        else:
            _unregister_peer_waiter(registered_peer)
