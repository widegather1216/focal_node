"""Thread-safe critique status tracker and generation-isolated cancellation registry."""

import contextvars
import inspect
import threading
from typing import Any, Callable, Dict, Optional, Set, Tuple


_active_run_context: contextvars.ContextVar[Optional[Tuple[str, int]]] = contextvars.ContextVar(
    "critique_active_run", default=None
)


class CritiqueCancelledException(Exception):
    """Raised when photo critique generation is cancelled by user request."""


def invoke_with_optional_kwargs(
    target_fn: Callable[..., Any],
    *args: Any,
    optional_kwargs: Dict[str, Any],
    **required_kwargs: Any,
) -> Any:
    """Calls target_fn forwarding only optional_kwargs accepted by its signature."""
    try:
        params = inspect.signature(target_fn).parameters
        accepts_var_kw = any(param.kind == inspect.Parameter.VAR_KEYWORD for param in params.values())
        filtered_kwargs = {
            key: val
            for key, val in optional_kwargs.items()
            if val is not None and (accepts_var_kw or key in params)
        }
    except (TypeError, ValueError):
        filtered_kwargs = {}
    return target_fn(*args, **required_kwargs, **filtered_kwargs)


def _build_idle_status(photo_id: str) -> Dict[str, Any]:
    return {
        "photo_id": photo_id,
        "step": 0,
        "total_steps": 4,
        "message": "준비 중...",
        "progress": 0,
        "status": "idle",
        "critique": None,
        "critique_en": None,
        "overall_score": None,
        "iaa_score": None,
        "iqa_score": None,
        "ista_score": None,
        "critique_updated_at": None,
    }


def _query_db_critique_fallback(photo_id: str) -> Optional[Dict[str, Any]]:
    try:
        from database import SessionLocal
        from repositories.photo_repository import PhotoRepository

        with SessionLocal() as db:
            ai_row = PhotoRepository(db).get_ai_analysis(photo_id)
            if not ai_row or not ai_row.critique:
                return None
            updated_at_str = ai_row.critique_updated_at.isoformat() if ai_row.critique_updated_at else None
            return {
                "photo_id": photo_id,
                "step": 4,
                "total_steps": 4,
                "message": "비평 완료",
                "progress": 100,
                "status": "completed",
                "critique": ai_row.critique,
                "critique_en": ai_row.critique_en,
                "overall_score": ai_row.overall_score,
                "iaa_score": ai_row.iaa_score,
                "iqa_score": ai_row.iqa_score,
                "ista_score": ai_row.ista_score,
                "critique_updated_at": updated_at_str,
            }
    except Exception as err:
        print(f"[CritiqueStatus] DB fallback query notice: {err}", flush=True)
        return None


class CritiqueStatusManager:
    """In-memory progress and generation-isolated cancellation status cache."""

    def __init__(self, max_history: int = 100):
        self._statuses: Dict[str, Dict[str, Any]] = {}
        self._cancelled_ids: Set[str] = set()
        self._active_run_ids: Dict[str, int] = {}
        self._run_cancel_events: Dict[int, threading.Event] = {}
        self._run_seq: int = 0
        self._lock = threading.Lock()
        self._max_history = max_history

    @staticmethod
    def set_run_context(photo_id: str, run_id: int) -> contextvars.Token:
        return _active_run_context.set((photo_id, run_id))

    @staticmethod
    def reset_run_context(context_token: contextvars.Token) -> None:
        _active_run_context.reset(context_token)

    def _evict_stale_statuses_locked(self) -> None:
        """Evicts oldest terminal statuses when exceeding max_history."""
        while len(self._statuses) >= self._max_history:
            evict_key = next(
                (key for key, val in self._statuses.items() if val.get("status") in ("completed", "cancelled", "error")),
                next(iter(self._statuses)),
            )
            del self._statuses[evict_key]
            self._cancelled_ids.discard(evict_key)
            self._active_run_ids.pop(evict_key, None)

        if len(self._cancelled_ids) > self._max_history * 2:
            stale_cancel = next(iter(self._cancelled_ids))
            self._cancelled_ids.discard(stale_cancel)

    def _evict_stale_runs_locked(self) -> None:
        """Bounds generation registries without removing currently active runs."""
        if len(self._active_run_ids) > self._max_history * 2:
            evict_candidates = [key for key in self._active_run_ids if key not in self._statuses]
            for stale_key in evict_candidates[: len(self._active_run_ids) - self._max_history]:
                self._active_run_ids.pop(stale_key, None)

        if len(self._run_cancel_events) <= self._max_history * 4:
            return
        active_run_set = set(self._active_run_ids.values())
        inactive_runs = [run_key for run_key in self._run_cancel_events if run_key not in active_run_set]
        for stale_run in inactive_runs[: len(self._run_cancel_events) - self._max_history * 2]:
            self._run_cancel_events.pop(stale_run, None)

    @staticmethod
    def _resolve_context_run_id(photo_id: Optional[str], run_id: Optional[int]) -> Optional[int]:
        if run_id is not None:
            return run_id
        current_ctx = _active_run_context.get()
        if current_ctx is not None and current_ctx[0] == photo_id:
            return current_ctx[1]
        return None

    def resolve_run_id(self, photo_id: Optional[str], run_id: Optional[int] = None) -> Optional[int]:
        """Snapshots active run_id on adapter entry so stale workers stay isolated after retry reset."""
        effective_run_id = self._resolve_context_run_id(photo_id, run_id)
        if effective_run_id is not None or not photo_id:
            return effective_run_id
        with self._lock:
            return self._active_run_ids.get(photo_id)

    def is_active_run(self, photo_id: str, run_id: Optional[int]) -> bool:
        if run_id is None:
            return True
        with self._lock:
            return self._active_run_ids.get(photo_id) == run_id

    def _is_run_cancelled_locked(self, photo_id: str, effective_run_id: Optional[int]) -> bool:
        if effective_run_id is not None:
            cancel_event = self._run_cancel_events.get(effective_run_id)
            if cancel_event is not None and cancel_event.is_set():
                return True
            if self._active_run_ids.get(photo_id) != effective_run_id:
                return True
        return photo_id in self._cancelled_ids

    def _can_apply_update_locked(self, photo_id: str, status: str, effective_run_id: Optional[int]) -> bool:
        if effective_run_id is not None and self._active_run_ids.get(photo_id) != effective_run_id:
            return False
        if self._is_run_cancelled_locked(photo_id, effective_run_id) and status != "cancelled":
            return False
        return True

    def update(
        self,
        photo_id: str,
        step: int,
        total_steps: int,
        message: str,
        progress: int,
        status: str = "processing",
        run_id: Optional[int] = None,
        **extra: Any,
    ) -> None:
        effective_run_id = self._resolve_context_run_id(photo_id, run_id)
        with self._lock:
            if not self._can_apply_update_locked(photo_id, status, effective_run_id):
                return
            if photo_id not in self._statuses:
                self._evict_stale_statuses_locked()
            self._statuses[photo_id] = {
                "photo_id": photo_id,
                "step": step,
                "total_steps": total_steps,
                "message": message,
                "progress": progress,
                "status": status,
                "critique": extra.get("critique"),
                "critique_en": extra.get("critique_en"),
                "overall_score": extra.get("overall_score"),
                "iaa_score": extra.get("iaa_score"),
                "iqa_score": extra.get("iqa_score"),
                "ista_score": extra.get("ista_score"),
                "critique_updated_at": extra.get("critique_updated_at"),
            }

    def get(self, photo_id: str) -> Dict[str, Any]:
        with self._lock:
            if photo_id in self._statuses:
                return dict(self._statuses[photo_id])
        db_fallback = _query_db_critique_fallback(photo_id)
        return db_fallback if db_fallback is not None else _build_idle_status(photo_id)

    def _mark_cancelled_locked(self, photo_id: str) -> None:
        if photo_id not in self._statuses:
            self._evict_stale_statuses_locked()
        self._cancelled_ids.add(photo_id)
        active_run_id = self._active_run_ids.get(photo_id)
        if active_run_id is not None:
            cancel_event = self._run_cancel_events.get(active_run_id)
            if cancel_event is not None:
                cancel_event.set()
        self._statuses[photo_id] = {
            "photo_id": photo_id,
            "step": 0,
            "total_steps": 4,
            "message": "비평 생성이 사용자에 의해 중단되었습니다.",
            "progress": 0,
            "status": "cancelled",
        }

    def request_cancel(self, photo_id: str) -> None:
        with self._lock:
            self._mark_cancelled_locked(photo_id)

    def request_cancel_run(self, photo_id: str, run_id: Optional[int]) -> None:
        """Cancels a specific run generation without touching newer retries."""
        with self._lock:
            if run_id is not None:
                cancel_event = self._run_cancel_events.get(run_id)
                if cancel_event is not None:
                    cancel_event.set()
                if self._active_run_ids.get(photo_id) != run_id:
                    return
            self._mark_cancelled_locked(photo_id)

    def is_cancelled(self, photo_id: str, run_id: Optional[int] = None) -> bool:
        effective_run_id = self._resolve_context_run_id(photo_id, run_id)
        with self._lock:
            return self._is_run_cancelled_locked(photo_id, effective_run_id)

    def check_cancelled(self, photo_id: str, run_id: Optional[int] = None) -> None:
        if self.is_cancelled(photo_id, run_id=run_id):
            raise CritiqueCancelledException(f"Critique generation for photo '{photo_id}' was cancelled by user.")

    def start_run(self, photo_id: str) -> int:
        return self.reset(photo_id)

    def _reset_locked(self, photo_id: str) -> int:
        previous_run_id = self._active_run_ids.get(photo_id)
        if previous_run_id is not None:
            previous_event = self._run_cancel_events.get(previous_run_id)
            if previous_event is not None:
                previous_event.set()
        self._run_seq += 1
        new_run_id = self._run_seq
        self._active_run_ids[photo_id] = new_run_id
        self._run_cancel_events[new_run_id] = threading.Event()
        self._cancelled_ids.discard(photo_id)
        self._statuses.pop(photo_id, None)
        self._evict_stale_runs_locked()
        return new_run_id

    def reset(self, photo_id: str) -> int:
        with self._lock:
            return self._reset_locked(photo_id)

    def clear(self, photo_id: str) -> None:
        with self._lock:
            has_state = (
                photo_id in self._statuses
                or photo_id in self._cancelled_ids
                or photo_id in self._active_run_ids
            )
            if not has_state:
                return
            self._reset_locked(photo_id)


critique_status_manager = CritiqueStatusManager()
